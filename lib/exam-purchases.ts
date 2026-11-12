import { getFirestoreDb } from "./firebase/client";
import { collection, getDocs, query, where } from "firebase/firestore";

const COLLECTION = "exam-purchases";

/** Has this user already paid to attempt this exam? */
export async function hasPaidExam(examId: string, uid: string): Promise<boolean> {
  if (!examId || !uid) return false;
  try {
    const db = getFirestoreDb();
    const snap = await getDocs(
      query(
        collection(db, COLLECTION),
        where("examId", "==", examId),
        where("userId", "==", uid),
        where("status", "==", "paid")
      )
    );
    return !snap.empty;
  } catch {
    return false;
  }
}
