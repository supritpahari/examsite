/* Visitor stats API.
 *
 * POST /api/stats/visitor — register/heartbeat a visitor and enrich it with
 *   the request IP + approximate location (server-side only).
 * GET  /api/stats/visitor — return { totalVisitors, onlineUsers }.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import { getFirestoreDb } from "@/lib/firebase/client";

const COLLECTION = "site-visitors";
const ONLINE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

function cors() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "Content-Type",
  };
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: cors() });
}

function clientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || req.headers.get("x-real-ip")?.trim() || "";
}

function isPublicIp(ip: string): boolean {
  if (!ip || ip === "::1" || ip === "127.0.0.1") return false;
  if (/^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return false;
  return true;
}

async function locate(ip: string): Promise<Record<string, string>> {
  if (!isPublicIp(ip)) return {};
  try {
    const res = await fetch(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return {};
    const data = (await res.json()) as Record<string, unknown>;
    const str = (key: string) =>
      typeof data[key] === "string" ? (data[key] as string) : "";
    return {
      ip,
      city: str("city"),
      region: str("region"),
      country: str("country_name"),
      isp: str("org"),
      ipTimezone: str("timezone"),
    };
  } catch {
    return { ip };
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      visitorId?: string;
    };
    const visitorId = typeof body.visitorId === "string" ? body.visitorId.trim() : "";
    if (!visitorId) {
      return NextResponse.json(
        { error: "visitorId is required" },
        { status: 400, headers: cors() }
      );
    }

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

    const ip = clientIp(req);
    if (ip) {
      const network = await locate(ip);
      if (Object.keys(network).length) {
        await setDoc(
          ref,
          { ...network, networkAt: serverTimestamp() },
          { merge: true }
        );
      }
    }

    return NextResponse.json({ ok: true }, { headers: cors() });
  } catch (err) {
    console.error("[POST /api/stats/visitor]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal server error" },
      { status: 500, headers: cors() }
    );
  }
}

export async function GET(): Promise<Response> {
  try {
    const db = getFirestoreDb();
    const snap = await getDocs(collection(db, COLLECTION));
    const now = Date.now();
    let online = 0;
    snap.docs.forEach((d) => {
      const lastSeen = d.data().lastSeen;
      let lastSeenMs = 0;
      if (lastSeen && typeof (lastSeen as { toDate?: () => Date }).toDate === "function") {
        lastSeenMs = (lastSeen as { toDate: () => Date }).toDate().getTime();
      } else if (typeof lastSeen === "number") {
        lastSeenMs = lastSeen;
      }
      if (now - lastSeenMs < ONLINE_WINDOW_MS) online += 1;
    });
    return NextResponse.json(
      { totalVisitors: snap.size, onlineUsers: online },
      { headers: cors() }
    );
  } catch (err) {
    console.error("[GET /api/stats/visitor]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal server error" },
      { status: 500, headers: cors() }
    );
  }
}
