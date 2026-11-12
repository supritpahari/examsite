/* Hallmark · genre: playful · theme: Hum · design-system: design.md · designed-as-app */
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { getAuthInstance, getFirestoreDb, getStorageInstance, onAuthState } from "@/lib/firebase/client";
import ConfirmDialog from "../../_components/ConfirmDialog";
import { type User } from "firebase/auth";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  setDoc,
  serverTimestamp,
} from "firebase/firestore";
import { uploadPdf, deleteByUrl } from "@/lib/storage";
import {
  addBundle,
  deleteBundle,
  fetchBundles,
  updateBundle,
  type Bundle,
} from "@/lib/bundles";

const CANONICAL_GRADES = [
  "Class 11 (Physics)",
  "Class 12 (Physics)",
  "JEE Main",
  "JEE Advanced",
  "NEET",
] as const;

interface FormulaSheet {
  id: string;
  chapter: string;
  grade: string;
  price: number;
  title: string;
  pdfUrl: string;
  pdfName: string;
  fileSize: number;
  uploadedBy: string;
  createdAt: unknown;
  updatedAt: unknown;
}

function SheetIcon({ name, size = 16 }: { name: "download" | "edit" | "trash"; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };
  switch (name) {
    case "download":
      return (
        <svg {...common}><path d="M12 3v13" /><path d="M7 11l5 5 5-5" /><path d="M4 20h16" /></svg>
      );
    case "edit":
      return (
        <svg {...common}><path d="M14.5 5.5l4 4L8 20H4v-4l10.5-10.5z" /><path d="M12.5 7.5l4 4" /></svg>
      );
    case "trash":
      return (
        <svg {...common}><path d="M4 7h16" /><path d="M9 7V5h6v2" /><path d="M6 7l1.3 14h9.4L18 7" /><path d="M10.5 11v6M13.5 11v6" /></svg>
      );
    default:
      return null;
  }
}

