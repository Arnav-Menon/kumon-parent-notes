import { describe, expect, it } from "vitest";
import { buildNotifications, coverage, familyStatus, summarizeCalls } from "../src/status.ts";
import type { Family, Note, ParentRequest, Student } from "../src/types.ts";
import { normalizePhone, formatPhone, normalizeEmail } from "../src/phone.ts";

const now = new Date("2026-12-20T18:00:00.000Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

const fam = (id: string, extra: Partial<Family> = {}): Family => ({
  id, phone: null, email: null, centers: ["Natomas"], snoozeUntil: null, lastTalkedAt: null, lastAttemptAt: null, ...extra,
});
const stu = (id: string, familyId: string, extra: Partial<Student> = {}): Student => ({
  id, familyId, center: "Natomas", first: id, last: "X", enrollDate: null, format: "unknown", levels: {}, status: "active", ...extra,
});

describe("phone", () => {
  it("normalizes the sheet's formats", () => {
    for (const raw of ["(916) 555-0123", "(916) 5550123", "(916)5550123", "916-555-0123", "‪(916) 555-0123", "1 916 555 0123"]) {
      expect(normalizePhone(raw)).toBe("+19165550123");
    }
    expect(normalizePhone("555-0123")).toBeNull();
    expect(formatPhone("+19165550123")).toBe("(916) 555-0123");
    expect(normalizeEmail(" A@B.COM ")).toBe("a@b.com");
    expect(normalizeEmail("nope")).toBeNull();
  });
});

describe("summarizeCalls", () => {
  it("tracks the last conversation, last attempt and trailing no-answers", () => {
    const s = summarizeCalls([
      { at: daysAgo(30), type: "talked" },
      { at: daysAgo(3), type: "no_answer" },
      { at: daysAgo(10), type: "left_message" },
    ]);
    expect(s).toEqual({ lastTalkedAt: daysAgo(30), lastAttemptAt: daysAgo(3), trailingNoAnswers: 2 });
  });
});

describe("familyStatus (14-day cadence)", () => {
  it("is ok inside the window and due after it", () => {
    expect(familyStatus(fam("a", { lastTalkedAt: daysAgo(13) }), now, 14).state).toBe("ok");
    const due = familyStatus(fam("a", { lastTalkedAt: daysAgo(15) }), now, 14);
    expect(due).toMatchObject({ state: "due", daysSinceTalked: 15, dueSince: daysAgo(1) });
  });

  it("a no-answer does not reset the clock; it marks the family as tried", () => {
    expect(familyStatus(fam("a", { lastTalkedAt: daysAgo(20), lastAttemptAt: daysAgo(2) }), now, 14).state).toBe("tried");
    // An attempt before the family became due doesn't count as trying this cycle.
    expect(familyStatus(fam("a", { lastTalkedAt: daysAgo(20), lastAttemptAt: daysAgo(10) }), now, 14).state).toBe("due");
  });

  it("never-contacted and snoozed families", () => {
    expect(familyStatus(fam("a"), now, 14).state).toBe("never");
    expect(familyStatus(fam("a", { snoozeUntil: "2027-01-05" }), now, 14).state).toBe("snoozed");
    expect(familyStatus(fam("a", { snoozeUntil: "2026-12-19", lastTalkedAt: daysAgo(30) }), now, 14).state).toBe("due");
  });
});

describe("buildNotifications", () => {
  const families = [fam("due"), fam("ok"), fam("never"), fam("streak"), fam("gone"), fam("snoozed", { snoozeUntil: "2027-01-01" })];
  const students = [
    stu("s-due", "due"), stu("s-ok", "ok"), stu("s-never", "never"), stu("s-streak", "streak"),
    stu("s-gone", "gone", { status: "archived" }), stu("s-snoozed", "snoozed"),
  ];
  const calls = [
    { familyId: "due", at: daysAgo(20), type: "talked" as const },
    { familyId: "due", at: daysAgo(2), type: "no_answer" as const },
    { familyId: "ok", at: daysAgo(5), type: "in_person" as const },
    { familyId: "streak", at: daysAgo(40), type: "talked" as const },
    { familyId: "streak", at: daysAgo(9), type: "no_answer" as const },
    { familyId: "streak", at: daysAgo(6), type: "no_answer" as const },
    { familyId: "streak", at: daysAgo(3), type: "left_message" as const },
  ];
  const concern = { tags: [], sentiment: "concern" as const, requests: [], model: "m", at: daysAgo(1) };
  const notes: Pick<Note, "studentId" | "at" | "type" | "ai">[] = [
    { studentId: "s-ok", at: daysAgo(5), type: "in_person", ai: concern },
    { studentId: "s-ok", at: daysAgo(25), type: "talked", ai: concern },
    { studentId: "s-ok", at: daysAgo(26), type: "no_answer", ai: null },
  ];
  const requests: ParentRequest[] = [
    { id: "r1", familyId: "ok", studentId: "s-ok", noteId: "n", text: "more updates", status: "open", openedAt: daysAgo(8), closedAt: null, closedBy: null },
    { id: "r2", familyId: "ok", studentId: "s-ok", noteId: "n", text: "new", status: "open", openedAt: daysAgo(2), closedAt: null, closedBy: null },
    { id: "r3", familyId: "ok", studentId: "s-ok", noteId: "n", text: "done", status: "done", openedAt: daysAgo(30), closedAt: daysAgo(1), closedBy: "x" },
  ];
  const list = buildNotifications({ families, students, calls, notes, requests, now, cadenceDays: 14 });

  it("lists each kind, skipping archived-only and snoozed families", () => {
    expect(list.map((n) => `${n.kind}:${n.familyId}:${n.count}`)).toEqual([
      "due:streak:3",
      "due:due:1",
      "never:never:0",
      "concern_streak:ok:2",
      "request:ok:8",
      "no_answer_streak:streak:3",
    ]);
  });

  it("an untagged conversation breaks a concern streak", () => {
    const broken = buildNotifications({
      families, students, calls, requests: [], now, cadenceDays: 14,
      notes: [...notes, { studentId: "s-ok", at: daysAgo(10), type: "talked", ai: null }],
    });
    expect(broken.some((n) => n.kind === "concern_streak")).toBe(false);
  });
});

describe("coverage", () => {
  it("counts families talked to within the cadence", () => {
    const fams = [fam("a", { lastTalkedAt: daysAgo(3) }), fam("b", { lastTalkedAt: daysAgo(20) }), fam("c"), fam("d", { lastTalkedAt: daysAgo(1) })];
    expect(coverage(fams, new Set(["a", "b", "c"]), now, 14)).toEqual({ covered: 1, total: 3, ratio: 1 / 3 });
  });
});
