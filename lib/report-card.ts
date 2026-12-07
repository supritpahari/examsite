/* Student report card PDF — generated in the browser by the admin Users panel. */

import { jsPDF } from "jspdf";
import { DEJAVU_SANS_REGULAR_B64 } from "./fonts/dejavu-sans";
import { DEJAVU_SANS_BOLD_B64 } from "./fonts/dejavu-sans-bold";

export interface ReportAttempt {
  examTitle: string;
  examCode: string;
  submittedAt: number;
  score: number;
  total: number;
  correct: number;
  wrong: number;
  unattempted: number;
  weakChapters: string[];
}

export interface ReportCardInfo {
  studentName: string;
  phoneNumber: string;
  generatedAt: number;
  attempts: ReportAttempt[];
  /** AI-generated "concepts to strengthen" text (plain text). */
  insights: string;
  /** True when insights came from the teacher's Gemini settings. */
  aiUsed: boolean;
}

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 16;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM = PAGE_H - 18;

function pct(a: ReportAttempt): number {
  return a.total > 0 ? Math.round((a.score / a.total) * 100) : 0;
}

function formatDate(ms: number): string {
  if (!ms) return "—";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export async function buildReportCardPdf(info: ReportCardInfo): Promise<jsPDF> {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.addFileToVFS("DejaVuSans.ttf", DEJAVU_SANS_REGULAR_B64);
  doc.addFont("DejaVuSans.ttf", "DejaVuSans", "normal");
  doc.addFileToVFS("DejaVuSans-Bold.ttf", DEJAVU_SANS_BOLD_B64);
  doc.addFont("DejaVuSans-Bold.ttf", "DejaVuSans", "bold");
  doc.setFont("DejaVuSans", "normal");

  let y = MARGIN;

  const ensureSpace = (needed: number) => {
    if (y + needed > BOTTOM) {
      doc.addPage();
      y = MARGIN;
    }
  };

  const write = (
    text: string,
    opts: {
      size?: number;
      bold?: boolean;
      color?: [number, number, number];
      indent?: number;
      gap?: number;
    } = {}
  ) => {
    const size = opts.size ?? 10;
    const indent = opts.indent ?? 0;
    doc.setFont("DejaVuSans", opts.bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(...(opts.color ?? [20, 17, 13]));
    const lines = doc.splitTextToSize(text, CONTENT_W - indent) as string[];
    const lineH = size * 0.46;
    for (const line of lines) {
      ensureSpace(lineH);
      doc.text(line, MARGIN + indent, y);
      y += lineH;
    }
    y += opts.gap ?? 1.5;
    doc.setTextColor(20, 17, 13);
    doc.setFont("DejaVuSans", "normal");
  };

  const rule = (gap = 2) => {
    ensureSpace(gap + 2);
    doc.setDrawColor(210, 205, 192);
    doc.setLineWidth(0.3);
    doc.line(MARGIN, y, PAGE_W - MARGIN, y);
    y += gap;
  };

  // Header
  doc.setFont("DejaVuSans", "bold");
  doc.setFontSize(17);
  doc.setTextColor(20, 17, 13);
  doc.text("World of Physics", MARGIN, y);
  y += 7;
  doc.setFont("DejaVuSans", "normal");
  doc.setFontSize(9);
  doc.setTextColor(90, 84, 74);
  doc.text(`Student report card  ·  Generated ${formatDate(info.generatedAt)}`, MARGIN, y);
  y += 6;
  rule(3);

  // Student block
  write(info.studentName || "Student", { size: 15, bold: true, gap: 1 });
  write(`Mobile: ${info.phoneNumber || "—"}`, {
    size: 9.5,
    color: [90, 84, 74],
    gap: 1,
  });
  rule(3);

  // Summary
  const best = info.attempts.reduce(
    (m, a) => Math.max(m, pct(a)),
    0
  );
  const avg = info.attempts.length
    ? Math.round(
        (info.attempts.reduce((s, a) => s + pct(a), 0) / info.attempts.length) * 10
      ) / 10
    : 0;
  write("Overview", { size: 12, bold: true, gap: 2 });
  const summary = `Tests attempted: ${info.attempts.length}    Average: ${avg}%    Best: ${best}%`;
  write(summary, { size: 10, gap: 3 });
  rule(3);

  // Attempts table
  write("Tests (most recent first)", { size: 12, bold: true, gap: 2 });
  if (info.attempts.length === 0) {
    write("No attempts recorded yet.", { color: [90, 84, 74] });
  } else {
    for (const a of info.attempts) {
      ensureSpace(11);
      doc.setFont("DejaVuSans", "bold");
      doc.setFontSize(10);
      doc.setTextColor(20, 17, 13);
      doc.text(`${a.examTitle || a.examCode || "Exam"}`, MARGIN, y);
      const mark = `${a.score}/${a.total}  ·  ${pct(a)}%`;
      doc.setFont("DejaVuSans", "normal");
      doc.text(mark, PAGE_W - MARGIN - doc.getTextWidth(mark), y);
      y += 4.6;
      doc.setFontSize(8.5);
      doc.setTextColor(90, 84, 74);
      doc.text(
        `${formatDate(a.submittedAt)}  ·  ${a.correct} correct  ·  ${a.wrong} wrong  ·  ${a.unattempted} skipped  ·  ${a.examCode}`,
        MARGIN,
        y
      );
      y += 3;
      doc.setTextColor(20, 17, 13);
      y += 1;
    }
  }
  rule(3);

  // Insights
  write("Concepts to strengthen", { size: 12, bold: true, gap: 2 });
  const insights = info.insights.trim() || "Keep practising the chapters you found difficult.";
  write(insights, { size: 10, gap: 2 });
  if (info.aiUsed) {
    write("Prepared with AI from this student's answer history.", {
      size: 8,
      color: [120, 112, 98],
    });
  }

  // Footer on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("DejaVuSans", "normal");
    doc.setFontSize(8);
    doc.setTextColor(140, 132, 115);
    doc.text("World of Physics · Practice report", MARGIN, PAGE_H - 9);
    const label = `Page ${p} of ${totalPages}`;
    doc.text(label, PAGE_W - MARGIN - doc.getTextWidth(label), PAGE_H - 9);
  }

  return doc;
}

function reportFileName(info: ReportCardInfo): string {
  const safeName = (info.studentName || "student")
    .trim()
    .replace(/[^\p{L}\p{N} ]+/gu, "")
    .replace(/\s+/g, "-")
    .slice(0, 40);
  return `${safeName || "student"}-report-card.pdf`;
}

export async function downloadReportCardPdf(info: ReportCardInfo): Promise<void> {
  const doc = await buildReportCardPdf(info);
  doc.save(reportFileName(info));
}

/** Use the device share sheet when it supports PDF files, else download. */
export async function shareReportCardPdf(info: ReportCardInfo): Promise<void> {
  const doc = await buildReportCardPdf(info);
  const fileName = reportFileName(info);
  if (typeof navigator !== "undefined" && typeof File !== "undefined") {
    const file = new File([doc.output("blob")], fileName, {
      type: "application/pdf",
    });
    const nav = navigator as Navigator & {
      canShare?: (data: { files: File[] }) => boolean;
    };
    if (typeof nav.share === "function" && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({
          files: [file],
          title: `${info.studentName || "Student"} · report card`,
          text: "World of Physics student report card",
        } as ShareData & { files: File[] });
        return;
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        // Sharing unsupported or failed — fall back to a plain download.
      }
    }
  }
  doc.save(fileName);
}
