/* Visitor tracking — unique visitors + live activity.
 *
 * A random visitorId lives in localStorage. Each heartbeat updates the visit
 * document; page changes and auth changes add context so the admin can see
 * what a visitor is doing. When a user signs out, signedOutAt is stamped and
 * the record is deleted 5 minutes later.
 */

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { getFirestoreDb } from "./firebase/client";

const VISITOR_ID_KEY = "examsite_visitor_id";
const COLLECTION = "site-visitors";
const HEARTBEAT_INTERVAL_MS = 30_000;
const ONLINE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const EXPIRY_AFTER_SIGNOUT_MS = 5 * 60 * 1000;
const MAX_HISTORY = 50;

function generateVisitorId(): string {
  return (
    "v_" +
    Date.now().toString(36) +
    Math.random().toString(36).slice(2, 12)
  );
}

export function getOrCreateVisitorId(): string {
  if (typeof window === "undefined") return "";
  let id = window.localStorage.getItem(VISITOR_ID_KEY);
  if (!id) {
    id = generateVisitorId();
    try {
      window.localStorage.setItem(VISITOR_ID_KEY, id);
    } catch {
      /* localStorage may be blocked — fall back to session-only id */
    }
  }
  return id;
}

export function toMillis(value: unknown): number {
  if (value && typeof value === "object" && "toDate" in value) {
    const fn = (value as { toDate?: () => Date }).toDate;
    if (typeof fn === "function") {
      const d = fn.call(value);
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d.getTime() : 0;
    }
  }
  if (typeof value === "number") return value;
  if (value instanceof Date) return value.getTime();
  return 0;
}

function pageMs(d: DocumentData): number {
  return toMillis(d.lastSeen);
}

/** Called once per page visit to register the visitor. */
export async function registerVisitor(visitorId: string): Promise<void> {
  if (!visitorId) return;
  try {
    const db = getFirestoreDb();
    const ref = doc(collection(db, COLLECTION), visitorId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        visitorId,
        firstSeen: serverTimestamp(),
        lastSeen: serverTimestamp(),
        signedIn: false,
        authLabel: "",
        page: "",
        signedOutAt: null,
        history: [],
      });
    } else {
      await setDoc(ref, { lastSeen: serverTimestamp() }, { merge: true });
    }
  } catch {
    /* stats must never break the page */
  }
}

/** Heartbeat — mark the visitor as currently online. */
export async function heartbeatVisitor(visitorId: string): Promise<void> {
  if (!visitorId) return;
  try {
    const db = getFirestoreDb();
    const ref = doc(collection(db, COLLECTION), visitorId);
    await setDoc(ref, { lastSeen: serverTimestamp() }, { merge: true });
  } catch {
    /* best effort */
  }
}

export interface VisitorActivityContext {
  page: string;
  signedIn: boolean;
  authLabel: string;
}

/** Record where the visitor is and whether they are signed in. */
export async function updateVisitorActivity(
  visitorId: string,
  context: VisitorActivityContext
): Promise<void> {
  if (!visitorId) return;
  try {
    const db = getFirestoreDb();
    const ref = doc(collection(db, COLLECTION), visitorId);
    const snap = await getDoc(ref);
    const data = snap.data() ?? {};
    const history: { path: string; at: number }[] = Array.isArray(data.history)
      ? (data.history as { path: string; at: number }[])
      : [];
    const last = history[history.length - 1];
    if (!last || last.path !== context.page) {
      history.push({ path: context.page, at: Date.now() });
    }
    await setDoc(
      ref,
      {
        visitorId,
        lastSeen: serverTimestamp(),
        page: context.page,
        signedIn: context.signedIn,
        authLabel: context.authLabel,
        // A fresh sign-in cancels a pending sign-out deletion.
        signedOutAt: context.signedIn ? null : data.signedOutAt ?? null,
        history: history.slice(-MAX_HISTORY),
      },
      { merge: true }
    );
  } catch {
    /* best effort */
  }
}

