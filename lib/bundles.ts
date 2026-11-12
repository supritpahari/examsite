import { getFirestoreDb } from "./firebase/client";
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  type QueryDocumentSnapshot,
} from "firebase/firestore";

export interface Bundle {
  id: string;
  name: string;
  price: number; // in INR (whole rupees)
  sheetIds: string[]; // formula-sheet document ids
  createdAt?: unknown;
  updatedAt?: unknown;
}

const COLLECTION = "bundles";

function fromDoc(d: QueryDocumentSnapshot): Bundle {
  const data = d.data() ?? {};
  return {
    id: d.id,
    name: typeof data.name === "string" ? data.name : "Untitled bundle",
    price: Number(data.price) || 0,
    sheetIds: Array.isArray(data.sheetIds) ? data.sheetIds.filter((x) => typeof x === "string") : [],
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

export async function fetchBundles(): Promise<Bundle[]> {
  const db = getFirestoreDb();
  const snap = await getDocs(query(collection(db, COLLECTION), orderBy("createdAt", "desc")));
  return snap.docs.map(fromDoc);
}

export async function addBundle(
  data: Omit<Bundle, "id" | "createdAt" | "updatedAt">
): Promise<Bundle> {
  const db = getFirestoreDb();
  const ref = await addDoc(collection(db, COLLECTION), {
    name: data.name,
    price: Number(data.price) || 0,
    sheetIds: data.sheetIds,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return { ...data, id: ref.id };
}

export async function updateBundle(
  id: string,
  patch: Partial<Omit<Bundle, "id" | "createdAt">>
): Promise<void> {
  const db = getFirestoreDb();
  await setDoc(
    doc(db, COLLECTION, id),
    { ...patch, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

export async function deleteBundle(id: string): Promise<void> {
  const db = getFirestoreDb();
  await deleteDoc(doc(db, COLLECTION, id));
}
