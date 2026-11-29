/**
 * Translation endpoint for the student language chooser.
 *
 * Provider chain (cheapest first):
 *   1. MyMemory — free, no key, but small daily quota.
 *   2. Google's public translate endpoint — free, no key, unofficial fallback.
 *   3. Google Cloud Translation v2 — cheap paid fallback, enabled by setting
 *      GOOGLE_TRANSLATE_API_KEY in .env.local (roughly $20 per 1M characters).
 *
 * If every provider fails, the original string is returned so the test can
 * still start, and the client shows a warning.
 *
 * Math fragments, braces and image URLs are protected with tokens before a
 * request and restored afterwards.
 */

import {
  detectLanguage,
  hasTranslatableLetters,
  needsTranslation,
  protectFragments,
  restoreFragments,
  type ProtectedText,
  type TestLanguage,
} from "@/lib/translation";

const MAX_TEXTS = 400;
const MAX_CHARS = 6000;
const cache = new Map<string, string>();
const CACHE_LIMIT = 2000;

type SourceLang = "en" | "bn";

function remember(key: string, value: string): void {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

async function viaMyMemory(
  text: string,
  source: SourceLang,
  target: TestLanguage
): Promise<string | null> {
  // Anonymous MyMemory requests are capped at ~500 characters each.
  if (text.length > 450) return null;
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
    text
  )}&langpair=${encodeURIComponent(`${source}|${target}`)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(9000) });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    responseStatus?: number;
    responseData?: { translatedText?: string };
  };
  if (data.responseStatus !== 200) return null;
  const out = data.responseData?.translatedText?.trim();
  if (!out || /MYMEMORY WARNING/i.test(out)) return null;
  return out;
}

async function viaGooglePublic(
  text: string,
  source: SourceLang,
  target: TestLanguage
): Promise<string | null> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${source}&tl=${target}&dt=t&q=${encodeURIComponent(
    text
  )}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(9000) });
  if (!res.ok) return null;
  const data: unknown = await res.json();
  const first = Array.isArray(data) ? data[0] : null;
  if (!Array.isArray(first)) return null;
  const out = first
    .map((part) =>
      Array.isArray(part) && typeof part[0] === "string" ? part[0] : ""
    )
    .join("")
    .trim();
  return out || null;
}

async function viaGooglePaid(
  text: string,
  source: SourceLang,
  target: TestLanguage
): Promise<string | null> {
  const key = process.env.GOOGLE_TRANSLATE_API_KEY;
  if (!key) return null;
  const res = await fetch(
    "https://translation.googleapis.com/language/translate/v2",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ q: text, source, target, format: "text" }),
      signal: AbortSignal.timeout(9000),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    data?: { translations?: { translatedText?: string }[] };
  };
  return data.data?.translations?.[0]?.translatedText?.trim() || null;
}

interface TranslateOneResult {
  text: string;
  failed: boolean;
}

async function translateOne(
  text: string,
  target: TestLanguage
): Promise<TranslateOneResult> {
  if (!needsTranslation(text, target)) return { text, failed: false };

  const safe: ProtectedText = protectFragments(text);
  if (!hasTranslatableLetters(safe)) return { text, failed: false };

  const cacheKey = `${target}|${safe.text}`;
  const cached = cache.get(cacheKey);
  if (cached) return { text: restoreFragments(cached, safe), failed: false };

  const source: SourceLang =
    detectLanguage(text) ?? (target === "en" ? "bn" : "en");

  let translated: string | null = null;
  for (const provider of [viaMyMemory, viaGooglePublic, viaGooglePaid]) {
    try {
      translated = await provider(safe.text, source, target);
    } catch {
      translated = null;
    }
    if (translated) break;
  }

  if (!translated) return { text, failed: true };
  remember(cacheKey, translated);
  return { text: restoreFragments(translated, safe), failed: false };
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const payload = body as { texts?: unknown; target?: unknown };
  const target: TestLanguage = payload.target === "bn" ? "bn" : "en";
  if (!Array.isArray(payload.texts)) {
    return Response.json({ error: "texts must be an array" }, { status: 400 });
  }
  const texts = payload.texts
    .filter((t): t is string => typeof t === "string")
    .slice(0, MAX_TEXTS);
  if (texts.some((t) => t.length > MAX_CHARS)) {
    return Response.json({ error: "Text too long" }, { status: 400 });
  }

  const results: TranslateOneResult[] = new Array(texts.length);
  // Small batches keep the free providers happy without serialising everything.
  for (let i = 0; i < texts.length; i += 4) {
    const batch = texts.slice(i, i + 4);
    const done = await Promise.all(batch.map((t) => translateOne(t, target)));
    results.splice(i, 0, ...done);
  }

  return Response.json({
    texts: results.map((r) => r.text),
    failed: results.filter((r) => r.failed).length,
  });
}
