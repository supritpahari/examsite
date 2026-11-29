"use client";

import { useState } from "react";

/**
 * Question/option image with two attempts:
 *   1. Direct load with no Referer (ImgBB blocks hotlinked requests that carry
 *      a foreign Referer and can respond with "Imgbb service unavailable").
 *   2. Same-origin image proxy, which fetches server-side without a browser
 *      Referer and with open CORS headers.
 *
 * If both fail, show a neutral placeholder rather than the provider's error.
 */
export default function QuestionImage({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const [stage, setStage] = useState<"direct" | "proxy" | "failed">("direct");

  if (!src) return null;

  if (stage === "failed") {
    return (
      <span className={className} role="img" aria-label={`${alt} unavailable`}>
        Image unavailable
      </span>
    );
  }

  const proxied = stage === "proxy" || src.startsWith("/api/");
  const resolved = proxied
    ? src.startsWith("/api/")
      ? src
      : `/api/image-proxy?url=${encodeURIComponent(src)}`
    : src;

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={resolved}
      alt={alt}
      className={className}
      referrerPolicy="no-referrer"
      onError={() => setStage((s) => (s === "direct" ? "proxy" : "failed"))}
    />
  );
}
