/* Server-only Firebase Admin helpers.
 *
 * Never import this module from a client component — it holds privileged
 * service-account credentials. The API route that manages users is the only
 * caller, and it verifies a staff (password) ID token before doing anything.
 */

import {
  cert,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

const APP_NAME = "examsite-admin";
let cached: App | null = null;

function readServiceAccount(): ServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  // Accept either the JSON itself or a base64-encoded copy of it (handy for
  // hosts that mangle multi-line secrets).
  const json = raw.startsWith("{")
    ? raw
    : Buffer.from(raw, "base64").toString("utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const sa = parsed as Record<string, unknown>;
  if (
    typeof sa.project_id !== "string" ||
    typeof sa.private_key !== "string" ||
    typeof sa.client_email !== "string"
  ) {
    return null;
  }
  return sa as unknown as ServiceAccount;
}

export function hasAdminCredentials(): boolean {
  return readServiceAccount() !== null;
}

export function getAdminApp(): App {
  if (cached) return cached;
  const serviceAccount = readServiceAccount();
  if (!serviceAccount) {
    throw new Error(
      "Firebase Admin credentials are missing. Set FIREBASE_SERVICE_ACCOUNT_JSON."
    );
  }
  cached =
    getApps().find((app) => app.name === APP_NAME) ??
    initializeApp({ credential: cert(serviceAccount) }, APP_NAME);
  return cached;
}

export function getAdminAuth() {
  return getAuth(getAdminApp());
}

export function getAdminDb() {
  return getFirestore(getAdminApp());
}

/**
 * Staff = password sign-in, mirroring AdminGate on the client. A phone-OTP
 * student token must never unlock admin-only endpoints.
 * checkRevoked=true also rejects disabled/expired sessions immediately.
 */
export async function verifyStaffToken(
  idToken: string | null
): Promise<string | null> {
  if (!idToken || !hasAdminCredentials()) return null;
  try {
    const decoded = await getAdminAuth().verifyIdToken(idToken, true);
    return decoded.firebase?.sign_in_provider === "password"
      ? decoded.uid
      : null;
  } catch {
    return null;
  }
}
