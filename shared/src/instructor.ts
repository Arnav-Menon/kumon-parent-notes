// The instructor's shortlist: families that need the instructor personally, so they don't have
// to read every note. A family is on it when something was raised since the instructor last
// marked it handled.
import { DAY_MS } from "./status.ts";
import { isConversation, type Call, type InstructorReview, type Note, type ParentRequest, type Student } from "./types.ts";

export type ShortlistReasonKind = "flag" | "concern" | "request";

export interface ShortlistReason {
  kind: ShortlistReasonKind;
  /** ISO; when it was raised. */
  at: string;
  text: string;
  studentId?: string;
  by?: string;
}

export interface ShortlistItem {
  familyId: string;
  /** Newest first. */
  reasons: ShortlistReason[];
  lastReviewed: InstructorReview | null;
}

export interface ShortlistInput {
  students: Pick<Student, "id" | "familyId" | "status">[];
  calls: Pick<Call, "familyId" | "at" | "flag" | "authorEmail" | "studentIds">[];
  notes: Pick<Note, "familyId" | "studentId" | "at" | "type" | "text" | "ai" | "authorEmail">[];
  requests: ParentRequest[];
  reviews: InstructorReview[];
  now: Date;
  /** Concerns and flags older than this drop off even if never handled. Default 60. */
  windowDays?: number;
  /** Open parent requests this old reach the instructor. Default 14. */
  requestAgeDays?: number;
}

const RANK: Record<ShortlistReasonKind, number> = { flag: 0, concern: 1, request: 2 };

export function buildShortlist(input: ShortlistInput): ShortlistItem[] {
  const nowMs = input.now.getTime();
  const since = nowMs - (input.windowDays ?? 60) * DAY_MS;
  const requestAge = (input.requestAgeDays ?? 14) * DAY_MS;
  const activeFamilies = new Set(input.students.filter((s) => s.status === "active").map((s) => s.familyId));

  const lastReview = new Map<string, InstructorReview>();
  for (const r of input.reviews) {
    const cur = lastReview.get(r.familyId);
    if (!cur || r.at > cur.at) lastReview.set(r.familyId, r);
  }
  const reasons = new Map<string, ShortlistReason[]>();
  const add = (familyId: string, r: ShortlistReason) => {
    if (!activeFamilies.has(familyId)) return;
    const handled = lastReview.get(familyId)?.at;
    if (handled && r.at <= handled) return;
    reasons.set(familyId, [...(reasons.get(familyId) ?? []), r]);
  };

  for (const c of input.calls) {
    if (c.flag && c.flag.trim() && Date.parse(c.at) >= since) add(c.familyId, { kind: "flag", at: c.at, text: c.flag.trim(), by: c.authorEmail, studentId: c.studentIds[0] });
  }
  for (const n of input.notes) {
    if (isConversation(n.type) && n.ai?.sentiment === "concern" && Date.parse(n.at) >= since) {
      add(n.familyId, { kind: "concern", at: n.at, text: n.text, studentId: n.studentId, by: n.authorEmail });
    }
  }
  for (const r of input.requests) {
    if (r.status === "open" && nowMs - Date.parse(r.openedAt) >= requestAge) add(r.familyId, { kind: "request", at: r.openedAt, text: r.text, studentId: r.studentId });
  }

  const items = [...reasons].map(([familyId, rs]) => ({
    familyId,
    reasons: rs.sort((a, b) => b.at.localeCompare(a.at)),
    lastReviewed: lastReview.get(familyId) ?? null,
  }));
  // Staff flags first, then the most concerns, then whoever has waited longest.
  const top = (i: ShortlistItem) => Math.min(...i.reasons.map((r) => RANK[r.kind]));
  const concerns = (i: ShortlistItem) => i.reasons.filter((r) => r.kind === "concern").length;
  const oldest = (i: ShortlistItem) => i.reasons.at(-1)!.at;
  return items.sort((a, b) => top(a) - top(b) || concerns(b) - concerns(a) || oldest(a).localeCompare(oldest(b)));
}

/** The family's latest conversation note per child is a concern: worth a badge on the family list. */
export function recentConcern(notes: Pick<Note, "studentId" | "at" | "type" | "ai">[]): boolean {
  const latest = new Map<string, Pick<Note, "at" | "ai">>();
  for (const n of notes) {
    if (!isConversation(n.type)) continue;
    const cur = latest.get(n.studentId);
    if (!cur || n.at > cur.at) latest.set(n.studentId, n);
  }
  return [...latest.values()].some((n) => n.ai?.sentiment === "concern");
}
