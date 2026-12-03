// Client for the AI service (Cloud Run). Every call carries the user's Firebase ID token.
import { auth, DEMO } from "./firebase.ts";
import { AI_URL } from "./firebase-config.ts";
import { report } from "./report.ts";

export interface TagResult {
  tags: string[];
  sentiment: "positive" | "neutral" | "concern";
  requests: string[];
  model: string;
}
export interface SummaryResult {
  summary: string;
  themes: string[];
  openQuestions: string[];
  basedOn: string[];
  model: string;
}
export interface DigestResult {
  overview: string;
  themes: { title: string; detail: string; noteIds: string[]; count: number }[];
  noteCount: number;
  model: string;
}
export interface NoteInput {
  id: string;
  at: string;
  type: string;
  text: string;
}

async function call<T>(path: string, body: unknown): Promise<T> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error("Sign in first.");
  const res = await fetch(`${AI_URL}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = Object.assign(new Error(data.error ?? `AI request failed (${res.status})`), { requestId: data.requestId ?? res.headers.get("x-request-id") });
    void report("warn", `ai${path}`, err, { status: res.status });
    throw err;
  }
  return data as T;
}

export const tagNote = (text: string) => (DEMO ? demo.tag(text) : call<TagResult>("/tag", { text }));
export const summarize = (firstName: string, notes: NoteInput[]) => (DEMO ? demo.summarize(firstName, notes) : call<SummaryResult>("/summarize", { firstName, notes }));
export const digest = (scope: string, notes: NoteInput[]) => (DEMO ? demo.digest(notes) : call<DigestResult>("/digest", { scope, notes }));

// Canned answers for demo mode, so the AI parts of the UI can be reviewed offline.
const wait = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 600));
const demo = {
  tag: (text: string) => {
    const t = text.toLowerCase();
    const requests = /text|update|let us know|call back|send/.test(t) && /ask|want|wish|would like|can we|could/.test(t) ? ["Text the parent after each test"] : [];
    const sentiment = /concern|worried|struggl|hard|rush|upset|frustrat/.test(t) ? "concern" : /happy|good|great|confident|well/.test(t) ? "positive" : "neutral";
    const tags = [/tablet/.test(t) && "tablet", /amount|homework/.test(t) && "work_amount", /confiden/.test(t) && "confidence", requests.length && "communication"].filter(Boolean) as string[];
    return wait<TagResult>({ tags, sentiment, requests, model: "demo" });
  },
  summarize: (name: string, notes: NoteInput[]) => wait<SummaryResult>({
    summary: `${name}: ${notes.length} past ${notes.length === 1 ? "note" : "notes"}. Mostly positive; the parent is happy with the amount of work and wants more updates since the switch to the tablet.`,
    themes: ["tablet", "communication"], openQuestions: ["Is quizzing at home still happening?"], basedOn: notes.map((n) => n.id), model: "demo",
  }),
  digest: (notes: NoteInput[]) => wait<DigestResult>({
    overview: "Mostly positive. Parents are happy with the amount of work; the clearest ask is more progress updates for kids on the tablet.",
    themes: [
      { title: "Tablet updates", detail: "Tablet families want a text after tests.", noteIds: notes.slice(0, 3).map((n) => n.id), count: Math.min(3, notes.length) },
      { title: "Homework load", detail: "Most say the amount is right.", noteIds: notes.slice(3, 5).map((n) => n.id), count: Math.min(2, Math.max(0, notes.length - 3)) },
    ].filter((t) => t.count > 0),
    noteCount: notes.length, model: "demo",
  }),
};
