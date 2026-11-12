import { NextRequest, NextResponse } from "next/server";
import { collection, getDocs, type DocumentData } from "firebase/firestore";
import { getFirestoreDb } from "@/lib/firebase/client";

const COLLECTION = "formula-sheets";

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

/** Public catalog feed — used by /course to build the grade list. Read-only.
 * Supports pagination via ?page=N&limit=N query params. */
export async function GET(req: NextRequest): Promise<Response> {
  try {
    const db = getFirestoreDb();
    const { searchParams } = new URL(req.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.max(1, parseInt(searchParams.get("limit") || "5", 10));

    const snap = await getDocs(collection(db, COLLECTION));
    const items: Array<{
      id: string;
      chapter: string;
      grade: string;
      price: number;
      title: string;
      pdfUrl: string;
      pdfName: string;
      fileSize: number;
      uploadedBy: string;
      createdAt: DocumentData["createdAt"];
      updatedAt: DocumentData["updatedAt"];
    }> = snap.docs.map((d) => {
      const x = d.data() ?? {};
      return {
        id: d.id,
        chapter: x.chapter ?? "",
        grade: x.grade ?? "",
        price: Number(x.price) || 0,
        title: x.title ?? "",
        pdfUrl: x.pdfUrl ?? "",
        pdfName: x.pdfName ?? "",
        fileSize: Number(x.fileSize) || 0,
        uploadedBy: x.uploadedBy ?? "",
        createdAt: x.createdAt,
        updatedAt: x.updatedAt,
      };
    });

    // Sort by createdAt descending (newest first)
    items.sort((a, b) => {
      const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return tb - ta;
    });

    const total = items.length;
    const start = (page - 1) * limit;
    const end = start + limit;
    const paginatedItems = items.slice(start, end);

    return NextResponse.json(
      {
        items: paginatedItems,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        hasMore: end < total,
      },
      { headers: cors() }
    );
  } catch (err: unknown) {
    console.error("[GET /api/formula-sheets]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal server error" },
      { status: 500, headers: cors() }
    );
  }
}
