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
  requiredQuestions: number | undefined | null
): ScoringResult {
  const required = normalizeRequiredQuestions(requiredQuestions, questions.length);

  const total = questions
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

  const countedIndexes = new Set(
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
    row.answer.marks = counted ? row.contribution : 0;
    if (!counted) continue;

    score += row.contribution;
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