/** Stamp sign-out; the record is removed 5 minutes later by cleanup. */
export async function markVisitorSignedOut(visitorId: string): Promise<void> {
  if (!visitorId) return;
  try {
    const db = getFirestoreDb();
    await setDoc(
      doc(collection(db, COLLECTION), visitorId),
      {
        signedIn: false,
        signedOutAt: serverTimestamp(),
        lastSeen: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {
    /* best effort */
  }
}

/** Delete visitor records signed out more than 5 minutes ago. */
export async function cleanupStaleVisitors(): Promise<void> {
  try {
    const db = getFirestoreDb();
    const cutoff = Timestamp.fromMillis(Date.now() - EXPIRY_AFTER_SIGNOUT_MS);
    const snap = await getDocs(
      query(collection(db, COLLECTION), where("signedOutAt", "<=", cutoff))
    );
    await Promise.all(
      snap.docs.filter((d) => !d.data().signedIn).map((d) => deleteDoc(d.ref))
    );
  } catch {
    /* cleanup is best effort */
  }
}

export interface SiteStats {
  totalVisitors: number;
  onlineUsers: number;
}

export interface VisitorRecord {
  visitorId: string;
  firstSeen: number;
  lastSeen: number;
  signedIn: boolean;
  authLabel: string;
  page: string;
  signedOutAt: number;
  history: { path: string; at: number }[];
  online: boolean;
}

function toVisitor(d: QueryDocumentSnapshot): VisitorRecord {
  const data = d.data();
  return {
    visitorId: d.id,
    firstSeen: toMillis(data.firstSeen),
    lastSeen: pageMs(data),
    signedIn: Boolean(data.signedIn),
    authLabel: typeof data.authLabel === "string" ? data.authLabel : "",
    page: typeof data.page === "string" ? data.page : "",
    signedOutAt: toMillis(data.signedOutAt),
    history: Array.isArray(data.history)
      ? (data.history as { path: string; at: number }[]).slice(-MAX_HISTORY)
      : [],
    online: Date.now() - pageMs(data) < ONLINE_WINDOW_MS,
  };
}

export async function fetchSiteStats(): Promise<SiteStats> {
  try {
    const db = getFirestoreDb();
    const snap = await getDocs(collection(db, COLLECTION));
    const now = Date.now();
    let online = 0;
    snap.docs.forEach((d) => {
      if (now - pageMs(d.data()) < ONLINE_WINDOW_MS) online += 1;
    });
    return { totalVisitors: snap.size, onlineUsers: online };
  } catch {
    return { totalVisitors: 0, onlineUsers: 0 };
  }
}

/** Client-side heartbeat hook. Returns a cleanup function. */
export function startHeartbeat(visitorId: string): () => void {
  if (typeof window === "undefined") return () => {};
  let timer: ReturnType<typeof setInterval> | null = null;

  async function beat() {
    await heartbeatVisitor(visitorId);
  }

  beat(); // immediate first beat
  timer = setInterval(beat, HEARTBEAT_INTERVAL_MS);

  return () => {
    if (timer) clearInterval(timer);
  };
}

/** Subscribe to live visitor stats updates. Returns an unsubscribe function. */
export function subscribeToSiteStats(
  onChange: (stats: SiteStats) => void
): () => void {
  void cleanupStaleVisitors();
  const db = getFirestoreDb();
  const col = collection(db, COLLECTION);
  const q = query(col);

  const unsub = onSnapshot(q, (snap) => {
    const now = Date.now();
    let online = 0;
    snap.docs.forEach((d) => {
      if (now - pageMs(d.data()) < ONLINE_WINDOW_MS) online += 1;
    });
    onChange({ totalVisitors: snap.size, onlineUsers: online });
  });

  return unsub;
}

/** Live list of visitor documents with auth/page context. */
export function subscribeToVisitors(
  onChange: (visitors: VisitorRecord[]) => void
): () => void {
  void cleanupStaleVisitors();
  const db = getFirestoreDb();
  return onSnapshot(collection(db, COLLECTION), (snap) => {
    const list = snap.docs.map(toVisitor);
    list.sort((a, b) => b.lastSeen - a.lastSeen);
    onChange(list);
  });
}
