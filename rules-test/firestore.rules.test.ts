// Runs against the Firestore emulator: npm run test:rules
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch, type Firestore } from "firebase/firestore";

let env: RulesTestEnvironment;
const STAFF = "staff@example.com";
const OTHER = "other@example.com";
const OUTSIDER = "outsider@example.com";

const db = (email: string | null, verified = true): Firestore =>
  (email ? env.authenticatedContext(email, { email, email_verified: verified }) : env.unauthenticatedContext()).firestore() as unknown as Firestore;

const ts = { createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
const family = (id = "f1") => ({ id, phone: "+19165550101", email: null, centers: ["Natomas"], snoozeUntil: null, lastTalkedAt: null, lastAttemptAt: null, ...ts });
const student = (id = "s1") => ({ id, familyId: "f1", center: "Natomas", first: "Ana", last: "Rivera", enrollDate: "2026-01-05", format: "unknown", levels: {}, status: "active", ...ts });
const call = (id = "c1", author = STAFF) => ({ id, familyId: "f1", studentIds: ["s1"], at: "2026-12-01T20:00:00.000Z", type: "talked", authorEmail: author, source: "app", ...ts });
const note = (id = "n1", author = STAFF) => ({ id, callId: "c1", familyId: "f1", studentId: "s1", at: "2026-12-01T20:00:00.000Z", type: "talked", text: "All good.", authorEmail: author, source: "app", ai: null, ...ts });

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-parent-notes",
    firestore: { rules: readFileSync("firestore.rules", "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore() as unknown as Firestore, "config/access"), { allowedEmails: [STAFF, OTHER] });
  });
});

describe("access", () => {
  it("blocks signed-out users, non-staff and unverified emails", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => setDoc(doc(ctx.firestore() as unknown as Firestore, "families/f1"), family()));
    await assertFails(getDoc(doc(db(null), "families/f1")));
    await assertFails(getDoc(doc(db(OUTSIDER), "families/f1")));
    await assertFails(getDoc(doc(db(STAFF, false), "families/f1")));
    await assertSucceeds(getDoc(doc(db(STAFF), "families/f1")));
    await assertSucceeds(getDoc(doc(db("Staff@Example.com"), "families/f1"))); // email case-insensitive
  });

  it("denies collections that are not modelled", async () => {
    await assertFails(setDoc(doc(db(STAFF), "random/x"), { a: 1 }));
  });

  it("staff can add people but cannot remove themselves", async () => {
    const d = db(STAFF);
    await assertSucceeds(updateDoc(doc(d, "config/access"), { allowedEmails: [STAFF, OTHER, "new@example.com"], updatedBy: STAFF, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(d, "config/access"), { allowedEmails: [OTHER], updatedBy: STAFF, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db(OUTSIDER), "config/access"), { allowedEmails: [OUTSIDER], updatedBy: OUTSIDER, updatedAt: serverTimestamp() }));
  });
});

