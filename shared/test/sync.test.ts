import { describe, expect, it } from "vitest";
import { importStudentsWorkbook, type ImportResult } from "../src/importer.ts";
import { planSync, syncIsEmpty, type SavedData } from "../src/sync.ts";
import { buildNotifications, overdueTone } from "../src/status.ts";
import { cadenceFor, DEFAULT_SETTINGS, type Family, type Student } from "../src/types.ts";
import { centerSheet, makeXlsx } from "./make-xlsx.ts";

const opts = { importerEmail: "owner@example.com" };
const row = (last: string, first: string, email: string, phone: string, extra: Record<number, string> = {}) => {
  const r: (string | number | null)[] = [46000, last, first, null, email, phone];
  for (const [i, v] of Object.entries(extra)) r[Number(i)] = v;
  return r;
};
const sheet = (natomas: ReturnType<typeof row>[], folsom: ReturnType<typeof row>[] = [row("Patel", "Riya", "", "(916) 555-0123")]) =>
  importStudentsWorkbook(makeXlsx([centerSheet("Natomas", natomas), centerSheet("Folsom", folsom)]), opts);
const savedFrom = (r: ImportResult): SavedData => ({ families: r.families, students: r.students, calls: r.calls, notes: r.notes });

const base = [
  row("Rivera", "Ana", "parent@example.com", "(916) 555-0101", { 15: "12/01/26 - phone", 16: "Happy." }),
  row("Rivera", "Leo", "parent@example.com", "(916) 555-0101"),
  row("Chen", "Max", "", "916-555-0199"),
];

describe("planSync", () => {
  const first = sheet(base);

  it("finds nothing to do when the sheet hasn't changed", () => {
    const plan = planSync(sheet(base), savedFrom(first));
    expect(syncIsEmpty(plan)).toBe(true);
    expect(plan.left).toEqual([]);
  });

  it("adds a new family and a new sibling in an existing family", () => {
    const plan = planSync(sheet([...base, row("Rivera", "Mia", "parent@example.com", "(916) 555-0101"), row("Okafor", "Ada", "", "916-555-0177")]), savedFrom(first));
    expect(plan.newStudents.map((s) => s.first).sort()).toEqual(["Ada", "Mia"]);
    const ana = first.students.find((s) => s.first === "Ana")!;
    expect(plan.newStudents.find((s) => s.first === "Mia")!.familyId).toBe(ana.familyId);
    expect(plan.newFamilies.map((f) => f.phone)).toEqual(["+19165550177"]);
  });

  it("lists students who dropped off, only for centers the sheet covers", () => {
    const plan = planSync(sheet(base.slice(0, 2)), savedFrom(first));
    expect(plan.left.map((s) => s.first)).toEqual(["Max"]);
    const noFolsom = planSync(importStudentsWorkbook(makeXlsx([centerSheet("Natomas", base)]), opts), savedFrom(first));
    expect(noFolsom.left).toEqual([]);
  });

  it("brings back an archived student who is on the sheet again", () => {
    const saved = savedFrom(first);
    saved.students = saved.students.map((s) => (s.first === "Max" ? { ...s, status: "archived" } : s));
    expect(planSync(sheet(base), saved).returning.map((s) => s.first)).toEqual(["Max"]);
  });

  it("keeps the family and its history when the parent's phone changes", () => {
    const changed = [base[0], base[1], row("Chen", "Max", "", "916-555-0200")];
    const plan = planSync(sheet(changed), savedFrom(first));
    const max = first.students.find((s) => s.first === "Max")!;
    expect(plan.newStudents).toEqual([]);
    expect(plan.newFamilies).toEqual([]);
    expect(plan.contactChanges).toEqual([{ id: max.familyId, name: "Max Chen", phone: "+19165550200", email: null }]);
  });

  it("adds new sheet notes to the saved family", () => {
    const plan = planSync(sheet([base[0], base[1], row("Chen", "Max", "", "916-555-0199", { 17: "12/15/26 - phone", 18: "All good." })]), savedFrom(first));
    const max = first.students.find((s) => s.first === "Max")!;
    expect(plan.newNotes.map((n) => [n.studentId, n.familyId, n.text])).toEqual([[max.id, max.familyId, "All good."]]);
    expect(plan.newCalls).toHaveLength(1);
  });

  it("picks up changed details", () => {
    const plan = planSync(sheet([base[0], base[1], row("Chen", "Max", "", "916-555-0199", { 6: "B 120" })]), savedFrom(first));
    expect(plan.detailChanges.map((c) => c.name)).toEqual(["Max Chen"]);
  });
});

describe("call frequency groups", () => {
  it("falls back to the default group for unknown or missing ids", () => {
    expect(cadenceFor(DEFAULT_SETTINGS, "weekly").days).toBe(7);
    expect(cadenceFor(DEFAULT_SETTINGS, null).days).toBe(14);
    expect(cadenceFor(DEFAULT_SETTINGS, "deleted-group").days).toBe(14);
  });

  it("makes a weekly family due sooner than a monthly one", () => {
    const now = new Date("2026-12-20T12:00:00Z");
    const talked = "2026-12-08T12:00:00Z"; // 12 days ago
    const fam = (id: string, cadenceId: string): Family => ({ id, phone: null, email: null, centers: ["Natomas"], snoozeUntil: null, lastTalkedAt: talked, lastAttemptAt: null, cadenceId });
    const kid = (familyId: string): Student => ({ id: `s${familyId}`, familyId, center: "Natomas", first: "A", last: "B", enrollDate: null, format: "paper", levels: {}, status: "active" });
    const families = [fam("w", "weekly"), fam("m", "monthly")];
    const out = buildNotifications({
      families, students: families.map((f) => kid(f.id)),
      calls: families.map((f) => ({ familyId: f.id, at: talked, type: "talked" as const })),
      notes: [], requests: [], now, cadenceDays: 14,
      cadenceDaysFor: (f) => cadenceFor(DEFAULT_SETTINGS, f.cadenceId).days,
    });
    expect(out.filter((n) => n.kind === "due").map((n) => n.familyId)).toEqual(["w"]);
  });

  it("colors overdue relative to the group", () => {
    expect(overdueTone(10, 14)).toBe("green");
    expect(overdueTone(14, 14)).toBe("amber");
    expect(overdueTone(30, 14)).toBe("red");
    expect(overdueTone(10, 7)).toBe("amber");
    expect(overdueTone(40, 30)).toBe("amber");
  });
});
