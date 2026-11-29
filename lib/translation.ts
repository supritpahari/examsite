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
/* Math / URL protection                                              */
/* ------------------------------------------------------------------ */

export interface ProtectedText {
  text: string;
  tokens: string[];
  prefix: string;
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

/**
 * Replace LaTeX commands, braces, `$…$` math and image URLs with short opaque
 * tokens before sending text to a translator, then restore them afterwards.
 * This keeps `\frac{a}{b}`, `\vec{v}`, markdown images, etc. intact.
 */
export function protectFragments(text: string): ProtectedText {
  let prefix = "ZQ";
  // Avoid colliding with a token that happens to appear in the source text.
  while (new RegExp(`${prefix}\\d+XZ`, "i").test(text)) prefix += "Q";

  const tokens: string[] = [];
  let out = "";
  let i = 0;

  const push = (fragment: string) => {
    const index = tokens.push(fragment) - 1;
    out += `${prefix}${index}XZ`;
  };

  while (i < text.length) {
    const rest = text.slice(i);
    const special = rest.match(
      /^(?:!\[[^\]]*\]\([^)]+\)|https?:\/\/[^\s<>"')]+|\$[^$\n]*\$)/
    );
    if (special) {
      push(special[0]);
      i += special[0].length;
      continue;
    }

    const ch = text[i];
    if (ch === "\\") {
      let j = i + 1;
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
      if (j === i + 1) j++; // lone backslash
      push(text.slice(i, j));
      i = j;
      continue;
    }

    if (ch === "{" || ch === "}") {
      push(ch);
      i++;
      continue;
    }

    out += ch;
    i++;
  }

  return { text: out, tokens, prefix };
}

/** Put the protected spans back after translation. */
export function restoreFragments(translated: string, safe: ProtectedText): string {
  const re = new RegExp(`${safe.prefix}\\s*(\\d+)\\s*XZ`, "gi");
  return translated.replace(re, (_m, n) => safe.tokens[Number(n)] ?? "");
}

/** Any human language left after protection? (math-only strings are skipped.) */
export function hasTranslatableLetters(safe: ProtectedText): boolean {
  const stripped = safe.text.replace(
    new RegExp(`${safe.prefix}\\s*\\d+\\s*XZ`, "gi"),
    ""
  );
  return /[A-Za-z\u0980-\u09FF]/.test(stripped);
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
  const positions: { qi: number; oi?: number }[] = [];

  questions.forEach((q, qi) => {
    if (needsTranslation(q.prompt, target)) {
      positions.push({ qi });
      texts.push(q.prompt);
    }
    q.options.forEach((o, oi) => {
      if (needsTranslation(o.text, target)) {
        positions.push({ qi, oi });
        texts.push(o.text);
      }
    });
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

  positions.forEach((pos, i) => {
    const value = translated[i];
    if (!value) return;
    if (pos.oi === undefined) clone[pos.qi].prompt = value;
    else clone[pos.qi].options[pos.oi].text = value;
  });

  return { questions: clone, failed: data.failed ?? 0 };
}
