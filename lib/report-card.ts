/* Student report card PDF — styled to match the site's Hum design system. */

import { jsPDF } from "jspdf";
import { DEJAVU_SANS_REGULAR_B64 } from "./fonts/dejavu-sans";
import { DEJAVU_SANS_BOLD_B64 } from "./fonts/dejavu-sans-bold";
import { fetchImageData } from "./exam-pdf";
import type { ReportQuestion } from "./report-questions";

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
  questions: ReportQuestion[];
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

type RGB = [number, number, number];

/* Hum palette — cream paper, slate ink, pear / cyan accents, mint success. */
const PAPER: RGB = [247, 244, 236];
const PAPER_2: RGB = [239, 236, 227];
const INK: RGB = [31, 39, 51];
const INK_2: RGB = [85, 92, 104];
const MUTED: RGB = [130, 134, 140];
const RULE: RGB = [224, 220, 210];
const PANEL: RGB = [45, 52, 65];
const PEAR: RGB = [242, 214, 130];
const PEAR_DEEP: RGB = [216, 168, 70];
const CYAN_DEEP: RGB = [37, 92, 150];
const MINT: RGB = [38, 120, 82];
const TINT_CYAN: RGB = [233, 242, 249];
const DANGER: RGB = [190, 62, 48];

const FONT = "DejaVuSans";
const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 16;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM = PAGE_H - 20;

function pct(a: ReportAttempt): number {
  return a.total > 0 ? Math.round((a.score / a.total) * 100) : 0;
}

