// Every Firestore write the app makes. Shapes match firestore.rules exactly.
import { collection, doc, serverTimestamp, setDoc, updateDoc, writeBatch, type WriteBatch } from "firebase/firestore";
import { cadenceFor, summarizeCalls, type AppSettings, type Call, type CallType, type SyncPlan } from "@parent-notes/shared";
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
  /** Staff asking the instructor to call personally: the reason, or null. */
  flag?: string | null;
}

/** One call for the family, one note per child, any accepted requests, and the family's clock. */
export async function saveCall(input: SaveCallInput) {
  const batch = writeBatch(db);
  const callId = newId("calls");
  batch.set(doc(db, "calls", callId), {
    id: callId, familyId: input.familyId, studentIds: input.studentIds, at: input.at, type: input.type,
    authorEmail: input.email, source: "app", flag: input.flag?.trim().slice(0, 500) || null, ...ts(),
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

/** Settings are one document; always write it whole so the rules can check every field. */
export async function saveSettings(settings: AppSettings, patch: Partial<AppSettings>, email: string) {
  const next = { ...settings, ...patch };
  const def = cadenceFor(next, next.defaultCadenceId);
  await setDoc(doc(db, "settings/app"), {
    cadenceDays: def.days, cadences: next.cadences, defaultCadenceId: def.id,
    sheetSyncedAt: next.sheetSyncedAt ?? null, sheetSyncedBy: next.sheetSyncedBy ?? null,
    templates: next.templates, updatedBy: email, updatedAt: serverTimestamp(),
  });
}

/** The instructor marks a family on the shortlist as handled, with what they did. */
export async function addReview(familyId: string, note: string, email: string) {
  const id = newId("reviews");
  await setDoc(doc(db, "reviews", id), { id, familyId, at: new Date().toISOString(), by: email, note: note.trim().slice(0, 2000), ...ts() });
}

/** Instructors see the instructor page and its count; everyone else keeps the simpler app. */
export async function setInstructors(instructors: string[], allowedEmails: string[], email: string) {
  await updateDoc(doc(db, "config/access"), { allowedEmails, instructors, updatedBy: email, updatedAt: serverTimestamp() });
}

/** Put a family in a call-frequency group (null = the default group). */
export async function setFamilyCadence(familyId: string, cadenceId: string | null) {
  await updateDoc(doc(db, "families", familyId), { cadenceId, updatedAt: serverTimestamp() });
}

/** Apply a sheet sync. Archiving students who left is optional and only happens if asked. */
export async function writeSync(plan: SyncPlan, archiveLeft: boolean, onProgress?: (done: number, total: number) => void) {
  const ops: ((b: WriteBatch) => void)[] = [];
  const up = { updatedAt: serverTimestamp() };
  // Families first, so students never point at a family that isn't written yet.
  for (const f of plan.newFamilies) ops.push((b) => b.set(doc(db, "families", f.id), { ...f, ...ts() }));
  for (const c of plan.contactChanges) ops.push((b) => b.update(doc(db, "families", c.id), { phone: c.phone, email: c.email, ...up }));
  for (const st of plan.newStudents) ops.push((b) => b.set(doc(db, "students", st.id), { ...st, ...ts() }));
  for (const st of plan.returning) ops.push((b) => b.update(doc(db, "students", st.id), { status: "active", ...up }));
  for (const d of plan.detailChanges) ops.push((b) => b.update(doc(db, "students", d.id), { ...d.changes, ...up }));
  if (archiveLeft) for (const st of plan.left) ops.push((b) => b.update(doc(db, "students", st.id), { status: "archived", ...up }));
  for (const c of plan.newCalls) ops.push((b) => b.set(doc(db, "calls", c.id), { ...c, ...ts() }));
  for (const n of plan.newNotes) ops.push((b) => b.set(doc(db, "notes", n.id), { ...n, ...ts() }));
  for (let i = 0; i < ops.length; i += 400) {
    const b = writeBatch(db);
    for (const op of ops.slice(i, i + 400)) op(b);
    await b.commit();
    onProgress?.(Math.min(i + 400, ops.length), ops.length);
  }
  return ops.length;
}
