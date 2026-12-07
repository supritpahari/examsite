/* Visitor activity log PDF — mirrors the site's report-card styling. */

import { jsPDF } from "jspdf";
import { DEJAVU_SANS_REGULAR_B64 } from "./fonts/dejavu-sans";
import { DEJAVU_SANS_BOLD_B64 } from "./fonts/dejavu-sans-bold";
import type { VisitorRecord } from "./stats";

type RGB = [number, number, number];
const PAPER: RGB = [247, 244, 236];
const PAPER_2: RGB = [239, 236, 227];
const INK: RGB = [31, 39, 51];
const MUTED: RGB = [130, 134, 140];
const RULE: RGB = [224, 220, 210];
const PANEL: RGB = [45, 52, 65];
const PEAR: RGB = [242, 214, 130];
const CYAN_DEEP: RGB = [37, 92, 150];
const PEAR_DEEP: RGB = [216, 168, 70];

const FONT = "DejaVuSans";
const W = 210;
const H = 297;
const M = 16;
const CW = W - M * 2;

function stamp(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function tracked(text: string): string {
  return text.toUpperCase().split("").join(" ");
}

function oneLine(doc: jsPDF, text: string, max: number): string {
  const lines = doc.splitTextToSize(text, max) as string[];
  return lines.length > 1 ? `${lines[0]}…` : text;
}

export async function downloadActivityPdf(visitor: VisitorRecord): Promise<void> {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.addFileToVFS("DejaVuSans.ttf", DEJAVU_SANS_REGULAR_B64);
  doc.addFont("DejaVuSans.ttf", FONT, "normal");
  doc.addFileToVFS("DejaVuSans-Bold.ttf", DEJAVU_SANS_BOLD_B64);
  doc.addFont("DejaVuSans-Bold.ttf", FONT, "bold");

  const paint = () => {
    doc.setFillColor(...PAPER);
    doc.rect(0, 0, W, H, "F");
    doc.setFillColor(...PEAR);
    doc.rect(0, 0, W, 2.4, "F");
  };

  paint();
  let y = M;

  // Header
  doc.setFillColor(...PANEL);
  doc.roundedRect(M, y, CW, 20, 3, 3, "F");
  doc.setFont(FONT, "bold");
  doc.setFontSize(15);
  doc.setTextColor(...PAPER);
  doc.text("World of Physics", M + 6, y + 8.5);
  doc.setFont(FONT, "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(...PEAR);
  doc.text(tracked("Visitor activity log"), M + 6, y + 14.5);
  const date = stamp(Date.now());
  doc.setFontSize(8);
  doc.setTextColor(...RULE);
  doc.text(date, W - M - 6 - doc.getTextWidth(date), y + 13);
  y += 25;

  // Visitor card
  doc.setFillColor(...PAPER_2);
  doc.setDrawColor(...RULE);
  doc.roundedRect(M, y, CW, 36, 3, 3, "FD");
  doc.setFont(FONT, "bold");
  doc.setFontSize(13);
  doc.setTextColor(...INK);
  doc.text(visitor.visitorId, M + 6, y + 9);
  doc.setFont(FONT, "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  doc.text(
    `${visitor.signedIn ? "Signed in" : "Guest"}   ·   ${visitor.authLabel || "no account"}`,
    M + 6,
    y + 15
  );
  doc.text(
    `First seen ${stamp(visitor.firstSeen)}   ·   Last seen ${stamp(visitor.lastSeen)}`,
    M + 6,
    y + 21
  );
  const setup = [visitor.device, visitor.browser, visitor.os, visitor.screen]
    .filter(Boolean)
    .join("   ·   ");
  if (setup) doc.text(oneLine(doc, setup, CW - 12), M + 6, y + 26);
  const place = [visitor.city, visitor.region, visitor.country].filter(Boolean).join(", ");
  if (place) doc.text(oneLine(doc, place, CW - 12), M + 6, y + 31);
  if (visitor.ip) {
    doc.text(
      oneLine(doc, `IP ${visitor.ip}${visitor.isp ? `   ·   ${visitor.isp}` : ""}`, CW - 12),
      M + 6,
      y + 35
    );
  }

  const status = visitor.signedOutAt
    ? "Signed out"
    : visitor.online
    ? "Online"
    : "Offline";
  doc.setFont(FONT, "bold");
  doc.setFontSize(8);
  const sw = doc.getTextWidth(status) + 8;
  doc.setFillColor(...(visitor.signedIn ? CYAN_DEEP : PEAR_DEEP));
  doc.roundedRect(W - M - 6 - sw, y + 6, sw, 6, 3, 3, "F");
  doc.setTextColor(...PAPER);
  doc.text(status, W - M - 6 - sw + 4, y + 10.2);
  doc.setTextColor(...INK);
  y += 42;

  // Activity list
  doc.setFont(FONT, "bold");
  doc.setFontSize(7.2);
  doc.setTextColor(...CYAN_DEEP);
  doc.text(tracked("Activity history · oldest first"), M, y);
  y += 3;
  doc.setDrawColor(...RULE);
  doc.line(M, y, W - M, y);
  y += 5;

  const events = visitor.history;
  if (events.length === 0) {
    doc.setFont(FONT, "normal");
    doc.setFontSize(9);
    doc.setTextColor(...MUTED);
    doc.text("No page activity recorded.", M + 2, y);
    y += 8;
  } else {
    events.forEach((event, i) => {
      const rowH = 12;
      if (y + rowH > H - 20) {
        doc.addPage();
        paint();
        y = M;
      }
      doc.setFillColor(...(i % 2 === 0 ? PAPER_2 : PAPER));
      doc.setDrawColor(...RULE);
      doc.roundedRect(M, y, CW, rowH, 2, 2, "FD");
      doc.setFont(FONT, "bold");
      doc.setFontSize(9);
      doc.setTextColor(...INK);
      let path = event.path || "/";
      while (doc.getTextWidth(path) > CW - 60 && path.length > 1) {
        path = path.slice(0, -1);
      }
      if (path !== (event.path || "/")) path = `${path}…`;
      doc.text(path, M + 4, y + 5);
      doc.setFont(FONT, "normal");
      doc.setFontSize(7);
      doc.setTextColor(...MUTED);
      doc.text(stamp(event.at), M + 4, y + 9.2);
      doc.setFont(FONT, "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(...CYAN_DEEP);
      const idx = String(i + 1).padStart(2, "0");
      doc.text(idx, W - M - 5 - doc.getTextWidth(idx), y + 7);
      y += rowH + 1.5;
    });
  }

  // Footer
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...RULE);
    doc.line(M, H - 15, W - M, H - 15);
    doc.setFont(FONT, "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text("World of Physics · Visitor activity", M, H - 10);
    const label = `Page ${p} of ${pages}`;
    doc.text(label, W - M - doc.getTextWidth(label), H - 10);
  }

  doc.save(`visitor-activity-${visitor.visitorId}.pdf`);
}
