import type { AttemptAnswer } from "./attempts";

/** The subset of a runtime question needed to score an attempt. */
export interface ScoringOption {
  id: string;
}

export interface ScoringQuestion {
  id: string;
  marks: number;
  negative: number;
  correctIndex: number;
  options: ScoringOption[];
}

export interface ScoringResult {
  score: number;
  /** Maximum score possible from the N required questions. */
  total: number;
  correct: number;
  wrong: number;
  unattempted: number;
  attempted: number;
  counted: number;
  /** Effective N after clamping to the number of questions in the exam. */
  required: number;
  answers: AttemptAnswer[];
}

/**
 * Number of questions whose marks count toward the score.
 * 0 (or anything invalid) means every question counts — the legacy behaviour.
 * Values larger than the question bank are clamped down.
 */
export function normalizeRequiredQuestions(
  requiredQuestions: number | undefined | null,
  questionCount: number
): number {
  const n = Math.floor(Number(requiredQuestions) || 0);
  if (n <= 0 || questionCount <= 0) return Math.max(0, questionCount);
  return Math.min(n, questionCount);
}

/**
 * Score an attempt using at most N attempted questions.
 *
 * The test UI caps new answers at N — students can still edit or clear their
 * answers before submitting, but cannot start another question once N are
 * answered. Each attempted question contributes +marks for a correct answer or
 * -negative for a wrong one. Keeping the best-N selection here also handles
 * legacy attempts that were recorded before the cap existed: only the N
 * highest contributions count, and extra answers earn 0 with no penalty.
 *
 * The maximum score uses the N highest mark values in the paper, so an exam
 * with mixed per-question marks still has a consistent denominator.
 */
export function scoreAttempt(
  questions: ScoringQuestion[],
  answers: (number | null)[],
  requiredQuestions: number | undefined | null,
  requiredIds?: string[]
): ScoringResult {
  // When an exam pins a fixed set of compulsory questions, only those count.
  // A blank compulsory answer is penalised by its negative marks.
  const ids = new Set<string>(Array.isArray(requiredIds) ? requiredIds : []);
  const requiredIndexes = ids.size > 0
    ? questions.map((q, i) => (ids.has(q.id) ? i : -1)).filter((i) => i >= 0)
    : [];
  const hasSpecific = requiredIndexes.length > 0;
  const required = hasSpecific
    ? requiredIndexes.length
    : normalizeRequiredQuestions(requiredQuestions, questions.length);

  const total = hasSpecific
    ? requiredIndexes.reduce((sum, i) => sum + Math.max(0, questions[i].marks), 0)
    : questions
        .map((q) => Math.max(0, q.marks))
        .sort((a, b) => b - a)
        .slice(0, required)
        .reduce((sum, marks) => sum + marks, 0);

  const rows = questions.map((q, index) => {
    const chosen = answers[index] ?? null;
    const isCorrect = chosen !== null && chosen === q.correctIndex;
    const contribution =
      chosen === null ? 0 : isCorrect ? Math.max(0, q.marks) : -Math.max(0, q.negative);
    const answer: AttemptAnswer = {
      questionId: q.id,
      chosen,
      chosenOptionId: chosen === null ? null : q.options[chosen]?.id ?? null,
      correctOptionId: q.options[q.correctIndex]?.id ?? null,
      correct: isCorrect,
      marks: contribution,
      counted: false,
    };
    return {
      index,
      attempted: chosen !== null,
      contribution,
      answer,
    };
  });

  const countedIndexes = hasSpecific
    ? new Set(requiredIndexes)
    : new Set(
        rows
          .filter((row) => row.attempted)
          .sort((a, b) => b.contribution - a.contribution || a.index - b.index)
          .slice(0, required)
          .map((row) => row.index)
      );

  let score = 0;
  let correct = 0;
  let wrong = 0;
  let unattempted = 0;
  let attempted = 0;

  for (const row of rows) {
    if (row.attempted) attempted++;
    else unattempted++;

    const counted = countedIndexes.has(row.index);
    row.answer.counted = counted;
    if (!counted) {
      row.answer.marks = 0;
      continue;
    }

    // Skipping a compulsory question is a wrong answer, not a silent zero.
    const contribution =
      hasSpecific && !row.attempted
        ? -Math.max(0, questions[row.index].negative)
        : row.contribution;
    row.answer.marks = contribution;
    if (hasSpecific && !row.attempted) row.answer.correct = false;

    score += contribution;
    if (row.answer.correct) correct++;
    else wrong++;
  }

  return {
    score: Math.max(0, score),
    total,
    correct,
    wrong,
    unattempted,
    attempted,
    counted: countedIndexes.size,
    required,
    answers: rows.map((row) => row.answer),
  };
}
