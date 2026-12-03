// Every Firestore write the app makes. Shapes match firestore.rules exactly.
import { collection, doc, serverTimestamp, setDoc, updateDoc, writeBatch, type WriteBatch } from "firebase/firestore";
import { summarizeCalls, type Call, type CallType, type ImportResult } from "@parent-notes/shared";
import { db } from "./firebase.ts";
import type { TagResult } from "./ai.ts";

const ts = () => ({ createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
const newId = (col: string) => doc(collection(db, col)).id;

export interface NoteDraft {
  studentId: string;
  text: string;
  ai: TagResult | null;
}

export interface SaveCallInput {
  familyId: string;
  studentIds: string[];
  type: CallType;
  at: string;
  notes: NoteDraft[];
  /** Parent requests to open (accepted AI suggestions). */
  requests: { studentId: string; text: string }[];
  existingCalls: Pick<Call, "at" | "type">[];
  email: string;
}

/** One call for the family, one note per child, any accepted requests, and the family's clock. */
export async function saveCall(input: SaveCallInput) {
  const batch = writeBatch(db);
  const callId = newId("calls");
  batch.set(doc(db, "calls", callId), {
    id: callId, familyId: input.familyId, studentIds: input.studentIds, at: input.at, type: input.type,
    authorEmail: input.email, source: "app", ...ts(),
  });
  const noteIds: Record<string, string> = {};
  for (const n of input.notes) {
    if (!n.text.trim()) continue;
    const id = newId("notes");
    noteIds[n.studentId] = id;
    batch.set(doc(db, "notes", id), {
      id, callId, familyId: input.familyId, studentId: n.studentId, at: input.at, type: input.type,
      text: n.text.trim(), authorEmail: input.email, source: "app",
      ai: n.ai ? { tags: n.ai.tags.slice(0, 10), sentiment: n.ai.sentiment, requests: n.ai.requests.slice(0, 5), model: n.ai.model, at: new Date().toISOString() } : null,
      ...ts(),
    });
  }
  for (const r of input.requests) {
    const id = newId("requests");
    batch.set(doc(db, "requests", id), {
      id, familyId: input.familyId, studentId: r.studentId, noteId: noteIds[r.studentId] ?? callId, text: r.text.slice(0, 500),
      status: "open", openedAt: input.at, closedAt: null, closedBy: null, ...ts(),
    });
  }
  const s = summarizeCalls([...input.existingCalls, { at: input.at, type: input.type }]);
  batch.update(doc(db, "families", input.familyId), { lastTalkedAt: s.lastTalkedAt, lastAttemptAt: s.lastAttemptAt, updatedAt: serverTimestamp() });
  await batch.commit();
  return { callId, noteIds };
}

export async function addAiToNote(noteId: string, ai: TagResult, email: string) {
  await updateDoc(doc(db, "notes", noteId), {
    ai: { tags: ai.tags.slice(0, 10), sentiment: ai.sentiment, requests: ai.requests.slice(0, 5), model: ai.model, at: new Date().toISOString() },
    editedBy: email, updatedAt: serverTimestamp(),
  });
}

export async function closeRequest(id: string, email: string) {
  await updateDoc(doc(db, "requests", id), { status: "done", closedAt: new Date().toISOString(), closedBy: email, updatedAt: serverTimestamp() });
}

export async function snoozeFamily(familyId: string, until: string | null) {
  await updateDoc(doc(db, "families", familyId), { snoozeUntil: until, updatedAt: serverTimestamp() });
}

export async function saveSummary(id: string, data: { text: string; basedOn: string[]; model: string; kind: string; scope?: string; themes?: unknown }) {
  await setDoc(doc(db, "summaries", id), { ...data, at: new Date().toISOString() });
}

export async function addStaff(emails: string[], email: string) {
  await updateDoc(doc(db, "config/access"), { allowedEmails: emails, updatedBy: email, updatedAt: serverTimestamp() });
}

/** Write an import, creating only records that don't exist yet. Returns how many were written. */
export async function writeImport(res: ImportResult, existing: { families: Set<string>; students: Set<string>; calls: Set<string>; notes: Set<string> }, onProgress?: (done: number, total: number) => void) {
  const ops: ((b: WriteBatch) => void)[] = [];
  for (const f of res.families) if (!existing.families.has(f.id)) ops.push((b) => b.set(doc(db, "families", f.id), { ...f, ...ts() }));
  for (const s of res.students) if (!existing.students.has(s.id)) ops.push((b) => b.set(doc(db, "students", s.id), { ...s, ...ts() }));
  for (const c of res.calls) if (!existing.calls.has(c.id)) ops.push((b) => b.set(doc(db, "calls", c.id), { ...c, ...ts() }));
  for (const n of res.notes) if (!existing.notes.has(n.id)) ops.push((b) => b.set(doc(db, "notes", n.id), { ...n, ...ts() }));
  // Families first, so students never point at a family that isn't written yet.
  for (let i = 0; i < ops.length; i += 400) {
    const b = writeBatch(db);
    for (const op of ops.slice(i, i + 400)) op(b);
    await b.commit();
    onProgress?.(Math.min(i + 400, ops.length), ops.length);
  }
  return ops.length;
}
