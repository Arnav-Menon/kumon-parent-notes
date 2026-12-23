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
  /** Which call-frequency group the family is in (AppSettings.cadences); missing/unknown = the default group. */
  cadenceId?: string | null;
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
  /** Set when staff ask the instructor to call this family personally: their reason. */
  flag?: string | null;
}

/** The instructor's record of having dealt with a family on the shortlist. */
export interface InstructorReview {
  id: string;
  familyId: string;
  /** ISO; anything raised before this is considered handled. */
  at: string;
  by: string;
  /** What the instructor did, e.g. "Called mom, cut math to 5 pages a day." */
  note: string;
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

/** A call-frequency group, e.g. "Every 2 weeks" = 14 days. Staff can add, rename and remove these. */
export interface Cadence {
  id: string;
  name: string;
  days: number;
}

export const CADENCE_DAYS_MIN = 3;
export const CADENCE_DAYS_MAX = 120;

export interface AppSettings {
  /** Days for the default group. Kept in step with the default cadence; also the Insights "reach" window. */
  cadenceDays: number;
  cadences: Cadence[];
  defaultCadenceId: string;
  /** When someone last re-synced the Students sheet (ISO), and who. */
  sheetSyncedAt: string | null;
  sheetSyncedBy: string | null;
  templates: Template[];
}

export const DEFAULT_CADENCES: Cadence[] = [
  { id: "weekly", name: "Every week", days: 7 },
  { id: "biweekly", name: "Every 2 weeks", days: 14 },
  { id: "monthly", name: "Every month", days: 30 },
  { id: "quarterly", name: "Every 3 months", days: 90 },
];

export const DEFAULT_SETTINGS: AppSettings = {
  cadenceDays: 14,
  cadences: DEFAULT_CADENCES,
  defaultCadenceId: "biweekly",
  sheetSyncedAt: null,
  sheetSyncedBy: null,
  templates: [
    { id: "all-good", name: "All good", text: "Parent is happy with the amount and difficulty of work. No concerns." },
    { id: "concern", name: "Concern", text: "Concern: \nAgreed next step: " },
    { id: "request", name: "Parent request", text: "Parent asked for: " },
  ],
};

/** The family's group, falling back to the default (and to cadenceDays if the list is somehow empty). */
export function cadenceFor(settings: Pick<AppSettings, "cadences" | "defaultCadenceId" | "cadenceDays">, cadenceId?: string | null): Cadence {
  const list = settings.cadences?.length ? settings.cadences : DEFAULT_CADENCES;
  return list.find((c) => c.id === cadenceId)
    ?? list.find((c) => c.id === settings.defaultCadenceId)
    ?? { id: "default", name: `Every ${settings.cadenceDays} days`, days: settings.cadenceDays };
}
