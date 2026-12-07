/* Hallmark · genre: playful · theme: Hum · design-system: design.md · designed-as-app */
"use client";

import { useEffect, useMemo, useState } from "react";
import ConfirmDialog from "@/app/_components/ConfirmDialog";
import {
  AdminUsersError,
  deleteAdminUser,
  fetchAdminUsers,
  setAdminUserDisabled,
  type AdminUser,
} from "@/lib/admin-users";
import { fetchAttemptsByUid, type Attempt } from "@/lib/attempts";
import { fetchExams, type Exam } from "@/lib/exams";
import { fetchQuestions, type Question } from "@/lib/questions";
import { buildReportQuestions } from "@/lib/report-questions";
import { geminiConfigured, generateWithGemini } from "@/lib/gemini";
import {
  shareReportCardPdf,
  type ReportAttempt,
} from "@/lib/report-card";

type Pending = { kind: "ban" | "unban" | "delete"; user: AdminUser };

function formatPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "—";
  if (digits.length === 12 && digits.startsWith("91")) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  if (digits.length === 10) return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  return raw;
}

function formatDate(value: string | number | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function confirmCopy(pending: Pending): {
  title: string;
  description: string;
  label: string;
  danger: boolean;
} {
  const name = pending.user.name || "this user";
  switch (pending.kind) {
    case "ban":
      return {
        title: `Ban ${name}?`,
        description:
          "They'll be signed out on their next action and won't be able to sign in again until you unban them.",
        label: "Ban user",
        danger: true,
      };
    case "unban":
      return {
        title: `Unban ${name}?`,
        description: "They'll be able to sign in and take tests again.",
        label: "Unban user",
        danger: false,
      };
    case "delete":
      return {
        title: `Delete ${name}?`,
        description:
          "Their Firebase account and saved name are permanently removed. This cannot be undone. Past exam attempts are kept as records.",
        label: "Delete user",
        danger: true,
      };
  }
}

function insightPrompt(
  name: string,
  rows: ReportAttempt[],
  weak: [string, number][]
): string {
  const tests = rows.slice(0, 12).map((a) => ({
    exam: a.examTitle,
    marks: `${a.score}/${a.total} (${a.total > 0 ? Math.round((a.score / a.total) * 100) : 0}%)`,
    correct: a.correct,
    wrong: a.wrong,
    skipped: a.unattempted,
  }));
  return `You are a supportive teacher writing the "concepts to strengthen" section of a student report card.
Student: ${name || "Student"}
Recent test results (most recent first): ${JSON.stringify(tests)}
Chapters with the most wrong answers: ${JSON.stringify(weak.slice(0, 8))}

Write plain text only (no markdown, no LaTeX, under 180 words):
1. One sentence on what the student did well.
2. A short list of 3 to 5 specific chapters/concepts to strengthen, each with a one-line study tip based on the mistakes above.
3. One encouraging final line with a next step.`;
}

function fallbackInsights(weak: [string, number][], count: number): string {
  if (weak.length === 0) {
    return `Based on ${count} test${count === 1 ? "" : "s"}, no clear weak chapter stands out yet. Keep revising all chapters and attempt a full mock test next.`;
  }
  const lines = weak
    .slice(0, 5)
    .map(([chapter, n]) => `${chapter} — revise the basics and redo ${n} similar question${n === 1 ? "" : "s"}.`);
  return `You have attempted ${count} test${count === 1 ? "" : "s"}. Focus your next revision on these chapters:\n${lines.join("\n")}\nReview the wrong answers in each chapter before moving on.`;
}

export default function UsersPanel() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<AdminUsersError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "banned">("all");
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  // Student detail modal
  const [selected, setSelected] = useState<AdminUser | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [insights, setInsights] = useState("");
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const [aiUsed, setAiUsed] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchAdminUsers()
      .then((page) => {
        if (!active) return;
        setUsers(page.users);
        setNextPageToken(page.nextPageToken);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setUsers([]);
        setError(
          err instanceof AdminUsersError
            ? err
            : new AdminUsersError("request_failed", "Could not load users.")
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const loadMore = async () => {
    if (!nextPageToken || loadingMore) return;
    setLoadingMore(true);
    setNotice(null);
    try {
      const page = await fetchAdminUsers(nextPageToken);
      setUsers((prev) => {
        const seen = new Set(prev.map((u) => u.uid));
        return [...prev, ...page.users.filter((u) => !seen.has(u.uid))];
      });
      setNextPageToken(page.nextPageToken);
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : "Could not load more users."
      );
    } finally {
      setLoadingMore(false);
    }
  };

  const visibleUsers = useMemo(() => {
    const term = query.trim().toLowerCase();
    const digits = term.replace(/\D/g, "");
    let list = users;
    if (status !== "all") {
      list = list.filter((u) => (status === "banned" ? u.disabled : !u.disabled));
    }
    if (term) {
      list = list.filter(
        (u) =>
          u.name.toLowerCase().includes(term) ||
          u.phoneNumber.includes(term) ||
          u.uid.toLowerCase().includes(term) ||
          (digits.length > 0 && u.phoneNumber.replace(/\D/g, "").includes(digits))
      );
    }
    return [...list].sort(
      (a, b) => (Date.parse(b.createdAt ?? "") || 0) - (Date.parse(a.createdAt ?? "") || 0)
    );
  }, [users, query, status]);

  const bannedCount = users.filter((u) => u.disabled).length;

  const runAction = async () => {
    if (!pending || busy) return;
    const { kind, user } = pending;
    setBusy(true);
    setNotice(null);
    try {
      if (kind === "delete") {
        await deleteAdminUser(user.uid);
        setUsers((prev) => prev.filter((u) => u.uid !== user.uid));
      } else {
        const disabled = kind === "ban";
        await setAdminUserDisabled(user.uid, disabled);
        setUsers((prev) =>
          prev.map((u) => (u.uid === user.uid ? { ...u, disabled } : u))
        );
      }
      setPending(null);
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : "Could not complete that action."
      );
    } finally {
      setBusy(false);
    }
  };

  const openStudent = (user: AdminUser) => {
    setSelected(user);
    setDetailError(null);
    setInsights("");
    setInsightsError(null);
    setAiUsed(false);
    setPdfError(null);
    setDetailLoading(true);
    Promise.all([
      fetchAttemptsByUid(user.uid),
      fetchExams(),
      fetchQuestions(),
    ])
      .then(([list, examList, questionList]) => {
        setAttempts([...list].sort((a, b) => b.submittedAt - a.submittedAt));
        setExams(examList);
        setQuestions(questionList);
      })
      .catch(() => setDetailError("Could not load this student's test history."))
      .finally(() => setDetailLoading(false));
  };

  const closeStudent = () => setSelected(null);

  const questionById = useMemo(
    () => new Map(questions.map((q) => [q.id, q])),
    [questions]
  );

  const weakChapters = useMemo(() => {
    const counts = new Map<string, number>();
    for (const attempt of attempts) {
      for (const ans of attempt.answers) {
        if (ans.correct || ans.counted === false) continue;
        const chapter = questionById.get(ans.questionId)?.chapter?.trim();
        if (chapter) counts.set(chapter, (counts.get(chapter) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [attempts, questionById]);

  const reportAttempts: ReportAttempt[] = useMemo(
    () =>
      attempts.map((a) => {
        const exam = exams.find((e) => e.id === a.examId);
        const wrong = new Map<string, number>();
        for (const ans of a.answers) {
          if (ans.correct || ans.counted === false) continue;
          const chapter = questionById.get(ans.questionId)?.chapter?.trim();
          if (chapter) wrong.set(chapter, (wrong.get(chapter) ?? 0) + 1);
        }
        return {
          examTitle: exam?.title || a.examCode || "Exam",
          examCode: exam?.code || a.examCode || "",
          submittedAt: a.submittedAt,
          score: a.score,
          total: a.total,
          correct: a.correct,
          wrong: a.wrong,
          unattempted: a.unattempted,
          weakChapters: [...wrong.entries()]
            .sort((x, y) => y[1] - x[1])
            .slice(0, 4)
            .map(([chapter]) => chapter),
          questions: buildReportQuestions(a, questionById),
        };
      }),
    [attempts, exams, questionById]
  );

  const summary = useMemo(() => {
    const n = reportAttempts.length;
    const pcts = reportAttempts.map((a) =>
      a.total > 0 ? Math.round((a.score / a.total) * 100) : 0
    );
    return {
      count: n,
      avg: n ? Math.round((pcts.reduce((s, p) => s + p, 0) / n) * 10) / 10 : 0,
      best: pcts.length ? Math.max(...pcts) : 0,
      marks: reportAttempts.reduce((s, a) => s + a.score, 0),
    };
  }, [reportAttempts]);

  const generateInsights = async (): Promise<{ text: string; ai: boolean }> => {
    if (!geminiConfigured()) {
      return {
        text: fallbackInsights(weakChapters, reportAttempts.length),
        ai: false,
      };
    }
    try {
      const text = await generateWithGemini(
        insightPrompt(selected?.name || "Student", reportAttempts, weakChapters)
      );
      return { text, ai: true };
    } catch (err) {
      setInsightsError(
        err instanceof Error ? err.message : "AI insights unavailable."
      );
      return {
        text: fallbackInsights(weakChapters, reportAttempts.length),
        ai: false,
      };
    }
  };

  const handleGenerate = async () => {
    setInsightsLoading(true);
    setInsightsError(null);
    try {
      const result = await generateInsights();
      setInsights(result.text);
      setAiUsed(result.ai);
      if (!result.ai && !insightsError && geminiConfigured() === false) {
        setInsightsError(
          "Add your Gemini key and model in Admin → Settings to generate AI insights. Showing a summary from the answer data instead."
        );
      }
    } finally {
      setInsightsLoading(false);
    }
  };

  const handleShare = async () => {
    if (!selected || pdfBusy) return;
    setPdfBusy(true);
    setPdfError(null);
    try {
      let text = insights;
      let ai = aiUsed;
      if (!text) {
        const result = await generateInsights();
        text = result.text;
        ai = result.ai;
        setInsights(text);
        setAiUsed(ai);
      }
      await shareReportCardPdf({
        studentName: selected.name || "Student",
        phoneNumber: formatPhone(selected.phoneNumber),
        generatedAt: Date.now(),
        attempts: reportAttempts,
        insights: text,
        aiUsed: ai,
      });
    } catch (err) {
      setPdfError(
        err instanceof Error ? err.message : "Could not create the report card."
      );
    } finally {
      setPdfBusy(false);
    }
  };

  const copy = pending ? confirmCopy(pending) : null;

  return (
    <>
      <div className="ad-head">
        <h1 className="ad-title">
          All <span className="hl">Users</span>
        </h1>
        <span className="ad-count">
          {loading
            ? "Loading accounts…"
            : `Showing ${visibleUsers.length} of ${users.length} · ${bannedCount} banned`}
        </span>
      </div>

      {error ? (
        <div className="ad-users-card">
          <h2 className="ad-users-title">
            {error.code === "admin_not_configured"
              ? "Admin access not configured"
              : "Couldn't load users"}
          </h2>
          <p className="ad-users-meta" style={{ lineHeight: 1.7 }}>
            {error.code === "admin_not_configured" ? (
              <>
                Set <code>FIREBASE_SERVICE_ACCOUNT_JSON</code> on the server
                with a Firebase service account key to list, ban and delete
                users. See <code>.env.local.example</code>.
              </>
            ) : (
              error.message
            )}
          </p>
          <button
            type="button"
            className="ad-q-clear"
            onClick={() => {
              setError(null);
              setLoading(true);
              setReloadKey((k) => k + 1);
            }}
          >
            Try again
          </button>
        </div>
      ) : (
        <>
          <div className="ad-q-toolbar">
            <div className="ad-q-search">
              <input
                type="text"
                value={query}
                placeholder="Search name, phone number or ID…"
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search users"
              />
            </div>
            <div className="ad-q-select">
              <select
                value={status}
                onChange={(e) =>
                  setStatus(e.target.value as "all" | "active" | "banned")
                }
                aria-label="Filter users by status"
              >
                <option value="all">All users</option>
                <option value="active">Active</option>
                <option value="banned">Banned</option>
              </select>
            </div>
            {(query || status !== "all") && (
              <button
                type="button"
                className="ad-q-clear"
                onClick={() => {
                  setQuery("");
                  setStatus("all");
                }}
              >
                Clear
              </button>
            )}
          </div>

          {notice && (
            <div className="ad-users-notice" role="alert">
              {notice}
            </div>
          )}

          {loading && <div className="ad-empty">Loading users…</div>}

          {!loading && users.length === 0 && (
            <div className="ad-empty">No phone-verified users yet.</div>
          )}

          {!loading && users.length > 0 && visibleUsers.length === 0 && (
            <div className="ad-empty">No users match your search.</div>
          )}

          {visibleUsers.map((user) => (
            <div
              className={`ad-user${user.disabled ? " banned" : ""}`}
              key={user.uid}
              role="button"
              tabIndex={0}
              onClick={() => openStudent(user)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  openStudent(user);
                }
              }}
              aria-label={`View ${user.name || "user"}'s test history`}
            >
              <div className="ad-user-main">
                <div className="ad-user-name">
                  {user.name || <span className="ad-user-unnamed">No name saved</span>}
                </div>
                <div className="ad-user-phone">{formatPhone(user.phoneNumber)}</div>
                <div className="ad-user-meta">
                  <span>Joined {formatDate(user.createdAt)}</span>
                  <span>·</span>
                  <span>Last sign-in {formatDate(user.lastSignInAt)}</span>
                  <span>·</span>
                  <span className="ad-user-id">ID {user.uid.slice(0, 8).toUpperCase()}</span>
                </div>
              </div>
              <div className="ad-user-side">
                <span
                  className={`ad-user-badge ${user.disabled ? "banned" : "active"}`}
                >
                  {user.disabled ? "Banned" : "Active"}
                </span>
                <div className="ad-user-actions">
                  <button
                    type="button"
                    className="ad-q-edit"
                    onClick={(e) => {
                      e.stopPropagation();
                      openStudent(user);
                    }}
                  >
                    Report
                  </button>
                  <button
                    type="button"
                    className="ad-q-edit"
                    disabled={busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPending({
                        kind: user.disabled ? "unban" : "ban",
                        user,
                      });
                    }}
                  >
                    {user.disabled ? "Unban" : "Ban"}
                  </button>
                  <button
                    type="button"
                    className="ad-q-del"
                    disabled={busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPending({ kind: "delete", user });
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}

          {loadingMore && <div className="ad-empty small">Loading more users…</div>}

          {!loading && nextPageToken && !loadingMore && (
            <div style={{ textAlign: "center", padding: "1rem 0" }}>
              <button type="button" className="ad-q-clear" onClick={loadMore}>
                Load more users
              </button>
            </div>
          )}

          {!loading && !nextPageToken && users.length > 20 && (
            <div className="ad-list-end">— End of the list —</div>
          )}
        </>
      )}

      {selected && (
        <div className="ad-overlay" onClick={closeStudent}>
          <div
            className="ad-modal ad-stu-modal"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={`${selected.name || "User"} test report`}
          >
            <button className="ad-close" onClick={closeStudent} aria-label="Close">×</button>
            <div className="ad-stu-head">
              <div>
                <h3 className="ad-form-title">
                  {selected.name || <span className="ad-user-unnamed">Unnamed user</span>}
                </h3>
                <div className="ad-stu-sub">
                  {formatPhone(selected.phoneNumber)} · {summary.count} test{summary.count === 1 ? "" : "s"}
                </div>
              </div>
              <button
                type="button"
                className="ad-set-btn"
                onClick={handleShare}
                disabled={pdfBusy || detailLoading}
              >
                {pdfBusy ? "Creating PDF…" : "Share report card"}
              </button>
            </div>

            {detailLoading && <div className="ad-empty">Loading test history…</div>}

            {!detailLoading && detailError && (
              <div className="ad-users-notice" role="alert">{detailError}</div>
            )}

            {!detailLoading && !detailError && (
              <>
                <div className="ad-stu-stats">
                  <div className="ad-stu-stat"><strong>{summary.count}</strong><span>Tests</span></div>
                  <div className="ad-stu-stat"><strong>{summary.avg}%</strong><span>Average</span></div>
                  <div className="ad-stu-stat"><strong>{summary.best}%</strong><span>Best</span></div>
                  <div className="ad-stu-stat"><strong>{summary.marks}</strong><span>Marks scored</span></div>
                </div>

                <div className="ad-mono ad-stu-list-head">Tests · most recent first</div>
                {reportAttempts.length === 0 ? (
                  <div className="ad-empty">No tests attempted yet.</div>
                ) : (
                  <div className="ad-stu-list">
                    {reportAttempts.map((a) => (
                      <div className="ad-stu-row" key={`${a.examCode}-${a.submittedAt}-${a.examTitle}`}>
                        <div className="ad-stu-row-main">
                          <div className="ad-stu-exam">{a.examTitle}</div>
                          <div className="ad-stu-meta">
                            {formatDate(a.submittedAt)} · {a.examCode} · {a.correct} correct · {a.wrong} wrong · {a.unattempted} skipped
                          </div>
                        </div>
                        <div className="ad-stu-mark">
                          <strong>{a.score}<span>/{a.total}</span></strong>
                          <span className="ad-stu-pct">
                            {a.total > 0 ? Math.round((a.score / a.total) * 100) : 0}%
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="ad-stu-insights">
                  <div className="ad-mono ad-stu-list-head">Concepts to strengthen</div>
                  {weakChapters.length > 0 && (
                    <div className="ad-stu-chips">
                      {weakChapters.slice(0, 6).map(([chapter, count]) => (
                        <span className="ad-stu-chip" key={chapter}>
                          {chapter} <b>{count}</b>
                        </span>
                      ))}
                    </div>
                  )}
                  {insights ? (
                    <p className="ad-stu-ai">{insights}</p>
                  ) : (
                    <p className="ad-stu-hint">
                      Generate a short AI summary from this student&apos;s mistakes, or include it in the shared PDF.
                    </p>
                  )}
                  <button
                    type="button"
                    className="ad-q-edit"
                    onClick={handleGenerate}
                    disabled={insightsLoading || detailLoading}
                  >
                    {insightsLoading ? "Generating…" : insights ? "Regenerate with AI" : "Generate with AI"}
                  </button>
                  {insightsError && (
                    <div className="ad-users-notice" style={{ marginTop: 8 }} role="alert">
                      {insightsError}
                    </div>
                  )}
                  {pdfError && (
                    <div className="ad-users-notice" style={{ marginTop: 8 }} role="alert">
                      {pdfError}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pending !== null}
        title={copy?.title ?? ""}
        description={copy?.description ?? ""}
        confirmLabel={copy?.label}
        danger={copy?.danger}
        onCancel={() => setPending(null)}
        onConfirm={runAction}
      />
    </>
  );
}
