import { describe, expect, it } from "vitest";
import { buildShortlist, recentConcern, type ShortlistInput } from "../src/instructor.ts";
import type { NoteAi } from "../src/types.ts";

const now = new Date("2026-12-22T20:00:00Z");
const ai = (sentiment: NoteAi["sentiment"]): NoteAi => ({ tags: [], sentiment, requests: [], model: "m", at: "2026-12-01T00:00:00Z" });
const base = (): ShortlistInput => ({
  students: [{ id: "s1", familyId: "f1", status: "active" }, { id: "s2", familyId: "f2", status: "active" }, { id: "s3", familyId: "f3", status: "active" }],
  calls: [], notes: [], requests: [], reviews: [], now,
});
const note = (familyId: string, at: string, sentiment: NoteAi["sentiment"] | null, text = "note") =>
  ({ familyId, studentId: `s${familyId.slice(1)}`, at, type: "talked" as const, text, ai: sentiment ? ai(sentiment) : null, authorEmail: "staff@example.com" });

describe("buildShortlist", () => {
  it("lists concerns, flags and long-open requests, flags first", () => {
    const input = base();
    input.notes = [note("f1", "2026-12-20T20:00:00Z", "concern", "Struggling"), note("f2", "2026-12-21T20:00:00Z", "positive")];
    input.calls = [{ familyId: "f3", at: "2026-12-21T20:00:00Z", flag: "Mom upset about billing", authorEmail: "staff@example.com", studentIds: ["s3"] }];
    input.requests = [{ id: "r1", familyId: "f2", studentId: "s2", noteId: "n", text: "Move to Tuesdays", status: "open", openedAt: "2026-12-01T20:00:00Z", closedAt: null, closedBy: null }];
    const out = buildShortlist(input);
    expect(out.map((i) => [i.familyId, i.reasons.map((r) => r.kind)])).toEqual([["f3", ["flag"]], ["f1", ["concern"]], ["f2", ["request"]]]);
  });

  it("drops what the instructor already handled, and re-raises newer concerns", () => {
    const input = base();
    input.notes = [note("f1", "2026-12-10T20:00:00Z", "concern")];
    input.reviews = [{ id: "v1", familyId: "f1", at: "2026-12-12T20:00:00Z", by: "boss@example.com", note: "Called mom." }];
    expect(buildShortlist(input)).toEqual([]);
    input.notes.push(note("f1", "2026-12-20T20:00:00Z", "concern"));
    const out = buildShortlist(input);
    expect(out[0].reasons).toHaveLength(1);
    expect(out[0].lastReviewed?.note).toBe("Called mom.");
  });

  it("ignores old concerns, untagged notes and archived families", () => {
    const input = base();
    input.students[0].status = "archived";
    input.notes = [note("f1", "2026-12-20T20:00:00Z", "concern"), note("f2", "2026-09-01T20:00:00Z", "concern"), note("f3", "2026-12-20T20:00:00Z", null)];
    expect(buildShortlist(input)).toEqual([]);
  });
});

describe("recentConcern", () => {
  it("is true only when a child's latest conversation was a concern", () => {
    expect(recentConcern([note("f1", "2026-12-20T20:00:00Z", "concern")])).toBe(true);
    expect(recentConcern([note("f1", "2026-12-10T20:00:00Z", "concern"), note("f1", "2026-12-20T20:00:00Z", "positive")])).toBe(false);
  });
});
