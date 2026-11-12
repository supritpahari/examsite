import { NextResponse } from "next/server";
import { collection, getDocs, orderBy, query } from "firebase/firestore";
import { getFirestoreDb } from "@/lib/firebase/client";

const COLLECTION = "bundles";

function cors() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "Content-Type",
  };
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: cors() });
}

/** Public bundle feed — used by /course to render the Bundles section. Read-only. */
export async function GET() {
  try {
    const db = getFirestoreDb();
    const snap = await getDocs(query(collection(db, COLLECTION), orderBy("createdAt", "desc")));
    const items = snap.docs.map((d) => {
      const x = (d.data() ?? {}) as Record<string, unknown>;
      return {
        id: d.id,
        name: typeof x.name === "string" ? x.name : "Untitled bundle",
        price: Number(x.price) || 0,
        sheetIds: Array.isArray(x.sheetIds)
          ? x.sheetIds.filter((s) => typeof s === "string")
          : [],
        createdAt: x.createdAt,
        updatedAt: x.updatedAt,
      };
    });
    return NextResponse.json({ items }, { headers: cors() });
  } catch (err: unknown) {
    console.error("[GET /api/bundles]", err);
    return NextResponse.json(
      { error: "Failed to load bundles", items: [] },
      { status: 500, headers: cors() }
    );
  }
}
