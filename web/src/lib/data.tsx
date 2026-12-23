// Auth + live data. The whole dataset is small (a few hundred families), so the app
// subscribes to every collection once and derives everything in memory.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { collection, doc, getDoc, onSnapshot } from "firebase/firestore";
import {
  cadenceFor, DEFAULT_SETTINGS, familyStatus, overdueTone, summarizeCalls,
  type AppSettings, type Cadence, type InstructorReview, type Call, type Center, type Family, type FamilyStatus, type Note, type ParentRequest, type Student,
} from "@parent-notes/shared";
import { auth, db } from "./firebase.ts";
import { report } from "./report.ts";

export interface Summary { id: string; text: string; basedOn: string[]; model: string; at: string; kind: string; scope?: string; themes?: unknown }

type Status = "loading" | "signed-out" | "no-access" | "ready" | "error";

interface Raw {
  families: Family[]; students: Student[]; calls: Call[]; notes: Note[]; requests: ParentRequest[];
  summaries: Summary[]; settings: AppSettings; reviews: InstructorReview[];
  /** Emails of instructors (config/access.instructors). Empty = everyone sees the instructor page. */
  instructors: string[];
}

export interface FamilyView {
  family: Family;
  kids: Student[];
  name: string;
  kidNames: string;
  centers: string;
  status: FamilyStatus;
  /** The family's call-frequency group (default group if none picked). */
  cadence: Cadence;
  lastTalkedAt: string | null;
  lastAttemptAt: string | null;
  trailingNoAnswers: number;
  calls: Call[];
  notes: Note[];
  openRequests: ParentRequest[];
  newestEnroll: string | null;
}

interface Ctx extends Raw {
  status: Status;
  error: string | null;
  user: User | null;
  email: string;
  /** This person is an instructor (or no instructors are set yet). */
  isInstructor: boolean;
  center: Center | "all";
  setCenter: (c: Center | "all") => void;
  views: FamilyView[];
  viewById: Map<string, FamilyView>;
  now: Date;
}

const DataContext = createContext<Ctx | null>(null);
export const useData = () => {
  const c = useContext(DataContext);
  if (!c) throw new Error("useData outside provider");
  return c;
};

const empty: Raw = { families: [], students: [], calls: [], notes: [], requests: [], summaries: [], settings: DEFAULT_SETTINGS, reviews: [], instructors: [] };

