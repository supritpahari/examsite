/* Student profile stored at users/{uid} — name prefilled into the exam lobby.
 * Phone auth gives us a stable uid; the display name lives in Firestore. */

import { getFirestoreDb } from "./firebase/client";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { validateName } from "./name";

export interface StudentProfile {
  uid: string;
  name: string;
  createdAt: unknown;
}

const COLLECTION = "users";

export async function fetchProfile(uid: string): Promise<StudentProfile | null> {
  try {
    const db = getFirestoreDb();
    const snap = await getDoc(doc(db, COLLECTION, uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      uid,
      name: typeof d.name === "string" ? d.name : "",
      createdAt: d.createdAt,
    };
  } catch {
    return null; // profile is a convenience, never block the UI on it
  }
}

export async function saveProfile(uid: string, name: string): Promise<void> {
  const checked = validateName(name);
  if (!checked.ok) throw new Error(checked.error);
  const db = getFirestoreDb();
  await setDoc(
    doc(db, COLLECTION, uid),
    { name: checked.value, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

/**
 * Adopt the name a student typed in the exam lobby as their account name,
 * but only when the account has no name saved yet. Best-effort by design: a
 * failed write must never stop a test from starting.
 */
export async function saveProfileIfMissing(
  uid: string,
  name: string
): Promise<boolean> {
  const existing = await fetchProfile(uid);
  if (existing?.name?.trim()) return false;
  const checked = validateName(name);
  if (!checked.ok) return false;
  await saveProfile(uid, checked.value);
  return true;
}
