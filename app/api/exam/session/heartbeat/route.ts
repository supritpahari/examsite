import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { finalizeSession, getExamSession } from "@/lib/exam-sessions";
import { bearerToken, verifyStudentToken } from "@/lib/server-auth";

export const runtime = "nodejs";

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/** Periodic server-time sync. The browser never owns the exam clock. */
export async function GET(req: NextRequest) {
  const { uid } = (await verifyStudentToken(bearerToken(req))) ?? {};
  if (!uid) return fail("Please sign in with your phone.", 401);

  const sessionId = req.nextUrl.searchParams.get("sessionId") ?? "";
  if (!sessionId) return fail("Missing session identifier.");

  try {
    const session = await getExamSession(sessionId);
    if (!session) return fail("Session not found.", 404);
    if (session.uid !== uid) return fail("Not your session.", 403);

    const serverNow = Date.now();
    if (session.status === "submitted" || serverNow >= session.endsAt) {
      const finished = await finalizeSession(sessionId, uid);
      if (!finished) return fail("Could not submit the test.", 500);
      return NextResponse.json({
        ...finished,
        status: session.status === "submitted" ? "submitted" : "auto-submitted",
        serverNow,
      });
    }

    return NextResponse.json({
      status: "in_progress",
      serverNow,
      endsAt: session.endsAt,
    });
  } catch (err) {
    console.error("[GET /api/exam/session/heartbeat]", err);
    return fail("Could not sync the exam clock.", 500);
  }
}
