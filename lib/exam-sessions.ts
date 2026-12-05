import { randomInt } from "crypto";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type DocumentSnapshot,
} from "firebase/firestore";
import { getFirestoreDb } from "./firebase/client";
import {
  fetchExamQuestionIds,
  fetchExamQuestionMarks,
  fetchExamByCode,
  parseTakenOn,
  type Exam,
} from "./exams";
import { fetchQuestions, type Question, type QuestionType } from "./questions";
import { scoreAttempt, type ScoringResult } from "./scoring";
import type { TestLanguage } from "./translation";

/**
 * Server-owned live exam session. The clock, the paper, the answer snapshot
 * and the final score all live here — never in the browser. The browser only
 * renders what the server sends and periodically saves answers back.
 */

const COLLECTION = "exam-sessions";

export interface ClientOption {
  id: string;
  text: string;
  imageUrl?: string;
}

export interface ClientQuestion {
  id: string;
  prompt: string;
  type: QuestionType;
  marks: number;
  negative: number;
  chapter?: string;
  imageUrl?: string;
  options: ClientOption[];
}

export interface ScoringQuestionSnapshot {
  id: string;
  marks: number;
  negative: number;
  optionIds: string[];
  correctOptionId: string;
}

export interface ExamSnapshot {
  id: string;
  title: string;
  subject: string;
  code: string;
  takenOn: string;
  completesAt: string;
  price: number;
  status: Exam["status"];
  attempts: number;
  avgScore: number;
  duration: string;
  requiredQuestions: number;
  requiredQuestionIds: string[];
}

export interface ExamSession {
  id: string;
  examId: string;
  uid: string;
  /** Browser device id — used only for duplicate-attempt detection. */
  sessionId: string;
  studentName: string;
  language: TestLanguage;
  status: "in_progress" | "submitted";
  startedAt: number;
  endsAt: number;
  answers: (number | null)[];
  paper: ScoringQuestionSnapshot[];
  clientPaper: ClientQuestion[];
  exam: ExamSnapshot;
  requiredQuestions: number;
  requiredQuestionIds: string[];
  submittedAt?: number;
  attemptId?: string;
  result?: ScoringResult;
}

export interface FinishPayload {
  status: "submitted" | "auto-submitted";
  sessionId: string;
  attemptId: string;
  exam: ExamSnapshot;
  questions: ClientQuestion[];
  name: string;
  language: TestLanguage;
  answers: (number | null)[];
  scoring: ScoringResult;
}

