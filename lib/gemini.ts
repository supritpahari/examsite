/* Shared client-side Gemini helper.
 *
 * Uses the exact same key/model/base URL that the admin "AI Settings" panel
 * stores for answer explanations, so report-card insights use the same AI.
 */

export const GEM_STORAGE_KEY = "examsite.gemApiKey";
export const GEM_MODEL_KEY = "examsite.gemModel";
export const GEM_BASE_KEY = "examsite.gemBaseUrl";
export const GEM_DEFAULT_BASE = "https://generativelanguage.googleapis.com";

function stored(key: string): string {
  return typeof window === "undefined" ? "" : localStorage.getItem(key) || "";
}

export function geminiConfigured(): boolean {
  return Boolean(stored(GEM_STORAGE_KEY) && stored(GEM_MODEL_KEY));
}

/** Call Gemini with a plain-text prompt. Throws a readable error on failure. */
export async function generateWithGemini(
  prompt: string,
  temperature = 0.3
): Promise<string> {
  const apiKey = stored(GEM_STORAGE_KEY);
  const model = stored(GEM_MODEL_KEY);
  if (!apiKey || !model) {
    throw new Error(
      "Add your Gemini API key and pick a model in Admin → Settings first."
    );
  }
  const base = (stored(GEM_BASE_KEY) || GEM_DEFAULT_BASE).replace(/\/+$/, "");

  const res = await fetch(
    `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature },
      }),
    }
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `AI request failed (${res.status}). ${detail.slice(0, 160)}`.trim()
    );
  }
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text =
    data?.candidates?.[0]?.content?.parts
      ?.map((part) => part.text || "")
      .join("")
      .trim() ?? "";
  if (!text) throw new Error("The AI returned no text. Try again.");
  return text;
}
