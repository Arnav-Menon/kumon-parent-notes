// Firestore document shapes. Times the user chooses (`at`) are ISO-8601 UTC strings;
// createdAt/updatedAt are Firestore server timestamps and are not modelled here.

export const CENTERS = ["Natomas", "Folsom"] as const;
export type Center = (typeof CENTERS)[number];

export const CALL_TYPES = ["talked", "in_person", "text", "email", "no_answer", "left_message"] as const;
export type CallType = (typeof CALL_TYPES)[number];

/** Call types that count as a real conversation and reset the follow-up clock. */
export const CONVERSATION_TYPES: ReadonlySet<CallType> = new Set(["talked", "in_person", "text", "email"]);
export const isConversation = (type: CallType) => CONVERSATION_TYPES.has(type);

export type Sentiment = "positive" | "neutral" | "concern";
export type StudentFormat = "paper" | "tablet" | "unknown";
export type Source = "app" | "import";

export interface Family {
  id: string;
  /** E.164, e.g. +19165550123. The sheet's one number per row, assumed to be the parent's. */
  phone: string | null;
  email: string | null;
  centers: Center[];
  /** ISO date (YYYY-MM-DD); the family is hidden from reminders until then. */
  snoozeUntil: string | null;
  /** Denormalized from calls by summarizeCalls(); kept so the list can sort without loading every call. */
  lastTalkedAt: string | null;
  lastAttemptAt: string | null;
}

export interface Student {
  id: string;
  familyId: string;
  center: Center;
  first: string;
  last: string;
  /** YYYY-MM-DD */
  enrollDate: string | null;
  format: StudentFormat;
  /** Raw level cells from the sheet, keyed like "Math KIS". Not shown until their meaning is known. */
  levels: Record<string, string>;
  status: "active" | "archived";
}

export interface Call {
  id: string;
  familyId: string;
  studentIds: string[];
  at: string;
  type: CallType;
  authorEmail: string;
  source: Source;
}

export interface NoteAi {
  tags: string[];
  sentiment: Sentiment;
  requests: string[];
  model: string;
  at: string;
}

export interface Note {
  id: string;
  callId: string;
  familyId: string;
  studentId: string;
  at: string;
  type: CallType;
  text: string;
  authorEmail: string;
  source: Source;
  ai: NoteAi | null;
}

export interface ParentRequest {
  id: string;
  familyId: string;
  studentId: string;
  noteId: string;
  text: string;
  status: "open" | "done";
  /** ISO; when the request was raised (the note's `at`). */
  openedAt: string;
  closedAt: string | null;
  closedBy: string | null;
}

export interface Template {
  id: string;
  name: string;
  text: string;
}

export interface AppSettings {
  cadenceDays: number;
  templates: Template[];
}

export const DEFAULT_SETTINGS: AppSettings = {
  cadenceDays: 14,
  templates: [
    { id: "all-good", name: "All good", text: "Parent is happy with the amount and difficulty of work. No concerns." },
    { id: "concern", name: "Concern", text: "Concern: \nAgreed next step: " },
    { id: "request", name: "Parent request", text: "Parent asked for: " },
  ],
};