export interface Paper {
  scoring: ScoringQuestionSnapshot[];
  client: ClientQuestion[];
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function parseDurationMinutes(duration: string): number {
  const match = duration.match(/\d+/);
  if (!match) return 60;
  return Math.max(1, parseInt(match[0], 10));
}

function examSnapshot(exam: Exam): ExamSnapshot {
  return {
    id: exam.id,
    title: exam.title,
    subject: exam.subject,
    code: exam.code,
    takenOn: exam.takenOn,
    completesAt: exam.completesAt,
    price: exam.price,
    status: exam.status,
    attempts: exam.attempts,
    avgScore: exam.avgScore,
    duration: exam.duration,
    requiredQuestions: exam.requiredQuestions,
    requiredQuestionIds: exam.requiredQuestionIds ?? [],
  };
}

/** Build (and shuffle) the paper from the authoritative Firestore data. */
export async function buildPaper(exam: Exam): Promise<Paper> {
  const ids = await fetchExamQuestionIds(exam.id);
  const all = await fetchQuestions();
  const byId = new Map<string, Question>(all.map((q) => [q.id, q]));
  const marksByQid = await fetchExamQuestionMarks(exam.id);

  const ordered = ids
    .map((id) => byId.get(id))
    .filter((q): q is Question => Boolean(q))
    .map((q) => {
      const cfg = marksByQid[q.id];
      return { ...q, marks: cfg?.marks ?? 0, negative: cfg?.negative ?? 0 };
    });

  if (ordered.length === 0) throw new Error("EMPTY_PAPER");

  const scoring: ScoringQuestionSnapshot[] = [];
  const client: ClientQuestion[] = [];

  for (const q of shuffle(ordered)) {
    const correct = q.options.find((o) => o.correct) ?? q.options[0];
    const optionIds = shuffle(q.options.map((o) => o.id));
    const options: ClientOption[] = optionIds
      .map((id) => q.options.find((o) => o.id === id))
      .filter((o): o is NonNullable<typeof o> => Boolean(o))
      .map((o) => ({
        id: o.id,
        text: o.text,
        ...(o.imageUrl ? { imageUrl: o.imageUrl } : {}),
      }));

    scoring.push({
      id: q.id,
      marks: q.marks,
      negative: q.negative,
      optionIds,
      correctOptionId: correct?.id ?? "",
    });
    client.push({
      id: q.id,
      prompt: q.prompt,
      type: q.type,
      marks: q.marks,
      negative: q.negative,
      ...(q.chapter ? { chapter: q.chapter } : {}),
      ...(q.imageUrl ? { imageUrl: q.imageUrl } : {}),
      options,
    });
  }

  return { scoring, client };
}

function fromDoc(d: DocumentSnapshot): ExamSession | null {
  const data = d.data();
  if (!data) return null;
  return {
    id: d.id,
    examId: String(data.examId ?? ""),
    uid: String(data.uid ?? ""),
    sessionId: String(data.sessionId ?? ""),
    studentName: String(data.studentName ?? "Anonymous"),
    language: data.language === "bn" ? "bn" : "en",
    status: data.status === "submitted" ? "submitted" : "in_progress",
    startedAt: Number(data.startedAt) || 0,
    endsAt: Number(data.endsAt) || 0,
    answers: Array.isArray(data.answers)
      ? (data.answers as (number | null)[]).map((v) =>
          typeof v === "number" ? v : null
        )
      : [],
    paper: Array.isArray(data.paper) ? (data.paper as ScoringQuestionSnapshot[]) : [],
    clientPaper: Array.isArray(data.clientPaper)
      ? (data.clientPaper as ClientQuestion[])
      : [],
    exam: data.exam as ExamSnapshot,
    requiredQuestions: Number(data.requiredQuestions) || 0,
    requiredQuestionIds: Array.isArray(data.requiredQuestionIds)
      ? (data.requiredQuestionIds as string[])
      : [],
    submittedAt: typeof data.submittedAt === "number" ? data.submittedAt : undefined,
    attemptId: typeof data.attemptId === "string" ? data.attemptId : undefined,
    result: data.result as ScoringResult | undefined,
  };
}

export async function getExamSession(id: string): Promise<ExamSession | null> {
  if (!id) return null;
  const db = getFirestoreDb();
  const snap = await getDoc(doc(db, COLLECTION, id));
  return snap.exists() ? fromDoc(snap) : null;
}

/** Any still-running session for this user (or this device), if one exists. */
export async function findActiveSession(
  uid: string,
  deviceId: string
): Promise<ExamSession | null> {
  if (!uid && !deviceId) return null;
  const db = getFirestoreDb();
  const found: ExamSession[] = [];
  if (uid) {
    const snap = await getDocs(
      query(collection(db, COLLECTION), where("uid", "==", uid))
    );
    found.push(...snap.docs.map((d) => fromDoc(d)).filter((s): s is ExamSession => Boolean(s)));
  }
  if (deviceId && !found.some((s) => s.status === "in_progress")) {
    const snap = await getDocs(
      query(collection(db, COLLECTION), where("sessionId", "==", deviceId))
    );
    found.push(...snap.docs.map((d) => fromDoc(d)).filter((s): s is ExamSession => Boolean(s)));
  }
  return found.find((s) => s.status === "in_progress") ?? null;
}

export async function createExamSession(input: {
  exam: Exam;
  paper: Paper;
  uid: string;
  deviceId: string;
  studentName: string;
  language: TestLanguage;
}): Promise<ExamSession> {
  const db = getFirestoreDb();
  const ref = doc(collection(db, COLLECTION));
  const startedAt = Date.now();
  const endsAt = startedAt + parseDurationMinutes(input.exam.duration) * 60_000;
  const data: Record<string, unknown> = {
    examId: input.exam.id,
    uid: input.uid,
    sessionId: input.deviceId,
    studentName: input.studentName,
    language: input.language,
    status: "in_progress",
    startedAt,
    endsAt,
    answers: new Array(input.paper.client.length).fill(null),
    paper: input.paper.scoring,
    clientPaper: input.paper.client,
    exam: examSnapshot(input.exam),
    requiredQuestions: input.exam.requiredQuestions,
    requiredQuestionIds: input.exam.requiredQuestionIds ?? [],
    createdAt: serverTimestamp(),
  };
  await setDoc(ref, data);
  return (await getExamSession(ref.id))!;
}

/** Persist the latest answer grid. Answers are only accepted before the server deadline. */
export async function saveSessionAnswers(
  session: ExamSession,
  answers: (number | null)[]
): Promise<boolean> {
  const db = getFirestoreDb();
  await updateDoc(doc(db, COLLECTION, session.id), {
    answers,
    lastAnswerAt: serverTimestamp(),
  });
  return true;
}

function finishPayload(session: ExamSession, result: ScoringResult, status: FinishPayload["status"]): FinishPayload {
  return {
    status,
    sessionId: session.id,
    attemptId: session.attemptId ?? "",
    exam: session.exam,
    questions: session.clientPaper,
    name: session.studentName,
    language: session.language,
    answers: session.answers,
    scoring: result,
  };
}

/**
 * Atomically finalise a session: score it from the server-side snapshot, write
 * the permanent attempt and mark the session submitted in one transaction.
 * Concurrent reloads therefore cannot create two attempts or extend the clock.
 */
export async function finalizeSession(
  sessionId: string,
  uid: string
): Promise<FinishPayload | null> {
  const db = getFirestoreDb();
  const ref = doc(db, COLLECTION, sessionId);
  const attemptRef = doc(collection(db, "attempts"));

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return null;
    const session = fromDoc(snap);
    if (!session || session.uid !== uid) return null;

    if (session.status === "submitted" && session.result) {
      return finishPayload(session, session.result, "submitted");
    }

    const scoringQuestions = session.paper.map((q) => ({
      id: q.id,
      marks: q.marks,
      negative: q.negative,
      options: q.optionIds.map((id) => ({ id })),
      correctIndex: Math.max(0, q.optionIds.indexOf(q.correctOptionId)),
    }));
    const result = scoreAttempt(
      scoringQuestions,
      session.answers,
      session.requiredQuestions,
      session.requiredQuestionIds
    );
    const submittedAt = Date.now();

    tx.set(attemptRef, {
      examId: session.examId,
      examCode: session.exam.code,
      language: session.language,
      studentName: session.studentName,
      sessionId: session.sessionId,
      uid: session.uid,
      score: result.score,
      total: result.total,
      correct: result.correct,
      wrong: result.wrong,
      unattempted: result.unattempted,
      requiredCount: result.required,
      attemptedCount: result.attempted,
      excludedCount: result.attempted - result.counted,
      answers: result.answers,
      startedAt: session.startedAt,
      submittedAt,
      createdAt: serverTimestamp(),
    });
    tx.update(ref, {
      status: "submitted",
      submittedAt,
      attemptId: attemptRef.id,
      result,
    });

    return finishPayload(
      { ...session, status: "submitted", submittedAt, attemptId: attemptRef.id },
      result,
      "submitted"
    );
  });
}

export function validateAnswers(
  answers: unknown,
  paper: ScoringQuestionSnapshot[]
): (number | null)[] | null {
  if (!Array.isArray(answers) || answers.length !== paper.length) return null;
  const out: (number | null)[] = [];
  for (let i = 0; i < answers.length; i++) {
    const value = answers[i];
    if (value === null || value === undefined) {
      out.push(null);
      continue;
    }
    const optionCount = paper[i]?.optionIds.length ?? 0;
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < 0 ||
      value >= optionCount
    ) {
      return null;
    }
    out.push(value);
  }
  return out;
}

export { fetchExamByCode, parseTakenOn };
