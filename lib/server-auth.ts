import type { NextRequest } from "next/server";
import { getAdminAuth, hasAdminCredentials } from "./firebase/admin";

const FIREBASE_API_KEY =
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "AIzaSyCmpBbUxyPr0S5Nx6NnPbJI3vmRRuAiz74";

/** Read the Firebase ID token a client sent as `Authorization: Bearer …`. */
export function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  return token || null;
}

/**
 * Verify a Firebase ID token on the server and require a phone-authenticated
 * user. A persisted admin (password) session must not unlock a student test.
 * `accounts:lookup` validates the token's signature/expiry with Google; the
 * returned `phoneNumber` proves the account was verified by phone OTP.
 */
export async function verifyStudentToken(
  idToken: string | null
): Promise<{ uid: string } | null> {
  if (!idToken) return null;

  // When Admin credentials are available, verify the token with the Admin SDK.
  // checkRevoked=true rejects banned (disabled) accounts immediately, even on
  // sessions that were opened before the ban.
  if (hasAdminCredentials()) {
    try {
      const decoded = await getAdminAuth().verifyIdToken(idToken, true);
      return decoded.firebase?.sign_in_provider === "phone"
        ? { uid: decoded.uid }
        : null;
    } catch {
      return null;
    }
  }

  // Fallback for deployments without Admin credentials: validate the token and
  // confirm a phone factor via Identity Toolkit's lookup endpoint.
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        FIREBASE_API_KEY
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
        cache: "no-store",
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: { localId?: string; phoneNumber?: string }[];
    };
    const user = data.users?.[0];
    if (!user?.localId || !user.phoneNumber) return null;
    return { uid: user.localId };
  } catch {
    return null;
  }
}
