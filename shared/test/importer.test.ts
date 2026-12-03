import { describe, expect, it } from "vitest";
import { callType, importStudentsWorkbook, parseCallCell } from "../src/importer.ts";
import { excelSerialToDate } from "../src/xlsx.ts";
import { centerSheet, makeXlsx } from "./make-xlsx.ts";

const opts = { importerEmail: "owner@example.com" };

// Columns: A enroll, B last, C first, D -, E email, F phone, G..N levels, O -, P/Q round 1, R/S round 2
const row = (enroll: number, last: string, first: string, email: string, phone: string, extra: Record<number, string> = {}) => {
  const r: (string | number | null)[] = [enroll, last, first, null, email, phone];
  for (const [i, v] of Object.entries(extra)) r[Number(i)] = v;
  return r;
};

describe("parseCallCell", () => {
  it("reads full and partial dates and the contact kind", () => {
    expect(parseCallCell("12/01/26 - phone", "2026-11-01")).toEqual({ date: "2026-12-01", kind: "phone" });
    expect(parseCallCell("11/12 in person", "2026-11-01")).toEqual({ date: "2026-11-12", kind: "in_person" });
    expect(parseCallCell("11/19 phone", "2026-11-01")).toEqual({ date: "2026-11-19", kind: "phone" });
    expect(parseCallCell("2/30 phone", "2026-11-01").date).toBeNull();
    expect(parseCallCell("sometime", "2026-11-01").date).toBeNull();
  });

  it("classifies outcomes from the comment", () => {
    expect(callType("phone", "Called - didn't pick up")).toBe("no_answer");
    expect(callType("phone", "Called - didn’t pick up ")).toBe("no_answer");
    expect(callType("phone", "no answer")).toBe("no_answer");
    expect(callType("phone", "left a voicemail")).toBe("left_message");
    expect(callType("in_person", "didn't pick up")).toBe("in_person");
    expect(callType("phone", "Kumon is going well")).toBe("talked");
  });
});

describe("excelSerialToDate", () => {
  it("converts the sheet's header serials", () => {
    expect(excelSerialToDate(46327)).toBe("2026-11-01");
    expect(excelSerialToDate(46357)).toBe("2026-12-01");
    expect(excelSerialToDate(46419)).toBe("2027-02-01");
  });
});

describe("importStudentsWorkbook", () => {
  const bytes = makeXlsx([
    centerSheet("Natomas", [
      row(46000, "Rivera", "Ana", "Parent@Example.com", "(916) 555-0101", { 15: "12/01/26 - phone", 16: "Happy with the amount of work." }),
      row(46010, "Rivera", "Leo", "parent@example.com", "‪(916)5550101", { 15: "12/01/26 - phone", 16: "Doing well with subtraction." }),
      row(46020, "Chen", "Max", "", "916-555-0199", { 15: "12/01/26 - phone", 16: "Called - didn't pick up" }),
      row(46030, "Okafor", "Ada", "ada@example.com", "555", { 15: "11/12 in person", 16: "Asked for more updates." }),
      [null, null, null, null, null, null],
    ]),
    centerSheet("Folsom", [
      row(46040, "Patel", "Riya", "", "(916) 555 0123", { 6: "A 100", 9: "Met", 10: "AI 200" }),
    ]),
    { name: "Sheet3", rows: [["staff", "staff@example.com"]] },
  ]);
  const res = importStudentsWorkbook(bytes, opts);

  it("imports students from center tabs only", () => {
    expect(res.students.map((s) => `${s.center}:${s.first}`)).toEqual(["Natomas:Ana", "Natomas:Leo", "Natomas:Max", "Natomas:Ada", "Folsom:Riya"]);
    expect(res.students[0].enrollDate).toBe(excelSerialToDate(46000));
  });

  it("groups siblings by normalized phone (ignoring hidden characters)", () => {
    const [ana, leo] = res.students;
    expect(ana.familyId).toBe(leo.familyId);
    const fam = res.families.find((f) => f.id === ana.familyId)!;
    expect(fam.phone).toBe("+19165550101");
    expect(fam.email).toBe("parent@example.com");
  });

  it("merges siblings' notes from the same day into one family call", () => {
    const [ana, leo] = res.students;
    const call = res.calls.find((c) => c.familyId === ana.familyId)!;
    expect(call.studentIds).toEqual([ana.id, leo.id]);
    expect(call.type).toBe("talked");
    expect(call.at).toBe("2026-12-01T20:00:00.000Z");
    expect(res.notes.filter((n) => n.callId === call.id).map((n) => n.text)).toEqual([
      "Happy with the amount of work.",
      "Doing well with subtraction.",
    ]);
    const fam = res.families.find((f) => f.id === ana.familyId)!;
    expect(fam.lastTalkedAt).toBe(call.at);
  });

  it("turns 'didn't pick up' into a no-answer that does not count as talking", () => {
    const max = res.students[2];
    const fam = res.families.find((f) => f.id === max.familyId)!;
    expect(res.calls.find((c) => c.familyId === fam.id)!.type).toBe("no_answer");
    expect(fam.lastTalkedAt).toBeNull();
    expect(fam.lastAttemptAt).toBe("2026-12-01T20:00:00.000Z");
  });

  it("infers the year from the round and flags bad phones", () => {
    const ada = res.students[3];
    expect(res.calls.find((c) => c.familyId === ada.familyId)).toMatchObject({ type: "in_person", at: "2026-11-12T20:00:00.000Z" });
    expect(res.families.find((f) => f.id === ada.familyId)!.phone).toBeNull();
    expect(res.issues).toContainEqual({ sheet: "Natomas", row: 7, message: "Phone number not recognized; left blank." });
  });

  it("keeps level cells raw", () => {
    expect(res.students[4].levels).toEqual({ "Math KIS": "A 100", "Math ASHR3 or above": "Met", "Reading KIS": "AI 200" });
  });

  it("counts per center", () => {
    expect(res.stats.Natomas).toEqual({ students: 4, families: 3, calls: 3, notes: 4 });
    expect(res.stats.Folsom).toEqual({ students: 1, families: 1, calls: 0, notes: 0 });
  });

  it("is deterministic, so a re-import updates instead of duplicating", () => {
    const again = importStudentsWorkbook(bytes, opts);
    expect(again.students.map((s) => s.id)).toEqual(res.students.map((s) => s.id));
    expect(again.notes.map((n) => n.id)).toEqual(res.notes.map((n) => n.id));
  });

  it("rejects a workbook without center tabs", () => {
    expect(() => importStudentsWorkbook(makeXlsx([{ name: "Other", rows: [["x"]] }]), opts)).toThrow(/No sheet named/);
  });
});
