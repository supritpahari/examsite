"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  fetchExamByCode,
  fetchExamQuestionIds,
  parseTakenOn,
  formatTakenOn,
  toLocalInputValue,
  type Exam,
} from "@/lib/exams";
import { onAuthState, getAuthInstance } from "@/lib/firebase/client";
import { getIdToken, type User } from "firebase/auth";
import { hasPaidExam } from "@/lib/exam-purchases";
import PhoneAuth from "../_components/PhoneAuth";
import { fetchProfile, saveProfileIfMissing } from "@/lib/profile";
import { NAME_MAX, validateName } from "@/lib/name";
import { hasAttemptByUid } from "@/lib/attempts";
import {
  normalizeRequiredQuestions,
  type ScoringResult,
} from "@/lib/scoring";
import type {
  ClientQuestion,
  ExamSnapshot,
  FinishPayload,
} from "@/lib/exam-sessions";
import {
  questionNeedsTranslation,
  translateQuestions,
  type TestLanguage,
} from "@/lib/translation";
import { getDeviceId } from "@/lib/session";
import { renderMathHtml, extractImageUrls } from "@/lib/render-math";
import FormulaMarks from "../_components/FormulaMarks";
import ConfirmDialog from "../_components/ConfirmDialog";
import QuestionImage from "../_components/QuestionImage";

/** Only the question data the browser needs — no answer keys, no clock. */
type RuntimeQuestion = ClientQuestion;

/** Translated text for one question, keyed by option id. */
interface TranslatedQuestionText {
  prompt: string;
  options: { id: string; text: string }[];
}

type PaletteState = "un" | "no" | "ans" | "mk" | "mkans";

