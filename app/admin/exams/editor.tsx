/* Hallmark · genre: playful · theme: Hum · design-system: design.md · designed-as-app */
"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { Question } from "@/lib/questions";
import { addExam, setExamQuestions, type Exam, type ExamStatus } from "@/lib/exams";
import { MathPreview, Stepper } from "../shared";
import { copyText } from "@/lib/clipboard";
import { todayIsoLocal } from "@/lib/exams";
import QuestionImage from "@/app/_components/QuestionImage";

const STEPS = [
  { label: "Details", desc: "Give your exam a name, duration and status." },
  { label: "Questions", desc: "Pick questions by chapter." },
  { label: "Review", desc: "Choose the compulsory questions, adjust marks, then create your exam." },
  { label: "Created", desc: "Your exam is saved — share the code or link with students." },
];

const STATUS_META: Record<ExamStatus, { label: string }> = {
  completed: { label: "Completed" },
  scheduled: { label: "Scheduled" },
  draft: { label: "Live" },
  stopped: { label: "Stopped" },
};

export default function ExamCreator({
  questions = [],
  backHref = "/admin",
}: {
  questions?: Question[];
  backHref?: string;
}) {
  const router = useRouter();

  const [step, setStep] = useState(0);
  const [title, setTitle] = useState("");
  const [duration, setDuration] = useState("60");
  const [price, setPrice] = useState("");
  const [status, setStatus] = useState<ExamStatus>("draft");
  const [takenOn, setTakenOn] = useState("");
  const [completesAt, setCompletesAt] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [marksMap, setMarksMap] = useState<Record<string, number>>({});
  const [negativeMap, setNegativeMap] = useState<Record<string, number>>({});
  const [requiredCount, setRequiredCount] = useState("");
  const [requiredIds, setRequiredIds] = useState<Set<string>>(new Set());
  const [activeChapter, setActiveChapter] = useState<string | null>(null);
  const [dialogSelected, setDialogSelected] = useState<Set<string>>(new Set());
  const [dialogSearch, setDialogSearch] = useState("");
  const [viewQuestion, setViewQuestion] = useState<Question | null>(null);
  const [created, setCreated] = useState<Exam | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<"code" | "link" | null>(null);

  const today = new Date().toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
  const resolvedDate = status === "draft" ? "—" : takenOn || todayIsoLocal();
  const resolvedCompletesAt = completesAt ? completesAt : "—";

  const chapters = useMemo(
    () =>
      Array.from(
        new Set(questions.map((q) => q.chapter?.trim() || "Uncategorized").filter(Boolean))
      ).sort(),
    [questions]
  );

  const chapterQuestionIds = (chapter: string) =>
    questions
      .filter((q) => (q.chapter?.trim() || "Uncategorized") === chapter)
      .map((q) => q.id);

  const finalIds = useMemo(
    () => questions.filter((q) => selectedIds.has(q.id)).map((q) => q.id),
    [questions, selectedIds]
  );

  const groupedByChapter = useMemo(() => {
    const map: Record<string, Question[]> = {};
    for (const id of finalIds) {
      const q = questions.find((x) => x.id === id);
      if (!q) continue;
      const ch = q.chapter?.trim() || "Uncategorized";
      (map[ch] ||= []).push(q);
    }
    return map;
  }, [finalIds, questions]);

  /** How many attempted questions count for scoring; 0 means every question. */
  const effectiveRequired = Math.max(
    0,
    Math.min(finalIds.length, Math.floor(Number(requiredCount) || 0))
  );

  const generateCode = (): string => {
    const word = (title.trim().split(/\s+/)[0] || "EXAM")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 12);
    const subj = "MIX";
    const seq = String((Date.now() % 100)).padStart(2, "0");
    return `${word}_${subj}_${seq}`;
  };

  const create = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const exam = await addExam({
        title: title.trim(),
        subject: "Mixed",
        code: generateCode(),
        takenOn: resolvedDate,
        completesAt: resolvedCompletesAt,
        price: Number(price) || 0,
        status,
        attempts: 0,
        avgScore: 0,
        duration: `${duration || "0"} min`,
        requiredQuestions: effectiveRequired,
        requiredQuestionIds: Array.from(requiredIds),
      });
      if (finalIds.length) {
        await setExamQuestions(exam.id, finalIds, marksMap, negativeMap);
      }
      setCreated(exam);
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create the exam. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const dialogQuestions = activeChapter
    ? questions.filter((q) => (q.chapter?.trim() || "Uncategorized") === activeChapter)
    : [];
  const filteredDialogQuestions = dialogQuestions.filter((q) =>
    q.prompt.toLowerCase().includes(dialogSearch.trim().toLowerCase())
  );

  useEffect(() => {
    if (!activeChapter && !viewQuestion) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActiveChapter(null);
        setViewQuestion(null);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [activeChapter, viewQuestion]);

  const selectedCountInChapter = (c: string) =>
    chapterQuestionIds(c).filter((id) => selectedIds.has(id)).length;

  const openChapter = (c: string) => {
    setActiveChapter(c);
    setDialogSelected(new Set(chapterQuestionIds(c).filter((id) => selectedIds.has(id))));
    setDialogSearch("");
  };

  const closeDialog = () => setActiveChapter(null);

  const toggleDialogQuestion = (id: string) =>
    setDialogSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const commitDialog = () => {
    if (!activeChapter) return;
    const ids = chapterQuestionIds(activeChapter);
    const nextSelected = new Set(selectedIds);
    for (const id of ids) {
      if (dialogSelected.has(id)) nextSelected.add(id);
      else nextSelected.delete(id);
    }
    setSelectedIds(nextSelected);
    setRequiredIds((prev) =>
      new Set(Array.from(prev).filter((id) => nextSelected.has(id)).slice(0, effectiveRequired))
    );
    setMarksMap((prev) => {
      const next = { ...prev };
      for (const id of ids) {
        if (dialogSelected.has(id)) {
          if (next[id] == null) next[id] = 4;
        } else delete next[id];
      }
      return next;
    });
    setNegativeMap((prev) => {
      const next = { ...prev };
      for (const id of ids) {
        if (dialogSelected.has(id)) {
          if (next[id] == null) next[id] = 0;
        } else delete next[id];
      }
      return next;
    });
    setActiveChapter(null);
  };

  const removeQuestion = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setRequiredIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setMarksMap((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setNegativeMap((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setRequiredCount((prev) => {
      const max = Math.max(0, finalIds.length - 1);
      return Math.floor(Number(prev) || 0) > max ? String(max || "") : prev;
    });
  };

  const toggleRequired = (id: string) =>
    setRequiredIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < effectiveRequired) next.add(id);
      return next;
    });

  const clearSelection = () => {
    setSelectedIds(new Set());
    setRequiredIds(new Set());
    setMarksMap({});
    setNegativeMap({});
    setRequiredCount("");
  };

  const copy = async (value: string, which: "code" | "link") => {
    const ok = await copyText(value);
    if (ok) {
      setCopied(which);
      setTimeout(() => setCopied(null), 1800);
    }
  };

  const examLink =
    typeof window !== "undefined"
      ? `${window.location.origin}/exam?id=${encodeURIComponent(created?.code ?? "")}`
      : `/exam?id=${encodeURIComponent(created?.code ?? "")}`;

  const canNext = step === 0 ? Boolean(title.trim()) : true;
  const goNext = () => setStep((s) => Math.min(s + 1, STEPS.length - 1));

  return (
    <div className="ec-root">
      <style>{`
        .ec-root {
          min-height: 100vh; background: var(--color-paper); color: var(--color-ink);
          font-family: var(--font-body);
          display: flex; flex-direction: column;
        }

        .ec-header {
          display: flex; align-items: center; justify-content: space-between; gap: 1rem;
          padding: 0.9rem var(--page-gutter); border-bottom: 1px solid var(--color-rule); flex-wrap: wrap;
          max-width: var(--page-max); margin-inline: auto; width: 100%;
        }
        .ec-header-title { font-family: var(--font-display); font-weight: 600; font-size: 1.5rem; letter-spacing: -0.03em; margin: 0; color: var(--color-ink); }
        .ec-header-sub { font-size: 0.66rem; color: var(--color-muted); margin-top: 0.25rem; font-family: var(--font-mono); font-weight: 500; letter-spacing: 0.14em; text-transform: uppercase; }
        /* ---- Vertical checkpoint rail ---- */
        .ec-rail {
          align-self: start; position: sticky; top: 1.5rem;
          border: 1px solid var(--color-rule); border-radius: var(--radius-card);
          background: var(--color-paper-2); box-shadow: var(--shadow-card);
          padding: 1.25rem 1.1rem;
        }
        .ec-rail-kicker {
          font-family: var(--font-mono); font-size: 0.58rem; font-weight: 600; color: var(--color-muted);
          text-transform: uppercase; letter-spacing: 0.18em; margin: 0 0 1.1rem;
        }
        .ec-rail-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
        .ec-rail-step { position: relative; }
        .ec-rail-step:not(:last-child)::after {
          content: ""; position: absolute; left: 15px; top: 34px; bottom: -2px;
          width: 2px; background: var(--color-rule); border-radius: 999px;
        }
        .ec-rail-step.done:not(:last-child)::after { background: var(--color-accent); }
        .ec-rail-btn {
          display: flex; align-items: flex-start; gap: 0.75rem; width: 100%; text-align: left;
          background: transparent; border: 0; padding: 0 0 1.1rem; font-family: var(--font-body);
        }
        .ec-rail-step:last-child .ec-rail-btn { padding-bottom: 0; }
        .ec-rail-btn:disabled { cursor: default; }
        .ec-rail-btn:not(:disabled) { cursor: pointer; }
        .ec-rail-dot {
          position: relative; z-index: 1; flex: 0 0 30px; width: 30px; height: 30px;
          border: 1.5px solid var(--color-rule-2); border-radius: 999px;
          display: grid; place-items: center; font-family: var(--font-mono);
          font-size: 0.7rem; font-weight: 600; color: var(--color-muted); background: var(--color-paper);
          transition: all var(--dur-short) var(--ease-out);
        }
        .ec-rail-step.active .ec-rail-dot { border-color: var(--color-accent-2); background: var(--color-tint-cyan); color: var(--color-accent-2-deep); box-shadow: 0 0 0 3px oklch(66% 0.18 235 / 0.18); }
        .ec-rail-step.done .ec-rail-dot { background: var(--color-accent); color: var(--color-on-accent); border-color: var(--color-accent); }
        .ec-rail-text { display: flex; flex-direction: column; gap: 0.15rem; padding-top: 0.2rem; min-width: 0; }
        .ec-rail-label { font-family: var(--font-body); font-size: 0.78rem; font-weight: 600; color: var(--color-muted); }
        .ec-rail-step.active .ec-rail-label { color: var(--color-accent-2-deep); }
        .ec-rail-step.done .ec-rail-label { color: var(--color-ink); }
        .ec-rail-desc { font-family: var(--font-body); font-size: 0.63rem; line-height: 1.45; color: var(--color-muted); }

        /* ---- Body / panel ---- */
        .ec-body {
          flex: 1; width: 100%; max-width: var(--page-max); margin-inline: auto;
          padding: 1.5rem var(--page-gutter) 2.5rem;
          display: grid; grid-template-columns: minmax(0, 1fr) 19rem; gap: 1.5rem; align-items: start;
        }
        .ec-panel {
          min-width: 0; background: var(--color-paper);
          border: 1px solid var(--color-rule); border-radius: var(--radius-card); box-shadow: var(--shadow-lift);
          padding: 1.5rem 1.75rem 1.35rem;
        }
        .ec-panel-head {
          display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem;
          margin-bottom: 1.25rem; border-bottom: 1px solid var(--color-rule); padding-bottom: 1rem;
        }
        .ec-panel-title { font-family: var(--font-display); font-weight: 600; font-size: 1.5rem; letter-spacing: -0.03em; margin: 0 0 0.3rem; color: var(--color-ink); }
        .ec-panel-desc { font-size: 0.88rem; line-height: 1.6; color: var(--color-ink-2); margin: 0; }

        /* ---- Fields ---- */
        .ec-field { margin-bottom: 1rem; }
        .ec-field label {
          display: block; font-family: var(--font-mono); font-size: 0.58rem; font-weight: 500;
          text-transform: uppercase; letter-spacing: 0.18em; color: var(--color-muted); margin-bottom: 0.4rem;
        }
        .ec-field input {
          width: 100%; background: var(--color-paper-2); border: 1.5px solid transparent; border-radius: var(--radius-input);
          padding: 0.7rem 0.85rem; font-family: var(--font-mono); font-size: 0.9rem; color: var(--color-ink); outline: none;
          transition: border-color var(--dur-micro), background var(--dur-micro);
        }
        .ec-field input:focus { border-color: var(--color-accent-2); background: var(--color-paper); }
        .ec-row { display: flex; gap: 1rem; }
        .ec-row > * { flex: 1; }
        .ec-hint { font-size: 0.66rem; color: var(--color-muted); margin-top: 0.35rem; font-family: var(--font-mono); }

        .ec-seg { display: flex; background: var(--color-paper-2); overflow: hidden; border-radius: var(--radius-input); padding: 0.2rem; gap: 0.2rem; }
        .ec-seg-btn {
          flex: 1; background: transparent; border: 0; border-radius: var(--radius-sm);
          padding: 0.55rem 0.5rem; font-family: var(--font-body); font-size: 0.75rem; font-weight: 600;
          color: var(--color-muted); cursor: pointer;
          transition: background var(--dur-micro), color var(--dur-micro), box-shadow var(--dur-micro);
        }
        .ec-seg-btn:hover { color: var(--color-ink); }
        .ec-seg-btn.active { background: var(--color-paper); color: var(--color-ink); box-shadow: var(--shadow-card); }

        .ec-badge {
          display: inline-block; font-family: var(--font-body); font-size: 0.62rem; font-weight: 600;
          letter-spacing: 0.06em; padding: 0.2rem 0.55rem; border-radius: var(--radius-pill); border: 0;
        }
        .ec-badge.green { background: var(--color-tint-mint); color: var(--color-mint-deep); }
        .ec-badge.blue { background: var(--color-tint-cyan); color: var(--color-accent-2-deep); }
        .ec-badge.gray { background: var(--color-paper-2); color: var(--color-muted); }

        /* ---- Question picking ---- */
        .ec-clear {
          background: transparent; border: 1px solid var(--color-rule-2); color: var(--color-muted);
          border-radius: var(--radius-pill); font-family: var(--font-body); font-size: 0.68rem; font-weight: 600;
          padding: 0.35rem 0.7rem; cursor: pointer;
        }
        .ec-clear:hover { color: var(--color-ink); border-color: var(--color-ink); }

        .ec-chapter-list { display: flex; flex-direction: column; gap: 0.45rem; }
        .ec-chapter-item {
          display: flex; align-items: center; gap: 0.75rem; width: 100%; text-align: left;
          background: var(--color-paper); border: 1.5px solid var(--color-rule); border-radius: var(--radius-input); padding: 0.75rem 0.9rem;
          cursor: pointer; transition: border-color var(--dur-micro), background var(--dur-micro); font-family: var(--font-body);
          color: var(--color-ink-2); font-size: 0.88rem;
        }
        .ec-chapter-item:hover { border-color: var(--color-accent-2); }
        .ec-chapter-name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
        .ec-chapter-count {
          font-family: var(--font-mono); font-size: 0.66rem; color: var(--color-muted);
          border: 1px solid var(--color-rule); border-radius: var(--radius-pill); padding: 0.15rem 0.5rem;
        }
        .ec-chapter-pill {
          flex: 0 0 auto; font-family: var(--font-body); font-size: 0.62rem; font-weight: 600;
          color: var(--color-mint-deep); background: var(--color-tint-mint);
          border-radius: var(--radius-pill); padding: 0.22rem 0.6rem; white-space: nowrap;
        }
        .ec-empty { color: var(--color-muted); font-size: 0.85rem; padding: 0.75rem 0; }

        /* ---- Question picker dialog ---- */
        .ec-dialog-overlay {
          position: fixed; inset: 0; z-index: var(--z-modal); display: grid; place-items: center;
          background: oklch(20% 0.012 250 / 0.42); backdrop-filter: blur(3px); padding: 1.25rem;
        }
        .ec-dialog {
          width: min(34rem, 100%); max-height: min(80vh, 44rem); display: flex; flex-direction: column;
          background: var(--color-paper); border: 1px solid var(--color-rule);
          border-radius: var(--radius-card); box-shadow: var(--shadow-lift); overflow: hidden;
        }
        .ec-dialog-head {
          display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem;
          padding: 1.25rem 1.35rem 1rem; border-bottom: 1px solid var(--color-rule);
        }
        .ec-dialog-title {
          font-family: var(--font-display); font-weight: 600; font-size: 1.25rem; letter-spacing: -0.03em;
          margin: 0 0 0.2rem; color: var(--color-ink);
        }
        .ec-dialog-sub { font-size: 0.72rem; color: var(--color-muted); margin: 0; }
        .ec-dialog-close {
          flex: 0 0 auto; width: 28px; height: 28px; border: 0; border-radius: var(--radius-pill);
          background: var(--color-paper-2); color: var(--color-ink-2); cursor: pointer;
          display: grid; place-items: center; font-size: 1rem; line-height: 1;
        }
        .ec-dialog-close:hover { background: var(--color-paper-3); color: var(--color-ink); }
        .ec-dialog-search { padding: 1rem 1.35rem 0.5rem; margin: 0; }
        .ec-dialog-list {
          flex: 1; overflow-y: auto; padding: 0.35rem 1.35rem 1rem;
          display: flex; flex-direction: column; gap: 0.45rem;
        }
        .ec-dialog-q {
          display: flex; align-items: center; gap: 0.75rem; width: 100%; text-align: left;
          background: var(--color-paper); border: 1.5px solid var(--color-rule);
          border-radius: var(--radius-input); padding: 0.7rem 0.85rem; cursor: pointer;
          font-family: var(--font-body); color: var(--color-ink);
        }
        .ec-dialog-q:hover { border-color: var(--color-accent-2); }
        .ec-dialog-q.on { border-color: var(--color-mint); background: var(--color-tint-mint); }
        .ec-dialog-qtext { flex: 1; min-width: 0; font-size: 0.86rem; line-height: 1.5; overflow-wrap: anywhere; }
        .ec-dialog-check {
          flex: 0 0 auto; width: 22px; height: 22px; border-radius: 999px;
          background: var(--color-mint-deep); color: var(--color-on-accent-3);
          display: grid; place-items: center;
        }
        .ec-dialog-foot {
          display: flex; justify-content: flex-end; gap: 0.5rem;
          padding: 0.9rem 1.35rem; border-top: 1px solid var(--color-rule); background: var(--color-paper-2);
        }

        /* ---- Read-only question view ---- */
        .ec-view-body { flex: 1; overflow-y: auto; padding: 1.25rem 1.35rem; }
        .ec-view-prompt {
          font-family: var(--font-body); font-size: 0.95rem; line-height: 1.7;
          color: var(--color-ink); overflow-wrap: anywhere;
        }
        .ec-view-img { display: block; max-width: 100%; border-radius: var(--radius-input); margin-top: 0.85rem; }
        .ec-view-options { display: flex; flex-direction: column; gap: 0.5rem; margin-top: 1.25rem; }
        .ec-view-opt {
          display: flex; align-items: flex-start; gap: 0.75rem;
          border: 1.5px solid var(--color-rule); border-radius: var(--radius-input);
          padding: 0.75rem 0.9rem; font-family: var(--font-body); font-size: 0.88rem; color: var(--color-ink-2);
        }
        .ec-view-opt.correct { border-color: var(--color-mint); background: var(--color-tint-mint); color: var(--color-ink); }
        .ec-view-opt-mark {
          flex: 0 0 auto; width: 22px; height: 22px; border-radius: 999px;
          background: var(--color-mint-deep); color: var(--color-on-accent-3);
          display: grid; place-items: center;
        }
        .ec-view-opt-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
        .ec-view-correct-label {
          font-family: var(--font-mono); font-size: 0.55rem; font-weight: 600;
          color: var(--color-mint-deep); text-transform: uppercase; letter-spacing: 0.14em;
        }

        /* ---- Review ---- */
        .ec-card { border-radius: var(--radius-card); box-shadow: var(--shadow-card); border: 1px solid var(--color-rule); background: var(--color-paper); padding: 1.35rem 1.5rem; margin-bottom: 1.25rem; }
        .ec-card-top { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; }
        .ec-card-meta { font-family: var(--font-mono); font-size: 0.64rem; color: var(--color-muted); letter-spacing: 0.03em; }

        .ec-group { margin-bottom: 1.25rem; }
        .ec-group-head {
          display: flex; align-items: baseline; justify-content: space-between; gap: 0.75rem;
          font-family: var(--font-body); font-size: 0.75rem; font-weight: 600;
          color: var(--color-ink-2); margin-bottom: 0.5rem; border-bottom: 1.5px dashed var(--color-rule-2); padding-bottom: 0.4rem;
        }
        .ec-group-count { color: var(--color-muted); font-weight: 400; }
        .ec-qlist { display: flex; flex-direction: column; gap: 0.45rem; }
        .ec-qrow { border: 1px solid var(--color-rule); background: var(--color-paper); border-radius: var(--radius-input); padding: 0.7rem 0.85rem; display: flex; align-items: center; gap: 0.7rem; cursor: pointer; }
        .ec-qrow:hover { border-color: var(--color-accent-2); }
        .ec-qnum {
          flex: 0 0 auto; width: 26px; height: 26px; border: 1px solid var(--color-rule); border-radius: 6px;
          display: grid; place-items: center; font-family: var(--font-mono); padding: 0;
          font-size: 0.68rem; color: var(--color-ink-2); background: var(--color-paper-2); cursor: pointer;
          transition: background var(--dur-micro), border-color var(--dur-micro), color var(--dur-micro);
        }
        .ec-qnum:hover:not(:disabled) { border-color: var(--color-mint); color: var(--color-mint-deep); }
        .ec-qnum.on { background: var(--color-mint-deep); border-color: var(--color-mint-deep); color: var(--color-on-accent-3); }
        .ec-qnum:disabled { cursor: default; }
        .ec-qprompt {
          flex: 1; min-width: 0; overflow-wrap: anywhere; text-align: left;
          background: transparent; border: 0; padding: 0; cursor: pointer;
          color: var(--color-ink); font-family: var(--font-body);
          display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
        }
        .ec-qprompt:hover { color: var(--color-accent-2-deep); }
        .ec-qchapter { font-family: var(--font-mono); font-size: 0.54rem; color: var(--color-muted); text-transform: uppercase; letter-spacing: 0.12em; }
        .ec-qmarks { flex: 0 0 auto; display: flex; flex-direction: column; gap: 0.2rem; align-items: flex-end; }
        .ec-qmarks span { font-family: var(--font-mono); font-size: 0.52rem; color: var(--color-muted); text-transform: uppercase; letter-spacing: 0.14em; }
        .ec-qmarks input {
          width: 68px; background: var(--color-paper-2); border: 1.5px solid transparent; border-radius: var(--radius-sm);
          padding: 0.4rem 0.5rem; font-family: var(--font-mono); font-size: 0.82rem; color: var(--color-ink);
          outline: none; text-align: center; transition: border-color var(--dur-micro);
        }
        .ec-qmarks input:focus { border-color: var(--color-accent-2); background: var(--color-paper); }
        .ec-qremove {
          flex: 0 0 auto; align-self: flex-end; width: 34px; height: 34px;
          border: 0; border-radius: var(--radius-sm);
          background: transparent; color: var(--color-faint);
          display: grid; place-items: center; cursor: pointer;
          transition: color var(--dur-micro), background var(--dur-micro);
        }
        .ec-qremove:hover { color: var(--color-danger); background: var(--color-danger-soft); }

        /* ---- Created ---- */
        .ec-success {
          border: 1px solid var(--color-rule); background: var(--color-paper); padding: 1.5rem 1.5rem; margin-bottom: 1.5rem; text-align: center;
          border-radius: var(--radius-card); box-shadow: var(--shadow-card);
        }
        .ec-success-ico {
          width: 54px; height: 54px; border-radius: 999px; background: var(--color-mint); color: var(--color-ink);
          display: grid; place-items: center; font-size: 1.5rem; margin: 0 auto 0.85rem;
        }
        .ec-success-title { font-family: var(--font-display); font-weight: 600; font-size: 1.4rem; letter-spacing: -0.03em; margin: 0 0 0.35rem; color: var(--color-ink); }
        .ec-success-sub { font-size: 0.86rem; color: var(--color-ink-2); margin: 0 auto 1.25rem; line-height: 1.6; max-width: 44ch; }
        .ec-code-block { border: 1px solid var(--color-rule); background: var(--color-paper-2); border-radius: var(--radius-input); padding: 0.9rem 1rem; margin-bottom: 0.85rem; text-align: left; }
        .ec-code-label { font-family: var(--font-mono); font-size: 0.58rem; font-weight: 500; text-transform: uppercase; letter-spacing: 0.18em; color: var(--color-muted); margin-bottom: 0.5rem; }
        .ec-code-row { display: flex; align-items: center; gap: 0.65rem; }
        .ec-code-value {
          flex: 1; font-family: var(--font-mono); font-size: 0.85rem; color: var(--color-ink);
          background: var(--color-paper); border: 1px solid var(--color-rule); border-radius: var(--radius-sm); padding: 0.55rem 0.75rem;
          overflow-x: auto; white-space: nowrap;
        }
        .ec-code-link { font-size: 0.75rem; font-weight: 600; color: var(--color-accent-2-deep); text-decoration: underline; text-underline-offset: 2px; }
        .ec-share-btn {
          font-family: var(--font-body); font-size: 0.66rem; font-weight: 600; letter-spacing: 0.02em; border: 1px solid var(--color-rule-2); background: transparent;
          border-radius: var(--radius-pill); color: var(--color-ink-2); padding: 0.4rem 0.7rem; cursor: pointer; display: inline-flex; align-items: center; gap: 0.35rem;
        }
        .ec-share-btn:hover { color: var(--color-ink); border-color: var(--color-ink); }
        .ec-share-btn.done { color: var(--color-mint-deep); border-color: var(--color-mint); background: var(--color-tint-mint); }

        /* ---- Rail nav ---- */
        .ec-actions {
          display: flex; justify-content: flex-end; align-items: center; gap: 0.5rem;
          margin-top: 1.1rem; padding-top: 1rem; border-top: 1px solid var(--color-rule);
        }
        .ec-rail .ec-btn { padding: 0.6rem 0.85rem; font-size: 0.72rem; }
        .ec-rail .ec-btn.primary { font-size: 0.76rem; }
        .ec-btn {
          background: var(--color-paper-2); border: 0; color: var(--color-ink-2);
          padding: 0.75rem 1.25rem; border-radius: var(--radius-pill); cursor: pointer; font-family: var(--font-body);
          font-size: 0.82rem; font-weight: 600; text-decoration: none;
        }
        .ec-btn:hover { background: var(--color-paper-3); color: var(--color-ink); }
        .ec-btn.primary {
          background: var(--color-accent); color: var(--color-on-accent); border: 0;
          font-family: var(--font-display); font-weight: 600; font-size: 0.88rem; letter-spacing: -0.01em; text-transform: none;
          box-shadow: 0 4px 0 0 var(--color-accent-deep), 0 6px 12px -3px var(--color-accent-cast);
          transition: transform var(--dur-micro) var(--ease-press), box-shadow var(--dur-micro) var(--ease-press);
        }
        .ec-btn.primary:hover { transform: translateY(-2px); box-shadow: 0 6px 0 0 var(--color-accent-deep), 0 12px 20px -4px var(--color-accent-cast); }
        .ec-btn.primary:active { transform: translateY(2px); box-shadow: 0 1px 0 0 var(--color-accent-deep); }
        .ec-btn:disabled { opacity: 0.5; cursor: not-allowed; }

        .ec-error { font-size: 0.85rem; color: var(--color-danger); background: var(--color-danger-soft); border-radius: var(--radius-sm); padding: 0.55rem 0.75rem; margin-bottom: 0.75rem; line-height: 1.5; }

        /* math preview classes (shared with question editor) */
        .nq-preview-inline {
          font-family: var(--font-body); font-size: 15px;
          color: var(--color-ink); line-height: 1.6; word-break: break-word;
        }
        .nq-prev-math { padding: 0 1px; }
        .nq-frac { display: inline-flex; flex-direction: column; vertical-align: middle; text-align: center; margin: 0 2px; font-size: 0.78em; }
        .nq-frac-num { border-bottom: 1px solid var(--color-ink); padding: 0 5px; }
        .nq-frac-den { padding: 0 5px; }
        .nq-vec { position: relative; display: inline-block; }
        .nq-vec-arrow { position: absolute; top: -0.55em; left: 50%; transform: translateX(-50%); font-size: 0.8em; line-height: 1; letter-spacing: -0.05em; pointer-events: none; }
        .nq-vec-body { padding: 0 1px; }
        .nq-hat { position: relative; display: inline-block; }
        .nq-hat-cap { position: absolute; top: -0.55em; left: 50%; transform: translateX(-55%) scaleX(1.1); font-size: 0.85em; line-height: 1; pointer-events: none; }
        .nq-hat-body { padding: 0 1px; }
        .nq-sqrt { border-top: 1px solid var(--color-ink); padding: 0 2px; }
        .nq-sqrt-body { border-top: 1px solid var(--color-ink); padding: 0 2px; }

        .ec-stepper { display: flex; align-items: stretch; }
        .ec-stepper input {
          flex: 1; width: 100%; background: var(--color-paper-2); border: 1.5px solid transparent; border-right: 0;
          border-radius: var(--radius-input) 0 0 var(--radius-input); padding: 0.7rem 0.8rem; font-family: var(--font-mono); font-size: 0.9rem;
          color: var(--color-ink); outline: none;
        }
        .ec-stepper input:focus { border-color: var(--color-accent-2); background: var(--color-paper); outline: none; }
        .ec-stepper-btns { display: flex; flex-direction: column; background: var(--color-paper-2); border-radius: 0 var(--radius-input) var(--radius-input) 0; overflow: hidden; }
        .ec-stepper-btns button {
          flex: 1; width: 34px; background: transparent; border: 0; border-bottom: 1px solid var(--color-rule);
          cursor: pointer; color: var(--color-ink-2); font-size: 0.55rem; line-height: 1; display: grid; place-items: center;
        }
        .ec-stepper-btns button:last-child { border-bottom: 0; }
        .ec-stepper-btns button:hover { background: var(--color-tint-pear); color: var(--color-ink); }

        @media (max-width: 900px) {
          .ec-body { grid-template-columns: 1fr; }
          .ec-rail { position: static; }
          .ec-rail-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.5rem 1rem; }
          .ec-rail-step:not(:last-child)::after { display: none; }
          .ec-rail-btn { padding-bottom: 0; }
          .ec-rail-desc { display: none; }
        }

        @media (max-width: 560px) {
          .ec-row { flex-direction: column; gap: 0; }
          .ec-panel { padding: 1.25rem 1.1rem; }
          .ec-rail { padding: 1rem; }
          .ec-rail-list { grid-template-columns: 1fr; }
        }

      `}</style>

      <header className="ec-header">
        <div>
          <h1 className="ec-header-title">New <span className="hl">Exam</span></h1>
          <div className="ec-header-sub">Create your exam step by step.</div>
        </div>
      </header>

      <div className="ec-body">
        <div className="ec-panel">
          {error && <div className="ec-error">{error}</div>}

          {/* STEP 0 — Details */}
          {step === 0 && (
            <>
              <div className="ec-panel-head">
                <div>
                  <h2 className="ec-panel-title">Details</h2>
                  <p className="ec-panel-desc">{STEPS[0].desc}</p>
                </div>
              </div>

              <div className="ec-field">
                <label>Title</label>
                <input
                  type="text"
                  value={title}
                  autoFocus
                  placeholder="e.g. JEE Main 2026 · Mock V"
                  onChange={(e) => setTitle(e.target.value)}
                />
                {!title.trim() && <div className="ec-hint">A title is required to create the exam.</div>}
              </div>

              <div className="ec-row">
                <div className="ec-field">
                  <label>Duration</label>
                  <Stepper label="" value={duration} onChange={setDuration} step={5} min={5} />
                </div>
                <div className="ec-field">
                  <label>Status</label>
                  <div className="ec-seg">
                    {(["draft", "scheduled"] as ExamStatus[]).map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={`ec-seg-btn${status === s ? " active" : ""}`}
                        onClick={() => setStatus(s)}
                      >
                        {STATUS_META[s].label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="ec-field">
                <label>Attempt price (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="0"
                />
                <div className="ec-hint">Students pay this amount to start the test. Leave 0 for free.</div>
              </div>

              {status !== "draft" && (
                <div className="ec-field">
                  <label>Taken on</label>
                  <input
                    type="datetime-local"
                    value={takenOn}
                    onChange={(e) => setTakenOn(e.target.value)}
                  />
                  <div className="ec-hint">Pick a date and time. Leave blank to use today ({today}).</div>
                </div>
              )}

              <div className="ec-field">
                <label>Completion date &amp; time</label>
                <input
                  type="datetime-local"
                  value={completesAt}
                  onChange={(e) => setCompletesAt(e.target.value)}
                />
                <div className="ec-hint">
                  Exam completes after this date and time; no one can enter or attempt it afterwards. Leave blank for no end time.
                </div>
              </div>
            </>
          )}

          {/* STEP 1 — Questions */}
          {step === 1 && (
            <>
              <div className="ec-panel-head">
                <div>
                  <h2 className="ec-panel-title">Questions</h2>
                  <p className="ec-panel-desc">{STEPS[1].desc}</p>
                </div>
                {finalIds.length > 0 && (
                  <button className="ec-clear" onClick={clearSelection}>
                    Clear selection ({finalIds.length})
                  </button>
                )}
              </div>

              <div className="ec-chapter-list">
                {chapters.length === 0 && (
                  <div className="ec-empty">No chapters assigned to your questions yet.</div>
                )}
                {chapters.map((c) => {
                  const count = chapterQuestionIds(c).length;
                  const chosen = selectedCountInChapter(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      className="ec-chapter-item"
                      onClick={() => openChapter(c)}
                    >
                      <span className="ec-chapter-name">{c}</span>
                      <span className="ec-chapter-count">{count}</span>
                      {chosen > 0 && (
                        <span className="ec-chapter-pill">
                          {chosen} question{chosen === 1 ? "" : "s"} selected
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {/* STEP 2 — Review */}
          {step === 2 && (
            <>
              <div className="ec-panel-head">
                <div>
                  <h2 className="ec-panel-title">Review</h2>
                  <p className="ec-panel-desc">{STEPS[2].desc}</p>
                </div>
              </div>

              <div className="ec-card">
                <div className="ec-card-top">
                  <span className="ec-badge blue">Scoring rule</span>
                  <span className="ec-card-meta">
                    {finalIds.length} question{finalIds.length === 1 ? "" : "s"} in this exam
                  </span>
                </div>
                <p className="ec-panel-desc" style={{ marginTop: "0.7rem" }}>
                  {effectiveRequired > 0 ? (
                    <>
                      Choose up to <b>{effectiveRequired}</b> compulsory questions
                      below — click a question number to mark it. Students must
                      answer every compulsory question. If they try to skip one,
                      they are warned; leaving it blank deducts its negative
                      marks. Optional questions do not affect the score.
                    </>
                  ) : (
                    <>
                      Leave N at 0 to score every question. Enter a number to pin
                      specific compulsory questions that students must attempt.
                    </>
                  )}
                </p>
                <div className="ec-field" style={{ marginTop: "1rem", maxWidth: "18rem" }}>
                  <label>Questions students must attempt (N)</label>
                  <input
                    type="number"
                    min={0}
                    max={finalIds.length}
                    value={requiredCount}
                    placeholder="0"
                    onChange={(e) => {
                      const n = Math.min(
                        finalIds.length,
                        Math.max(0, Math.floor(Number(e.target.value) || 0))
                      );
                      setRequiredCount(n ? String(n) : "");
                      setRequiredIds((prev) => new Set(Array.from(prev).slice(0, n)));
                    }}
                  />
                  <div className="ec-hint">
                    {effectiveRequired > 0
                      ? `${requiredIds.size} of ${effectiveRequired} compulsory questions chosen.`
                      : `Leave 0 to score all ${finalIds.length} questions.`}
                  </div>
                </div>
              </div>

              {finalIds.length === 0 ? (
                <div className="ec-empty">
                  No questions selected. You can add questions to this exam later from the admin panel.
                </div>
              ) : (
                Object.entries(groupedByChapter).map(([chapter, qs]) => (
                  <div className="ec-group" key={chapter}>
                    <div className="ec-group-head">
                      <span>{chapter}</span>
                      <span className="ec-group-count">{qs.length} question{qs.length === 1 ? "" : "s"}</span>
                    </div>
                    <div className="ec-qlist">
                      {qs.map((q) => (
                        <div className="ec-qrow" key={q.id} onClick={() => setViewQuestion(q)}>
                          <button
                            type="button"
                            className={`ec-qnum${requiredIds.has(q.id) ? " on" : ""}`}
                            disabled={
                              effectiveRequired === 0 ||
                              (!requiredIds.has(q.id) && requiredIds.size >= effectiveRequired)
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleRequired(q.id);
                            }}
                            title={
                              effectiveRequired === 0
                                ? "Enter N above to mark compulsory questions"
                                : requiredIds.has(q.id)
                                ? "Remove from compulsory questions"
                                : `Mark as compulsory (${requiredIds.size}/${effectiveRequired})`
                            }
                            aria-label={`Question ${finalIds.indexOf(q.id) + 1} compulsory toggle`}
                          >
                            {requiredIds.has(q.id) ? (
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" /></svg>
                            ) : (
                              finalIds.indexOf(q.id) + 1
                            )}
                          </button>
                          <button
                            type="button"
                            className="ec-qprompt"
                            title="View full question"
                            onClick={() => setViewQuestion(q)}
                          >
                            <MathPreview text={q.prompt} compact />
                          </button>
                          <label className="ec-qmarks" onClick={(e) => e.stopPropagation()}>
                            <span>Marks</span>
                            <input
                              type="number"
                              min={0}
                              value={marksMap[q.id] ?? 4}
                              onChange={(e) =>
                                setMarksMap((prev) => ({
                                  ...prev,
                                  [q.id]: Math.max(0, Number(e.target.value) || 0),
                                }))
                              }
                            />
                          </label>
                          <label className="ec-qmarks" onClick={(e) => e.stopPropagation()}>
                            <span>Negative</span>
                            <input
                              type="number"
                              min={0}
                              value={negativeMap[q.id] ?? 0}
                              onChange={(e) =>
                                setNegativeMap((prev) => ({
                                  ...prev,
                                  [q.id]: Math.max(0, Number(e.target.value) || 0),
                                }))
                              }
                            />
                          </label>
                          <button
                            type="button"
                            className="ec-qremove"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeQuestion(q.id);
                            }}
                            title="Remove question from exam"
                            aria-label={`Remove question ${finalIds.indexOf(q.id) + 1}`}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12" /></svg>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </>
          )}

          {/* STEP 3 — Created */}
          {step === 3 && created && (
            <>
              <div className="ec-success">
                <div className="ec-success-ico" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" /></svg></div>
                <h2 className="ec-success-title">Exam created</h2>
                <p className="ec-success-sub">
                  “{created.title}” is saved with {finalIds.length} question{finalIds.length === 1 ? "" : "s"}.
                  Share it with students using the code or link below.
                </p>

                <div className="ec-code-block">
                  <div className="ec-code-label">Exam code</div>
                  <div className="ec-code-row">
                    <code className="ec-code-value">{created.code}</code>
                    <button
                      className={`ec-share-btn${copied === "code" ? " done" : ""}`}
                      onClick={() => copy(created.code, "code")}
                    >
                      <span style={{display:"inline-flex"}}>{copied === "code" ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" /></svg> : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>}</span>
                      {copied === "code" ? "Copied" : "Copy"}
                    </button>
                  </div>
                </div>

                <div className="ec-code-block">
                  <div className="ec-code-label">Exam link</div>
                  <div className="ec-code-row">
                    <code className="ec-code-value ec-code-link">{examLink}</code>
                    <button
                      className={`ec-share-btn${copied === "link" ? " done" : ""}`}
                      onClick={() => copy(examLink, "link")}
                    >
                      <span style={{display:"inline-flex"}}>{copied === "link" ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" /></svg> : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>}</span>
                      {copied === "link" ? "Copied" : "Copy"}
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Vertical checkpoints */}
        <aside className="ec-rail" aria-label="Exam creation steps">
          <p className="ec-rail-kicker">Your checkpoints</p>
          <ol className="ec-rail-list">
            {STEPS.map((s, i) => {
              const state = i === step ? "active" : step > i ? "done" : "";
              return (
                <li key={s.label} className={`ec-rail-step ${state}`}>
                  <button
                    type="button"
                    className="ec-rail-btn"
                    disabled={i >= step}
                    onClick={() => setStep(i)}
                    title={i < step ? `Go to ${s.label}` : undefined}
                  >
                    <span className="ec-rail-dot">
                      {state === "done" ? (<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" /></svg>) : i + 1}
                    </span>
                    <span className="ec-rail-text">
                      <span className="ec-rail-label">{s.label}</span>
                      <span className="ec-rail-desc">{s.desc}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          {/* Rail navigation */}
          <div className="ec-actions">
            {step < 3 ? (
              <button className="ec-btn" onClick={() => (step === 0 ? router.push(backHref) : setStep((s) => s - 1))}>
                {step === 0 ? "Cancel" : "← Back"}
              </button>
            ) : (
              <span />
            )}

            {step === 2 && (
              <button className="ec-btn primary" onClick={create} disabled={saving}>
                {saving ? "Creating…" : `Create Exam${finalIds.length ? ` (${finalIds.length} Q)` : ""}`}
              </button>
            )}
            {step < 2 && (
              <button className="ec-btn primary" onClick={goNext} disabled={!canNext}>
                {step === 0 ? "Continue →" : "Review →"}
              </button>
            )}
            {step === 3 && (
              <button className="ec-btn primary" onClick={() => router.push(backHref)}>
                Done
              </button>
            )}
          </div>
        </aside>
      </div>

      {activeChapter && (
        <div className="ec-dialog-overlay" onMouseDown={closeDialog}>
          <div
            className="ec-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ec-dialog-title"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="ec-dialog-head">
              <div>
                <h3 className="ec-dialog-title" id="ec-dialog-title">{activeChapter}</h3>
                <p className="ec-dialog-sub">{dialogQuestions.length} questions in this chapter</p>
              </div>
              <button type="button" className="ec-dialog-close" onClick={closeDialog} aria-label="Close dialog">×</button>
            </div>

            <div className="ec-field ec-dialog-search">
              <input
                type="text"
                value={dialogSearch}
                placeholder="Search questions…"
                onChange={(e) => setDialogSearch(e.target.value)}
                autoFocus
              />
            </div>

            <div className="ec-dialog-list">
              {filteredDialogQuestions.length === 0 && (
                <div className="ec-empty">No questions match your search.</div>
              )}
              {filteredDialogQuestions.map((q) => {
                const on = dialogSelected.has(q.id);
                return (
                  <button
                    key={q.id}
                    type="button"
                    className={`ec-dialog-q${on ? " on" : ""}`}
                    onClick={() => toggleDialogQuestion(q.id)}
                  >
                    <span className="ec-dialog-qtext"><MathPreview text={q.prompt} compact /></span>
                    {on && (
                      <span className="ec-dialog-check" aria-hidden="true">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12.5l5 5L20 6.5" /></svg>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="ec-dialog-foot">
              <button type="button" className="ec-btn" onClick={closeDialog}>Cancel</button>
              <button type="button" className="ec-btn primary" onClick={commitDialog}>Done</button>
            </div>
          </div>
        </div>
      )}

      {viewQuestion && (
        <div className="ec-dialog-overlay" onMouseDown={() => setViewQuestion(null)}>
          <div
            className="ec-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ec-view-title"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="ec-dialog-head">
              <div>
                <h3 className="ec-dialog-title" id="ec-view-title">Question {finalIds.indexOf(viewQuestion.id) + 1}</h3>
                <p className="ec-dialog-sub">{viewQuestion.chapter?.trim() || "Uncategorized"} · {marksMap[viewQuestion.id] ?? viewQuestion.marks} marks</p>
              </div>
              <button type="button" className="ec-dialog-close" onClick={() => setViewQuestion(null)} aria-label="Close dialog">×</button>
            </div>

            <div className="ec-view-body">
              <div className="ec-view-prompt">
                <MathPreview text={viewQuestion.prompt} />
              </div>
              {viewQuestion.imageUrl && (
                <QuestionImage src={viewQuestion.imageUrl} alt="Question" className="ec-view-img" />
              )}

              <div className="ec-view-options">
                {viewQuestion.options.map((opt) => (
                  <div key={opt.id} className={`ec-view-opt${opt.correct ? " correct" : ""}`}>
                    <span className="ec-view-opt-text">
                      <MathPreview text={opt.text} />
                      {opt.imageUrl && (
                        <QuestionImage src={opt.imageUrl} alt={`Option ${opt.id}`} className="ec-view-img" />
                      )}
                    </span>
                    {opt.correct && (
                      <span className="ec-view-opt-mark" aria-label="Correct option">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" /></svg>
                      </span>
                    )}
                  </div>
                ))}
                {viewQuestion.options.length === 0 && (
                  <div className="ec-empty">This question has no options.</div>
                )}
              </div>
            </div>

            <div className="ec-dialog-foot">
              <button type="button" className="ec-btn primary" onClick={() => setViewQuestion(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}