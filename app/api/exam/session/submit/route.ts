import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { finalizeSession, getExamSession } from "@/lib/exam-sessions";
import { bearerToken, verifyStudentToken } from "@/lib/server-auth";

export const runtime = "nodejs";

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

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
    if (!session) return fail("Session not found.", 404);
    if (session.uid !== uid) return fail("Not your session.", 403);

    // The client sends only the session id. Answers are scored from the
    // server-side snapshot, so an edited payload cannot change the result.
    const finished = await finalizeSession(sessionId, uid);
    if (!finished) return fail("Could not submit the test.", 500);
    return NextResponse.json(finished);
  } catch (err) {
    console.error("[POST /api/exam/session/submit]", err);
    return fail("Could not submit the test.", 500);
  }
}
