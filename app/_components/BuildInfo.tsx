"use client";

import { useEffect, useState } from "react";

const VIEWING_ID = process.env.NEXT_PUBLIC_BUILD_ID || "unknown";
const VIEWING_DATE = process.env.NEXT_PUBLIC_BUILD_DATE || "";

interface BuildInfoData {
  id: string;
  date: string;
}

function formatDate(value: string): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * Footer line showing the deployed build alongside the build baked into the
 * page currently loaded in the browser. When they differ, offer a refresh.
 */
export default function BuildInfo({ className = "" }: { className?: string }) {
  const [latest, setLatest] = useState<BuildInfoData | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/build", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data: unknown) => {
        if (!active) return;
        const raw = data as Partial<BuildInfoData> | null;
        if (raw && typeof raw.id === "string" && raw.id) {
          setLatest({ id: raw.id, date: typeof raw.date === "string" ? raw.date : "" });
        }
      })
      .catch(() => {
        /* keep showing the viewing build when the check is unavailable */
      });
    return () => {
      active = false;
    };
  }, []);

  const stale = Boolean(latest && latest.id !== VIEWING_ID);
  const latestDate = formatDate(latest?.date ?? "");
  const viewingDate = formatDate(VIEWING_DATE);

  return (
    <span className={`build-info${className ? ` ${className}` : ""}`}>
      <span>
        Latest build <b>{latest?.id ?? VIEWING_ID}</b>
        {latestDate ? ` · ${latestDate}` : ""}
      </span>
      <span className="build-info-sep" aria-hidden="true">|</span>
      <span>
        Viewing <b>{VIEWING_ID}</b>
        {viewingDate ? ` · ${viewingDate}` : ""}
      </span>
      {stale && (
        <>
          <span className="build-info-sep" aria-hidden="true">·</span>
          <button
            type="button"
            className="build-info-refresh"
            onClick={() => window.location.reload()}
          >
            New build available — refresh
          </button>
        </>
      )}
    </span>
  );
}