function formatTime(totalSeconds: number): string {
  const s = Math.max(0, totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

const OPTION_KEYS = ["A", "B", "C", "D", "E", "F", "G", "H"];

/** Marks the one live server-side session for this browser tab. */
const ACTIVE_ATTEMPT_KEY = "examsite_active_attempt";

interface ActiveAttemptMarker {
  sessionId: string;
  code: string;
}

interface StartedPayload {
  status: "started";
  sessionId: string;
  serverNow: number;
  endsAt: number;
  exam: ExamSnapshot;
  questions: RuntimeQuestion[];
  name: string;
  language: TestLanguage;
}

function readActiveAttempt(): ActiveAttemptMarker | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_ATTEMPT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveAttemptMarker;
    return typeof parsed?.sessionId === "string" ? parsed : null;
  } catch {
    window.sessionStorage.removeItem(ACTIVE_ATTEMPT_KEY);
    return null;
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  const user = getAuthInstance().currentUser as User | null;
  if (!user) throw new Error("Please sign in with your phone.");
  const token = await getIdToken(user);
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
}

function OpensCountdown({ at }: { at: Date }) {
  const [now, setNow] = useState(() => Date.now());
  const reloadedRef = useRef(false);

  useEffect(() => {
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= at.getTime() && !reloadedRef.current) {
        reloadedRef.current = true;
        window.location.reload();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [at]);

  const remaining = Math.max(0, at.getTime() - now);
  const totalSeconds = Math.floor(remaining / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  const time = days > 0
    ? `${days}d ${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;

  return (
    <div className="v2-countdown" aria-live="polite">{time}</div>
  );
}

function ExamContent() {
  const searchParams = useSearchParams();
  const code = searchParams.get("id") ?? "";

  const [auth, setAuth] = useState<"loading" | "in" | "out">("loading");
  const [authDialogOpen, setAuthDialogOpen] = useState(false);
  useEffect(() => {
    // Students must arrive via Phone OTP. A persisted admin (password) session
    // must NOT unlock the exam — admin sign-in is not student phone verification.
    const unsub = onAuthState((u) => {
      const phoneVerified = Boolean(
        u && u.providerData?.some((p) => p.providerId === "phone")
      );
      setAuth(phoneVerified ? "in" : "out");
    });
    return unsub;
  }, []);

  // Prefill the lobby name from the account profile (only if untouched).
  useEffect(() => {
    if (auth !== "in") return;
    const uid = getAuthInstance().currentUser?.uid;
    if (!uid) return;
    fetchProfile(uid)
      .then((p) => {
        if (p?.name) setName((prev) => (prev.trim() ? prev : p.name));
      })
      .catch(() => {});
  }, [auth]);

  const [exam, setExam] = useState<Exam | null>(null);
  const [questionCount, setQuestionCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [paid, setPaid] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [stage, setStage] = useState<"lobby" | "test" | "result">("lobby");
  const [resumePhase, setResumePhase] = useState<"idle" | "checking" | "done" | "skipped">("idle");

  const [name, setName] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [language, setLanguage] = useState<TestLanguage>("en");
  const [translatedQuestions, setTranslatedQuestions] = useState<Record<string, TranslatedQuestionText>>({});
  const [translatingCurrent, setTranslatingCurrent] = useState(false);
  const [translateNotice, setTranslateNotice] = useState("");
  const pendingTranslationsRef = useRef<Set<string>>(new Set());

  const [deviceId] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    return getDeviceId();
  });
  const [attemptId, setAttemptId] = useState("");
  const [endsAt, setEndsAt] = useState(0);
  /** serverNow - Date.now(), refreshed by heartbeat so a changed system clock can't help. */
  const clockOffsetRef = useRef(0);
  const submittingRef = useRef(false);
  const lastSavedAnswersRef = useRef("");

  const [runtime, setRuntime] = useState<RuntimeQuestion[]>([]);
  const totalQuestions = runtime.length;

  const [scoring, setScoring] = useState<ScoringResult | null>(null);
  const [current, setCurrent] = useState(0);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [visited, setVisited] = useState<boolean[]>([]);
  const [marked, setMarked] = useState<boolean[]>([]);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [notYetLiveAt, setNotYetLiveAt] = useState<Date | null>(null);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [limitNudge, setLimitNudge] = useState(false);
  const [skipWarn, setSkipWarn] = useState<{ index: number; next: () => void } | null>(null);
  const [submitWarnOpen, setSubmitWarnOpen] = useState(false);
  const [focusWarnOpen, setFocusWarnOpen] = useState(false);
  const [showMobilePalette, setShowMobilePalette] = useState(false);
  const blurCountRef = useRef(0);

  // A marker in this tab means a test was started. A reload ALWAYS submits
  // that server-side session (using answers already saved on the server) —
  // it never re-enters the lobby or restarts the clock.
  useEffect(() => {
    if (auth !== "in") return;
    let active = true;
    // Defer phase updates out of the effect body so React doesn't cascade a
    // synchronous render from here.
    queueMicrotask(() => {
      if (!active) return;
      const marker = readActiveAttempt();
      if (!marker) {
        setResumePhase("skipped");
        return;
      }
      setResumePhase("checking");
      setLoading(true);
      void (async () => {
        try {
          const headers = await authHeaders();
          const res = await fetch("/api/exam/session/resume", {
            method: "POST",
            headers,
            body: JSON.stringify({ sessionId: marker.sessionId }),
          });
          const data = await res.json().catch(() => ({}));
          if (!active) return;
          window.sessionStorage.removeItem(ACTIVE_ATTEMPT_KEY);
          if (!res.ok || data.status === "not-found") {
            setResumePhase("skipped");
            return;
          }
          if (marker.code === code) {
            applyFinished(data as FinishPayload);
            setResumePhase("done");
          } else {
            // Marker belongs to a different exam — it has been submitted, so
            // just continue loading the exam in the current URL.
            setResumePhase("skipped");
          }
        } catch {
          if (!active) return;
          window.sessionStorage.removeItem(ACTIVE_ATTEMPT_KEY);
          setResumePhase("skipped");
        }
      })();
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth, code]);

  useEffect(() => {
    if (auth !== "in" || resumePhase !== "skipped") return; // wait for resume check
    let active = true;
    (async () => {
      try {
        const found = await fetchExamByCode(code);
        if (!active) return;
        if (!found) {
          setError(
            "We couldn't find an exam for this link. Double-check the code with your instructor."
          );
          setLoading(false);
          return;
        }
        if (found.status === "stopped") {
          setError(
            "This exam has been stopped by the instructor and is no longer accessible."
          );
          setExam(found);
          setLoading(false);
          return;
        }
        if (found.status === "scheduled") {
          const at = parseTakenOn(found.takenOn);
          if (at && Date.now() < at.getTime()) {
            setNotYetLiveAt(at);
            setLoading(false);
            return;
          }
        }
        const completesAt = parseTakenOn(found.completesAt ?? "");
        if (completesAt && Date.now() > completesAt.getTime()) {
          setError(
            "This exam has ended and is no longer accepting attempts."
          );
          setExam(found);
          setLoading(false);
          return;
        }
        const questionIds = await fetchExamQuestionIds(found.id);
        if (!active) return;
        if (questionIds.length === 0) {
          setError(
            "This exam has no questions yet. Ask your instructor to add some before you begin."
          );
          setExam(found);
          setLoading(false);
          return;
        }
        const uid = getAuthInstance().currentUser?.uid ?? "";
        if (uid) {
          const already = await hasAttemptByUid(found.id, uid);
          if (!active) return;
          if (already) {
            setError(
              "You already attempted this test. One attempt per candidate."
            );
            setExam(found);
            setLoading(false);
            return;
          }
        }
        setQuestionCount(questionIds.length);
        setExam(found);
        if (found.price > 0) {
          try {
            const isPaid = await hasPaidExam(found.id, uid);
            if (active) setPaid(isPaid);
          } catch {
            if (active) setPaid(false);
          }
        } else {
          if (active) setPaid(true);
        }
      } catch {
        if (!active) return;
        setError("Something went wrong loading the exam. Please try again.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [code, auth, resumePhase]);

  const requiredIds = useMemo(() => exam?.requiredQuestionIds ?? [], [exam]);
  const requiredCount = normalizeRequiredQuestions(exam?.requiredQuestions, questionCount);
  const bestNRule = requiredCount > 0 && requiredCount < questionCount;
  const attemptedCount = answers.filter((a) => a != null).length;
  const requiredIndexSet = useMemo(() => {
    const ids = new Set(requiredIds);
    const set = new Set<number>();
    runtime.forEach((q, i) => {
      if (ids.has(q.id)) set.add(i);
    });
    return set;
  }, [requiredIds, runtime]);
  const hasSpecificRequired = requiredIds.length > 0 && requiredIndexSet.size > 0;
  // At the cap, unanswered questions can still be viewed but not answered.
  // Clearing an existing answer frees a slot for a different question.
  const answersLocked = !hasSpecificRequired && bestNRule && attemptedCount >= requiredCount;
  const requiredAnswered = Array.from(requiredIndexSet).filter((i) => answers[i] != null).length;
  const unansweredRequired = requiredIndexSet.size - requiredAnswered;
  const hasRules = bestNRule || hasSpecificRequired;

  const [joinConfirmOpen, setJoinConfirmOpen] = useState(false);
  const loadRazorpay = (): Promise<void> => {
    if ((window as any).Razorpay) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Failed to load Razorpay"));
      document.head.appendChild(script);
    });
  };

  const handlePay = async () => {
    if (!exam || paying) return;
    const authInst = getAuthInstance();
    if (!authInst.currentUser) {
      setAuthDialogOpen(true);
      return;
    }
    setPayError(null);
    setPaying(true);
    try {
      const createRes = await fetch("/api/exam/payment/create-order", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${await getIdToken(authInst.currentUser as User)}`,
        },
        body: JSON.stringify({
          examId: exam.id,
          amount: exam.price,
          title: exam.title,
        }),
      });
      if (!createRes.ok) {
        const errData = await createRes.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to create payment order");
      }
      const { orderId, amount, currency, key } = await createRes.json();
      await loadRazorpay();

      await new Promise<void>((resolve, reject) => {
        const options = {
          key,
          amount,
          currency,
          name: "World of Physics",
          description: `Exam: ${exam.title}`,
          order_id: orderId,
          prefill: {
            contact: authInst.currentUser?.phoneNumber?.replace("+91", "") || "",
          },
          theme: { color: "#f39c12" },
          handler: async (response: any) => {
            try {
              const verifyRes = await fetch("/api/exam/payment/verify", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${await getIdToken(authInst.currentUser as User)}`,
                },
                body: JSON.stringify({
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_order_id: response.razorpay_order_id,
                  razorpay_signature: response.razorpay_signature,
                }),
              });
              if (!verifyRes.ok) {
                const errData = await verifyRes.json().catch(() => ({}));
                throw new Error(errData.error || "Payment verification failed");
              }
              setPaid(true);
              resolve();
            } catch (err) {
              reject(err);
            }
          },
          modal: {
            ondismiss: () => reject(new Error("Payment cancelled.")),
          },
        };
        const rzp = new (window as any).Razorpay(options);
        rzp.open();
      });
    } catch (err) {
      setPayError(err instanceof Error ? err.message : "Payment failed.");
    } finally {
      setPaying(false);
    }
  };

  function applyFinished(payload: FinishPayload) {
    window.sessionStorage.removeItem(ACTIVE_ATTEMPT_KEY);
    setAttemptId(payload.sessionId);
    setExam(payload.exam);
    setRuntime(payload.questions);
    setScoring(payload.scoring);
    setName(payload.name || name);
    setLanguage(payload.language || language);
    setStage("result");
    setLoading(false);
    setError(null);
    setJoinError(null);
    setActionError(null);
    setConfirmOpen(false);
    setSubmitWarnOpen(false);
    setJoinConfirmOpen(false);
  }

  function applyStarted(payload: StartedPayload) {
    const questions = payload.questions;
    window.sessionStorage.setItem(
      ACTIVE_ATTEMPT_KEY,
      JSON.stringify({ sessionId: payload.sessionId, code } satisfies ActiveAttemptMarker)
    );
    setAttemptId(payload.sessionId);
    setExam(payload.exam);
    setRuntime(questions);
    setAnswers(new Array(questions.length).fill(null));
    // CBT semantics: the first question opens immediately, so it is "visited".
    setVisited(questions.map((_, i) => i === 0));
    setMarked(new Array(questions.length).fill(false));
    setEndsAt(payload.endsAt);
    clockOffsetRef.current = payload.serverNow - Date.now();
    setSecondsLeft(Math.max(0, Math.ceil((payload.endsAt - Date.now()) / 1000)));
    setCurrent(0);
    setScoring(null);
    setActionError(null);
    setJoinError(null);
    setStage("test");
  }

  /** Save the current answer grid to the server. Expiry is decided there. */
  async function persistAnswers(
    currentAnswers: (number | null)[]
  ): Promise<{ ok: boolean; expired: boolean }> {
    if (!attemptId) return { ok: false, expired: false };
    try {
      const headers = await authHeaders();
      const res = await fetch("/api/exam/session/answers", {
        method: "POST",
        headers,
        body: JSON.stringify({ sessionId: attemptId, answers: currentAnswers }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, expired: false };
      if (data.status === "auto-submitted" || data.status === "submitted") {
        applyFinished(data as FinishPayload);
        return { ok: true, expired: true };
      }
      if (typeof data.serverNow === "number") {
        clockOffsetRef.current = data.serverNow - Date.now();
      }
      if (typeof data.endsAt === "number") setEndsAt(data.endsAt);
      return { ok: true, expired: false };
    } catch {
      return { ok: false, expired: false };
    }
  }

  async function join() {
    const checked = validateName(name);
    if (!checked.ok) {
      setJoinError(checked.error);
      return;
    }
    if (!exam || !agreed || questionCount === 0 || !deviceId || joining) return;
    setJoinError(null);
    setJoining(true);
    try {
      const headers = await authHeaders();
      const res = await fetch("/api/exam/session/start", {
        method: "POST",
        headers,
        body: JSON.stringify({
          code,
          sessionId: deviceId,
          name: checked.value,
          language,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setJoinError(data.error || "Could not start the test. Please try again.");
        return;
      }
      if (data.status === "started") {
        applyStarted(data as StartedPayload);
        // Adopt the lobby name as the account name only when the account has
        // none yet — never overwrite a name the student already saved.
        const uid = getAuthInstance().currentUser?.uid;
        if (uid) void saveProfileIfMissing(uid, checked.value).catch(() => {});
      } else if (data.status === "submitted" || data.status === "auto-submitted") {
        applyFinished(data as FinishPayload);
      }
    } catch (err) {
      setJoinError(
        err instanceof Error ? err.message : "Could not start the test. Check your connection."
      );
    } finally {
      setJoining(false);
    }
  }

  async function submit() {
    if (!attemptId || submittingRef.current) return;
    submittingRef.current = true;
    setActionError(null);
    try {
      // Flush the last answer changes; the server ignores them after the
      // deadline and submits with its own last saved snapshot instead.
      const saved = await persistAnswers(answers);
      if (saved.expired) return;
      if (!saved.ok) {
        setActionError("Could not save your latest answers. Please try submitting again.");
        return;
      }
      const headers = await authHeaders();
      const res = await fetch("/api/exam/session/submit", {
        method: "POST",
        headers,
        body: JSON.stringify({ sessionId: attemptId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(data.error || "Could not submit the test. Please try again.");
        return;
      }
      applyFinished(data as FinishPayload);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not submit the test. Check your connection."
      );
    } finally {
      submittingRef.current = false;
      setConfirmOpen(false);
      setSubmitWarnOpen(false);
    }
  }

  // Disable right-click / context menu while the test is active
  useEffect(() => {
    if (stage !== "test") return;
    const block = (e: MouseEvent) => {
      e.preventDefault();
      return false;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "ContextMenu" ||
        (e.key === "F12") ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "u")
      ) {
        e.preventDefault();
      }
    };
    const onBlur = () => {
      blurCountRef.current += 1;
      if (blurCountRef.current >= 2) {
        void submit();
      } else {
        setFocusWarnOpen(true);
      }
    };
    window.addEventListener("contextmenu", block);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("contextmenu", block);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onBlur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  // Clock is derived from the server's endsAt, never from a local countdown
  // that could be reset by reloading or changing the device time.
  useEffect(() => {
    if (stage !== "test" || !endsAt) return;
    const tick = () => {
      const remaining = Math.max(
        0,
        Math.ceil((endsAt - (Date.now() + clockOffsetRef.current)) / 1000)
      );
      setSecondsLeft(remaining);
      if (remaining <= 0) void submit();
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, endsAt]);

  // Periodic server-time sync. It corrects a tampered system clock and also
  // finalises the test if the deadline passed while the tab was in background.
  useEffect(() => {
    if (stage !== "test" || !attemptId) return;
    let active = true;
    const sync = async () => {
      try {
        const headers = await authHeaders();
        const res = await fetch(
          `/api/exam/session/heartbeat?sessionId=${encodeURIComponent(attemptId)}`,
          { headers }
        );
        const data = await res.json().catch(() => ({}));
        if (!active || !res.ok) return;
        if (data.status === "in_progress") {
          clockOffsetRef.current = data.serverNow - Date.now();
          if (typeof data.endsAt === "number") setEndsAt(data.endsAt);
          return;
        }
        if (data.status === "submitted" || data.status === "auto-submitted") {
          applyFinished(data as FinishPayload);
        }
      } catch {
        /* transient sync failures are harmless — answers still autosave */
      }
    };
    void sync();
    const id = window.setInterval(() => void sync(), 10_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, attemptId]);

  // Debounced answer autosave, so a reload submits the work already done.
  useEffect(() => {
    if (stage !== "test" || !attemptId) return;
    const serialized = JSON.stringify(answers);
    if (serialized === lastSavedAnswersRef.current) return;
    const id = window.setTimeout(() => {
      lastSavedAnswersRef.current = serialized;
      void persistAnswers(answers);
    }, 400);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers, stage, attemptId]);

  // Brief highlight when a student tries to answer beyond the N cap.
  useEffect(() => {
    if (!limitNudge) return;
    const t = window.setTimeout(() => setLimitNudge(false), 3000);
    return () => window.clearTimeout(t);
  }, [limitNudge]);

  // Prevent background scroll when mobile palette drawer open
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (showMobilePalette) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => { document.body.style.overflow = prev; };
    } else {
      document.body.style.overflow = "";
    }
  }, [showMobilePalette]);

  const goTo = (idx: number) => {
    setVisited((v) => {
      const next = [...v];
      next[idx] = true;
      return next;
    });
    setCurrent(idx);
  };

  /** Leaving a blank compulsory question needs an explicit acknowledgement. */
  const guardSkip = (idx: number, next: () => void) => {
    if (hasSpecificRequired && requiredIndexSet.has(idx) && answers[idx] == null) {
      setSkipWarn({ index: idx, next });
    } else {
      next();
    }
  };

  const visit = (idx: number) => guardSkip(current, () => goTo(idx));

  const selectOption = (optIdx: number) => {
    // Once N questions are answered, no *new* question can be attempted.
    // The N answered ones remain editable (clicking a selected option clears it).
    if (answersLocked && answers[current] == null) {
      setLimitNudge(true);
      return;
    }
    const apply = () => {
      setAnswers((a) => {
        const next = [...a];
        // NTA CBT behaviour: clicking the selected option again clears it.
        next[current] = next[current] === optIdx ? null : optIdx;
        return next;
      });
      setVisited((v) => {
        if (v[current]) return v;
        const next = [...v];
        next[current] = true;
        return next;
      });
    };
    if (hasSpecificRequired && requiredIndexSet.has(current) && answers[current] === optIdx) {
      setSkipWarn({ index: current, next: apply });
    } else {
      apply();
    }
  };

  const clearResponse = () => {
    const apply = () =>
      setAnswers((a) => {
        const next = [...a];
        next[current] = null;
        return next;
      });
    if (hasSpecificRequired && requiredIndexSet.has(current) && answers[current] != null) {
      setSkipWarn({ index: current, next: apply });
    } else {
      apply();
    }
  };

  const markAndNext = () => {
    const next = () => {
      setMarked((m) => {
        const updated = [...m];
        updated[current] = !updated[current];
        return updated;
      });
      if (current < totalQuestions - 1) goTo(current + 1);
    };
    guardSkip(current, next);
  };

  const saveAndNext = () => {
    // Answers are recorded as soon as an option is clicked; "Save & Next"
    // commits and moves on, as in the CBT interface.
    guardSkip(current, () => {
      if (current < totalQuestions - 1) goTo(current + 1);
    });
  };

  const requestSubmit = () => {
    if (hasSpecificRequired && unansweredRequired > 0) setSubmitWarnOpen(true);
    else setConfirmOpen(true);
  };

  const paletteState = (idx: number): PaletteState => {
    const answered = answers[idx] != null;
    if (marked[idx]) return answered ? "mkans" : "mk";
    if (answered) return "ans";
    if (visited[idx]) return "no";
    return "un";
  };

  const statusCounts = useMemo(() => {
    const c: Record<PaletteState, number> = { un: 0, no: 0, ans: 0, mk: 0, mkans: 0 };
    for (let i = 0; i < runtime.length; i++) c[paletteState(i)]++;
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runtime, answers, visited, marked]);

  // Translate the question currently on screen, on demand. Nothing is
  // translated at join time, so the test starts instantly.
  useEffect(() => {
    if (stage !== "test" || runtime.length === 0) return;
    const q = runtime[current];
    if (!q || !questionNeedsTranslation([q], language)) return;
    if (translatedQuestions[q.id] || pendingTranslationsRef.current.has(q.id)) return;

    let active = true;
    pendingTranslationsRef.current.add(q.id);
    setTranslatingCurrent(true);
    translateQuestions([q], language)
      .then(({ questions }) => {
        if (!active) return;
        if (questions[0]) {
          setTranslatedQuestions((prev) => ({ ...prev, [q.id]: questions[0] }));
          setTranslateNotice("");
        }
      })
      .catch(() => {
        if (active) {
          setTranslateNotice("Could not translate this question — showing the original text.");
        }
      })
      .finally(() => {
        pendingTranslationsRef.current.delete(q.id);
        if (pendingTranslationsRef.current.size === 0) setTranslatingCurrent(false);
      });

    return () => {
      active = false;
    };
  }, [stage, current, language, runtime, translatedQuestions]);

  if (auth === "loading" || resumePhase === "checking") {
    return (
      <div className="v2-center">
        <div className="v2-loading">
          {resumePhase === "checking" ? "Checking your test session…" : "Loading…"}
        </div>
      </div>
    );
  }

  if (auth === "out") {
    return (
      <div className="v2-center" style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <PhoneAuth dialog onClose={() => setAuthDialogOpen(false)} />
      </div>
    );
  }

  return (
    <div className="v2-root">
      <style>{CSS}</style>

      {loading && (
        <div className="v2-center">
          <div className="v2-loading">Loading your exam…</div>
        </div>
      )}

      {!loading && notYetLiveAt && (
        <div className="v2-center">
          <div className="v2-lobby-card">
            <div className="v2-cta-num">Scheduled</div>
            <h1 className="v2-lobby-title">Not yet <span className="hl">live</span></h1>
            <p className="v2-lobby-desc">
              This exam opens on <strong>{formatTakenOn(toLocalInputValue(notYetLiveAt))}</strong>.
              Keep this page open — it will refresh automatically when the exam goes live.
            </p>
            <OpensCountdown at={notYetLiveAt} />
            <div className="v2-actions-note">The countdown is to the scheduled time set by your instructor.</div>
            <Link href="/" className="btn btn--soft" style={{ marginTop: "var(--space-md)" }}>
              Back home
            </Link>
          </div>
        </div>
      )}

      {!loading && error && (
        <div className="v2-center">
          <div className="v2-lobby-card">
            <div className="v2-cta-num">Not found</div>
            <h1 className="v2-lobby-title">
              Exam <span className="hl">unavailable</span>
            </h1>
            <p className="v2-lobby-desc">{error}</p>
            <Link href="/" className="btn">
              Return home
            </Link>
          </div>
        </div>
      )}

      {!loading && !error && exam && stage === "lobby" && exam.price > 0 && !paid && (
        <div className="v2-center">
          <div className="v2-lobby-card">
            <div className="v2-cta-num">Payment required</div>
            <h1 className="v2-lobby-title">{exam.title}</h1>
            <p className="v2-lobby-desc">
              This is a paid test. Complete the payment of ₹{exam.price} to
              unlock and start the exam.
            </p>
            {payError && <div className="v2-error" style={{ color: "var(--color-danger)" }}>{payError}</div>}
            <button className="btn v2-join" disabled={paying} onClick={handlePay}>
              {paying ? "Processing…" : `Pay ₹${exam.price} & start`}
            </button>
          </div>
        </div>
      )}

      {!loading && !error && exam && stage === "lobby" && !(exam.price > 0 && !paid) && (
        <Lobby
          exam={exam}
          questionCount={questionCount}
          error={joinError}
          joining={joining}
          requiredCount={hasSpecificRequired ? requiredIndexSet.size : requiredCount}
          requiredQuestionIds={requiredIds}
          name={name}
          setName={setName}
          agreed={agreed}
          setAgreed={setAgreed}
          language={language}
          setLanguage={setLanguage}
          onJoin={() => setJoinConfirmOpen(true)}
        />
      )}

      <ConfirmDialog
        open={joinConfirmOpen}
        title="Join the test?"
        description="Once you join, the server starts the clock. Questions are randomized and there's no pausing — refreshing the page will submit your test."
        confirmLabel="Join now"
        onCancel={() => setJoinConfirmOpen(false)}
        onConfirm={() => {
          setJoinConfirmOpen(false);
          void join();
        }}
      />

      <ConfirmDialog
        open={skipWarn !== null}
        title="Compulsory question"
        description={
          skipWarn
            ? `Question ${skipWarn.index + 1} is compulsory. If you leave it unanswered, ${runtime[skipWarn.index]?.negative ?? 0} negative marks will be deducted when you submit.`
            : ""
        }
        confirmLabel="Leave anyway"
        cancelLabel="Answer it"
        danger
        onCancel={() => setSkipWarn(null)}
        onConfirm={() => {
          const next = skipWarn?.next;
          setSkipWarn(null);
          next?.();
        }}
      />

      <ConfirmDialog
        open={submitWarnOpen}
        title="Compulsory questions unanswered"
        description={`You have ${unansweredRequired} compulsory question${unansweredRequired === 1 ? "" : "s"} unanswered. They will be treated as wrong and negative marks will be deducted.`}
        confirmLabel="Submit anyway"
        cancelLabel="Go back"
        danger
        onCancel={() => setSubmitWarnOpen(false)}
        onConfirm={() => {
          setSubmitWarnOpen(false);
          setConfirmOpen(true);
        }}
      />

      {!loading && !error && exam && stage === "test" && runtime.length > 0 && (
        (() => {
          const baseQuestion = runtime[current];
          const translated = translatedQuestions[baseQuestion.id];
          const currentQuestion: RuntimeQuestion = {
            ...baseQuestion,
            prompt: translated?.prompt ?? baseQuestion.prompt,
            options: baseQuestion.options.map((o) => ({
              ...o,
              text: translated?.options.find((t) => t.id === o.id)?.text ?? o.text,
            })),
          };
          const imageUrls = [
            ...(currentQuestion.imageUrl ? [currentQuestion.imageUrl] : []),
            ...extractImageUrls(currentQuestion.prompt),
          ].filter((u, i, arr) => arr.indexOf(u) === i);
          const initials =
            (name.trim().split(/\s+/) ?? [])
              .slice(0, 2)
              .map((w) => w[0]?.toUpperCase() ?? "")
              .join("") || "C";
          const lastQ = current === totalQuestions - 1;
          const firstQ = current === 0;
          return (
            <div className="cbt-app">
              {/* ---------- Header ---------- */}
              <header className="cbt-header">
                <div className="cbt-brand">
                  <div className="cbt-brand-org">World of Physics · Online Examination</div>
                  <div className="cbt-brand-exam">{exam.title}</div>
                  <div className="cbt-brand-sub">
                    Subject: {exam.subject} &nbsp;·&nbsp; Code: {exam.code}
                  </div>
                </div>
                <div className="cbt-head-right">
                  <div className="cbt-cand">
                    <div className="cbt-avatar" aria-hidden="true">{initials}</div>
                    <div className="cbt-cand-meta">
                      <span className="cbt-cand-label">Candidate Name</span>
                      <span className="cbt-cand-name">{name.trim() || "\u2014"}</span>
                    </div>
                  </div>
                  <div className={`cbt-timer${secondsLeft <= 300 ? " warn" : ""}`}>
                    <span className="cbt-timer-label">Time Left</span>
                    <span className="cbt-timer-val">{formatTime(secondsLeft)}</span>
                  </div>
                  <button
                    type="button"
                    className="cbt-pal-toggle"
                    onClick={() => setShowMobilePalette(true)}
                    aria-label="Open question palette"
                  >
                    &#8857;
                  </button>
                </div>
              </header>

              {/* ---------- Section tabs ---------- */}
              <nav className="cbt-tabs">
                <span className="cbt-tab active">
                  {exam.subject}
                  <i className="cbt-tab-n">{totalQuestions}</i>
                </span>
                <span className="cbt-tabs-info">
                  Marking: +{currentQuestion.marks}
                  {currentQuestion.negative > 0 ? ` / \u2212${currentQuestion.negative}` : ""}
                  &nbsp;·&nbsp; MCQ (single correct)
                  {hasRules && ` · ${hasSpecificRequired ? requiredIndexSet.size : requiredCount} required questions`}
                </span>
              </nav>

              {/* ---------- Main ---------- */}
              <div className="cbt-main">
                <section className="cbt-qcol">
                  {actionError && (
                    <div className="v2-error" style={{ color: "var(--color-danger)", marginBottom: "0.75rem" }}>
                      {actionError}
                    </div>
                  )}
                  {(translatingCurrent || translateNotice) && (
                    <div
                      className={`cbt-translate-status${translateNotice ? " warn" : ""}`}
                      role="status"
                    >
                      {translateNotice || "Translating this question…"}
                    </div>
                  )}
                  {answersLocked && (
                    <div
                      className={`cbt-limit-banner${limitNudge ? " nudge" : ""}`}
                      role="status"
                    >
                      {limitNudge
                        ? `You have already attempted ${requiredCount} questions. Clear one of your answers to choose a different question, then submit.`
                        : `You have attempted all ${requiredCount} required questions. Further answers are locked — review or clear your answers, then submit when ready.`}
                    </div>
                  )}
                  {hasSpecificRequired && (
                    <div className="cbt-limit-banner" role="status">
                      Compulsory questions: {requiredAnswered} of {requiredIndexSet.size} answered.
                      Unanswered ones are treated as wrong and carry negative marks.
                    </div>
                  )}
                  <div className="cbt-qhead">
                    <div className="cbt-qno">
                      Question No. {current + 1}
                      {hasSpecificRequired && requiredIndexSet.has(current) && (
                        <span className="cbt-flag" title="Compulsory question">Required</span>
                      )}
                      {marked[current] && (
                        <span className="cbt-flag" title="Marked for review">&#9873; Marked for Review</span>
                      )}
                    </div>
                    <div className="cbt-marks">
                      <span className="cbt-mk-chip pos">+{currentQuestion.marks}</span>
                      {currentQuestion.negative > 0 && (
                        <span className="cbt-mk-chip neg">{"\u2212"}{currentQuestion.negative}</span>
                      )}
                    </div>
                  </div>

                  <div className="cbt-qbody">
                    <p
                      className="cbt-qtext"
                      dangerouslySetInnerHTML={{
                        __html: renderMathHtml(currentQuestion.prompt),
                      }}
                    />

                    {imageUrls.length > 0 && (
                      <div className="cbt-qimgs">
                        {imageUrls.map((src, i) => (
                          <QuestionImage
                            key={`${src}-${i}`}
                            src={src}
                            alt="Question diagram"
                            className="cbt-qimg"
                          />
                        ))}
                      </div>
                    )}

                    <div className="cbt-opts">
                      {currentQuestion.options.map((opt, i) => {
                        const selected = answers[current] === i;
                        const locked = answersLocked && answers[current] == null;
                        return (
                          <div
                            key={opt.id}
                            className={`cbt-opt${selected ? " sel" : ""}${locked ? " locked" : ""}`}
                            onClick={() => selectOption(i)}
                            role="button"
                            tabIndex={0}
                            aria-pressed={selected}
                            aria-disabled={locked}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") selectOption(i);
                            }}
                          >
                            <span className="cbt-radio" aria-hidden="true" />
                            <span className="cbt-opt-key">{OPTION_KEYS[i]}.</span>
                            <div className="cbt-opt-main">
                              <div
                                className="cbt-opt-t"
                                dangerouslySetInnerHTML={{ __html: renderMathHtml(opt.text) }}
                              />
                              {opt.imageUrl && (
                                <QuestionImage
                                  className="cbt-opt-img"
                                  src={opt.imageUrl}
                                  alt={`Option ${OPTION_KEYS[i]}`}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Compact actions for small screens */}
                    <div className="cbt-m-actions">
                      <button type="button" className="cbt-btn cbt-mark" onClick={markAndNext}>
                        Mark for Review &amp; Next
                      </button>
                      <button
                        type="button"
                        className="cbt-btn cbt-clear"
                        onClick={clearResponse}
                        disabled={answers[current] == null}
                      >
                        Clear Response
                      </button>
                      <button
                        type="button"
                        className="cbt-btn cbt-save"
                        onClick={saveAndNext}
                        disabled={lastQ}
                      >
                        Save &amp; Next
                      </button>
                    </div>
                  </div>

                  {/* ---------- Action bar ---------- */}
                  <footer className="cbt-actions">
                    <div className="cbt-actions-l">
                      <button type="button" className="cbt-btn cbt-mark" onClick={markAndNext}>
                        Mark for Review &amp; Next
                      </button>
                      <button
                        type="button"
                        className="cbt-btn cbt-clear"
                        onClick={clearResponse}
                        disabled={answers[current] == null}
                      >
                        Clear Response
                      </button>
                    </div>
                    <div className="cbt-actions-r">
                      <button
                        type="button"
                        className="cbt-btn cbt-back"
                        onClick={() => visit(current - 1)}
                        disabled={firstQ}
                      >
                        &lt; Back
                      </button>
                      <button
                        type="button"
                        className="cbt-btn cbt-save"
                        onClick={saveAndNext}
                        disabled={lastQ}
                      >
                        Save &amp; Next
                      </button>
                    </div>
                  </footer>
                </section>

                {/* ---------- Palette sidebar ---------- */}
                <aside className={`cbt-side${showMobilePalette ? " open" : ""}`}>
                  <div className="cbt-side-head">
                    <span>Question Palette</span>
                    <button
                      type="button"
                      className="cbt-side-close"
                      onClick={() => setShowMobilePalette(false)}
                      aria-label="Close question palette"
                    >
                      &times;
                    </button>
                  </div>
                  <div className="cbt-side-scroll">
                    <div className="cbt-legend">
                      <div className="cbt-legend-title">Legend</div>
                      <div className="cbt-legend-grid">
                        <span className="cbt-lg">
                          <i className="cbt-sw un">1</i> Not Visited
                        </span>
                        <span className="cbt-lg">
                          <i className="cbt-sw no">2</i> Not Answered
                        </span>
                        <span className="cbt-lg">
                          <i className="cbt-sw ans">3</i> Answered
                        </span>
                        <span className="cbt-lg">
                          <i className="cbt-sw mk">4</i> Marked for Review
                        </span>
                        <span className="cbt-lg wide">
                          <i className="cbt-sw mkans">5</i> Answered &amp; Marked for Review
                          <em>(will be considered for evaluation)</em>
                        </span>
                      </div>
                    </div>

                    <div className="cbt-pal-title">
                      {exam.subject} &mdash; Section A
                    </div>
                    <div className="cbt-pal">
                      {runtime.map((_, i) => {
                        const st = paletteState(i);
                        const isCurrent = i === current;
                        const locked = answersLocked && answers[i] == null;
                        return (
                          <button
                            type="button"
                            key={i}
                            className={`cbt-pb ${st}${isCurrent ? " cur" : ""}${locked ? " locked" : ""}${hasSpecificRequired && requiredIndexSet.has(i) ? " req" : ""}`}
                            onClick={() => {
                              visit(i);
                              setShowMobilePalette(false);
                            }}
                            aria-label={`Question ${i + 1}${locked ? " (locked — answer limit reached)" : ""}`}
                          >
                            {i + 1}
                          </button>
                        );
                      })}
                    </div>

                    <div className="cbt-sum-mini">
                      <span>
                        <b>{statusCounts.ans + statusCounts.mkans}</b> answered
                      </span>
                      <span>
                        <b>{statusCounts.no}</b> not answered
                      </span>
                      <span>
                        <b>{statusCounts.mk + statusCounts.mkans}</b> marked
                      </span>
                    </div>
                  </div>
                  <div className="cbt-side-foot">
                    <button
                      type="button"
                      className="cbt-btn cbt-clear cbt-side-btn"
                      onClick={() => setInstructionsOpen(true)}
                    >
                      Instructions
                    </button>
                    <button
                      type="button"
                      className="cbt-btn cbt-submit cbt-side-btn"
                      onClick={requestSubmit}
                    >
                      Submit
                    </button>
                  </div>
                </aside>
              </div>

              {showMobilePalette && (
                <div
                  className="cbt-backdrop"
                  onClick={() => setShowMobilePalette(false)}
                />
              )}

              {/* Mobile bottom navigation */}
              <div className="cbt-mobile-nav">
                <button
                  type="button"
                  onClick={() => visit(current - 1)}
                  disabled={firstQ}
                  aria-label="Previous question"
                >
                  &#9664;
                </button>
                <button
                  type="button"
                  className="mid"
                  onClick={() => setShowMobilePalette(true)}
                >
                  Q {current + 1} / {totalQuestions} &nbsp;·&nbsp; Palette
                </button>
                <button
                  type="button"
                  onClick={() => visit(current + 1)}
                  disabled={lastQ}
                  aria-label="Next question"
                >
                  &#9654;
                </button>
                <button
                  type="button"
                  className="mid cbt-submit-mobile"
                  onClick={requestSubmit}
                >
                  Submit
                </button>
              </div>
            </div>
          );
        })()
      )}

      {!loading && !error && exam && stage === "result" && (
        <SubmittedScreen
          exam={exam}
          name={name}
          runtime={runtime}
          scoring={scoring}
          translatedQuestions={translatedQuestions}
        />
      )}

      {confirmOpen && (
        <div className="cbt-overlay" onClick={() => setConfirmOpen(false)}>
          <div className="cbt-modal" onClick={(e) => e.stopPropagation()}>
            <div className="cbt-modal-head">Submit Test</div>
            <div className="cbt-modal-body">
              <p className="cbt-modal-note">
                You are about to submit your test. Please review the summary
                of your responses below.
              </p>
              <table className="cbt-sum">
                <tbody>
                  <tr>
                    <th>
                      <i className="cbt-sw un" aria-hidden="true" /> Not Visited
                    </th>
                    <td>{statusCounts.un}</td>
                  </tr>
                  <tr>
                    <th>
                      <i className="cbt-sw no" aria-hidden="true" /> Not Answered
                    </th>
                    <td>{statusCounts.no}</td>
                  </tr>
                  <tr>
                    <th>
                      <i className="cbt-sw ans" aria-hidden="true" /> Answered
                    </th>
                    <td>{statusCounts.ans}</td>
                  </tr>
                  <tr>
                    <th>
                      <i className="cbt-sw mk" aria-hidden="true" /> Marked for Review
                    </th>
                    <td>{statusCounts.mk}</td>
                  </tr>
                  <tr>
                    <th>
                      <i className="cbt-sw mkans" aria-hidden="true" /> Answered &amp;
                      Marked for Review
                    </th>
                    <td>{statusCounts.mkans}</td>
                  </tr>
                  <tr className="cbt-sum-total">
                    <th>Total Questions</th>
                    <td>{totalQuestions}</td>
                  </tr>
                </tbody>
              </table>
              {hasRules && (
                <p className="cbt-modal-note">
                  {hasSpecificRequired ? (
                    <>
                      This test has {requiredIndexSet.size} compulsory questions.
                      {unansweredRequired > 0
                        ? ` ${unansweredRequired} are still unanswered and will be treated as wrong, deducting negative marks.`
                        : " All compulsory questions are answered."}{" "}
                      You can still change or clear answers before submitting.
                    </>
                  ) : (
                    <>
                      This test requires {requiredCount} answers. You have answered{" "}
                      {statusCounts.ans + statusCounts.mkans} of {totalQuestions}. You
                      can still change or clear an answer before submitting.
                    </>
                  )}
                </p>
              )}
              <p className="cbt-modal-warn">
                Once submitted, you cannot return to this test.
              </p>
            </div>
            <div className="cbt-modal-foot">
              <button
                type="button"
                className="cbt-btn cbt-clear"
                onClick={() => setConfirmOpen(false)}
              >
                No
              </button>
              <button type="button" className="cbt-btn cbt-save" onClick={submit}>
                Submit
              </button>
            </div>
          </div>
        </div>
      )}

      {focusWarnOpen && (
        <div className="cbt-overlay" onClick={() => setFocusWarnOpen(false)}>
          <div className="cbt-modal" onClick={(e) => e.stopPropagation()}>
            <div className="cbt-modal-head cbt-modal-head-warn">
              &#9888; Test Window Focus Lost
            </div>
            <div className="cbt-modal-body">
              <p className="cbt-modal-note">
                You left the test window. This activity has been recorded. If
                you leave again, your test will be submitted automatically.
              </p>
            </div>
            <div className="cbt-modal-foot">
              <button
                type="button"
                className="cbt-btn cbt-save"
                onClick={() => setFocusWarnOpen(false)}
              >
                Return to Test
              </button>
            </div>
          </div>
        </div>
      )}

      {instructionsOpen && (
        <div className="cbt-overlay" onClick={() => setInstructionsOpen(false)}>
          <div className="cbt-modal cbt-modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="cbt-modal-head">General Instructions</div>
            <div className="cbt-modal-body cbt-instr-body">
              <ul className="cbt-instr">
                <li>
                  The clock is set at the server. The countdown timer at the
                  top right corner of the screen will display the remaining
                  time available for you to complete the examination. When the
                  timer reaches zero, the examination will end by itself.
                </li>
                <li>
                  The Question Palette displayed on the right side of the
                  screen will show the status of each question using one of the
                  following symbols:
                  <div className="cbt-legend-grid cbt-instr-legend">
                    <span className="cbt-lg">
                      <i className="cbt-sw un">1</i> Not Visited
                    </span>
                    <span className="cbt-lg">
                      <i className="cbt-sw no">2</i> Not Answered
                    </span>
                    <span className="cbt-lg">
                      <i className="cbt-sw ans">3</i> Answered
                    </span>
                    <span className="cbt-lg">
                      <i className="cbt-sw mk">4</i> Marked for Review
                    </span>
                    <span className="cbt-lg wide">
                      <i className="cbt-sw mkans">5</i> Answered &amp; Marked for
                      Review (will be considered for evaluation)
                    </span>
                  </div>
                </li>
                <li>
                  You can click any of the question numbers in the palette to
                  go to that question directly.
                </li>
                <li>
                  Click an option to select it as your answer; click the same
                  option again (or <b>Clear Response</b>) to remove it. Use{" "}
                  <b>Save &amp; Next</b> to save your answer and move to the
                  next question.
                </li>
                <li>
                  <b>Mark for Review &amp; Next</b> flags a question for later
                  review and moves to the next question.
                </li>
                <li>
                  Each correct answer awards the marks shown next to the
                  question; an incorrect answer deducts the negative marks
                  shown.
                </li>
                {hasSpecificRequired && (
                  <li>
                    <b>Compulsory questions</b> are marked Required and outlined
                    in the question palette. You must answer all{" "}
                    {requiredIndexSet.size} of them. If you try to skip one, you
                    will be warned; leaving it blank deducts its negative marks.
                    Other questions are optional and do not affect your score.
                  </li>
                )}
                {!hasSpecificRequired && bestNRule && (
                  <li>
                    You must attempt {requiredCount} questions. Once you have
                    answered {requiredCount}, the remaining questions are locked
                    and you must submit. You may still change or clear any of
                    your answers before submitting.
                  </li>
                )}
                <li>
                  Do not refresh the page or close the tab &mdash; refreshing
                  submits your test automatically with the answers saved so far.
                  Leaving the test window repeatedly will also submit your test.
                </li>
                <li>
                  Click <b>Submit</b> only after attempting all the questions
                  you wish to answer.
                </li>
              </ul>
            </div>
            <div className="cbt-modal-foot">
              <button
                type="button"
                className="cbt-btn cbt-save"
                onClick={() => setInstructionsOpen(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Lobby({
  exam,
  questionCount,
  requiredCount,
  requiredQuestionIds,
  name,
  setName,
  agreed,
  setAgreed,
  language,
  setLanguage,
  error,
  joining,
  onJoin,
}: {
  exam: Exam;
  questionCount: number;
  requiredCount: number;
  requiredQuestionIds: string[];
  name: string;
  setName: (v: string) => void;
  agreed: boolean;
  setAgreed: (v: boolean) => void;
  language: TestLanguage;
  setLanguage: (v: TestLanguage) => void;
  error: string | null;
  joining: boolean;
  onJoin: () => void;
}) {
  const nameCheck = validateName(name);
  const canJoin = nameCheck.ok && agreed;
  return (
    <div className="v2-center">
      <div className="v2-lobby-card">
        <div className="v2-account-row">
          <span className="v2-account-chip">Phone verified</span>
          <Link href="/account" className="v2-account-link">
            My account →
          </Link>
        </div>
        <div className="v2-cta-num">Before you begin</div>
        <h1 className="v2-lobby-title">{exam.title}</h1>
        <p className="v2-lobby-desc">
          Read the instructions carefully. Once you join, the clock starts and
          the questions will appear in a randomized order.
        </p>

        <ul className="v2-instr">
          <li>
            You have <strong>{exam.duration}</strong> to complete this test.
          </li>
          <li>
            The test contains <strong>{questionCount}</strong> questions from{" "}
            <strong>{exam.subject}</strong>.
          </li>
          {requiredQuestionIds.length > 0 && requiredCount > 0 && (
            <li>
              <strong>{requiredCount}</strong> questions are compulsory (marked
              Required). You must answer all of them; skipping one warns you and
              deducts its negative marks. Other questions are optional.
            </li>
          )}
          {requiredQuestionIds.length === 0 && requiredCount > 0 && requiredCount < questionCount && (
            <li>
              You must attempt <strong>{requiredCount}</strong> questions. After
              that, the other questions are locked — you can review, change or
              clear your answers before submitting.
            </li>
          )}
          <li>
            Each correct answer carries its stated marks; wrong answers may
            deduct negative marks.
          </li>
          <li>Questions and answer choices are shuffled for every candidate.</li>
          <li>
            Do not refresh or close the tab — refreshing submits your test
            automatically with the answers saved so far.
          </li>
          <li>
            You may navigate freely, jump between questions, and mark any for
            review.
          </li>
        </ul>

        <label className="v2-check">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
          />
          <span>I have read and agree to the instructions above.</span>
        </label>

        <div className="v2-field">
          <label className="v2-flabel">Candidate name</label>
          <input
            type="text"
            className="v2-name"
            placeholder="e.g. Riya Sharma"
            value={name}
            maxLength={NAME_MAX}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
            aria-invalid={name.trim().length > 0 && !nameCheck.ok}
          />
          {name.trim().length > 0 && !nameCheck.ok && (
            <div className="v2-error" style={{ color: "var(--color-danger)", marginTop: "0.4rem" }}>
              {nameCheck.error}
            </div>
          )}
        </div>

        <div className="v2-field">
          <label className="v2-flabel" htmlFor="test-language">Question language</label>
          <select
            id="test-language"
            className="v2-lang"
            value={language}
            onChange={(e) => setLanguage(e.target.value === "bn" ? "bn" : "en")}
          >
            <option value="en">English</option>
            <option value="bn">বাংলা (Bengali)</option>
          </select>
          <div className="v2-lang-hint">
            Questions are translated as you go, when you reach them.
          </div>
        </div>

        {error && (
          <div className="v2-error" style={{ color: "var(--color-danger)", marginBottom: "1rem" }}>
            {error}
          </div>
        )}
        <button className="btn v2-join" disabled={!canJoin || joining} onClick={onJoin}>
          {joining ? "Starting test…" : "Join test"}
        </button>
      </div>
    </div>
  );
}

function SubmittedScreen({
  exam,
  name,
  runtime,
  scoring,
  translatedQuestions,
}: {
  exam: Exam;
  name: string;
  runtime: RuntimeQuestion[];
  scoring: ScoringResult | null;
  translatedQuestions: Record<string, TranslatedQuestionText>;
}) {
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const downloadPdf = async () => {
    setPdfBusy(true);
    setPdfError(null);
    try {
      const { downloadExamQuestionsPdf } = await import("@/lib/exam-pdf");
      await downloadExamQuestionsPdf({
        examTitle: exam.title,
        subject: exam.subject,
        duration: exam.duration,
        code: exam.code,
        studentName: name.trim() || "Anonymous",
        questions: runtime.map((q) => {
          const translated = translatedQuestions[q.id];
          return {
            prompt: translated?.prompt ?? q.prompt,
            marks: q.marks,
            negative: q.negative,
            imageUrl: q.imageUrl,
            options: q.options.map((o) => ({
              text: translated?.options.find((t) => t.id === o.id)?.text ?? o.text,
              imageUrl: o.imageUrl,
            })),
          };
        }),
      });
    } catch {
      setPdfError("Could not generate the PDF right now. Please try again.");
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <div className="v2-center">
      <div className="v2-lobby-card v2-result-card">
        <div className="v2-cta-num">Submitted</div>
        <h1 className="v2-lobby-title">
          Test <span className="hl">submitted</span>
        </h1>
        <p className="v2-lobby-desc">
          Well done, {name.trim() || "candidate"}. Your responses for{" "}
          {exam.title} have been recorded. Your result will be announced by
          your teacher — it is not shown here.
        </p>

        {scoring && scoring.required > 0 && scoring.required < runtime.length && (
          <div className="v2-submitted-note">
            This test required {scoring.required} attempted questions. You
            attempted {scoring.attempted} of {runtime.length}.
          </div>
        )}

        <div className="v2-submitted-note">
          You can download a PDF copy of the question paper you just attempted
          for practice and revision.
        </div>

        {pdfError && <div className="v2-pdf-err">{pdfError}</div>}
        <div className="v2-actions">
          <Link href="/" className="btn btn--soft">
            Done
          </Link>
          <button
            className="btn"
            onClick={downloadPdf}
            disabled={pdfBusy}
          >
            {pdfBusy ? "Preparing PDF…" : "Download question paper (PDF)"}
          </button>
        </div>
      </div>
    </div>
  );
}

const CSS = `
  .v2-center {
    min-height: 100vh;
    min-height: 100dvh;
    display: grid;
    place-items: center;
    padding: 2.5rem 1.25rem;
    position: relative;
  }

  .v2-countdown {
    font-family: var(--font-display);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    font-size: clamp(2.5rem, 6vw + 1rem, 4rem);
    line-height: 1;
    letter-spacing: -0.03em;
    color: var(--color-ink);
    margin: 0 0 var(--space-sm);
    text-align: center;
  }
  .v2-actions-note {
    font-family: var(--font-mono);
    font-size: 0.62rem;
    font-weight: 500;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--color-muted);
    text-align: center;
  }

  .v2-loading {
    font-family: var(--font-mono);
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.18em;
    font-size: 0.72rem;
    color: var(--color-muted);
  }

  .v2-account-row { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; margin-bottom: 0.85rem; }
  .v2-account-chip { font-family: var(--font-mono); font-size: 0.56rem; font-weight: 600; letter-spacing: 0.18em; text-transform: uppercase; color: var(--color-mint-deep); border: 1px solid var(--color-mint); border-radius: var(--radius-pill); padding: 0.22rem 0.6rem; }
  .v2-account-link { font-family: var(--font-mono); font-size: 0.64rem; font-weight: 500; letter-spacing: 0.12em; text-transform: uppercase; color: var(--color-accent-2-deep); text-decoration: none; }
  .v2-account-link:hover { text-decoration: underline; text-underline-offset: 3px; }

  .v2-lobby-card {
    width: 100%;
    max-width: 560px;
    background: var(--color-paper);
    border: 1px solid var(--color-rule);
    border-radius: var(--radius-card);
    position: relative;
    padding: 2rem 1.75rem 1.5rem;
    text-align: left;
    box-shadow: var(--shadow-lift);
  }

  .v2-lobby-title {
    font-family: var(--font-display);
    font-weight: 600;
    font-size: clamp(1.6rem, 4vw + 0.8rem, 2.35rem);
    line-height: 1.08;
    letter-spacing: -0.03em;
    margin: 0 0 0.6rem;
    color: var(--color-ink);
  }
  .v2-lobby-title .hl { font-style: normal; }

  .v2-lobby-desc {
    font-size: 0.95rem;
    line-height: 1.6;
    color: var(--color-ink-2);
    margin: 0 0 1.25rem;
  }
  .v2-cta-num {
    font-family: var(--font-mono);
    font-size: 0.62rem;
    font-weight: 600;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: var(--color-muted);
    margin-bottom: 0.85rem;
  }

  .v2-instr {
    list-style: none;
    counter-reset: step;
    margin: 0 0 1.25rem;
    padding: 1.1rem;
    border: 1px solid var(--color-rule);
    border-radius: var(--radius-input);
    background: var(--color-paper-2);
    font-size: 0.85rem;
    line-height: 1.65;
    color: var(--color-ink-2);
  }
  .v2-instr li { position: relative; margin-bottom: 0.5rem; padding-left: 2rem; counter-increment: step; }
  .v2-instr li:last-child { margin-bottom: 0; }
  .v2-instr li::before {
    content: counter(step, decimal-leading-zero);
    position: absolute;
    left: 0;
    top: 0.1em;
    font-family: var(--font-mono);
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--color-accent-2-deep);
  }
  .v2-instr strong { color: var(--color-ink); }

  .v2-check {
    display: flex;
    align-items: flex-start;
    gap: 0.7rem;
    font-size: 0.85rem;
    line-height: 1.55;
    color: var(--color-ink-2);
    margin-bottom: 1.1rem;
    cursor: pointer;
  }
  .v2-check input {
    margin-top: 0.15em;
    width: 18px;
    height: 18px;
    accent-color: var(--color-accent);
    flex-shrink: 0;
    cursor: pointer;
  }

  .v2-field { margin-bottom: 1.25rem; }
  .v2-flabel {
    display: block;
    font-family: var(--font-mono);
    font-size: 0.6rem;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.18em;
    color: var(--color-muted);
    margin-bottom: 0.4rem;
  }
  .v2-name, .v2-lang {
    width: 100%;
    background: var(--color-paper-2);
    border: 1.5px solid transparent;
    border-radius: var(--radius-input);
    padding: 0.75rem 0.9rem;
    font-family: var(--font-mono);
    font-size: 0.95rem;
    color: var(--color-ink);
    outline: none;
    transition: border-color var(--dur-micro), background var(--dur-micro);
  }
  .v2-name::placeholder { color: var(--color-faint); }
  .v2-name:focus, .v2-lang:focus { background: var(--color-paper); border-color: var(--color-accent-2); }
  .v2-lang { cursor: pointer; }
  .v2-lang-hint {
    font-size: 0.72rem; line-height: 1.5; color: var(--color-muted); margin-top: 0.35rem;
  }
  .v2-translate-note {
    font-size: 0.78rem; line-height: 1.5; color: var(--color-ink-2);
    background: var(--color-tint-pear); border: 1px solid var(--color-rule);
    border-radius: var(--radius-input); padding: 0.6rem 0.75rem; margin-bottom: 1rem;
  }

  .v2-join { width: 100%; }
  .v2-join:disabled { opacity: 0.5; cursor: not-allowed; }

  .v2-root {
    min-height: 100vh;
    min-height: 100dvh;
    background: var(--color-paper);
    color: var(--color-ink);
    font-family: var(--font-body);
    position: relative;
    isolation: isolate;
    overflow-x: clip;
    /* NTA palette — hoisted here so modals outside .cbt-app can use it too */
    --cbt-navy: #1d3d8f;
    --cbt-navy-2: #16306e;
    --cbt-blue: #2563eb;
    --cbt-blue-mid: #2e6bc4;
    --cbt-gray-bg: #e9edf4;
    --cbt-line: #d5dcea;
    --cbt-ink: #1f2937;
    --cbt-un: #98a2b3;
    --cbt-no: #e04848;
    --cbt-ans: #2fa14e;
    --cbt-mk: #8a3fd1;
  }

  /* ================== CBT EXAM WINDOW (NTA / JEE style) ================== */
  .cbt-app {
    height: 100vh;
    height: 100dvh;
    display: flex;
    flex-direction: column;
    background: #eef1f6;
    font-family: Arial, Helvetica, sans-serif;
    color: var(--cbt-ink);
    overflow: hidden;
    -webkit-text-size-adjust: 100%;
    text-size-adjust: 100%;
  }
  .cbt-app button { font-family: inherit; }

  /* ---------- Header ---------- */
  .cbt-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 10px 18px;
    background: linear-gradient(180deg, #21479b 0%, var(--cbt-navy) 55%, var(--cbt-navy-2) 100%);
    color: #fff;
    flex-shrink: 0;
  }
  .cbt-brand { min-width: 0; }
  .cbt-brand-org {
    font-size: 9.5px;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: #b9cdf3;
    margin-bottom: 2px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cbt-brand-exam {
    font-size: 16px;
    font-weight: 700;
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cbt-brand-sub {
    font-size: 11px;
    color: #cfdcf8;
    margin-top: 2px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cbt-head-right { display: flex; align-items: center; gap: 14px; flex-shrink: 0; }
  .cbt-cand { display: flex; align-items: center; gap: 10px; }
  .cbt-avatar {
    width: 38px;
    height: 38px;
    border-radius: 50%;
    background: #fff;
    color: var(--cbt-navy);
    display: grid;
    place-items: center;
    font-weight: 700;
    font-size: 14px;
    border: 2px solid #9db6e8;
    flex-shrink: 0;
  }
  .cbt-cand-meta { display: flex; flex-direction: column; line-height: 1.25; }
  .cbt-cand-label {
    font-size: 9.5px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: #b9cdf3;
  }
  .cbt-cand-name { font-size: 13.5px; font-weight: 700; white-space: nowrap; }
  .cbt-timer {
    display: flex;
    flex-direction: column;
    align-items: center;
    background: #fff;
    border-radius: 4px;
    padding: 5px 14px;
    line-height: 1.25;
    border: 1px solid #9db6e8;
  }
  .cbt-timer-label {
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #64748b;
  }
  .cbt-timer-val {
    font-size: 17px;
    font-weight: 700;
    color: #111827;
    font-variant-numeric: tabular-nums;
  }
  .cbt-timer.warn .cbt-timer-val { color: #d13c3c; }
  .cbt-timer.warn { border-color: #e9a1a1; box-shadow: 0 0 0 2px rgba(209,60,60,0.15); }
  .cbt-pal-toggle {
    display: none;
    width: 40px;
    height: 40px;
    border-radius: 4px;
    border: 1px solid #9db6e8;
    background: rgba(255,255,255,0.12);
    color: #fff;
    font-size: 20px;
    line-height: 1;
    cursor: pointer;
  }

  /* ---------- Section tabs ---------- */
  .cbt-tabs {
    display: flex;
    align-items: center;
    gap: 2px;
    background: #d3dbea;
    padding: 0 10px;
    border-bottom: 1px solid #c3cee3;
    flex-shrink: 0;
    scrollbar-width: none;
  }
  .cbt-tabs::-webkit-scrollbar { display: none; }
  .cbt-tab {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 9px 18px;
    font-size: 13px;
    font-weight: 700;
    color: #45536e;
    background: #c8d2e6;
    border: 1px solid transparent;
    border-bottom: none;
    border-radius: 5px 5px 0 0;
    cursor: default;
  }
  .cbt-tab.active {
    background: #fff;
    color: var(--cbt-navy);
    border-color: #c3cee3;
    position: relative;
    top: 1px;
  }
  .cbt-tab-n {
    font-style: normal;
    font-size: 10.5px;
    background: var(--cbt-navy);
    color: #fff;
    border-radius: 999px;
    padding: 1px 7px;
    font-weight: 700;
  }
  .cbt-tabs-info {
    margin-left: auto;
    font-size: 11px;
    color: #5b6883;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cbt-limit-banner {
    margin: 10px 16px 0;
    padding: 8px 12px;
    border: 1px solid #f0d79a;
    background: #fff8e8;
    color: #785613;
    border-radius: 6px;
    font-size: 12px;
    line-height: 1.45;
  }
  .cbt-limit-banner.nudge {
    border-color: #d99a2b;
    background: #fff0cf;
    color: #6d4404;
  }
  .cbt-translate-status {
    margin: 10px 16px 0;
    padding: 7px 12px;
    border: 1px solid #bcd4f5;
    background: #eef5ff;
    color: #295181;
    border-radius: 6px;
    font-size: 12px;
  }
  .cbt-translate-status.warn {
    border-color: #f0d79a;
    background: #fff8e8;
    color: #785613;
  }

  /* ---------- Main layout ---------- */
  .cbt-main {
    flex: 1;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 292px;
    min-height: 0;
  }

  /* ---------- Question column ---------- */
  .cbt-qcol { display: flex; flex-direction: column; background: #fff; min-width: 0; min-height: 0; }
  .cbt-qhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 22px;
    border-bottom: 1px solid #e3e8f0;
    flex-shrink: 0;
    flex-wrap: wrap;
  }
  .cbt-qno {
    font-size: 16px;
    font-weight: 700;
    color: #111827;
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .cbt-flag {
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #fff;
    background: var(--cbt-mk);
    border-radius: 3px;
    padding: 3px 8px;
  }
  .cbt-marks { display: flex; gap: 8px; align-items: center; }
  .cbt-mk-chip {
    font-size: 12.5px;
    font-weight: 700;
    border-radius: 3px;
    padding: 3px 10px;
    border: 1px solid;
  }
  .cbt-mk-chip.pos { color: #1c7c3c; border-color: #bfe3cb; background: #f0faf3; }
  .cbt-mk-chip.neg { color: #c02626; border-color: #f0c7c7; background: #fdf3f3; }

  .cbt-qbody {
    flex: 1;
    overflow-y: auto;
    padding: 20px 26px 26px;
    min-height: 0;
  }
  .cbt-qtext {
    font-size: 17px;
    line-height: 1.65;
    color: #111827;
    margin: 0 0 20px;
    word-break: break-word;
    overflow-wrap: anywhere;
  }
  .cbt-qimgs { display: flex; flex-direction: column; gap: 14px; margin: 0 0 20px; }
  .cbt-qimg {
    max-width: 100%;
    max-height: 320px;
    object-fit: contain;
    border: 1px solid #d7dee9;
    border-radius: 4px;
    margin: 0 auto;
    display: block;
    width: auto;
    height: auto;
  }

  .cbt-opts { display: flex; flex-direction: column; gap: 10px; max-width: 780px; }
  .cbt-opt {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 12px 14px;
    border: 1px solid #d7dee9;
    border-radius: 4px;
    background: #fff;
    cursor: pointer;
    min-height: 48px;
    transition: border-color 0.12s ease, background 0.12s ease;
    -webkit-tap-highlight-color: transparent;
    user-select: none;
    touch-action: manipulation;
  }
  .cbt-opt:hover { border-color: #93b4f3; background: #f6f9ff; }
  .cbt-opt:focus-visible { outline: 2px solid var(--cbt-blue); outline-offset: 1px; }
  .cbt-opt.sel { border-color: var(--cbt-blue); background: #e8f0fe; box-shadow: 0 0 0 1px var(--cbt-blue) inset; }
  .cbt-opt.locked { opacity: 0.5; cursor: not-allowed; }
  .cbt-opt.locked:hover { border-color: #d7dee9; background: #fff; }
  .cbt-opt:active { background: #eef3fd; }
  .cbt-radio {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: 2px solid #9aa6bb;
    background: #fff;
    flex-shrink: 0;
    margin-top: 2px;
    transition: border-color 0.12s ease, background 0.12s ease, box-shadow 0.12s ease;
  }
  .cbt-opt.sel .cbt-radio {
    border-color: var(--cbt-blue);
    background: var(--cbt-blue);
    box-shadow: inset 0 0 0 3px #fff;
  }
  .cbt-opt-key { font-weight: 700; font-size: 15px; color: #334155; margin-top: 1px; }
  .cbt-opt-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
  .cbt-opt-t { font-size: 15.5px; line-height: 1.55; color: #1f2937; word-break: break-word; overflow-wrap: anywhere; }
  .cbt-opt-img {
    display: block;
    max-width: min(220px, 100%);
    max-height: 150px;
    object-fit: contain;
    border: 1px solid #d7dee9;
    border-radius: 4px;
  }

  /* ---------- Buttons ---------- */
  .cbt-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 10px 18px;
    font-size: 13px;
    font-weight: 700;
    border-radius: 3px;
    border: 1px solid transparent;
    cursor: pointer;
    min-height: 40px;
    -webkit-tap-highlight-color: transparent;
    touch-action: manipulation;
    white-space: nowrap;
  }
  .cbt-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .cbt-mark { background: var(--cbt-blue-mid); color: #fff; }
  .cbt-mark:hover:not(:disabled) { background: #255aa8; }
  .cbt-save { background: var(--cbt-navy); color: #fff; }
  .cbt-save:hover:not(:disabled) { background: var(--cbt-navy-2); }
  .cbt-clear, .cbt-back {
    background: #fff;
    color: #3f4c66;
    border-color: #9aa8c2;
  }
  .cbt-clear:hover:not(:disabled), .cbt-back:hover:not(:disabled) {
    background: #f2f5fb;
    border-color: #6d7d9d;
  }
  .cbt-submit { background: #d13c3c; color: #fff; }
  .cbt-submit:hover { background: #b32f2f; }

  .cbt-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 22px;
    background: #f4f7fb;
    border-top: 1px solid #dbe2ee;
    flex-shrink: 0;
    flex-wrap: wrap;
  }
  .cbt-actions-l, .cbt-actions-r { display: flex; gap: 10px; flex-wrap: wrap; }

  /* Compact action row (small screens only) */
  .cbt-m-actions {
    display: none;
    flex-direction: column;
    gap: 8px;
    max-width: 780px;
    margin-top: 22px;
  }
  .cbt-m-actions .cbt-btn { width: 100%; }

  /* ---------- Palette sidebar ---------- */
  .cbt-side {
    background: var(--cbt-gray-bg);
    border-left: 1px solid var(--cbt-line);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .cbt-side-head {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 14px 16px;
    background: var(--cbt-navy);
    color: #fff;
    font-weight: 700;
    font-size: 14px;
    flex-shrink: 0;
  }
  .cbt-side-close {
    width: 34px;
    height: 34px;
    border-radius: 4px;
    border: 1px solid rgba(255,255,255,0.4);
    background: rgba(255,255,255,0.12);
    color: #fff;
    font-size: 20px;
    line-height: 1;
    cursor: pointer;
  }
  .cbt-side-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 14px;
    min-height: 0;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
  }

  .cbt-legend {
    background: #fff;
    border: 1px solid var(--cbt-line);
    border-radius: 4px;
    padding: 10px 12px 12px;
    margin-bottom: 14px;
  }
  .cbt-legend-title {
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: #5b6883;
    margin-bottom: 8px;
  }
  .cbt-legend-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px 10px; }
  .cbt-lg {
    display: flex;
    align-items: flex-start;
    gap: 7px;
    font-size: 11px;
    line-height: 1.35;
    color: #333f55;
  }
  .cbt-lg.wide { grid-column: 1 / -1; }
  .cbt-lg em { display: block; font-style: normal; color: #64748b; font-size: 10px; }
  .cbt-sw {
    width: 20px;
    height: 20px;
    border-radius: 3px;
    display: inline-grid;
    place-items: center;
    color: #fff;
    font-size: 11px;
    font-weight: 700;
    font-style: normal;
    flex-shrink: 0;
    position: relative;
  }
  .cbt-sw.un { background: var(--cbt-un); }
  .cbt-sw.no { background: var(--cbt-no); }
  .cbt-sw.ans { background: var(--cbt-ans); }
  .cbt-sw.mk { background: var(--cbt-mk); }
  .cbt-sw.mkans { background: var(--cbt-mk); }
  .cbt-sw.mkans::after {
    content: "";
    position: absolute;
    inset: 0;
    margin: auto;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: #2fa14e;
    box-shadow: 0 0 0 1.5px #fff;
  }

  .cbt-pal-title {
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #45536e;
    margin: 2px 0 8px;
  }
  .cbt-pal { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 7px; }
  .cbt-pb {
    aspect-ratio: 1;
    min-height: 36px;
    width: 100%;
    border: none;
    border-radius: 3px;
    color: #fff;
    font-size: 12.5px;
    font-weight: 700;
    cursor: pointer;
    position: relative;
    display: grid;
    place-items: center;
    -webkit-tap-highlight-color: transparent;
    -webkit-user-select: none;
    user-select: none;
    touch-action: manipulation;
    transition: transform 0.08s ease;
  }
  .cbt-pb:active { transform: scale(0.92); }
  .cbt-pb.un { background: var(--cbt-un); }
  .cbt-pb.locked { opacity: 0.5; cursor: not-allowed; }
  .cbt-pb.no { background: var(--cbt-no); }
  .cbt-pb.ans { background: var(--cbt-ans); }
  .cbt-pb.mk { background: var(--cbt-mk); }
  .cbt-pb.mkans::after {
    content: "";
    position: absolute;
    inset: 0;
    margin: auto;
    width: 11px;
    height: 11px;
    border-radius: 50%;
    background: #2fa14e;
    box-shadow: 0 0 0 2px #fff;
  }
  .cbt-pb.cur { outline: 3px solid var(--cbt-navy); outline-offset: 1.5px; z-index: 1; }
  .cbt-pb.req { box-shadow: inset 0 0 0 2px #2fa14e; }

  .cbt-sum-mini {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 12px;
    font-size: 11px;
    color: #5b6883;
  }
  .cbt-sum-mini b { color: #1f2937; }

  .cbt-side-foot {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 14px;
    padding-bottom: max(12px, env(safe-area-inset-bottom));
    border-top: 1px solid var(--cbt-line);
    background: #e2e8f2;
    flex-shrink: 0;
  }
  .cbt-side-btn { width: 100%; }

  /* ---------- Mobile bottom nav ---------- */
  .cbt-backdrop {
    display: none;
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.45);
    z-index: 190;
    animation: cbt-fade 0.16s ease;
  }
  .cbt-mobile-nav {
    display: none;
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 180;
    background: #fff;
    border-top: 1px solid #c3cee3;
    padding: 8px 10px;
    padding-bottom: max(8px, env(safe-area-inset-bottom));
    gap: 8px;
    box-shadow: 0 -8px 24px rgba(15, 23, 42, 0.1);
  }
  .cbt-mobile-nav button {
    flex: 1;
    background: #fff;
    border: 1px solid #9aa8c2;
    border-radius: 4px;
    color: #1f2937;
    padding: 12px 8px;
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
    min-height: 46px;
    -webkit-tap-highlight-color: transparent;
  }
  .cbt-mobile-nav button:disabled { opacity: 0.4; }
  .cbt-mobile-nav button.mid { background: #e8f0fe; border-color: #93b4f3; color: var(--cbt-navy); }
  .cbt-mobile-nav button.cbt-submit-mobile { background: var(--cbt-navy); color: #fff; border-color: var(--cbt-navy); }
  .cbt-mobile-nav button.cbt-submit-mobile:hover:not(:disabled) { background: var(--cbt-navy-2); }

  /* ---------- Overlays / modals ---------- */
  .cbt-overlay {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.55);
    display: grid;
    place-items: center;
    padding: 16px;
    z-index: 300;
    animation: cbt-fade 0.16s ease;
  }
  @keyframes cbt-fade { from { opacity: 0; } to { opacity: 1; } }
  .cbt-modal {
    width: min(430px, 100%);
    max-height: calc(100dvh - 32px);
    overflow-y: auto;
    background: #fff;
    border-radius: 6px;
    box-shadow: 0 22px 60px rgba(15, 23, 42, 0.35);
  }
  .cbt-modal-wide { width: min(560px, 100%); }
  .cbt-modal-head {
    background: var(--cbt-navy);
    color: #fff;
    font-size: 14.5px;
    font-weight: 700;
    padding: 12px 18px;
    letter-spacing: 0.02em;
  }
  .cbt-modal-head-warn { background: #b33636; }
  .cbt-modal-body { padding: 16px 18px; }
  .cbt-modal-note { margin: 0 0 12px; font-size: 13px; line-height: 1.55; color: #374151; }
  .cbt-sum { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 12px; }
  .cbt-sum th {
    text-align: left;
    font-weight: 700;
    color: #1f2937;
    padding: 7px 10px;
    border: 1px solid #e3e8f0;
    background: #f8fafc;
    white-space: nowrap;
  }
  .cbt-sum th .cbt-sw { vertical-align: -5px; margin-right: 7px; }
  .cbt-sum td {
    text-align: center;
    width: 64px;
    padding: 7px 10px;
    border: 1px solid #e3e8f0;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .cbt-sum tr.cbt-sum-total th { background: #eef2f9; color: #111827; }
  .cbt-sum tr.cbt-sum-total td { background: #eef2f9; }
  .cbt-modal-warn {
    margin: 0;
    font-size: 12.5px;
    font-weight: 700;
    color: #b33636;
    background: #fdf3f3;
    border: 1px solid #f0c7c7;
    border-radius: 4px;
    padding: 9px 12px;
  }
  .cbt-modal-foot {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
    padding: 12px 18px;
    border-top: 1px solid #e5eaf2;
    background: #f7f9fc;
  }
  .cbt-instr-body { max-height: min(60vh, 520px); overflow-y: auto; }
  .cbt-instr {
    margin: 0;
    padding-left: 18px;
    font-size: 12.5px;
    line-height: 1.6;
    color: #374151;
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .cbt-instr b { color: #111827; }
  .cbt-instr-legend { margin-top: 8px; }

  /* ---------- Responsive: <= 960px ---------- */
  @media (max-width: 960px) {
    .cbt-app { height: auto; min-height: 100dvh; overflow: visible; }
    .cbt-header { padding: 8px 12px; gap: 10px; position: sticky; top: 0; z-index: 40; }
    .cbt-brand-org { display: none; }
    .cbt-brand-exam { font-size: 13.5px; }
    .cbt-brand-sub { font-size: 10px; }
    .cbt-cand-meta { display: none; }
    .cbt-avatar { width: 32px; height: 32px; font-size: 12px; }
    .cbt-timer { padding: 4px 10px; }
    .cbt-timer-val { font-size: 15px; }
    .cbt-pal-toggle { display: block; }
    .cbt-tabs { padding: 0 6px; overflow-x: auto; }
    .cbt-tab { padding: 8px 12px; font-size: 12px; }
    .cbt-tabs-info { display: none; }

    .cbt-main { grid-template-columns: 1fr; display: flex; flex-direction: column; }
    .cbt-qcol { min-height: 0; }
    .cbt-qhead { padding: 10px 14px; }
    .cbt-qno { font-size: 14.5px; }
    .cbt-qbody { padding: 14px 14px 24px; }
    .cbt-qtext { font-size: 16.5px; line-height: 1.55; margin-bottom: 16px; }
    .cbt-opts { gap: 9px; }
    .cbt-opt { padding: 11px 12px; }
    .cbt-opt-t { font-size: 15px; }
    .cbt-actions { display: none; }
    .cbt-m-actions { display: flex; }
    .cbt-mobile-nav { display: flex; }
    .cbt-app { padding-bottom: calc(70px + env(safe-area-inset-bottom)); }

    /* Palette becomes a bottom drawer */
    .cbt-side {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      top: auto;
      z-index: 200;
      max-height: 84dvh;
      border-top: 1px solid var(--cbt-line);
      border-radius: 14px 14px 0 0;
      transform: translateY(105%);
      transition: transform 0.3s cubic-bezier(0.32, 0.72, 0, 1);
      box-shadow: 0 -12px 40px rgba(15, 23, 42, 0.18);
      overflow: hidden;
    }
    .cbt-side.open { transform: translateY(0); }
    .cbt-backdrop { display: block; }
    .cbt-side-head { display: flex; }
    .cbt-pal { grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }
    .cbt-pb { min-height: 44px; font-size: 13.5px; }
  }

  @media (max-width: 480px) {
    .cbt-brand-sub { display: none; }
    .cbt-cand { display: none; }
    .cbt-header { justify-content: space-between; }
    .cbt-timer-val { font-size: 14px; }
    .cbt-pal { grid-template-columns: repeat(5, minmax(0, 1fr)); }
    .cbt-modal-foot { flex-direction: column-reverse; }
    .cbt-modal-foot .cbt-btn { width: 100%; }
  }

  /* Very small phones */
  @media (max-width: 380px) {
    .cbt-header { gap: 8px; }
    .cbt-brand-exam { font-size: 12.5px; }
    .cbt-timer { padding: 3px 8px; }
    .cbt-timer-label { font-size: 8.5px; }
    .cbt-timer-val { font-size: 13px; }
    .cbt-qno { font-size: 13.5px; }
    .cbt-mk-chip { font-size: 11.5px; padding: 2px 8px; }
    .cbt-legend-grid { grid-template-columns: 1fr; }
    .cbt-pal { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; }
    .cbt-pb { min-height: 40px; font-size: 12.5px; }
    .cbt-mobile-nav button { font-size: 12px; }
    .cbt-sum-mini { font-size: 10.5px; }
  }

  /* Landscape phones: use the width — sidebar visible beside the question,
     like the desktop CBT, instead of the stacked phone layout. */
  @media (max-height: 540px) and (max-width: 960px) {
    .cbt-app { height: 100dvh; min-height: 0; overflow: hidden; padding-bottom: 0; }
    .cbt-header { position: static; padding: 5px 14px; gap: 12px; }
    .cbt-brand-org, .cbt-brand-sub { display: none; }
    .cbt-brand-exam { font-size: 13px; }
    .cbt-cand { display: flex; }
    .cbt-cand-meta { display: flex; }
    .cbt-avatar { width: 30px; height: 30px; font-size: 11px; }
    .cbt-tabs .cbt-tab { padding: 6px 12px; }
    .cbt-main { display: grid; grid-template-columns: minmax(0, 1fr) 236px; }
    .cbt-qhead { padding: 7px 14px; }
    .cbt-qbody { padding: 12px 16px 16px; }
    .cbt-qtext { font-size: 15px; margin-bottom: 12px; }
    .cbt-opts { gap: 8px; }
    .cbt-opt { padding: 9px 12px; min-height: 42px; }
    .cbt-opt-t { font-size: 14px; }
    .cbt-qimg { max-height: 200px; }
    .cbt-btn { padding: 8px 14px; min-height: 34px; font-size: 12px; }
    .cbt-actions { display: flex; padding: 8px 14px; }
    .cbt-m-actions { display: none !important; }
    .cbt-mobile-nav { display: none !important; }
    .cbt-pal-toggle { display: none; }
    .cbt-side {
      position: static;
      transform: none;
      max-height: none;
      border-radius: 0;
      box-shadow: none;
      border-top: 0;
    }
    .cbt-side-head { display: none; }
    .cbt-legend { display: none; }
    .cbt-side-scroll { padding: 10px; }
    .cbt-pal-title { margin-top: 0; }
    .cbt-pal { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
    .cbt-pb { min-height: 34px; font-size: 12px; }
    .cbt-side-foot { padding: 8px 10px; flex-direction: row; }
  }

  @media print {
    .cbt-header, .cbt-tabs, .cbt-side, .cbt-actions, .cbt-mobile-nav,
    .cbt-m-actions, .cbt-backdrop { display: none !important; }
    .cbt-app { height: auto; overflow: visible; }
    .cbt-qbody { overflow: visible; }
  }






  .v2-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.6rem;
    margin-top: 1.1rem;
    flex-wrap: wrap;
  }
  @media (max-width: 640px) {
    .v2-actions { flex-direction: column-reverse; align-items: stretch; }
    .v2-actions .btn { width: 100%; }
  }

  .v2-submitted-note {
    border: 1px solid var(--color-rule);
    background: var(--color-paper-2);
    border-radius: var(--radius-input);
    padding: 0.85rem 1rem;
    font-size: 0.85rem;
    line-height: 1.6;
    color: var(--color-ink-2);
    margin-bottom: 1.1rem;
  }
  .v2-pdf-err {
    font-size: 0.85rem;
    color: var(--color-danger);
    background: var(--color-danger-soft);
    border-radius: var(--radius-sm);
    padding: 0.5rem 0.75rem;
    margin: 0.6rem 0 0;
    line-height: 1.5;
  }

  /* ---------- MATH PREVIEW ---------- */
  .frac {
    display: inline-flex;
    flex-direction: column;
    text-align: center;
    vertical-align: middle;
    margin: 0 3px;
    line-height: 1.1;
  }
  .frac > .num { border-bottom: 1px solid currentColor; padding: 0 5px 1px; }
  .frac > .den { padding: 1px 5px 0; }
  .sqrt { display: inline-flex; align-items: stretch; margin: 0 1px; vertical-align: middle; }
  .sqrt > .sym { font-size: 1.1em; line-height: 1; transform: scaleX(0.82); transform-origin: bottom; }
  .sqrt > .body { border-top: 1px solid currentColor; padding: 2px 3px 0; }
  .oline { border-top: 1px solid currentColor; padding-top: 1px; }
  .mhat { position: relative; display: inline-block; }
  .mhat-cap {
    position: absolute;
    top: -0.55em;
    left: 50%;
    transform: translateX(-55%) scaleX(1.1);
    font-size: 0.85em;
    line-height: 1;
    pointer-events: none;
  }
  .mhat-body { padding: 0 1px; }
  .mvec { position: relative; display: inline-block; }
  .mvec-arrow {
    position: absolute;
    top: -0.55em;
    left: 50%;
    transform: translateX(-50%);
    font-size: 0.8em;
    line-height: 1;
    letter-spacing: -0.05em;
    pointer-events: none;
  }
  .mvec-body { padding: 0 1px; }
  .fn { font-style: italic; }
  sup, sub { font-size: 0.72em; line-height: 0; }

  /* ---------- RESPONSIVE (lobby / result screens) ---------- */
  @media (max-width: 640px) {
    .v2-center { padding: 16px 12px; padding-top: max(16px, env(safe-area-inset-top)); padding-bottom: max(16px, env(safe-area-inset-bottom)); }
    .v2-lobby-card { padding: 1.5rem 1.1rem 1.25rem; max-width: 100%; }
    .v2-lobby-title { font-size: 1.5rem; }
    .v2-lobby-desc { font-size: 13px; }
    .v2-instr { padding: 0.9rem 0.75rem; font-size: 0.8rem; }
        .v2-check { font-size: 12.5px; }
    .v2-field { margin-bottom: 18px; }
    .v2-name { font-size: 16px; padding: 12px 14px; } /* 16px prevents iOS zoom */
      }

  @media (max-width: 380px) {
    .v2-lobby-title { font-size: 1.35rem; }
  }
`;

export default function ExamPage() {
  return (
    <Suspense
      fallback={<div style={{ minHeight: "100vh", background: "var(--color-paper)" }} />}
    >
      <ExamContent />
    </Suspense>
  );
}
