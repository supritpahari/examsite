import { NextRequest, NextResponse } from "next/server";
import { addDoc, collection } from "firebase/firestore";
import { getFirestoreDb } from "@/lib/firebase/client";

const RAZORPAY_KEY_ID =
  process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || "";
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || "";
const PURCHASES_COLLECTION = "exam-purchases";

const FIREBASE_API_KEY =
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "AIzaSyCmpBbUxyPr0S5Nx6NnPbJI3vmRRuAiz74";

async function verifyIdToken(idToken: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        FIREBASE_API_KEY
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { users?: { localId?: string }[] };
    return data.users?.[0]?.localId ?? null;
  } catch {
    return null;
  }
}

function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  return auth.slice(7);
}

function cors() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "Content-Type, Authorization",
  };
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: cors() });
}

export async function POST(req: NextRequest): Promise<Response> {
  const uid = await verifyIdToken(bearerToken(req) ?? "");
  if (!uid) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401, headers: cors() });
  }

  try {
    const body = await req.json();
    const { examId, amount, title } = body;

    if (!examId || !amount) {
      return NextResponse.json(
        { error: "examId and amount are required" },
        { status: 400, headers: cors() }
      );
    }

    if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
      return NextResponse.json(
        { error: "Razorpay not configured" },
        { status: 500, headers: cors() }
      );
    }

    const amountPaise = Math.round(Number(amount) * 100);
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
      return NextResponse.json(
        { error: "Invalid amount" },
        { status: 400, headers: cors() }
      );
    }
    const receipt = `exm_${Date.now()}`;

    const authHeader = Buffer.from(
      `${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`
    ).toString("base64");

    const orderRes = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Basic ${authHeader}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: "INR",
        receipt,
        notes: { uid, examId, title: title || "" },
      }),
    });

    if (!orderRes.ok) {
      const errorText = await orderRes.text();
      console.error("[Razorpay exam order creation failed]", {
        status: orderRes.status,
        body: errorText,
      });
      return NextResponse.json(
        { error: "Failed to create payment order", details: errorText.slice(0, 200) },
        { status: 500, headers: cors() }
      );
    }

    const order = await orderRes.json();

    const db = getFirestoreDb();
    await addDoc(collection(db, PURCHASES_COLLECTION), {
      examId,
      userId: uid,
      amount: Number(amount),
      status: "pending",
      razorpayOrderId: order.id,
      receipt,
      createdAt: new Date(),
    });

    return NextResponse.json(
      { orderId: order.id, amount: amountPaise, currency: "INR", key: RAZORPAY_KEY_ID },
      { status: 200, headers: cors() }
    );
  } catch (err: unknown) {
    console.error("[POST /api/exam/payment/create-order]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Internal server error" },
      { status: 500, headers: cors() }
    );
  }
}
