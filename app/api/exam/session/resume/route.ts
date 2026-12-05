import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { finalizeSession, getExamSession } from "@/lib/exam-sessions";
import { bearerToken, verifyStudentToken } from "@/lib/server-auth";

export const runtime = "nodejs";

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * Called on page load when the browser has an active-session marker.
 * A reload (or returning to this tab) always submits the test using the
 * answers last saved on the server — it never restarts the clock.
 */
export async function POST(req: NextRequest) {
  const { uid } = (await verifyStudentToken(bearerToken(req))) ?? {};
  if (!uid) return fail("Please sign in with your phone.", 401);

  let body: { sessionId?: string };
  try {
    body = await req.json();
  } catch {
    return fail("Invalid request.");
  }
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  if (!sessionId) return fail("Missing session identifier.");

  try {
    const session = await getExamSession(sessionId);
    if (!session) {
      return NextResponse.json({ status: "not-found" });
    }
    if (session.uid !== uid) return fail("Not your session.", 403);

    if (session.status === "submitted") {
      const finished = await finalizeSession(sessionId, uid);
      return NextResponse.json(finished ?? { status: "submitted" });
    }

    const finished = await finalizeSession(sessionId, uid);
    if (!finished) return fail("Could not submit the test.", 500);
    return NextResponse.json({ ...finished, status: "auto-submitted" });
  } catch (err) {
    console.error("[POST /api/exam/session/resume]", err);
    return fail("Could not restore the test.", 500);
  }
}
