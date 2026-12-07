/* Hallmark · genre: playful · theme: Hum · design-system: design.md · designed-as-app */
"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { onAuthState } from "@/lib/firebase/client";
import {
  cleanupStaleVisitors,
  subscribeToVisitors,
  type VisitorRecord,
} from "@/lib/stats";
import { downloadActivityPdf } from "@/lib/activity-pdf";

function ago(ms: number): string {
  if (!ms) return "—";
  const seconds = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function when(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AdminVisitorsPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [visitors, setVisitors] = useState<VisitorRecord[]>([]);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthState((user) => {
      if (!user) router.replace("/admin/login");
      else setChecking(false);
    });
    return unsub;
  }, [router]);

  useEffect(() => {
    if (checking) return;
    const unsub = subscribeToVisitors(setVisitors);
    const timer = window.setInterval(() => {
      void cleanupStaleVisitors();
    }, 60_000);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, [checking]);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    const list = term
      ? visitors.filter(
          (v) =>
            v.visitorId.toLowerCase().includes(term) ||
            v.authLabel.toLowerCase().includes(term) ||
            v.page.toLowerCase().includes(term)
        )
      : visitors;
    return [...list].sort(
      (a, b) => Number(b.online) - Number(a.online) || b.lastSeen - a.lastSeen
    );
  }, [visitors, query]);

  const onlineCount = visitors.filter((v) => v.online).length;
  const signedInCount = visitors.filter((v) => v.signedIn).length;

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const exportLog = async (visitor: VisitorRecord) => {
    setExporting(visitor.visitorId);
    setExportError(null);
    try {
      await downloadActivityPdf(visitor);
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : "Could not export the activity log."
      );
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="av-root">
      <style>{CSS}</style>
      <main className="av-main">
        <div className="av-topbar">
          <Link href="/admin" className="av-back">← Admin panel</Link>
          <span className="av-mono">Admin · Live visitors</span>
        </div>

        {checking ? (
          <div className="av-center">Checking session…</div>
        ) : (
          <>
            <div className="av-head">
              <div>
                <h1 className="av-title">Live <span className="hl">Visitors</span></h1>
                <p className="av-sub">
                  Current page and sign-in state for every visitor. Records signed out
                  more than 5 minutes ago are removed automatically.
                </p>
              </div>
              <span className="av-count">{onlineCount} online now</span>
            </div>

            <div className="av-stats">
              <div className="av-stat"><strong>{visitors.length}</strong><span>Total visitors</span></div>
              <div className="av-stat live"><strong>{onlineCount}</strong><span>Online</span></div>
              <div className="av-stat signed"><strong>{signedInCount}</strong><span>Signed in</span></div>
              <div className="av-stat guest"><strong>{visitors.length - signedInCount}</strong><span>Guests</span></div>
            </div>

            <div className="av-search">
              <input
                type="text"
                value={query}
                placeholder="Search visitor ID, account or page…"
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search visitors"
              />
              {query && (
                <button type="button" className="av-btn ghost" onClick={() => setQuery("")}>Clear</button>
              )}
            </div>

            {exportError && <div className="av-notice" role="alert">{exportError}</div>}

            {visible.length === 0 ? (
              <div className="av-empty">
                {query ? "No visitors match your search." : "No visitors yet."}
              </div>
            ) : (
              <div className="av-list">
                {visible.map((visitor) => {
                  const open = expanded.has(visitor.visitorId);
                  // History is stored oldest → newest; show it in that order.
                  const events = visitor.history;
                  const state = visitor.signedOutAt
                    ? "Signed out"
                    : visitor.online
                    ? "Online"
                    : "Offline";
                  return (
                    <div className={`av-card${visitor.online ? " live" : ""}`} key={visitor.visitorId}>
                      <div
                        className="av-row"
                        role="button"
                        tabIndex={0}
                        onClick={() => toggle(visitor.visitorId)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggle(visitor.visitorId);
                          }
                        }}
                        aria-expanded={open}
                        aria-label={`${visitor.visitorId} activity, ${events.length} events`}
                      >
                        <div className="av-card-main">
                          <div className="av-id">{visitor.visitorId}</div>
                          <div className="av-page">
                            {visitor.page || "No page recorded"}
                          </div>
                          <div className="av-meta">
                            {visitor.authLabel || "Guest"} · last seen {ago(visitor.lastSeen)}
                            {visitor.signedOutAt ? ` · signed out ${ago(visitor.signedOutAt)}` : ""}
                          </div>
                          <div className="av-context">
                            {[visitor.device, visitor.browser, visitor.os].filter(Boolean).map((x, i) => (
                              <span className="av-ctx-chip" key={`${x}-${i}`}>{x}</span>
                            ))}
                            {visitor.screen && <span className="av-ctx-chip">{visitor.screen}</span>}
                            {(visitor.city || visitor.country) && (
                              <span className="av-ctx-chip place">
                                {[visitor.city, visitor.region, visitor.country].filter(Boolean).join(", ")}
                              </span>
                            )}
                            {visitor.ip && (
                              <span className="av-ctx-chip" title={visitor.isp || visitor.ip}>
                                IP {visitor.ip}{visitor.isp ? ` · ${visitor.isp}` : ""}
                              </span>
                            )}
                            {(visitor.clientTimezone || visitor.ipTimezone) && (
                              <span className="av-ctx-chip">
                                TZ {visitor.clientTimezone || visitor.ipTimezone}
                              </span>
                            )}
                          </div>
                          {events.length > 0 && (
                            <div className="av-stack">
                              <span className="av-stack-label">
                                {events.length} activit{events.length === 1 ? "y" : "ies"}
                              </span>
                              {events.slice(-3).map((event, i) => (
                                <span className="av-stack-chip" key={`${event.at}-${i}`}>
                                  {event.path || "/"}
                                </span>
                              ))}
                              {events.length > 3 && (
                                <span className="av-stack-more">+{events.length - 3} more</span>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="av-side" onClick={(e) => e.stopPropagation()}>
                          <span className={`av-badge ${state === "Online" ? "on" : state === "Signed out" ? "out" : "off"}`}>{state}</span>
                          <span className={`av-badge ${visitor.signedIn ? "signed" : "guest"}`}>
                            {visitor.signedIn ? "Signed in" : "Guest"}
                          </span>
                          <div className="av-actions">
                            <button type="button" className="av-btn ghost" onClick={() => toggle(visitor.visitorId)}>
                              {open ? "Hide activity" : "View in order"}
                            </button>
                            <button
                              type="button"
                              className="av-btn"
                              onClick={() => exportLog(visitor)}
                              disabled={exporting === visitor.visitorId}
                            >
                              {exporting === visitor.visitorId ? "Exporting…" : "Export PDF"}
                            </button>
                          </div>
                        </div>
                      </div>
                      {open && (
                        <div className="av-timeline">
                          <div className="av-mono av-timeline-head">Activity history · oldest first</div>
                          {events.length === 0 ? (
                            <div className="av-empty small">No page activity recorded.</div>
                          ) : (
                            events.map((event, i) => (
                              <div className="av-event" key={`${event.at}-${i}`}>
                                <span className="av-event-num">{String(i + 1).padStart(2, "0")}</span>
                                <span className="av-event-page">{event.path || "/"}</span>
                                <span className="av-event-time">{when(event.at)}</span>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

const CSS = `
  .av-root { min-height: 100vh; background: var(--color-paper); color: var(--color-ink); font-family: var(--font-body); }
  .av-center { min-height: 70vh; display: grid; place-items: center; font-family: var(--font-mono); font-size: 12px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--color-muted); }
  .av-main { max-width: 1060px; margin: 0 auto; padding: 28px 24px 70px; }
  .av-topbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 28px; }
  .av-back { font-family: var(--font-mono); font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: var(--color-ink-2); text-decoration: none; border: 1px solid var(--color-rule); border-radius: var(--radius-pill); padding: 8px 12px; background: var(--color-paper); }
  .av-back:hover { color: var(--color-accent-2-deep); border-color: var(--color-accent-2); }
  .av-mono { font-family: var(--font-mono); font-size: 10px; text-transform: uppercase; letter-spacing: 0.16em; color: var(--color-muted); }
  .av-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 1rem; flex-wrap: wrap; margin-bottom: 20px; }
  .av-title { font-family: var(--font-display); font-weight: 600; font-size: clamp(2rem, 5vw, 3rem); line-height: 1.05; letter-spacing: -0.03em; margin: 0 0 6px; }
  .av-sub { font-size: 0.9rem; line-height: 1.6; color: var(--color-ink-2); max-width: 58ch; margin: 0; }
  .av-count { font-family: var(--font-mono); font-size: 0.64rem; text-transform: uppercase; letter-spacing: 0.14em; color: var(--color-muted); border: 1px solid var(--color-rule); border-radius: var(--radius-pill); padding: 8px 12px; background: var(--color-paper-2); }
  .av-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
  .av-stat { border: 1px solid var(--color-rule); background: var(--color-paper); border-radius: var(--radius-card); padding: 14px; text-align: center; }
  .av-stat strong { display: block; font-family: var(--font-display); font-size: 1.7rem; line-height: 1.1; color: var(--color-ink); font-variant-numeric: tabular-nums; }
  .av-stat span { font-family: var(--font-mono); font-size: 0.58rem; text-transform: uppercase; letter-spacing: 0.12em; color: var(--color-muted); }
  .av-stat.live strong { color: var(--color-mint-deep); }
  .av-stat.signed strong { color: var(--color-accent-2-deep); }
  .av-stat.guest strong { color: var(--color-accent-3-deep); }
  .av-search { display: flex; gap: 0.6rem; margin-bottom: 16px; }
  .av-search input { flex: 1; min-width: 0; background: var(--color-paper-2); border: 1.5px solid transparent; border-radius: var(--radius-input); padding: 0.7rem 0.9rem; font-size: 0.92rem; color: var(--color-ink); outline: none; }
  .av-search input:focus { border-color: var(--color-accent-2); background: var(--color-paper); }
  .av-btn { background: var(--color-accent); color: var(--color-on-accent); border: 0; border-radius: var(--radius-pill); padding: 0.5rem 0.9rem; font-family: var(--font-mono); font-size: 0.62rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; cursor: pointer; box-shadow: 0 3px 0 var(--color-accent-deep); white-space: nowrap; }
  .av-btn:hover:not(:disabled) { background: var(--color-accent-deep); }
  .av-btn:disabled { opacity: 0.55; cursor: not-allowed; }
  .av-btn.ghost { background: transparent; color: var(--color-ink-2); border: 1px solid var(--color-rule-2); box-shadow: none; }
  .av-btn.ghost:hover { color: var(--color-accent-2-deep); border-color: var(--color-accent-2); }
  .av-notice { border: 1px solid var(--color-danger); background: var(--color-danger-soft); color: var(--color-danger); border-radius: var(--radius-input); padding: 0.7rem 0.9rem; font-size: 0.85rem; margin-bottom: 14px; }
  .av-empty { border: 1.5px dashed var(--color-rule-2); border-radius: var(--radius-input); padding: 2rem 1rem; text-align: center; color: var(--color-muted); font-size: 0.9rem; }
  .av-empty.small { padding: 0.8rem; font-size: 0.8rem; }
  .av-list { display: flex; flex-direction: column; gap: 10px; }
  .av-card { border: 1px solid var(--color-rule); background: var(--color-paper); border-radius: var(--radius-card); overflow: hidden; }
  .av-card.live { border-color: var(--color-mint-deep); }
  .av-row { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; padding: 14px 16px; cursor: pointer; }
  .av-row:hover { background: var(--color-paper-2); }
  .av-row:focus-visible { outline: 3px solid var(--color-focus); outline-offset: -3px; }
  .av-context { display: flex; align-items: center; gap: 0.35rem; flex-wrap: wrap; margin-top: 7px; }
  .av-ctx-chip { font-family: var(--font-mono); font-size: 0.58rem; color: var(--color-ink-2); background: var(--color-paper-2); border: 1px solid var(--color-rule); border-radius: var(--radius-pill); padding: 0.16rem 0.5rem; max-width: 280px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .av-ctx-chip.place { color: var(--color-accent-2-deep); }
  .av-stack { display: flex; align-items: center; gap: 0.35rem; flex-wrap: wrap; margin-top: 8px; }
  .av-stack-label { font-family: var(--font-mono); font-size: 0.56rem; text-transform: uppercase; letter-spacing: 0.12em; color: var(--color-muted); }
  .av-stack-chip { font-family: var(--font-mono); font-size: 0.6rem; color: var(--color-accent-2-deep); background: var(--color-tint-cyan); border-radius: var(--radius-pill); padding: 0.18rem 0.5rem; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .av-stack-more { font-family: var(--font-mono); font-size: 0.56rem; color: var(--color-muted); }
  .av-card-main { min-width: 0; flex: 1 1 320px; }
  .av-id { font-family: var(--font-mono); font-size: 0.8rem; font-weight: 600; color: var(--color-ink); word-break: break-all; }
  .av-page { font-family: var(--font-display); font-size: 1.02rem; font-weight: 600; color: var(--color-accent-2-deep); margin-top: 3px; word-break: break-all; }
  .av-meta { font-family: var(--font-mono); font-size: 0.62rem; color: var(--color-muted); margin-top: 4px; }
  .av-side { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
  .av-badge { font-family: var(--font-mono); font-size: 0.58rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.1em; border-radius: var(--radius-pill); padding: 0.25rem 0.6rem; border: 1px solid var(--color-rule); white-space: nowrap; }
  .av-badge.on { background: var(--color-tint-mint); color: var(--color-mint-deep); border-color: transparent; }
  .av-badge.off { background: var(--color-paper-2); color: var(--color-muted); }
  .av-badge.out { background: var(--color-danger-soft); color: var(--color-danger); border-color: transparent; }
  .av-badge.signed { color: var(--color-accent-2-deep); }
  .av-badge.guest { color: var(--color-ink-2); }
  .av-actions { display: flex; gap: 0.4rem; flex-wrap: wrap; }
  .av-timeline { border-top: 1px dashed var(--color-rule-2); background: var(--color-paper-2); padding: 12px 16px; }
  .av-timeline-head { margin-bottom: 8px; }
  .av-event { display: flex; align-items: center; gap: 10px; padding: 6px 0; border-top: 1px solid var(--color-rule); }
  .av-event-num { font-family: var(--font-mono); font-size: 0.62rem; color: var(--color-muted); }
  .av-event-page { flex: 1; min-width: 0; font-family: var(--font-mono); font-size: 0.78rem; color: var(--color-ink); word-break: break-all; }
  .av-event-time { font-family: var(--font-mono); font-size: 0.62rem; color: var(--color-muted); white-space: nowrap; }
  @media (max-width: 720px) {
    .av-stats { grid-template-columns: 1fr 1fr; }
  }
`;