function scoreColor(value: number): RGB {
  return value >= 75 ? MINT : value >= 40 ? PEAR_DEEP : DANGER;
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

/** Uppercase mono-style labels with visual tracking. */
function tracked(text: string): string {
  return text.toUpperCase().split("").join(" ");
}

function fit(doc: jsPDF, text: string, maxWidth: number, size: number): string {
  doc.setFontSize(size);
  if (doc.getTextWidth(text) <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && doc.getTextWidth(`${out}…`) > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function paintPage(doc: jsPDF, page: number): void {
  doc.setPage(page);
  doc.setFillColor(...PAPER);
  doc.rect(0, 0, PAGE_W, PAGE_H, "F");
  doc.setFillColor(...PEAR);
  doc.rect(0, 0, PAGE_W, 2.4, "F");
}

export async function buildReportCardPdf(info: ReportCardInfo): Promise<jsPDF> {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.addFileToVFS("DejaVuSans.ttf", DEJAVU_SANS_REGULAR_B64);
  doc.addFont("DejaVuSans.ttf", FONT, "normal");
  doc.addFileToVFS("DejaVuSans-Bold.ttf", DEJAVU_SANS_BOLD_B64);
  doc.addFont("DejaVuSans-Bold.ttf", FONT, "bold");
  doc.setFont(FONT, "normal");

  paintPage(doc, 1);
  let y = MARGIN;

  const newPage = () => {
    doc.addPage();
    paintPage(doc, doc.getNumberOfPages());
    y = MARGIN;
  };
  const ensureSpace = (needed: number) => {
    if (y + needed > BOTTOM) newPage();
  };

  const label = (text: string, color: RGB = CYAN_DEEP) => {
    ensureSpace(8);
    doc.setFont(FONT, "bold");
    doc.setFontSize(7.2);
    doc.setTextColor(...color);
    doc.text(tracked(text), MARGIN, y);
    y += 2.8;
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.35);
    doc.line(MARGIN, y, PAGE_W - MARGIN, y);
    y += 4.5;
  };

  const paragraph = (
    text: string,
    opts: { size?: number; bold?: boolean; color?: RGB; indent?: number; gap?: number } = {}
  ) => {
    const size = opts.size ?? 9.5;
    const indent = opts.indent ?? 0;
    doc.setFont(FONT, opts.bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(...(opts.color ?? INK_2));
    const lines = doc.splitTextToSize(text, CONTENT_W - indent) as string[];
    const lineH = size * 0.46;
    for (const line of lines) {
      ensureSpace(lineH);
      doc.text(line, MARGIN + indent, y);
      y += lineH;
    }
    y += opts.gap ?? 2;
    doc.setTextColor(...INK);
    doc.setFont(FONT, "normal");
  };

  // ---- Header band ----
  doc.setFillColor(...PANEL);
  doc.roundedRect(MARGIN, y, CONTENT_W, 20, 3, 3, "F");
  doc.setFont(FONT, "bold");
  doc.setFontSize(15);
  doc.setTextColor(...PAPER);
  doc.text("World of Physics", MARGIN + 6, y + 8.5);
  doc.setFont(FONT, "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(...PEAR);
  doc.text(tracked("Student report card"), MARGIN + 6, y + 14.5);
  const dateText = formatDate(info.generatedAt);
  doc.setFontSize(8);
  doc.setTextColor(...RULE);
  doc.text(dateText, PAGE_W - MARGIN - 6 - doc.getTextWidth(dateText), y + 13);
  y += 25;

  // ---- Student hero card ----
  const best = info.attempts.reduce((m, a) => Math.max(m, pct(a)), 0);
  const avg = info.attempts.length
    ? Math.round(
        (info.attempts.reduce((s, a) => s + pct(a), 0) / info.attempts.length) * 10
      ) / 10
    : 0;
  const stats: { value: string; name: string; color: RGB }[] = [
    { value: String(info.attempts.length), name: "Tests", color: INK },
    { value: `${avg}%`, name: "Average", color: CYAN_DEEP },
    { value: `${best}%`, name: "Best", color: MINT },
    {
      value: String(info.attempts.reduce((s, a) => s + a.score, 0)),
      name: "Marks",
      color: PEAR_DEEP,
    },
  ];

  doc.setFillColor(...PAPER_2);
  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.4);
  doc.roundedRect(MARGIN, y, CONTENT_W, 32, 3, 3, "FD");

  doc.setFont(FONT, "bold");
  doc.setFontSize(17);
  doc.setTextColor(...INK);
  doc.text(fit(doc, info.studentName || "Student", CONTENT_W - 14, 17), MARGIN + 6, y + 10);
  doc.setFont(FONT, "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  doc.text(`MOBILE   ${info.phoneNumber || "—"}`, MARGIN + 6, y + 16);

  const gap = 2.5;
  const statW = (CONTENT_W - 12 - gap * 3) / 4;
  stats.forEach((s, i) => {
    const x = MARGIN + 6 + i * (statW + gap);
    const sy = y + 20;
    doc.setFillColor(...PAPER);
    doc.setDrawColor(...RULE);
    doc.roundedRect(x, sy, statW, 9, 2, 2, "FD");
    doc.setFont(FONT, "bold");
    doc.setFontSize(11);
    doc.setTextColor(...s.color);
    doc.text(s.value, x + statW / 2 - doc.getTextWidth(s.value) / 2, sy + 5.8);
    doc.setFont(FONT, "normal");
    doc.setFontSize(5.6);
    doc.setTextColor(...MUTED);
    const lab = tracked(s.name);
    doc.text(lab, x + statW / 2 - doc.getTextWidth(lab) / 2, sy + 7.9);
  });
  y += 38;

  // ---- Attempts ----
  label(info.attempts.length > 1 ? "Tests · most recent first" : "Test result");
  if (info.attempts.length === 0) {
    paragraph("No attempts recorded for this test yet.", { color: MUTED });
  } else {
    for (const a of info.attempts) {
      const p = pct(a);
      const bar = scoreColor(p);
      const rowH = 16;
      ensureSpace(rowH + 2);

      doc.setFillColor(...PAPER_2);
      doc.setDrawColor(...RULE);
      doc.setLineWidth(0.3);
      doc.roundedRect(MARGIN, y, CONTENT_W, rowH, 2, 2, "FD");
      doc.setFillColor(...bar);
      doc.roundedRect(MARGIN, y, 1.8, rowH, 0.9, 0.9, "F");

      doc.setFont(FONT, "bold");
      doc.setFontSize(10.2);
      doc.setTextColor(...INK);
      doc.text(
        fit(doc, a.examTitle || a.examCode || "Exam", CONTENT_W - 52, 10.2),
        MARGIN + 5,
        y + 6.2
      );
      doc.setFont(FONT, "normal");
      doc.setFontSize(7.2);
      doc.setTextColor(...MUTED);
      doc.text(
        fit(
          doc,
          `${formatDate(a.submittedAt)}  ·  ${a.examCode}  ·  ${a.correct} correct  ·  ${a.wrong} wrong  ·  ${a.unattempted} skipped`,
          CONTENT_W - 52,
          7.2
        ),
        MARGIN + 5,
        y + 11.6
      );

      const ptext = `${p}%`;
      doc.setFont(FONT, "bold");
      doc.setFontSize(8.5);
      const pillW = doc.getTextWidth(ptext) + 8;
      const pillX = PAGE_W - MARGIN - 4 - pillW;
      doc.setFillColor(...bar);
      doc.roundedRect(pillX, y + 4.5, pillW, 7, 3.5, 3.5, "F");
      doc.setTextColor(...(p >= 40 ? INK : PAPER));
      doc.text(ptext, pillX + 4, y + 9.4);

      doc.setFont(FONT, "bold");
      doc.setFontSize(11.5);
      doc.setTextColor(...INK);
      const mark = `${a.score}/${a.total}`;
      doc.text(mark, pillX - 4 - doc.getTextWidth(mark), y + 9.4);

      doc.setTextColor(...INK);
      y += rowH + 2;
    }
  }
  y += 3;

  // ---- Questions & answers ----
  const allQuestions = info.attempts.flatMap((a) => a.questions);
  if (allQuestions.length > 0) {
    label("Questions & answers");
    for (const q of allQuestions) {
      ensureSpace(22);
      const statusColor =
        q.status === "correct" ? MINT : q.status === "wrong" ? DANGER : MUTED;
      const statusText =
        q.status === "correct"
          ? "CORRECT"
          : q.status === "wrong"
          ? "WRONG"
          : q.status === "skipped"
          ? "SKIPPED"
          : "NOT COUNTED";

      doc.setFont(FONT, "bold");
      doc.setFontSize(7);
      const badgeW = doc.getTextWidth(statusText) + 6;
      doc.setFillColor(...statusColor);
      doc.roundedRect(
        PAGE_W - MARGIN - 4 - badgeW,
        y - 0.5,
        badgeW,
        5,
        2.5,
        2.5,
        "F"
      );
      doc.setTextColor(...PAPER);
      doc.text(statusText, PAGE_W - MARGIN - 4 - badgeW + 3, y + 3);
      doc.setTextColor(...INK);

      doc.setFont(FONT, "bold");
      doc.setFontSize(9.5);
      const marks = q.marks > 0 ? `+${q.marks}` : String(q.marks);
      const head = `Q${q.number}. ${q.chapter ? `${q.chapter} · ` : ""}${marks} marks`;
      doc.text(fit(doc, head, CONTENT_W - badgeW - 10, 9.5), MARGIN + 2, y + 3);
      y += 7;

      paragraph(q.prompt, { indent: 4, size: 9.2, color: INK, gap: 1 });

      for (const url of q.imageUrls) {
        const img = await fetchImageData(url);
        if (!img) continue;
        const iw = Math.min(CONTENT_W - 10, 105);
        const ih = iw / (img.ratio || 1.6);
        ensureSpace(ih + 2);
        try {
          doc.addImage(img.dataUrl, "AUTO", MARGIN + 4, y, iw, ih);
          y += ih + 2;
        } catch {
          /* unreadable image — skip it */
        }
      }

      for (const opt of q.options) {
        const meta = opt.correct
          ? "  ✓ correct"
          : opt.chosen
          ? "  ← your answer"
          : "";
        ensureSpace(5);
        doc.setFont(FONT, opt.correct || opt.chosen ? "bold" : "normal");
        doc.setFontSize(8.6);
        doc.setTextColor(...(opt.correct ? MINT : opt.chosen ? DANGER : INK_2));
        doc.text(
          fit(doc, `${opt.key}. ${opt.text}${meta}`, CONTENT_W - 8, 8.6),
          MARGIN + 4,
          y
        );
        y += 4.6;
        if (opt.imageUrl) {
          const img = await fetchImageData(opt.imageUrl);
          if (img) {
            const iw = Math.min(CONTENT_W - 12, 60);
            const ih = iw / (img.ratio || 1.6);
            ensureSpace(ih + 1);
            try {
              doc.addImage(img.dataUrl, "AUTO", MARGIN + 6, y, iw, ih);
              y += ih + 1;
            } catch {
              /* unreadable image — skip it */
            }
          }
        }
      }

      paragraph(`Correct answer: ${q.correctKey}   ·   You marked: ${q.chosenKey}`, {
        indent: 4,
        size: 8.2,
        color: MUTED,
        gap: 4,
      });
      y += 1;
    }
  }

  // ---- Concepts card ----
  ensureSpace(18);
  const insights = info.insights.trim() || "Keep practising the chapters you found difficult.";
  doc.setFont(FONT, "normal");
  doc.setFontSize(9.5);
  const lines = doc.splitTextToSize(insights, CONTENT_W - 14) as string[];
  const chapterCounts = new Map<string, number>();
  for (const a of info.attempts) {
    for (const c of a.weakChapters) {
      if (c) chapterCounts.set(c, (chapterCounts.get(c) ?? 0) + 1);
    }
  }
  const chips = [...chapterCounts.entries()]
    .sort((x, z) => z[1] - x[1])
    .slice(0, 5);
  const chipH = chips.length ? 7 : 0;
  const boxH = 12 + chipH + lines.length * 4.6 + (info.aiUsed ? 5 : 0);
  ensureSpace(boxH + 4);

  doc.setFillColor(...TINT_CYAN);
  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.4);
  doc.roundedRect(MARGIN, y, CONTENT_W, boxH, 3, 3, "FD");

  doc.setFont(FONT, "bold");
  doc.setFontSize(7.2);
  doc.setTextColor(...CYAN_DEEP);
  doc.text(tracked("Concepts to strengthen"), MARGIN + 6, y + 6.5);

  let cy = y + 11;
  if (chips.length) {
    let cx = MARGIN + 6;
    doc.setFontSize(7);
    for (const [chapter, count] of chips) {
      const text = `${fit(doc, chapter, 40, 7)}  ${count}`;
      const w = doc.getTextWidth(text) + 6;
      if (cx + w > PAGE_W - MARGIN - 6) {
        cx = MARGIN + 6;
        cy += 4.5;
      }
      doc.setFillColor(...PAPER);
      doc.setDrawColor(...RULE);
      doc.roundedRect(cx, cy - 3.4, w, 5.2, 2.6, 2.6, "FD");
      doc.setFont(FONT, "normal");
      doc.setTextColor(...INK_2);
      doc.text(text, cx + 3, cy + 0.4);
      cx += w + 2;
    }
    cy += 6.5;
  }

  doc.setFont(FONT, "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...INK_2);
  for (const line of lines) {
    doc.text(line, MARGIN + 6, cy);
    cy += 4.6;
  }
  if (info.aiUsed) {
    doc.setFontSize(7);
    doc.setTextColor(...MUTED);
    doc.text("Prepared with AI from this student's answer history.", MARGIN + 6, cy + 1);
  }
  doc.setTextColor(...INK);
  y += boxH + 6;

  // ---- Footer on every page ----
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.3);
    doc.line(MARGIN, PAGE_H - 15, PAGE_W - MARGIN, PAGE_H - 15);
    doc.setFont(FONT, "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text("World of Physics · Practice report", MARGIN, PAGE_H - 10);
    const pageLabel = `Page ${p} of ${totalPages}`;
    doc.text(
      pageLabel,
      PAGE_W - MARGIN - doc.getTextWidth(pageLabel),
      PAGE_H - 10
    );
  }
  doc.setPage(totalPages);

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
