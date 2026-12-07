/* Admin-only user management.
 *
 * GET    /api/admin/users?pageSize=100&pageToken=… — phone-auth users, names
 *        merged from Firestore users/{uid}, phone numbers from Firebase Auth.
 * POST   /api/admin/users  { uid, disabled }        — ban / unban an account.
 * DELETE /api/admin/users?uid=…                     — delete an account.
 *
 * Every method requires a staff (password) Firebase ID token AND Admin SDK
 * credentials. The browser never talks to Firebase Auth's admin APIs directly.
 */

import { NextRequest, NextResponse } from "next/server";
import type { DocumentSnapshot } from "firebase-admin/firestore";
import {
  getAdminAuth,
  getAdminDb,
  hasAdminCredentials,
  verifyStaffToken,
} from "@/lib/firebase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 500;

function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  return auth.slice(7).trim() || null;
}

function notConfigured(): Response {
  return NextResponse.json(
    {
      error: "admin_not_configured",
      message:
        "Firebase Admin credentials are not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON on the server to manage users.",
    },
    { status: 503 }
  );
}

function unauthorized(): Response {
  return NextResponse.json({ error: "unauthorized" }, { status: 401 });
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Unexpected error";
}

function isStaffRecord(record: {
  providerData?: { providerId: string }[];
}): boolean {
  return Boolean(record.providerData?.some((p) => p.providerId === "password"));
}

function hasPhoneProvider(record: {
  providerData?: { providerId: string }[];
}): boolean {
  return Boolean(record.providerData?.some((p) => p.providerId === "phone"));
}

async function requireStaff(req: NextRequest): Promise<string | Response> {
  const uid = await verifyStaffToken(bearerToken(req));
  if (uid) return uid;
  return hasAdminCredentials() ? unauthorized() : notConfigured();
}

export async function GET(req: NextRequest): Promise<Response> {
  const staff = await requireStaff(req);
  if (staff instanceof Response) return staff;

  try {
    const params = new URL(req.url).searchParams;
    const rawSize = Number(params.get("pageSize"));
    const pageSize = Number.isFinite(rawSize) && rawSize > 0
      ? Math.min(MAX_PAGE_SIZE, Math.floor(rawSize))
      : DEFAULT_PAGE_SIZE;
    const pageToken = params.get("pageToken") || undefined;

    const result = await getAdminAuth().listUsers(pageSize, pageToken);
    // Staff accounts are password sign-ins, not students — keep them out of
    // this list so an admin can't accidentally lock themselves out here.
    const records = result.users.filter(hasPhoneProvider);

    const db = getAdminDb();
    const names = new Map<string, string>();
    for (let i = 0; i < records.length; i += 50) {
      const chunk = records.slice(i, i + 50);
      const snaps: DocumentSnapshot[] = await Promise.all(
        chunk.map((record) => db.collection("users").doc(record.uid).get())
      );
      snaps.forEach((snap, index) => {
        const data = snap.data();
        if (typeof data?.name === "string" && data.name.trim()) {
          names.set(chunk[index].uid, data.name.trim());
        }
      });
    }

    return NextResponse.json({
      users: records.map((record) => ({
        uid: record.uid,
        name: names.get(record.uid) ?? "",
        phoneNumber: record.phoneNumber ?? "",
        disabled: record.disabled,
        createdAt: record.metadata?.creationTime ?? null,
        lastSignInAt: record.metadata?.lastSignInTime ?? null,
      })),
      nextPageToken: result.pageToken ?? null,
    });
  } catch (err) {
    console.error("[GET /api/admin/users]", err);
    return NextResponse.json(
      { error: "list_failed", message: errorMessage(err) },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const staff = await requireStaff(req);
  if (staff instanceof Response) return staff;

  try {
    const body = await req.json().catch(() => ({}));
    const { uid, disabled } = body as { uid?: unknown; disabled?: unknown };
    if (typeof uid !== "string" || !uid.trim() || typeof disabled !== "boolean") {
      return NextResponse.json(
        { error: "invalid_request", message: "uid and disabled are required." },
        { status: 400 }
      );
    }
    if (uid === staff) {
      return NextResponse.json(
        { error: "self_action", message: "You can't change your own account here." },
        { status: 400 }
      );
    }

    const auth = getAdminAuth();
    const target = await auth.getUser(uid.trim());
    if (isStaffRecord(target)) {
      return NextResponse.json(
        { error: "staff_action", message: "Staff accounts can't be managed here." },
        { status: 403 }
      );
    }

    await auth.updateUser(uid.trim(), { disabled });
    // Also drop outstanding sessions: with checkRevoked=true in server-auth,
    // a ban takes effect on the next API call even for an already-open tab.
    if (disabled) await auth.revokeRefreshTokens(uid.trim());

    return NextResponse.json({ ok: true, uid: uid.trim(), disabled });
  } catch (err) {
    console.error("[POST /api/admin/users]", err);
    if ((err as { code?: string })?.code === "auth/user-not-found") {
      return NextResponse.json(
        { error: "not_found", message: "That user no longer exists." },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { error: "update_failed", message: errorMessage(err) },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest): Promise<Response> {
  const staff = await requireStaff(req);
  if (staff instanceof Response) return staff;

  try {
    const uid = new URL(req.url).searchParams.get("uid")?.trim();
    if (!uid) {
      return NextResponse.json(
        { error: "invalid_request", message: "uid is required." },
        { status: 400 }
      );
    }
    if (uid === staff) {
      return NextResponse.json(
        { error: "self_action", message: "You can't delete your own account here." },
        { status: 400 }
      );
    }

    const auth = getAdminAuth();
    const target = await auth.getUser(uid);
    if (isStaffRecord(target)) {
      return NextResponse.json(
        { error: "staff_action", message: "Staff accounts can't be managed here." },
        { status: 403 }
      );
    }

    await auth.deleteUser(uid);
    try {
      // Exam attempts are kept as anonymous historical records; only the
      // personal profile is removed with the account.
      await getAdminDb().collection("users").doc(uid).delete();
    } catch (err) {
      console.error("[DELETE /api/admin/users] profile cleanup", err);
    }

    return NextResponse.json({ ok: true, uid });
  } catch (err) {
    console.error("[DELETE /api/admin/users]", err);
    if ((err as { code?: string })?.code === "auth/user-not-found") {
      return NextResponse.json(
        { error: "not_found", message: "That user no longer exists." },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { error: "delete_failed", message: errorMessage(err) },
      { status: 500 }
    );
  }
}
