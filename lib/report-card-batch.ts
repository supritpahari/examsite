/* Batch report cards: one PDF per student for a single exam, zipped together. */

import JSZip from "jszip";
import { buildReportCardPdf, type ReportAttempt } from "./report-card";
import { geminiConfigured, generateWithGemini } from "./gemini";

export interface BatchReportRow {
  name: string;
  attempt: ReportAttempt;
  weakChapters: [string, number][];
}

export interface BatchReportInput {
  examTitle: string;
  examCode: string;
  rows: BatchReportRow[];
}

function fallbackInsight(row: BatchReportRow): string {
  const { attempt, weakChapters } = row;
  const pct = attempt.total > 0
    ? Math.round((attempt.score / attempt.total) * 100)
    : 0;
  if (weakChapters.length === 0) {
    return `You scored ${attempt.score}/${attempt.total} (${pct}%). No single chapter stands out from your mistakes — revise the full syllabus and attempt another mock test.`;
  }
  const focus = weakChapters
    .slice(0, 4)
    .map(([chapter, n]) => `${chapter} (${n} wrong)`)
    .join(", ");
  return `You scored ${attempt.score}/${attempt.total} (${pct}%), with ${attempt.correct} correct and ${attempt.wrong} wrong. Focus your revision on ${focus}. Reattempt those questions before the next test.`;
}

function parseInsights(text: string, expected: number): Record<number, string> {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end <= start) return {};
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
    if (!Array.isArray(parsed)) return {};
    const out: Record<number, string> = {};
    for (const item of parsed) {
      const obj = item as { i?: unknown; insight?: unknown };
      if (
        typeof obj?.i === "number" &&
        obj.i >= 0 &&
        obj.i < expected &&
        typeof obj.insight === "string" &&
        obj.insight.trim()
      ) {
        out[obj.i] = obj.insight.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

async function insightsFor(
  input: BatchReportInput
): Promise<string[]> {
  const fallback = input.rows.map(fallbackInsight);
  if (!geminiConfigured() || input.rows.length === 0) return fallback;

  // Keep each request small: 20 students per AI call.
  for (let offset = 0; offset < input.rows.length; offset += 20) {
    const chunk = input.rows.slice(offset, offset + 20);
    const payload = chunk.map((row, i) => ({
      i,
      student: row.name || "Student",
      marks: `${row.attempt.score}/${row.attempt.total}`,
      correct: row.attempt.correct,
      wrong: row.attempt.wrong,
      skipped: row.attempt.unattempted,
      weakChapters: row.weakChapters.slice(0, 6),
    }));
    const prompt = `You are a teacher writing a short, supportive "concepts to strengthen" note for each student of a single test: ${input.examTitle}.
Students: ${JSON.stringify(payload)}

Return ONLY a JSON array, one object per student, in the same order, with this exact shape:
[{"i":0,"insight":"Two or three plain-text sentences: acknowledge the score, name 2-3 specific chapters to strengthen from weakChapters, and give one concrete next step. No markdown, no LaTeX."}]

Cover every index from 0 to ${chunk.length - 1} exactly once.`;
    try {
      const text = await generateWithGemini(prompt, 0.2);
      const parsed = parseInsights(text, chunk.length);
      for (let i = 0; i < chunk.length; i++) {
        if (parsed[i]) fallback[offset + i] = parsed[i];
      }
    } catch {
      // Keep the data-derived note for this chunk; the PDFs still generate.
    }
  }
  return fallback;
}

function safeFilePart(value: string): string {
  return (
    value
      .trim()
      .replace(/[^\p{L}\p{N} ]+/gu, "")
      .replace(/\s+/g, "-")
      .slice(0, 40) || "student"
  );
}

export async function downloadReportCardsZip(
  input: BatchReportInput
): Promise<void> {
  if (input.rows.length === 0) throw new Error("No students to report.");
  const insights = await insightsFor(input);
  const zip = new JSZip();

  for (let i = 0; i < input.rows.length; i++) {
    const row = input.rows[i];
    const doc = await buildReportCardPdf({
      studentName: row.name || "Student",
      phoneNumber: "—",
      generatedAt: Date.now(),
      attempts: [row.attempt],
      insights: insights[i],
      aiUsed: false,
    });
    const fileName = `${String(i + 1).padStart(2, "0")}-${safeFilePart(row.name)}-${safeFilePart(input.examCode || input.examTitle)}.pdf`;
    zip.file(fileName, doc.output("arraybuffer"));
  }

  // Let the browser paint between larger batches.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const blob = await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${safeFilePart(input.examTitle)}-report-cards.zip`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
