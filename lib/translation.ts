/** Student-facing test language. */
export type TestLanguage = "en" | "bn";

const BENGALI_SCRIPT = /[\u0980-\u09FF]/;

/** Cheap script-based language check — no network call needed. */
export function detectLanguage(text: string): TestLanguage | null {
  if (!text || !text.trim()) return null;
  return BENGALI_SCRIPT.test(text) ? "bn" : "en";
}

/** True when a string needs translating into `target`. */
export function needsTranslation(text: string, target: TestLanguage): boolean {
  const detected = detectLanguage(text);
  return detected !== null && detected !== target;
}

export interface TranslatableQuestion {
  prompt: string;
  options: { text: string }[];
}

/** True when at least one prompt or option needs translating. */
export function questionNeedsTranslation<T extends TranslatableQuestion>(
  questions: T[],
  target: TestLanguage
): boolean {
  return questions.some(
    (q) =>
      needsTranslation(q.prompt, target) ||
      q.options.some((o) => needsTranslation(o.text, target))
  );
}

/* ------------------------------------------------------------------ */
/* Segment splitting — never send math / URLs to the translator        */
/* ------------------------------------------------------------------ */

export interface TextSegment {
  type: "text" | "raw";
  value: string;
}

function matchingBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Consume a LaTeX command including its brace groups and ^/_ arguments. */
function consumeCommand(text: string, start: number): number {
  let j = start + 1;
  while (j < text.length && /[A-Za-z]/.test(text[j])) j++;
  let grew = true;
  while (grew) {
    grew = false;
    while (text[j] === "{") {
      const end = matchingBrace(text, j);
      if (end < 0) break;
      j = end + 1;
      grew = true;
    }
    if ((text[j] === "^" || text[j] === "_") && j + 1 < text.length) {
      let k = j + 1;
      if (text[k] === "{") {
        const end = matchingBrace(text, k);
        if (end > k) k = end + 1;
      } else if (/[A-Za-z0-9]/.test(text[k])) {
        k++;
      }
      j = k;
      grew = true;
    }
  }
  return j === start + 1 ? start + 1 : j;
}

const SPECIAL_RE =
  /^(?:!\[[^\]]*\]\([^)]+\)|https?:\/\/[^\s<>"')]+|\$[^$\n]*\$)/;

/**
 * Split text into natural-language chunks and raw fragments (LaTeX, `$…$`,
 * braces, image markdown and URLs). Only the `text` chunks are translated, so
 * formulas and images are returned byte-for-byte exactly as stored.
 */
export function splitForTranslation(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let buffer = "";
  const flush = () => {
    if (buffer) segments.push({ type: "text", value: buffer });
    buffer = "";
  };

  let i = 0;
  while (i < text.length) {
    const special = text.slice(i).match(SPECIAL_RE);
    if (special) {
      flush();
      segments.push({ type: "raw", value: special[0] });
      i += special[0].length;
      continue;
    }

    const ch = text[i];
    if (ch === "\\") {
      const end = consumeCommand(text, i);
      flush();
      segments.push({ type: "raw", value: text.slice(i, end) });
      i = end;
      continue;
    }
    if (ch === "{" || ch === "}") {
      flush();
      segments.push({ type: "raw", value: ch });
      i++;
      continue;
    }
    if ((ch === "^" || ch === "_") && i + 1 < text.length) {
      let k = i + 1;
      if (text[k] === "{") {
        const end = matchingBrace(text, k);
        if (end > k) k = end + 1;
      } else if (/[A-Za-z0-9]/.test(text[k])) {
        k++;
      }
      if (k > i + 1) {
        flush();
        segments.push({ type: "raw", value: text.slice(i, k) });
        i = k;
        continue;
      }
    }

    buffer += ch;
    i++;
  }
  flush();
  return segments;
}

function hasLetters(text: string): boolean {
  return /[A-Za-z\u0980-\u09FF]/.test(text);
}

/** Indices of the chunks that actually need a translation request. */
function translatableIndexes(segments: TextSegment[], target: TestLanguage): number[] {
  return segments
    .map((seg, i) =>
      seg.type === "text" &&
      needsTranslation(seg.value, target) &&
      hasLetters(seg.value)
        ? i
        : -1
    )
    .filter((i) => i >= 0);
}

/** Stitch translated chunks back together with untouched raw fragments. */
function applyTranslations(
  segments: TextSegment[],
  indexes: number[],
  values: string[]
): string {
  const byIndex = new Map<number, string>();
  indexes.forEach((idx, k) => byIndex.set(idx, values[k] ?? segments[idx].value));
  return segments
    .map((seg, i) => (seg.type === "raw" ? seg.value : byIndex.get(i) ?? seg.value))
    .join("");
}

/* ------------------------------------------------------------------ */
/* Client helper                                                      */
/* ------------------------------------------------------------------ */

export interface TranslateResult<T> {
  questions: T[];
  /** Strings the server could not translate (original text kept). */
  failed: number;
}

/** Translate only the strings that are not already in the target language. */
export async function translateQuestions<T extends TranslatableQuestion>(
  questions: T[],
  target: TestLanguage
): Promise<TranslateResult<T>> {
  const texts: string[] = [];
  const refs: {
    qi: number;
    oi?: number;
    segments: TextSegment[];
    indexes: number[];
    start: number;
  }[] = [];

  questions.forEach((q, qi) => {
    const targets: { oi?: number; value: string }[] = [
      { value: q.prompt },
      ...q.options.map((o, oi) => ({ oi, value: o.text })),
    ];
    for (const targetItem of targets) {
      if (!needsTranslation(targetItem.value, target)) continue;
      const segments = splitForTranslation(targetItem.value);
      const indexes = translatableIndexes(segments, target);
      if (indexes.length === 0) continue;
      refs.push({
        qi,
        oi: targetItem.oi,
        segments,
        indexes,
        start: texts.length,
      });
      for (const idx of indexes) texts.push(segments[idx].value);
    }
  });

  if (texts.length === 0) return { questions, failed: 0 };

  const res = await fetch("/api/translate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ texts, target }),
  });
  if (!res.ok) throw new Error(`Translation failed (${res.status})`);

  const data = (await res.json()) as { texts?: string[]; failed?: number };
  const translated = data.texts ?? [];
  const clone = questions.map((q) => ({
    ...q,
    options: q.options.map((o) => ({ ...o })),
  }));

  for (const ref of refs) {
    const values = ref.indexes.map(
      (_idx, k) => translated[ref.start + k] ?? ref.segments[_idx].value
    );
    const rebuilt = applyTranslations(ref.segments, ref.indexes, values);
    if (ref.oi === undefined) clone[ref.qi].prompt = rebuilt;
    else clone[ref.qi].options[ref.oi].text = rebuilt;
  }

  return { questions: clone, failed: data.failed ?? 0 };
}
