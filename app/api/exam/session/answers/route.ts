import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  finalizeSession,
  getExamSession,
  saveSessionAnswers,
  validateAnswers,
} from "@/lib/exam-sessions";
import { bearerToken, verifyStudentToken } from "@/lib/server-auth";

export const runtime = "nodejs";

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(req: NextRequest) {
  const { uid } = (await verifyStudentToken(bearerToken(req))) ?? {};
  if (!uid) return fail("Please sign in with your phone.", 401);

  let body: { sessionId?: string; answers?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail("Invalid request.");
  }
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  if (!sessionId) return fail("Missing session identifier.");

  try {
    const session = await getExamSession(sessionId);
    if (!session) return fail("Session not found.", 404);
    if (session.uid !== uid) return fail("Not your session.", 403);

    if (session.status === "submitted") {
      const finished = await finalizeSession(sessionId, uid);
      return NextResponse.json(finished ?? { status: "submitted" });
    }

    // Server time is authoritative. Once the deadline has passed, the latest
    // saved answer grid is frozen and the attempt is submitted — no client
    // request can extend the clock or sneak in a late answer.
    if (Date.now() >= session.endsAt) {
      const finished = await finalizeSession(sessionId, uid);
      if (!finished) return fail("Could not submit the test.", 500);
      return NextResponse.json({ ...finished, status: "auto-submitted" });
    }

    const answers = validateAnswers(body.answers, session.paper);
    if (!answers) return fail("Invalid answer data.");
    await saveSessionAnswers(session, answers);

    return NextResponse.json({
      ok: true,
      serverNow: Date.now(),
      endsAt: session.endsAt,
    });
  } catch (err) {
    console.error("[POST /api/exam/session/answers]", err);
    return fail("Could not save answers.", 500);
  }
}
