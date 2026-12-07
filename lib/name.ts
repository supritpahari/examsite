/* Shared candidate/account name validation.
 *
 * Client-safe (no Firebase or server imports) so the lobby, account page and
 * the exam start API can all apply exactly the same rules.
 */

export const NAME_MAX = 80;

/** Short placeholders and keyboard walks that are never a real name. */
const BLOCKLIST = new Set([
  "test", "testing", "tester", "testtest", "abc", "abcd", "abcdef", "asdf",
  "qwerty", "qwertyuiop", "zxcv", "zxcvbnm", "user", "username", "name",
  "fullname", "yourname", "anonymous", "student", "candidate", "dummy",
  "sample", "example", "none", "null", "n/a", "na", "xxx", "xyz", "admin",
]);

export type NameResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

/**
 * Accepts human names in any script (including Bengali), with spaces, dots,
 * hyphens and apostrophes. Rejects numbers/symbols, repeated-character spam,
 * repeated words and placeholder text.
 */
export function validateName(raw: string): NameResult {
  const value = raw.replace(/\s+/g, " ").trim();
  if (!value) return { ok: false, error: "Enter your name." };
  if (value.length > NAME_MAX) {
    return { ok: false, error: `Name must be ${NAME_MAX} characters or fewer.` };
  }

  const letterCount = (value.match(/\p{L}/gu) ?? []).length;
  if (letterCount < 2) {
    return { ok: false, error: "Enter a real name with at least two letters." };
  }

  // Indic vowel signs are Unicode marks (\p{M}), not letters — allow them too.
  if (!/^[\p{L}\p{M}][\p{L}\p{M} .'’\-]*$/u.test(value)) {
    return {
      ok: false,
      error: "Use only letters, spaces, dots, hyphens or apostrophes — no numbers or symbols.",
    };
  }

  if (/(.)\1{2,}/u.test(value.replace(/\s/g, ""))) {
    return { ok: false, error: "That doesn't look like a name — avoid repeated characters." };
  }

  const words = value.split(" ");
  if (words.length > 5) {
    return { ok: false, error: "Enter just your name — up to five words." };
  }
  if (words.some((word) => word.length > 30)) {
    return { ok: false, error: "That name is too long." };
  }

  const seen = new Map<string, number>();
  for (const word of words) {
    const key = word.toLowerCase().replace(/[.'’-]/g, "");
    if (key.length < 3) continue; // repeated initials (e.g. "K K Sharma") are fine
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  if ([...seen.values()].some((count) => count > 1)) {
    return { ok: false, error: "Avoid repeating the same word." };
  }

  const plain = value.toLowerCase().replace(/[^a-z]/g, "");
  if (BLOCKLIST.has(plain) || words.some((word) => BLOCKLIST.has(word.toLowerCase().replace(/[^a-z]/g, "")))) {
    return { ok: false, error: "Enter a real name, not placeholder text." };
  }
  if (/qwerty|asdf|zxcv|qazwsx|1q2w3e|abcdef/i.test(plain)) {
    return { ok: false, error: "Enter a real name, not keyboard gibberish." };
  }

  return { ok: true, value };
}