export function joinNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  const [raw, setRaw] = useState<Raw>(empty);
  const [center, setCenterState] = useState<Center | "all">(() => {
    try { return (localStorage.getItem("center") as Center | "all") || "all"; } catch { return "all"; }
  });
  const [now, setNow] = useState(() => new Date());

  const setCenter = (c: Center | "all") => {
    setCenterState(c);
    try { localStorage.setItem("center", c); } catch { /* private mode */ }
  };

  // Keep "days since" fresh if the tab stays open.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => onAuthStateChanged(auth, (u) => {
    setUser(u);
    if (!u) { setStatus("signed-out"); setRaw(empty); }
  }), []);

  useEffect(() => {
    if (!user) return;
    let unsubs: (() => void)[] = [];
    let cancelled = false;
    setStatus("loading");
    (async () => {
      try {
        await getDoc(doc(db, "config/access"));
      } catch (err) {
        if ((err as { code?: string }).code === "permission-denied") {
          void report("warn", "access.denied", err);
          if (!cancelled) setStatus("no-access");
          return;
        }
        void report("error", "access.check", err);
        if (!cancelled) { setError((err as Error).message); setStatus("error"); }
        return;
      }
      if (cancelled) return;
      const seen = new Set<string>();
      const need = ["families", "students", "calls", "notes", "requests", "summaries", "settings", "reviews", "access"];
      const ready = (name: string) => {
        seen.add(name);
        if (need.every((n) => seen.has(n))) setStatus("ready");
      };
      const onErr = (name: string) => (err: Error) => {
        void report("error", `subscribe.${name}`, err);
        setError(err.message);
        setStatus("error");
      };
      const sub = <K extends keyof Raw>(name: string, key: K) =>
        onSnapshot(collection(db, name), (snap) => {
          setRaw((r) => ({ ...r, [key]: snap.docs.map((d) => ({ id: d.id, ...d.data() })) as Raw[K] }));
          ready(name);
        }, onErr(name));
      unsubs = [
        sub("families", "families"), sub("students", "students"), sub("calls", "calls"), sub("notes", "notes"),
        sub("requests", "requests"), sub("summaries", "summaries"), sub("reviews", "reviews"),
        onSnapshot(doc(db, "config/access"), (snap) => {
          setRaw((r) => ({ ...r, instructors: ((snap.get("instructors") as string[] | undefined) ?? []).map((e) => e.toLowerCase()) }));
          ready("access");
        }, onErr("access")),
        onSnapshot(doc(db, "settings/app"), (snap) => {
          setRaw((r) => ({ ...r, settings: { ...DEFAULT_SETTINGS, ...(snap.data() as Partial<AppSettings> | undefined) } }));
          ready("settings");
        }, onErr("settings")),
      ];
    })();
    return () => { cancelled = true; unsubs.forEach((u) => u()); };
  }, [user]);

  const derived = useMemo(() => {
    const byFamily = <T extends { familyId: string }>(items: T[]) => {
      const m = new Map<string, T[]>();
      for (const it of items) (m.get(it.familyId) ?? m.set(it.familyId, []).get(it.familyId)!).push(it);
      return m;
    };
    const kidsBy = byFamily(raw.students.filter((s) => s.status === "active"));
    const callsBy = byFamily(raw.calls);
    const notesBy = byFamily(raw.notes);
    const reqBy = byFamily(raw.requests.filter((r) => r.status === "open"));
    const views: FamilyView[] = [];
    for (const family of raw.families) {
      const kids = (kidsBy.get(family.id) ?? []).sort((a, b) => a.first.localeCompare(b.first));
      if (!kids.length) continue;
      if (center !== "all" && !kids.some((k) => k.center === center)) continue;
      const calls = (callsBy.get(family.id) ?? []).sort((a, b) => b.at.localeCompare(a.at));
      const s = summarizeCalls(calls);
      const lastNames = [...new Set(kids.map((k) => k.last).filter(Boolean))];
      const cadence = cadenceFor(raw.settings, family.cadenceId);
      const name = kids.length === 1 ? `${kids[0].first} ${kids[0].last}`.trim() : `${lastNames.join(" and ")} family`;
      views.push({
        family, kids, name,
        kidNames: joinNames(kids.map((k) => k.first)),
        centers: [...new Set(kids.map((k) => k.center))].join(" and "),
        status: familyStatus({ ...s, snoozeUntil: family.snoozeUntil }, now, cadence.days),
        cadence,
        lastTalkedAt: s.lastTalkedAt, lastAttemptAt: s.lastAttemptAt, trailingNoAnswers: s.trailingNoAnswers,
        calls,
        notes: (notesBy.get(family.id) ?? []).sort((a, b) => b.at.localeCompare(a.at)),
        openRequests: (reqBy.get(family.id) ?? []).sort((a, b) => a.openedAt.localeCompare(b.openedAt)),
        newestEnroll: kids.map((k) => k.enrollDate).filter(Boolean).sort().at(-1) ?? null,
      });
    }
    return { views, viewById: new Map(views.map((v) => [v.family.id, v])) };
  }, [raw, center, now]);

  const value: Ctx = {
    ...raw, ...derived, status, error, user, email: user?.email?.toLowerCase() ?? "", center, setCenter, now,
    isInstructor: !raw.instructors.length || raw.instructors.includes(user?.email?.toLowerCase() ?? ""),
  };
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

// ---------- formatting ----------
export const daysSince = (iso: string | null, now: Date) => (iso ? Math.floor((now.getTime() - Date.parse(iso)) / 86_400_000) : null);
export function fmtDate(iso: string, withYear = false) {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}), timeZone: "America/Los_Angeles" });
}
export function ago(iso: string | null, now: Date) {
  const d = daysSince(iso, now);
  if (d == null) return "never";
  if (d <= 0) return "today";
  if (d === 1) return "yesterday";
  return `${d} days ago`;
}

/** Badge tone for a family's "days since last talk", relative to its call-frequency group. */
export const toneFor = (v: FamilyView, now: Date) => overdueTone(daysSince(v.lastTalkedAt, now), v.cadence.days);

/** The most recent note with text, for one-line previews. */
export function lastNote(v: FamilyView) {
  return v.notes.find((n) => n.text.trim()) ?? null;
}

/** "priya" from "priya@example.com", for "Logged by". */
export const authorName = (email: string) => {
  const n = email.split("@")[0].split(/[._-]/)[0];
  return n ? n[0].toUpperCase() + n.slice(1) : email;
};