function CardArt({ name }: { name: "class11" | "class12" | "bundles" }) {
  const ink = "var(--color-ink)";
  const accent = "var(--color-accent)";
  const accent2 = "var(--color-accent-2)";
  const accent3 = "var(--color-accent-3)";
  const paper = "var(--color-paper)";
  const tintCyan = "var(--color-tint-cyan)";
  const tintPear = "var(--color-tint-pear)";
  const tintCoral = "var(--color-tint-coral)";
  const mint = "var(--color-mint)";

  if (name === "class11" || name === "class12") {
    const num = name === "class11" ? "11" : "12";
    return (
      <svg viewBox="0 0 220 140" role="img" aria-label={`Class ${num} formulae illustration`} style={{ width: "100%", height: "100%", display: "block" }}>
        <rect x="4" y="4" width="212" height="132" rx="18" fill={tintPear} />
        <circle cx="176" cy="42" r="30" fill={tintCyan} />
        <circle cx="176" cy="42" r="16" fill={paper} />
        <path d="M176 30a12 12 0 0 1 0 24 12 12 0 0 1 0-24z" fill="none" stroke={accent2} strokeWidth="2.4" />
        <ellipse cx="176" cy="42" rx="20" ry="7.5" fill="none" stroke={accent2} strokeWidth="2" transform="rotate(-24 176 42)" />
        <ellipse cx="176" cy="42" rx="20" ry="7.5" fill="none" stroke={accent2} strokeWidth="2" transform="rotate(24 176 42)" />
        <circle cx="176" cy="42" r="3.2" fill={accent2} />
        <g transform="translate(28 30)">
          <path d="M0 16 44 0 88 16 44 32z" fill={accent} />
          <path d="M20 24v12c0 6 44 6 44 0V24" fill="none" stroke={ink} strokeWidth="3" strokeLinejoin="round" />
          <path d="M76 18v16" stroke={ink} strokeWidth="3" strokeLinecap="round" />
          <circle cx="76" cy="38" r="4" fill={ink} />
        </g>
        <g transform="translate(40 82)">
          <rect x="0" y="0" width="66" height="46" rx="8" fill={paper} stroke={ink} strokeWidth="2" />
          <path d="M10 14h34M10 24h46M10 34h28" stroke={accent3} strokeWidth="3" strokeLinecap="round" />
          <path d="M50 34l6 6 10-12" fill="none" stroke={mint} strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
        </g>
        <text x="128" y="128" fontFamily="var(--font-display)" fontWeight="800" fontSize="34" fill={ink}>{num}</text>
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 220 140" role="img" aria-label="Bundles illustration" style={{ width: "100%", height: "100%", display: "block" }}>
      <rect x="4" y="4" width="212" height="132" rx="18" fill={tintCoral} />
      <g transform="translate(34 26) rotate(-6)">
        <rect x="0" y="0" width="84" height="100" rx="10" fill={paper} stroke={ink} strokeWidth="2" />
        <path d="M12 18h52M12 32h64M12 46h44M12 60h64M12 74h34" stroke={accent3} strokeWidth="3" strokeLinecap="round" />
      </g>
      <g transform="translate(58 18) rotate(4)">
        <rect x="0" y="0" width="84" height="100" rx="10" fill={paper} stroke={ink} strokeWidth="2" />
        <path d="M12 18h52M12 32h64M12 46h44M12 60h64M12 74h34" stroke={accent2} strokeWidth="3" strokeLinecap="round" />
      </g>
      <g transform="translate(84 10) rotate(-2)">
        <rect x="0" y="0" width="84" height="100" rx="10" fill={accent} stroke={ink} strokeWidth="2" />
        <path d="M12 18h52M12 32h64M12 46h44M12 60h64M12 74h34" stroke={ink} strokeWidth="3" strokeLinecap="round" />
      </g>
      <g transform="translate(158 78)">
        <rect x="0" y="0" width="46" height="30" rx="9" fill={ink} />
        <text x="23" y="21" textAnchor="middle" fontFamily="var(--font-display)" fontWeight="800" fontSize="15" fill={paper}>₹</text>
      </g>
    </svg>
  );
}

interface GradeSelectProps {
  labelledBy: string;
  value: string;
  onChange: (v: string) => void;
  options: string[];
}

function GradeSelect({ labelledBy, value, onChange, options }: GradeSelectProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const selectedIndex = options.indexOf(value);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  useEffect(() => {
    if (open) setActive(selectedIndex >= 0 ? selectedIndex : 0);
  }, [open]);

  useEffect(() => {
    if (!open || active < 0) return;
    listRef.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const choose = (i: number) => {
    onChange(options[i]);
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        setOpen(false);
        break;
      case "ArrowDown":
        e.preventDefault();
        setActive((a) => Math.min(options.length - 1, a + 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setActive((a) => Math.max(0, a - 1));
        break;
      case "Home":
        e.preventDefault();
        setActive(0);
        break;
      case "End":
        e.preventDefault();
        setActive(options.length - 1);
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        if (active >= 0 && active < options.length) choose(active);
        break;
      case "Tab":
        setOpen(false);
        break;
    }
  };

  return (
    <div className="fs-select" ref={rootRef}>
      <button
        type="button"
        className="fs-select-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={labelledBy}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKeyDown}
      >
        <span className={value ? "" : "fs-select-placeholder"}>{value || "Select a grade…"}</span>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <ul className="fs-select-menu" role="listbox" aria-labelledby={labelledBy} ref={listRef}>
          {options.map((g, i) => {
            const selected = g === value;
            return (
              <li
                key={g}
                role="option"
                aria-selected={selected}
                data-i={i}
                tabIndex={-1}
                className={`fs-select-opt${selected ? " sel" : ""}${i === active ? " active" : ""}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(i)}
                onKeyDown={onKeyDown}
              >
                <span>{g}</span>
                {selected && (
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M4 12.5l5 5L20 6.5" />
                  </svg>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default function FormulaSheetsPage() {
  const [checking, setChecking] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [sheets, setSheets] = useState<FormulaSheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [upload, setUpload] = useState<null | {
    phase: "uploading" | "done" | "error";
    percent: number;
    title: string;
    gradeLabel: string;
    isEdit: boolean;
    error?: string;
  }>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [chapter, setChapter] = useState("");
  const [grade, setGrade] = useState("");
  const [price, setPrice] = useState("");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState("");

  const [view, setView] = useState<"home" | "sheets" | "bundles">("home");
  const [sheetGradeFilter, setSheetGradeFilter] = useState("");
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [bundlesLoading, setBundlesLoading] = useState(false);
  const [bundleDialogOpen, setBundleDialogOpen] = useState(false);
  const [bundleStep, setBundleStep] = useState<1 | 2>(1);
  const [bundleName, setBundleName] = useState("");
  const [bundlePrice, setBundlePrice] = useState("");
  const [bundleSearch, setBundleSearch] = useState("");
  const [bundleSheetIds, setBundleSheetIds] = useState<Set<string>>(new Set());
  const [editingBundleId, setEditingBundleId] = useState<string | null>(null);
  const [bundleSaving, setBundleSaving] = useState(false);
  const [bundleDeleteId, setBundleDeleteId] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthState((u) => {
      setUser(u);
      setChecking(false);
      if (u) loadSheets();
      else setSheets([]);
    });
    return unsub;
  }, []);

  const loadSheets = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/formula-sheets", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load formula sheets");
      const data = (await res.json()) as { items: FormulaSheet[] };
      setSheets(data.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load formula sheets.");
    } finally {
      setLoading(false);
    }
  };

  const humanSize = (bytes: number) => {
    if (!bytes) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${Number((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
  };

  const startUpload = async () => {
    try {
      const auth = getAuthInstance();
      const uid = auth.currentUser?.uid ?? "";
      const db = getFirestoreDb();
      const isEdit = Boolean(editingId);
      let pdfUrl = "";
      let pdfName = fileName || "formula-sheet.pdf";
      let fileSize = 0;

      if (file) {
        const { task, done } = uploadPdf(file);
        task.on(
          "state_changed",
          (snap) => {
            const total = snap.totalBytes || file.size || 0;
            if (total > 0) {
              setUpload((u) =>
                u && u.phase === "uploading"
                  ? { ...u, percent: Math.min(99, Math.round((snap.bytesTransferred / total) * 100)) }
                  : u
              );
            }
          },
          (err) => {
            setUpload((u) =>
              u ? { ...u, phase: "error", error: err?.message ?? "Upload failed. Try again." } : u
            );
          },
          () => {
            /* completion handled by `done` promise below */
          }
        );
        try {
          pdfUrl = await done;
        } catch (err) {
          setUpload((u) =>
            u
              ? { ...u, phase: "error", error: err instanceof Error ? err.message : "Upload failed." }
              : u
          );
          return;
        }
        pdfName = file.name;
        fileSize = file.size;

         if (isEdit) {
           const existing = sheets.find((s) => s.id === editingId);
           if (existing?.pdfUrl) {
             try {
               await deleteByUrl(existing.pdfUrl);
             } catch {
               /* orphaned object — not fatal */
             }
           }
         }
       } else if (editingId) {
         const existing = sheets.find((s) => s.id === editingId);
         pdfUrl = existing?.pdfUrl ?? "";
         pdfName = existing?.pdfName ?? pdfName;
         fileSize = existing?.fileSize ?? 0;
       } else {
         setUpload((u) =>
           u ? { ...u, phase: "error", error: "Choose a PDF to upload." } : u
         );
         return;
       }

      const payload: Record<string, unknown> = {
        chapter: chapter.trim(),
        grade: grade.trim(),
        price: Number(price) || 0,
        title: title.trim() || pdfName.replace(/\.pdf$/i, ""),
        pdfUrl,
        pdfName,
        fileSize,
        uploadedBy: uid,
        updatedAt: serverTimestamp(),
      };

      if (isEdit && editingId) {
        await setDoc(doc(db, "formula-sheets", editingId), payload, { merge: true });
      } else {
        await addDoc(collection(db, "formula-sheets"), { ...payload, createdAt: serverTimestamp() });
      }

      setUpload((u) => (u ? { ...u, phase: "done", percent: 100 } : u));
      setSaved(editingId ? "Formula sheet updated." : "Formula sheet uploaded.");
      window.setTimeout(() => setSaved(null), 3000);
      resetForm();
      void loadSheets();
      window.setTimeout(() => setUpload(null), 1600);
    } catch (err) {
      setUpload((u) =>
        u
          ? { ...u, phase: "error", error: err instanceof Error ? err.message : "Could not save the sheet." }
          : u
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!grade.trim()) {
      setError("Select a grade.");
      return;
    }
    setOpen(false);
    setUpload({
      phase: "uploading",
      percent: 0,
      title: title.trim() || fileName || "Formula sheet",
      gradeLabel: grade.trim(),
      isEdit: Boolean(editingId),
    });
    void startUpload();
  };

  const [deleteId, setDeleteId] = useState<string | null>(null);
  const handleDelete = (id: string) => setDeleteId(id);
  const doDelete = async (id: string) => {
    setError(null);
    try {
      const db = getFirestoreDb();
      const target = sheets.find((s) => s.id === id);
      if (target?.pdfUrl) {
        try {
          await deleteByUrl(target.pdfUrl);
        } catch {
          /* object may be gone already — continue */
        }
      }
      await deleteDoc(doc(db, "formula-sheets", id));
      setSheets((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setChapter("");
    setGrade("");
    setPrice("");
    setTitle("");
    setFile(null);
    setFileName("");
  };

  const openEdit = (s: FormulaSheet) => {
    setEditingId(s.id);
    setChapter(s.chapter);
    setGrade(s.grade);
    setPrice(String(s.price));
    setTitle(s.title);
    setFile(null);
    setFileName(s.pdfName);
    setOpen(true);
  };

  const sheetById = useMemo(() => {
    const map = new Map<string, FormulaSheet>();
    for (const s of sheets) map.set(s.id, s);
    return map;
  }, [sheets]);

  const loadBundles = async () => {
    setBundlesLoading(true);
    try {
      setBundles(await fetchBundles());
    } catch {
      setBundles([]);
    } finally {
      setBundlesLoading(false);
    }
  };

  useEffect(() => {
    if (view === "bundles") void loadBundles();
  }, [view]);

  const goSheets = (grade?: string) => {
    setSheetGradeFilter(grade ?? "");
    setView("sheets");
  };

  const goHome = () => {
    setView("home");
    setSheetGradeFilter("");
  };

  const openAddSheet = (grade?: string) => {
    resetForm();
    setGrade(grade || "Class 11 (Physics)");
    setOpen(true);
  };

  const openNewBundle = () => {
    setEditingBundleId(null);
    setBundleName("");
    setBundlePrice("");
    setBundleSearch("");
    setBundleSheetIds(new Set());
    setBundleStep(1);
    setBundleDialogOpen(true);
  };

  const openEditBundle = (b: Bundle) => {
    setEditingBundleId(b.id);
    setBundleName(b.name);
    setBundlePrice(String(b.price));
    setBundleSearch("");
    setBundleSheetIds(new Set(b.sheetIds));
    setBundleStep(1);
    setBundleDialogOpen(true);
  };

  const confirmBundleSelection = () => {
    if (bundleSheetIds.size === 0) return;
    setBundleStep(2);
  };

  const saveBundle = async () => {
    if (!bundleName.trim() || bundleSaving) return;
    setBundleSaving(true);
    try {
      const payload = {
        name: bundleName.trim(),
        price: Number(bundlePrice) || 0,
        sheetIds: Array.from(bundleSheetIds),
      };
      if (editingBundleId) {
        await updateBundle(editingBundleId, payload);
        setSaved("Bundle updated.");
      } else {
        await addBundle(payload);
        setSaved("Bundle created.");
      }
      window.setTimeout(() => setSaved(null), 3000);
      setBundleDialogOpen(false);
      await loadBundles();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the bundle.");
    } finally {
      setBundleSaving(false);
    }
  };

  const doDeleteBundle = async (id: string) => {
    setError(null);
    try {
      await deleteBundle(id);
      setBundles((prev) => prev.filter((b) => b.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  const filteredBundlesForSearch = bundles.filter((b) =>
    b.name.toLowerCase().includes(bundleSearch.trim().toLowerCase())
  );

  const bundleSearchPool = useMemo(() => {
    const q = bundleSearch.trim().toLowerCase();
    const list = q
      ? sheets.filter(
          (s) =>
            (s.title || "").toLowerCase().includes(q) ||
            (s.chapter || "").toLowerCase().includes(q) ||
            (s.grade || "").toLowerCase().includes(q)
        )
      : sheets;
    return [...list].sort((a, b) => {
      const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return tb - ta;
    });
  }, [sheets, bundleSearch]);

  const gradeOptions = useMemo(() => {
    const existing = new Set(sheets.map((s) => s.grade).filter(Boolean));
    const merged = [...CANONICAL_GRADES] as string[];
    for (const g of Array.from(existing).sort()) {
      if (!merged.includes(g)) merged.push(g);
    }
    if (grade && !merged.includes(grade)) merged.push(grade);
    return merged;
  }, [sheets, grade]);

  const priceNum = Number(price);
  const validPrice = String(priceNum) === price.trim() || price.trim() === "";

  const uniqueGrades = useMemo(
    () => Array.from(new Set(sheets.map((s) => s.grade).filter(Boolean))).sort(),
    [sheets]
  );

  const filteredSheets = useMemo(() => {
    if (!sheetGradeFilter) return sheets;
    return sheets.filter((s) => s.grade === sheetGradeFilter);
  }, [sheets, sheetGradeFilter]);

  const renderSheetCard = (s: FormulaSheet) => (
    <article className="ad-sheet-card" key={s.id}>
      <div className="ad-sheet-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 3h9l4 4v14H6z" />
          <path d="M9 8h5M9 12h5M9 16h5" />
        </svg>
      </div>
      <div className="ad-sheet-body">
        <h2 className="ad-sheet-title">{s.title || s.chapter}</h2>
        <div className="ad-sheet-meta">
          <span className="ad-sheet-chip grade">{s.grade || "Uncategorized"}</span>
          <span className="ad-sheet-chip price tnum">₹{s.price}</span>
          <span className="ad-sheet-chip chapter">{s.chapter}</span>
        </div>
      </div>
      <div className="ad-sheet-actions" role="group" aria-label="Sheet actions">
        <a className="ad-icon-btn" href={s.pdfUrl} target="_blank" rel="noopener" title="Download PDF" aria-label={`Download ${s.pdfName}`}>
          <SheetIcon name="download" />
        </a>
        <button className="ad-icon-btn" onClick={() => openEdit(s)} title="Edit sheet" aria-label={`Edit ${s.title || s.chapter}`}>
          <SheetIcon name="edit" />
        </button>
        <button className="ad-icon-btn danger" onClick={() => handleDelete(s.id)} title="Delete sheet" aria-label={`Delete ${s.title || s.chapter}`}>
          <SheetIcon name="trash" />
        </button>
      </div>
    </article>
  );

  if (checking || !user) {
    return <div className="ad-guard">Checking session…</div>;
  }

  return (
    <div>
      <style>{`
        .ad-back-btn {
          width: 36px; height: 36px; border-radius: 999px; border: 1px solid var(--color-rule-2);
          background: var(--color-paper-2); color: var(--color-ink); font-size: 1.1rem; line-height: 1;
          cursor: pointer; display: grid; place-items: center; flex: 0 0 auto;
        }
        .ad-back-btn:hover { background: var(--color-paper-3); }

        .fs-home-grid {
          display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 1rem; padding: 1.25rem var(--page-gutter); max-width: var(--page-max); margin-inline: auto;
        }
        .fs-home-card {
          display: flex; flex-direction: column; text-align: left; gap: 0;
          background: var(--color-paper); border: 1px solid var(--color-rule); border-radius: var(--radius-card);
          overflow: hidden; cursor: pointer; padding: 0;
          transition: transform var(--dur-short) var(--ease-out), box-shadow var(--dur-short) var(--ease-out);
        }
        .fs-home-card:hover { transform: translateY(-2px); box-shadow: var(--shadow-lift); border-color: var(--color-rule-2); }
        .fs-home-art { display: block; aspect-ratio: 11 / 7; overflow: hidden; }
        .fs-home-body { display: flex; flex-direction: column; gap: 0.2rem; padding: 0.9rem 1rem 1.05rem; }
        .fs-home-title { font-family: var(--font-display); font-weight: 700; font-size: 1.05rem; letter-spacing: -0.02em; color: var(--color-ink); }
        .fs-home-sub { font-family: var(--font-mono); font-size: 0.64rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--color-muted); }

        .fs-toolbar {
          display: flex; align-items: center; justify-content: space-between; gap: 1rem;
          padding: 0.75rem var(--page-gutter); max-width: var(--page-max); margin-inline: auto; flex-wrap: wrap;
        }
        .fs-chips { display: flex; gap: 0.4rem; flex-wrap: wrap; }
        .fs-chip {
          border: 1px solid var(--color-rule); background: var(--color-paper); color: var(--color-ink-2);
          border-radius: 999px; padding: 0.4rem 0.8rem; font-family: var(--font-body); font-size: 0.78rem;
          font-weight: 600; cursor: pointer;
        }
        .fs-chip.active { background: var(--color-ink); color: var(--color-paper); border-color: var(--color-ink); }
        .ad-grade-readonly {
          background: var(--color-paper-2); border: 1px solid var(--color-rule); border-radius: var(--radius-input);
          padding: 0.6rem 0.8rem; font-family: var(--font-body); font-size: 0.9rem; color: var(--color-ink);
          min-height: 2.4rem; display: flex; align-items: center;
        }
        .ad-add-btn {
          background: var(--color-accent); color: var(--color-on-accent); border: 0; border-radius: var(--radius-pill);
          padding: 0.6rem 1rem; font-family: var(--font-body); font-weight: 700; font-size: 0.85rem; cursor: pointer;
        }
        .ad-add-btn:hover { background: var(--color-accent-deep); }

        .fs-bundles-head { padding: 0.5rem var(--page-gutter) 0; max-width: var(--page-max); margin-inline: auto; }
        .fs-bundle-list { padding: 1rem var(--page-gutter) 5rem; max-width: var(--page-max); margin-inline: auto; display: grid; gap: 0.8rem; }
        .fs-bundle-card {
          display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem;
          background: var(--color-paper); border: 1px solid var(--color-rule); border-radius: var(--radius-card);
          padding: 1rem 1.1rem;
        }
        .fs-bundle-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.45rem; }
        .fs-bundle-sheets { display: flex; flex-wrap: wrap; gap: 0.35rem; margin-top: 0.2rem; }
        .fs-bundle-sheet {
          font-family: var(--font-mono); font-size: 0.62rem; letter-spacing: 0.06em; text-transform: uppercase;
          color: var(--color-ink-2); background: var(--color-paper-2); border: 1px solid var(--color-rule);
          border-radius: 999px; padding: 0.25rem 0.6rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 220px;
        }
        .fs-bundle-sheet.more { color: var(--color-muted); }
        .fs-fab {
          position: fixed; right: 1.5rem; bottom: 1.5rem; width: 56px; height: 56px; border-radius: 999px;
          background: var(--color-accent); color: var(--color-on-accent); border: 0; font-size: 1.7rem; line-height: 1;
          cursor: pointer; box-shadow: var(--shadow-lift); z-index: 40;
        }
        .fs-fab:hover { background: var(--color-accent-deep); }

        .fs-bundle-search {
          width: 100%; background: var(--color-paper-2); border: 1px solid var(--color-rule);
          border-radius: var(--radius-input); padding: 0.65rem 0.8rem; font-family: var(--font-body);
          font-size: 0.9rem; color: var(--color-ink); margin-bottom: 0.8rem;
        }
        .fs-bundle-search:focus { outline: none; border-color: var(--color-accent-2); background: var(--color-paper); }
        .fs-bundle-picker { display: grid; gap: 0.4rem; max-height: 320px; overflow-y: auto; margin-bottom: 1rem; }
        .fs-bundle-option {
          display: flex; align-items: center; gap: 0.7rem; padding: 0.6rem 0.7rem;
          border: 1px solid var(--color-rule); border-radius: var(--radius-input); background: var(--color-paper);
          cursor: pointer;
        }
        .fs-bundle-option.sel { border-color: var(--color-accent-2); background: var(--color-tint-cyan); }
        .fs-bundle-option input { accent-color: var(--color-accent-2-deep); }
        .fs-bundle-option-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
        .fs-bundle-option-title { font-weight: 600; font-size: 0.9rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .fs-bundle-option-sub { font-family: var(--font-mono); font-size: 0.6rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--color-muted); }
        .fs-bundle-option-price { font-family: var(--font-mono); font-weight: 600; color: var(--color-ink); }

        .fs-bundle-summary { border: 1px dashed var(--color-rule-2); border-radius: var(--radius-input); padding: 0.75rem; margin-bottom: 1rem; }
        .fs-bundle-summary-count { font-family: var(--font-mono); font-size: 0.62rem; letter-spacing: 0.1em; text-transform: uppercase; color: var(--color-muted); }
        .fs-bundle-summary-list { display: flex; flex-wrap: wrap; gap: 0.35rem; margin-top: 0.5rem; }

        @media (max-width: 900px) { .fs-home-grid { grid-template-columns: 1fr; } }
        @media (max-width: 620px) {
          .fs-bundle-card { flex-direction: column; }
        }
      `}</style>

      <div className="ad-head">
        {view === "home" ? (
          <div>
            <h1 className="ad-title">Formula <span className="hl">Sheets</span></h1>
            <p className="ad-count">Pick a category to manage sheets and bundles.</p>
          </div>
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button className="ad-back-btn" onClick={goHome} aria-label="Back">←</button>
            <div>
              <h1 className="ad-title">
                {view === "sheets" ? `${sheetGradeFilter || "Formula"} ` : "Bundle "}
                <span className="hl">{view === "sheets" ? "Sheets" : "Manager"}</span>
              </h1>
              <p className="ad-count">
                {view === "sheets"
                  ? "Upload chapter-wise formula sheets, set grade & price."
                  : "Group formula sheets into purchasable bundles."}
              </p>
            </div>
          </div>
        )}
      </div>

      {error && <div className="ad-set-status err">{error}</div>}
      {saved && <div className="ad-set-status ok">{saved}</div>}

      {view === "home" && (
        <div className="fs-home-grid">
          <button className="fs-home-card" onClick={() => goSheets("Class 11 (Physics)")} type="button">
            <span className="fs-home-art"><CardArt name="class11" /></span>
            <span className="fs-home-body">
              <span className="fs-home-title">Class 11 <span className="hl">Formulae</span></span>
              <span className="fs-home-sub">Upload &amp; manage Class 11 sheets</span>
            </span>
          </button>
          <button className="fs-home-card" onClick={() => goSheets("Class 12 (Physics)")} type="button">
            <span className="fs-home-art"><CardArt name="class12" /></span>
            <span className="fs-home-body">
              <span className="fs-home-title">Class 12 <span className="hl">Formulae</span></span>
              <span className="fs-home-sub">Upload &amp; manage Class 12 sheets</span>
            </span>
          </button>
          <button className="fs-home-card" onClick={() => setView("bundles")} type="button">
            <span className="fs-home-art"><CardArt name="bundles" /></span>
            <span className="fs-home-body">
              <span className="fs-home-title"><span className="hl">Bundles</span></span>
              <span className="fs-home-sub">Package multiple sheets into one purchase</span>
            </span>
          </button>
        </div>
      )}

      {view === "sheets" && (
        <>
          <div className="fs-toolbar">
            <div className="fs-chips" role="tablist" aria-label="Filter by grade">
              <button
                type="button"
                className={`fs-chip${sheetGradeFilter === "" ? " active" : ""}`}
                onClick={() => setSheetGradeFilter("")}
              >
                All
              </button>
              {uniqueGrades.map((g) => (
                <button
                  key={g}
                  type="button"
                  className={`fs-chip${sheetGradeFilter === g ? " active" : ""}`}
                  onClick={() => setSheetGradeFilter(g)}
                >
                  {g}
                </button>
              ))}
            </div>
            <button className="ad-add-btn" type="button" onClick={() => openAddSheet(sheetGradeFilter || undefined)}>
              + Add sheet
            </button>
          </div>

          <div className="ad-sheets-list">
            {filteredSheets.length > 0 ? (
              filteredSheets.map(renderSheetCard)
            ) : (
              <div className="ad-empty">
                No sheets here yet. Tap <strong>+ Add sheet</strong> to upload one.
              </div>
            )}
          </div>
        </>
      )}

      {view === "bundles" && (
        <>
          <div className="fs-bundles-head">
            <p className="ad-count">
              {bundles.length} bundle{bundles.length === 1 ? "" : "s"} · {sheets.length} formula sheet{sheets.length === 1 ? "" : "s"} available
            </p>
          </div>
          <div className="fs-bundle-list">
            {bundlesLoading ? (
              <div className="ad-empty">Loading bundles…</div>
            ) : bundles.length === 0 ? (
              <div className="ad-empty">
                No bundles yet. Tap the <strong>+</strong> button to create one.
              </div>
            ) : (
              bundles.map((b) => (
                <article className="fs-bundle-card" key={b.id}>
                  <div className="fs-bundle-main">
                    <h2 className="ad-sheet-title">{b.name}</h2>
                    <div className="ad-sheet-meta">
                      <span className="ad-sheet-chip price tnum">₹{b.price}</span>
                      <span className="ad-sheet-chip">{b.sheetIds.length} sheet{b.sheetIds.length === 1 ? "" : "s"}</span>
                    </div>
                    <div className="fs-bundle-sheets">
                      {b.sheetIds.slice(0, 4).map((id) => (
                        <span className="fs-bundle-sheet" key={id}>
                          {sheetById.get(id)?.title || sheetById.get(id)?.chapter || "Unknown sheet"}
                        </span>
                      ))}
                      {b.sheetIds.length > 4 && (
                        <span className="fs-bundle-sheet more">+{b.sheetIds.length - 4} more</span>
                      )}
                    </div>
                  </div>
                  <div className="ad-sheet-actions" role="group" aria-label="Bundle actions">
                    <button className="ad-icon-btn" onClick={() => openEditBundle(b)} title="Edit bundle" aria-label={`Edit ${b.name}`}>
                      <SheetIcon name="edit" />
                    </button>
                    <button className="ad-icon-btn danger" onClick={() => setBundleDeleteId(b.id)} title="Delete bundle" aria-label={`Delete ${b.name}`}>
                      <SheetIcon name="trash" />
                    </button>
                  </div>
                </article>
              ))
            )}
          </div>
          <button className="fs-fab" type="button" onClick={openNewBundle} aria-label="New bundle">+</button>
        </>
      )}

      {/* Add / Edit modal */}
      <div className="ad-overlay" onClick={() => setOpen(false)} style={{ display: open ? "flex" : "none" }}>
        <div className="ad-modal" onClick={(e) => e.stopPropagation()}>
          <div className="ad-modal-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 18 }}>
            <h2 className="ad-form-title">
              {editingId ? "Edit" : "Upload"} formula <span className="hl">sheet</span>
            </h2>
            <button className="ad-close" onClick={() => setOpen(false)}>
              ×
            </button>
          </div>

          <form onSubmit={handleSubmit}>
            <div className="ad-row">
              <div className="ad-field" style={{ flex: 1 }}>
                <label>Chapter</label>
                <input
                  type="text"
                  maxLength={100}
                  value={chapter}
                  onChange={(e) => setChapter(e.target.value)}
                  placeholder="e.g. Mechanics — Kinematics"
                  aria-label="Chapter"
                />
              </div>
              <div className="ad-field" style={{ flex: "0 0 auto", width: 170 }}>
                <label>Grade</label>
                <div className="ad-grade-readonly">{grade || "—"}</div>
              </div>
            </div>
            <div className="ad-row">
              <div className="ad-field" style={{ flex: 1 }}>
                <label>Price (₹)</label>
                <input
                  required
                  type="number"
                  min="0"
                  step="1"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="0"
                  disabled={!validPrice}
                />
                {!price.trim() && <p className="ad-hint">Free if left empty.</p>}
                {price.trim() && !validPrice && <p className="ad-set-status err">Enter a valid number.</p>}
              </div>
              <div className="ad-field" style={{ flex: 1 }}>
                <label>Title</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Optional display title"
                />
              </div>
            </div>
            <div className="ad-field">
              <label>PDF file</label>
              <label className="ad-file" style={{ display: "block", marginTop: 8 }}>
                <input
                  type="file"
                  accept="application/pdf"
                  required={!editingId || !fileName}
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setFile(f);
                    setFileName(f ? f.name : "");
                  }}
                />
                {file && <p className="ad-hint">{file.name} · {humanSize(file.size)}</p>}
              </label>
              </div>

              <div className="ad-form-foot">
                <button className="btn btn--soft" onClick={() => setOpen(false)}>
                  Cancel
                </button>
                <button className="btn" onClick={handleSubmit}>
                  {editingId ? "Update sheet" : "Upload sheet"}
                </button>
              </div>
            </form>
          </div>
        </div>
 
      {upload && (
        <div className="ad-overlay" role="dialog" aria-modal="true" aria-labelledby="upload-dialog-title">
          <div className="ad-modal upload-card" style={{ maxWidth: 460 }}>
            <div className="ad-modal-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 18 }}>
              <h2 className="ad-form-title" id="upload-dialog-title">
                {editingId ? "Updating" : "Uploading"} <span className="hl">formula sheet</span>…
              </h2>
              <button className="ad-close" onClick={() => setUpload(null)} aria-label="Close upload dialog">
                ×
              </button>
            </div>
            {upload.phase === "uploading" && (
              <>
                <div className="upload-spin" aria-hidden="true" />
                <h2 className="ad-form-title upload-title" id="upload-dialog-title">
                  {upload.isEdit ? "Updating" : "Uploading"} <span className="hl">formula sheet</span>…
                </h2>
                <p className="upload-file">
                  <span className="upload-fname">{upload.title}</span>
                  <span className="upload-gchip">{upload.gradeLabel}</span>
                </p>
                <div className="up-track">
                  <div className="up-fill" style={{ transform: `scaleX(${upload.percent / 100})` }} />
                  <div className="up-pct">{Math.round(upload.percent)}%</div>
                </div>
              </>
            )}
            {upload.phase === "done" && (
              <>
                <div className="upload-ok" aria-hidden="true">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5" /></svg>
                </div>
                <h2 className="ad-form-title upload-title">
                  Formula sheet uploaded successfully
                </h2>
                <p className="upload-desc">
                  Your formula sheet has been uploaded successfully.
                </p>
                <button className="ad-btn-primary" onClick={() => setUpload(null)}>
                  Done
                </button>
              </>
            )}
            {upload.phase === "error" && (
              <>
                <div className="upload-err" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="8" r="7" />
                    <path d="M12 16v-8" />
                  </svg>
                </div>
                <h2 className="ad-form-title">Upload Failed</h2>
                <p className="upload-error">{upload.error}</p>
                <div className="ad-form-actions">
                  <button className="ad-btn ghost" onClick={() => setUpload(null)}>
                    Close
                  </button>
                  <button className="ad-btn" onClick={() => startUpload()}>
                    Try Again
                  </button>
                </div>
              </>
            )}
          </div>
          </div>
        )}

      {bundleDialogOpen && (
        <div className="ad-overlay" onClick={() => setBundleDialogOpen(false)}>
          <div className="ad-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ad-modal-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 18 }}>
              <h2 className="ad-form-title">
                {editingBundleId ? "Edit" : "New"} <span className="hl">bundle</span>
              </h2>
              <button className="ad-close" onClick={() => setBundleDialogOpen(false)} aria-label="Close bundle dialog">×</button>
            </div>

            {bundleStep === 1 ? (
              <>
                <input
                  className="fs-bundle-search"
                  type="text"
                  placeholder="Search formula sheets by title, chapter or grade…"
                  value={bundleSearch}
                  onChange={(e) => setBundleSearch(e.target.value)}
                />
                <div className="fs-bundle-picker">
                  {bundleSearchPool.length === 0 ? (
                    <div className="ad-empty">No formula sheets found.</div>
                  ) : (
                    bundleSearchPool.map((s) => {
                      const checked = bundleSheetIds.has(s.id);
                      return (
                        <label className={`fs-bundle-option${checked ? " sel" : ""}`} key={s.id}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setBundleSheetIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(s.id)) next.delete(s.id);
                                else next.add(s.id);
                                return next;
                              })
                            }
                          />
                          <span className="fs-bundle-option-main">
                            <span className="fs-bundle-option-title">{s.title || s.chapter}</span>
                            <span className="fs-bundle-option-sub">{s.grade || "Uncategorized"} · {s.chapter}</span>
                          </span>
                          <span className="fs-bundle-option-price">₹{s.price}</span>
                        </label>
                      );
                    })
                  )}
                </div>
                <div className="ad-form-foot">
                  <button className="btn btn--soft" onClick={() => setBundleDialogOpen(false)}>Cancel</button>
                  <button className="btn" disabled={bundleSheetIds.size === 0} onClick={confirmBundleSelection}>
                    Confirm selection ({bundleSheetIds.size})
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="ad-field">
                  <label>Bundle name</label>
                  <input
                    type="text"
                    value={bundleName}
                    onChange={(e) => setBundleName(e.target.value)}
                    placeholder="e.g. Class 11 Complete Pack"
                  />
                </div>
                <div className="ad-field">
                  <label>Bundle price (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={bundlePrice}
                    onChange={(e) => setBundlePrice(e.target.value)}
                    placeholder="0"
                  />
                </div>
                <div className="fs-bundle-summary">
                  <span className="fs-bundle-summary-count">
                    {bundleSheetIds.size} sheet{bundleSheetIds.size === 1 ? "" : "s"} selected
                  </span>
                  <div className="fs-bundle-summary-list">
                    {Array.from(bundleSheetIds).map((id) => (
                      <span className="fs-bundle-sheet" key={id}>
                        {sheetById.get(id)?.title || sheetById.get(id)?.chapter || "Unknown sheet"}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="ad-form-foot">
                  <button className="btn btn--soft" onClick={() => setBundleStep(1)}>Back</button>
                  <button className="btn" disabled={!bundleName.trim() || bundleSaving} onClick={saveBundle}>
                    {bundleSaving ? "Saving…" : editingBundleId ? "Save changes" : "Create bundle"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={bundleDeleteId !== null}
        title="Delete this bundle?"
        description="The formula sheets themselves are not deleted."
        confirmLabel="Delete"
        danger
        onCancel={() => setBundleDeleteId(null)}
        onConfirm={() => {
          const id = bundleDeleteId;
          setBundleDeleteId(null);
          if (id) void doDeleteBundle(id);
        }}
      />

      <ConfirmDialog
        open={deleteId !== null}
        title="Delete this formula sheet?"
        description="This cannot be undone."
        confirmLabel="Delete"
        danger
        onCancel={() => setDeleteId(null)}
        onConfirm={() => {
          const id = deleteId;
          setDeleteId(null);
          if (id) void doDelete(id);
        }}
      />
    </div>
  );
}
