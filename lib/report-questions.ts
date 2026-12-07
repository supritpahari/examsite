/* Turns a saved attempt + question bank into report-card question rows. */

import type { Attempt, AttemptAnswer } from "./attempts";
import type { Question } from "./questions";
import { mathToPlainText } from "./exam-pdf";
import { extractImageUrls } from "./render-math";

export interface ReportOption {
  key: string;
  text: string;
  correct: boolean;
  chosen: boolean;
  imageUrl: string;
}

export interface ReportQuestion {
  number: number;
  chapter: string;
  prompt: string;
  imageUrls: string[];
  options: ReportOption[];
  correctKey: string;
  chosenKey: string;
  status: "correct" | "wrong" | "skipped" | "excluded";
  marks: number;
}

const KEYS = "ABCDEFGH";

function answerStatus(ans: AttemptAnswer) {
  if (ans.counted === false) return "excluded" as const;
  if (ans.chosen == null) return "skipped" as const;
  return ans.correct ? ("correct" as const) : ("wrong" as const);
}

export function buildReportQuestions(
  attempt: Attempt,
  bank: Map<string, Question> | Question[]
): ReportQuestion[] {
  const byId = bank instanceof Map ? bank : new Map(bank.map((q) => [q.id, q]));
  return attempt.answers.map((ans, i) => {
    const q = byId.get(ans.questionId);
    const chosenIdx = q && ans.chosenOptionId
      ? q.options.findIndex((o) => o.id === ans.chosenOptionId)
      : ans.chosen != null
      ? ans.chosen
      : -1;
    const correctIdx = q && ans.correctOptionId
      ? q.options.findIndex((o) => o.id === ans.correctOptionId)
      : q?.options.findIndex((o) => o.correct) ?? -1;
    const promptImages = q
      ? [q.imageUrl, ...extractImageUrls(q.prompt)].filter(
          (u, idx, arr): u is string => Boolean(u) && arr.indexOf(u) === idx
        )
      : [];
    return {
      number: i + 1,
      chapter: q?.chapter?.trim() || "",
      prompt: q ? mathToPlainText(q.prompt) : "(Question unavailable)",
      imageUrls: promptImages,
      options: (q?.options ?? []).map((o, oi) => ({
        key: KEYS[oi] ?? String(oi + 1),
        text: mathToPlainText(o.text),
        correct: o.correct || oi === correctIdx,
        chosen: oi === chosenIdx,
        imageUrl: o.imageUrl || "",
      })),
      correctKey: KEYS[correctIdx] ?? "—",
      chosenKey: KEYS[chosenIdx] ?? "—",
      status: answerStatus(ans),
      marks: ans.marks,
    };
  });
}
