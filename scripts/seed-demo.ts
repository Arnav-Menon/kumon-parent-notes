// Seeds the local Firestore emulator with made-up families for demo mode (npm run demo).
// Refuses to run unless FIRESTORE_EMULATOR_HOST is set, so it can never touch the real project.
import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { summarizeCalls, type CallType } from "../shared/src/index.ts";

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error("Refusing to seed: FIRESTORE_EMULATOR_HOST is not set (this only seeds the local emulator).");
  process.exit(1);
}
const db = getFirestore(initializeApp({ projectId: "demo-parent-notes" }));
const STAFF = "staff@example.com";
const DAY = 86_400_000;
const now = Date.now();
const ago = (d: number) => new Date(now - d * DAY - 2 * 3600_000).toISOString();
const ts = { createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };

type Hist = [days: number, type: CallType, notes: Record<string, string>, sentiment?: "positive" | "neutral" | "concern"][];
const families: { last: string; kids: string[]; center: "Natomas" | "Folsom"; phone: string; enroll: string; hist: Hist; request?: [string, string, number] }[] = [
  { last: "Rivera", kids: ["Ana", "Leo"], center: "Natomas", phone: "+19165550101", enroll: "2026-01-12", request: ["Ana", "Text the parent after each test", 38], hist: [
    [22, "in_person", { Ana: "Happy with the amount and difficulty of work. Wants more text updates since switching to the tablet.", Leo: "Doing well with subtraction, a bit slow on timed sets." }, "positive"],
    [33, "no_answer", {}],
    [70, "talked", { Ana: "Finding level C hard; sometimes looks at the answer book. Parent will quiz her at home." }, "concern"],
  ] },
  { last: "Okafor", kids: ["Ada"], center: "Folsom", phone: "+19165550102", enroll: "2025-09-03", hist: [[17, "talked", { Ada: "Doing well with fractions. Asked when the next level test is." }, "positive"]] },
  { last: "Brooks", kids: ["Maya"], center: "Natomas", phone: "+19165550103", enroll: "2026-03-02", hist: [
    [15, "talked", { Maya: "Rushing through reading and skipping comprehension questions. Parent will sit with her for 10 minutes." }, "concern"],
    [44, "talked", { Maya: "Struggling to finish homework on time, parent is worried." }, "concern"],
  ] },
  { last: "Chen", kids: ["Max"], center: "Natomas", phone: "+19165550104", enroll: "2025-11-20", hist: [[2, "no_answer", {}], [6, "no_answer", {}], [9, "no_answer", {}], [30, "talked", { Max: "All good, no concerns." }, "positive"]] },
  { last: "Kim", kids: ["Noah"], center: "Folsom", phone: "+19165550105", enroll: "2026-02-14", hist: [[16, "talked", { Noah: "All good last time; homework takes about 20 minutes." }, "positive"]] },
  { last: "Haddad", kids: ["Omar"], center: "Folsom", phone: "+19165550106", enroll: "2025-06-01", request: ["Omar", "Send info about the honor roll", 9], hist: [[4, "in_person", { Omar: "Moving up to level D next month. Parent asked about the honor roll." }, "positive"]] },
  { last: "Park", kids: ["Lily"], center: "Natomas", phone: "+19165550107", enroll: "2025-10-10", hist: [[2, "talked", { Lily: "All good, no concerns. Homework takes about 20 minutes a day." }, "positive"]] },
  { last: "Ali", kids: ["Zoe"], center: "Folsom", phone: "+19165550108", enroll: "2026-04-22", hist: [[1, "no_answer", {}], [20, "talked", { Zoe: "Likes the tablet. Parent wants to know her current level." }, "neutral"]] },
  { last: "Patel", kids: ["Riya", "Dev"], center: "Folsom", phone: "+19165550109", enroll: "2026-11-15", hist: [] },
  { last: "Nguyen", kids: ["Sam"], center: "Natomas", phone: "+19165550110", enroll: "2026-10-30", hist: [] },
  { last: "Ross", kids: ["Ella"], center: "Natomas", phone: "+19165550111", enroll: "2026-09-08", hist: [] },
  { last: "Garcia", kids: ["Mateo"], center: "Folsom", phone: "+19165550112", enroll: "2026-08-19", hist: [] },
  { last: "Singh", kids: ["Arjun"], center: "Natomas", phone: "+19165550113", enroll: "2025-12-01", hist: [[8, "talked", { Arjun: "Much more confident with multiplication." }, "positive"]] },
];

const batch = db.batch();
batch.set(db.doc("config/access"), { allowedEmails: [STAFF] });
let n = 0;
for (const f of families) {
  const fid = `f_demo_${f.last.toLowerCase()}`;
  const kidIds = Object.fromEntries(f.kids.map((k) => [k, `s_demo_${f.last.toLowerCase()}_${k.toLowerCase()}`]));
  const calls = f.hist.map(([d, type]) => ({ at: ago(d), type }));
  const s = summarizeCalls(calls);
  batch.set(db.doc(`families/${fid}`), { id: fid, phone: f.phone, email: `${f.last.toLowerCase()}@example.com`, centers: [f.center], snoozeUntil: null, lastTalkedAt: s.lastTalkedAt, lastAttemptAt: s.lastAttemptAt, ...ts });
  for (const k of f.kids) {
    batch.set(db.doc(`students/${kidIds[k]}`), { id: kidIds[k], familyId: fid, center: f.center, first: k, last: f.last, enrollDate: f.enroll, format: "unknown", levels: {}, status: "active", ...ts });
  }
  for (const [d, type, notes, sentiment] of f.hist) {
    const cid = `c_demo_${n++}`;
    batch.set(db.doc(`calls/${cid}`), { id: cid, familyId: fid, studentIds: Object.values(kidIds), at: ago(d), type, authorEmail: STAFF, source: "app", ...ts });
    for (const [kid, text] of Object.entries(notes)) {
      const nid = `n_demo_${n++}`;
      const tags = [/tablet/i.test(text) && "tablet", /amount|homework/i.test(text) && "work_amount", /confiden/i.test(text) && "confidence", /rush|answer book/i.test(text) && "habits", /hard|struggl/i.test(text) && "difficulty", /update|text/i.test(text) && "communication"].filter(Boolean);
      batch.set(db.doc(`notes/${nid}`), { id: nid, callId: cid, familyId: fid, studentId: kidIds[kid], at: ago(d), type, text, authorEmail: STAFF, source: "app", ai: { tags, sentiment: sentiment ?? "neutral", requests: [], model: "demo", at: ago(d) }, ...ts });
    }
  }
  if (f.request) {
    const [kid, text, days] = f.request;
    const rid = `r_demo_${n++}`;
    batch.set(db.doc(`requests/${rid}`), { id: rid, familyId: fid, studentId: kidIds[kid], noteId: "seed", text, status: "open", openedAt: ago(days), closedAt: null, closedBy: null, ...ts });
  }
}
await batch.commit();
console.log(`Seeded ${families.length} demo families. Sign in as ${STAFF} with the demo button.`);