describe("records", () => {
  it("validates families and students", async () => {
    const d = db(STAFF);
    await assertSucceeds(setDoc(doc(d, "families/f1"), family()));
    await assertFails(setDoc(doc(d, "families/f2"), { ...family("f2"), phone: "555" }));
    await assertFails(setDoc(doc(d, "families/f3"), { ...family("f3"), extra: 1 }));
    await assertFails(setDoc(doc(d, "families/f4"), family("other-id")));
    await assertSucceeds(setDoc(doc(d, "students/s1"), student()));
    await assertFails(setDoc(doc(d, "students/s2"), { ...student("s2"), center: "Roseville" }));
    await assertSucceeds(updateDoc(doc(d, "students/s1"), { status: "archived", updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(d, "students/s1")));
  });

  it("calls and notes must be written as yourself", async () => {
    const d = db(STAFF);
    await assertSucceeds(setDoc(doc(d, "calls/c1"), call()));
    await assertFails(setDoc(doc(d, "calls/c2"), call("c2", OTHER)));
    await assertFails(setDoc(doc(d, "calls/c3"), { ...call("c3"), type: "carrier_pigeon" }));
    await assertSucceeds(setDoc(doc(d, "notes/n1"), note()));
    await assertFails(setDoc(doc(d, "notes/n2"), note("n2", OTHER)));
    await assertFails(setDoc(doc(d, "notes/n3"), { ...note("n3"), createdAt: new Date() }));
  });

  it("any staff can edit a note (recorded), only the author can delete it", async () => {
    await assertSucceeds(setDoc(doc(db(STAFF), "notes/n1"), note()));
    const other = db(OTHER);
    await assertSucceeds(updateDoc(doc(other, "notes/n1"), { text: "Edited.", editedBy: OTHER, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(other, "notes/n1"), { text: "Sneaky.", editedBy: STAFF, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(other, "notes/n1"), { authorEmail: OTHER, editedBy: OTHER, updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(other, "notes/n1")));
    await assertSucceeds(deleteDoc(doc(db(STAFF), "notes/n1")));
  });

  it("validates AI fields on notes", async () => {
    const d = db(STAFF);
    await assertSucceeds(setDoc(doc(d, "notes/n1"), note()));
    const ai = { tags: ["work_amount"], sentiment: "positive", requests: [], model: "gemini", at: "2026-12-01T20:00:01.000Z" };
    await assertSucceeds(updateDoc(doc(d, "notes/n1"), { ai, editedBy: STAFF, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(d, "notes/n1"), { ai: { ...ai, sentiment: "angry" }, editedBy: STAFF, updatedAt: serverTimestamp() }));
  });

  it("requests are closed by the person closing them", async () => {
    const d = db(STAFF);
    const r = { id: "r1", familyId: "f1", studentId: "s1", noteId: "n1", text: "More updates", status: "open", openedAt: "2026-12-01T20:00:00.000Z", closedAt: null, closedBy: null, ...ts };
    await assertSucceeds(setDoc(doc(d, "requests/r1"), r));
    await assertFails(updateDoc(doc(d, "requests/r1"), { status: "done", closedAt: "2026-12-02T20:00:00.000Z", closedBy: OTHER, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(d, "requests/r1"), { status: "done", closedAt: "2026-12-02T20:00:00.000Z", closedBy: STAFF, updatedAt: serverTimestamp() }));
  });

  it("settings: frequency groups and sync time", async () => {
    const d = db(STAFF);
    const cadences = [{ id: "weekly", name: "Every week", days: 7 }, { id: "biweekly", name: "Every 2 weeks", days: 14 }];
    await assertSucceeds(setDoc(doc(d, "settings/app"), { cadenceDays: 14, templates: [], updatedBy: STAFF, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(d, "settings/app"), { cadenceDays: 2, templates: [], updatedBy: STAFF, updatedAt: serverTimestamp() }));
    await assertSucceeds(setDoc(doc(d, "settings/app"), { cadenceDays: 14, cadences, defaultCadenceId: "biweekly", sheetSyncedAt: "2026-12-20T20:00:00.000Z", sheetSyncedBy: STAFF, templates: [], updatedBy: STAFF, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(d, "settings/app"), { cadenceDays: 14, cadences: [], templates: [], updatedBy: STAFF, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(d, "settings/app"), { cadenceDays: 14, sheetSyncedAt: "last week", templates: [], updatedBy: STAFF, updatedAt: serverTimestamp() }));
  });

  it("families can be put in a frequency group", async () => {
    const d = db(STAFF);
    await assertSucceeds(setDoc(doc(d, "families/f1"), family()));
    await assertSucceeds(updateDoc(doc(d, "families/f1"), { cadenceId: "weekly", updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(d, "families/f1"), { cadenceId: null, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(d, "families/f1"), { cadenceId: 7, updatedAt: serverTimestamp() }));
  });

  it("instructor shortlist: flags on calls, handled records, instructor list", async () => {
    const d = db(STAFF);
    await assertSucceeds(setDoc(doc(d, "calls/c9"), { ...call("c9"), flag: "Mom wants to talk to the instructor" }));
    await assertFails(setDoc(doc(d, "calls/c8"), { ...call("c8"), flag: 42 }));
    const review = { id: "v1", familyId: "f1", at: "2026-12-22T20:00:00.000Z", by: STAFF, note: "Called mom.", ...ts };
    await assertSucceeds(setDoc(doc(d, "reviews/v1"), review));
    await assertFails(setDoc(doc(d, "reviews/v2"), { ...review, id: "v2", by: OTHER }));
    await assertFails(updateDoc(doc(d, "reviews/v1"), { note: "changed", updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(d, "config/access"), { allowedEmails: [STAFF, OTHER], instructors: [STAFF], updatedBy: STAFF, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(d, "config/access"), { allowedEmails: [STAFF, OTHER], instructors: "everyone", updatedBy: STAFF, updatedAt: serverTimestamp() }));
  });

  it("dismissals are private to each person", async () => {
    await assertSucceeds(setDoc(doc(db(STAFF), `dismissals/${STAFF}`), { items: {} }));
    await assertFails(getDoc(doc(db(OTHER), `dismissals/${STAFF}`)));
  });

  it("an import-sized batch passes (the access lookup is shared across the batch)", async () => {
    const d = db(STAFF);
    const batch = writeBatch(d);
    for (let i = 0; i < 400; i++) batch.set(doc(d, `students/s${i}`), student(`s${i}`));
    await assertSucceeds(batch.commit());
  });
});
