import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  buildPaper,
  createExamSession,
  finalizeSession,
  fetchExamByCode,
  findActiveSession,
  parseTakenOn,
} from "@/lib/exam-sessions";
import { hasAttemptByUid } from "@/lib/attempts";
import { hasPaidExam } from "@/lib/exam-purchases";
import { bearerToken, verifyStudentToken } from "@/lib/server-auth";
import { getAdminDb, hasAdminCredentials } from "@/lib/firebase/admin";
import { FieldValue } from "firebase-admin/firestore";
import { validateName } from "@/lib/name";

export const runtime = "nodejs";

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(req: NextRequest) {
  const { uid } = (await verifyStudentToken(bearerToken(req))) ?? {};
  if (!uid) return fail("Please sign in with your phone before starting the test.", 401);

  let body: {
    code?: string;
    sessionId?: string;
    name?: string;
    language?: string;
  };
  try {
    body = await req.json();
  } catch {
    return fail("Invalid request.");
  }

  const code = typeof body.code === "string" ? body.code.trim() : "";
  const deviceId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const language = body.language === "bn" ? "bn" : "en";

  if (!code || !deviceId) {
    return fail("Missing exam code or device identifier.");
  }
  const checkedName = validateName(name);
  if (!checkedName.ok) return fail(checkedName.error);

  try {
    // A session from another tab/device is still running: finalise it now so
    // nobody can keep two clocks alive or restart by clearing browser storage.
    const running = await findActiveSession(uid, deviceId);
    if (running) {
      const finished = await finalizeSession(running.id, uid);
      if (finished) {
        return NextResponse.json({ ...finished, status: "auto-submitted" });
      }
    }

    const exam = await fetchExamByCode(code);
    if (!exam) return fail("We couldn't find this exam.", 404);
    if (exam.status === "stopped") {
      return fail("This exam has been stopped by the instructor.", 403);
    }
    if (exam.status === "scheduled") {
      const at = parseTakenOn(exam.takenOn);
      if (at && Date.now() < at.getTime()) {
        return fail("This exam is not live yet.", 403);
      }
    }
    const completesAt = parseTakenOn(exam.completesAt ?? "");
    if (completesAt && Date.now() > completesAt.getTime()) {
      return fail("This exam has ended and is no longer accepting attempts.", 403);
    }

    if (await hasAttemptByUid(exam.id, uid)) {
      return fail("You already attempted this test. One attempt per candidate.", 409);
    }
    if (exam.price > 0 && !(await hasPaidExam(exam.id, uid))) {
      return fail("Complete the payment before starting this test.", 403);
    }

    const paper = await buildPaper(exam);
    const session = await createExamSession({
      exam,
      paper,
      uid,
      deviceId,
      studentName: checkedName.value,
      language,
    });

    // First test with no account name? Adopt it. Never overwrite an existing
    // name, and never let a profile write block the exam clock.
    if (hasAdminCredentials()) {
      try {
        const profileRef = getAdminDb().collection("users").doc(uid);
        const snap = await profileRef.get();
        if (!snap.get("name")) {
          await profileRef.set(
            { name: checkedName.value, updatedAt: FieldValue.serverTimestamp() },
            { merge: true }
          );
        }
      } catch (err) {
        console.error("[POST /api/exam/session/start] profile sync", err);
      }
    }

    return NextResponse.json({
      status: "started",
      sessionId: session.id,
      serverNow: Date.now(),
      endsAt: session.endsAt,
      exam: session.exam,
      questions: session.clientPaper,
      name: session.studentName,
      language: session.language,
    });
  } catch (err) {
    if (err instanceof Error && err.message === "EMPTY_PAPER") {
      return fail("This exam has no questions yet.", 409);
    }
    console.error("[POST /api/exam/session/start]", err);
    return fail("Could not start the test. Please try again.", 500);
  }
}
