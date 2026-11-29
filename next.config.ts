import type { NextConfig } from "next";
import { execSync } from "node:child_process";

/** Short commit hash for this build, with CI fallbacks when .git is absent. */
function buildCommit(): string {
  const fromCi =
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.GITHUB_SHA ||
    process.env.COMMIT_SHA;
  if (fromCi) return fromCi.slice(0, 7);
  try {
    const hash = execSync("git rev-parse --short HEAD", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return hash || "unknown";
  } catch {
    return "unknown";
  }
}

const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID || buildCommit();
const BUILD_DATE = process.env.NEXT_PUBLIC_BUILD_DATE || new Date().toISOString();

const nextConfig: NextConfig = {
  // Inlined into both client and server bundles at build time. A stale cached
  // client bundle will still have its old values, which the footer compares
  // against the live /api/build response.
  env: {
    NEXT_PUBLIC_BUILD_ID: BUILD_ID,
    NEXT_PUBLIC_BUILD_DATE: BUILD_DATE,
  },
  async headers() {
    return [
      {
        source: "/ads.txt",
        headers: [
          {
            key: "Content-Type",
            value: "text/plain",
          },
          {
            key: "Cache-Control",
            value: "public, max-age=86400, immutable",
          },
          {
            key: "Access-Control-Allow-Origin",
            value: "*",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
