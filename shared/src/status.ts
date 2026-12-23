import { isConversation, type Call, type CallType, type Family, type Note, type ParentRequest, type Student } from "./types.ts";

export const DAY_MS = 86_400_000;

export interface CallSummary {
  lastTalkedAt: string | null;
  lastAttemptAt: string | null;
  /** Non-conversation calls in a row at the end of the history. */
  trailingNoAnswers: number;
}

/** Derive a family's denormalized fields from its calls (any order). */
export function summarizeCalls(calls: Pick<Call, "at" | "type">[]): CallSummary {
  const sorted = [...calls].sort((a, b) => a.at.localeCompare(b.at));
  let lastTalkedAt: string | null = null;
  let lastAttemptAt: string | null = null;
  let trailingNoAnswers = 0;
  for (const c of sorted) {
    if (isConversation(c.type)) {
      lastTalkedAt = c.at;
      trailingNoAnswers = 0;
    } else {
      lastAttemptAt = c.at;
      trailingNoAnswers++;
    }
  }
  return { lastTalkedAt, lastAttemptAt, trailingNoAnswers };
}

export type FamilyState = "ok" | "due" | "tried" | "never" | "snoozed";

export interface FamilyStatus {
  state: FamilyState;
  /** Whole days since the last real conversation; null if never. */
  daysSinceTalked: number | null;
  /** When the family became due (ISO); null if not due or never talked to. */
  dueSince: string | null;
}

/**
 * Due = no real conversation for `cadenceDays`. A no-answer does not reset the clock; it only
 * moves a due family from "due" to "tried". "never" = no conversation on record at all.
 */
export function familyStatus(
  f: Pick<Family, "lastTalkedAt" | "lastAttemptAt" | "snoozeUntil">,
  now: Date,
  cadenceDays: number,
): FamilyStatus {
  const nowMs = now.getTime();
  const talkedMs = f.lastTalkedAt ? Date.parse(f.lastTalkedAt) : null;
  const daysSinceTalked = talkedMs == null ? null : Math.floor((nowMs - talkedMs) / DAY_MS);

  if (f.snoozeUntil && f.snoozeUntil > now.toISOString().slice(0, 10)) {
    return { state: "snoozed", daysSinceTalked, dueSince: null };
  }
  if (talkedMs == null) {
    return { state: "never", daysSinceTalked: null, dueSince: null };
  }
  const dueMs = talkedMs + cadenceDays * DAY_MS;
  if (nowMs < dueMs) return { state: "ok", daysSinceTalked, dueSince: null };
  const tried = f.lastAttemptAt != null && Date.parse(f.lastAttemptAt) >= dueMs;
  return { state: tried ? "tried" : "due", daysSinceTalked, dueSince: new Date(dueMs).toISOString() };
}

// ---------- Notifications tab ----------

export type NotificationKind = "due" | "never" | "request" | "no_answer_streak" | "concern_streak";

export interface AppNotification {
  /** Stable across renders so a per-user "dismiss for a day" can key on it. */
  id: string;
  kind: NotificationKind;
  familyId: string;
  studentId?: string;
  /** ISO; used for ordering (older first within a kind). */
  since: string | null;
  /** Count shown in the item: days overdue, tries, streak length or days open. */
  count: number;
}

export interface NotificationInput {
  families: Family[];
  students: Student[];
  calls: Pick<Call, "familyId" | "at" | "type">[];
  notes: Pick<Note, "studentId" | "at" | "type" | "ai">[];
  requests: ParentRequest[];
  now: Date;
  cadenceDays: number;
  /** Per-family follow-up days (call-frequency groups). Defaults to cadenceDays for everyone. */
  cadenceDaysFor?: (f: Family) => number;
  /** Open requests older than this show up. Default 7. */
  requestAgeDays?: number;
  /** No-answers in a row to flag. Default 3. */
  noAnswerStreak?: number;
  /** Concern notes in a row (per child) to flag. Default 2. */
  concernStreak?: number;
}

const KIND_ORDER: NotificationKind[] = ["due", "never", "concern_streak", "request", "no_answer_streak"];

