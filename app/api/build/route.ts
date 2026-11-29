/**
 * Current deployed build info. The footer compares this with the build id
 * baked into the page the user is currently viewing to detect stale bundles.
 */
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return Response.json(
    {
      id: process.env.NEXT_PUBLIC_BUILD_ID || "unknown",
      date: process.env.NEXT_PUBLIC_BUILD_DATE || "",
    },
    {
      headers: { "Cache-Control": "no-store" },
    }
  );
}