export function buildNotifications(input: NotificationInput): AppNotification[] {
  const { now, cadenceDays } = input;
  const requestAgeDays = input.requestAgeDays ?? 7;
  const noAnswerStreak = input.noAnswerStreak ?? 3;
  const concernStreak = input.concernStreak ?? 2;
  const nowMs = now.getTime();

  const active = input.students.filter((s) => s.status === "active");
  const activeFamilies = new Set(active.map((s) => s.familyId));
  const callsByFamily = groupBy(input.calls, (c) => c.familyId);
  const out: AppNotification[] = [];

  for (const f of input.families) {
    if (!activeFamilies.has(f.id)) continue;
    const calls = callsByFamily.get(f.id) ?? [];
    const summary = summarizeCalls(calls);
    // Trust the calls over the denormalized fields when both are present.
    const st = familyStatus({ ...summary, snoozeUntil: f.snoozeUntil }, now, input.cadenceDaysFor?.(f) ?? cadenceDays);
    if (st.state === "snoozed") continue;
    if (st.state === "never") {
      out.push({ id: `never:${f.id}`, kind: "never", familyId: f.id, since: null, count: summary.trailingNoAnswers });
    } else if (st.state === "due" || st.state === "tried") {
      const tries = calls.filter((c) => !isConversation(c.type) && st.dueSince && c.at >= st.dueSince).length;
      out.push({ id: `due:${f.id}:${st.dueSince}`, kind: "due", familyId: f.id, since: st.dueSince, count: tries });
    }
    if (summary.trailingNoAnswers >= noAnswerStreak) {
      out.push({
        id: `noanswer:${f.id}:${summary.lastAttemptAt}`,
        kind: "no_answer_streak",
        familyId: f.id,
        since: summary.lastAttemptAt,
        count: summary.trailingNoAnswers,
      });
    }
  }

  const activeById = new Map(active.map((s) => [s.id, s]));
  const notesByStudent = groupBy(
    // Untagged conversation notes break a streak: only consecutive AI-tagged concerns count.
    input.notes.filter((n) => isConversation(n.type)),
    (n) => n.studentId,
  );
  for (const [studentId, notes] of notesByStudent) {
    const s = activeById.get(studentId);
    if (!s) continue;
    notes.sort((a, b) => b.at.localeCompare(a.at));
    let streak = 0;
    while (streak < notes.length && notes[streak].ai?.sentiment === "concern") streak++;
    if (streak >= concernStreak) {
      out.push({ id: `concern:${studentId}:${notes[0].at}`, kind: "concern_streak", familyId: s.familyId, studentId, since: notes[streak - 1].at, count: streak });
    }
  }

  for (const r of input.requests) {
    if (r.status !== "open" || !activeById.has(r.studentId)) continue;
    const ageDays = Math.floor((nowMs - Date.parse(r.openedAt)) / DAY_MS);
    if (ageDays >= requestAgeDays) {
      out.push({ id: `request:${r.id}`, kind: "request", familyId: r.familyId, studentId: r.studentId, since: r.openedAt, count: ageDays });
    }
  }

  return out.sort(
    (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || (a.since ?? "").localeCompare(b.since ?? ""),
  );
}

/**
 * Badge tone for days since the last real conversation, relative to the family's group:
 * green before it's due, amber once due, red once it's more than two weeks past due.
 */
export function overdueTone(days: number | null, cadenceDays: number): "red" | "amber" | "green" | "plain" {
  if (days == null) return "plain";
  if (days >= cadenceDays + OVERDUE_GRACE_DAYS) return "red";
  if (days >= cadenceDays) return "amber";
  return "green";
}
/** A family is "well overdue" this many days past its due date (2 weeks + 2: 30 days for the 14-day group). */
export const OVERDUE_GRACE_DAYS = 16;

/** Coverage: share of active families with a real conversation within `cadenceDays` of `now`. */
export function coverage(families: Pick<Family, "id" | "lastTalkedAt">[], activeFamilyIds: Set<string>, now: Date, cadenceDays: number) {
  const cutoff = now.getTime() - cadenceDays * DAY_MS;
  const relevant = families.filter((f) => activeFamilyIds.has(f.id));
  const covered = relevant.filter((f) => f.lastTalkedAt && Date.parse(f.lastTalkedAt) >= cutoff).length;
  return { covered, total: relevant.length, ratio: relevant.length ? covered / relevant.length : 0 };
}

export const callTypeLabel: Record<CallType, string> = {
  talked: "Phone call",
  in_person: "In person",
  text: "Text",
  email: "Email",
  no_answer: "No answer",
  left_message: "Left message",
};

function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    const arr = m.get(k);
    if (arr) arr.push(it);
    else m.set(k, [it]);
  }
  return m;
}
