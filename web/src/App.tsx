import { useMemo, type ReactNode } from "react";
import { HashRouter, Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { GoogleAuthProvider, signInWithCredential, signInWithPopup, signOut } from "firebase/auth";
import { buildNotifications, cadenceFor, CENTERS, type Center } from "@parent-notes/shared";
import { auth, DEMO, googleProvider } from "./lib/firebase.ts";
import { DataProvider, useData } from "./lib/data.tsx";
import { report } from "./lib/report.ts";
import { ToastProvider } from "./components/Toast.tsx";
import { Families } from "./pages/Families.tsx";
import { FamilyPage } from "./pages/Family.tsx";
import { Calling } from "./pages/Calling.tsx";
import { Reminders } from "./pages/Reminders.tsx";
import { Insights } from "./pages/Insights.tsx";
import { Settings } from "./pages/Settings.tsx";
import { Instructor, useShortlist } from "./pages/Instructor.tsx";

export function App() {
  return (
    <ToastProvider>
      <DataProvider>
        <HashRouter>
          <Gate>
            <TopBar />
            <main>
              <Routes>
                <Route path="/" element={<Families />} />
                <Route path="/family/:id" element={<FamilyPage />} />
                <Route path="/calling" element={<Calling />} />
                <Route path="/reminders" element={<Reminders />} />
                <Route path="/insights" element={<Insights />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="/instructor" element={<Instructor />} />
                <Route path="*" element={<Families />} />
              </Routes>
            </main>
          </Gate>
        </HashRouter>
      </DataProvider>
    </ToastProvider>
  );
}

export function useNotifications() {
  const d = useData();
  return useMemo(() => buildNotifications({
    families: d.views.map((v) => v.family),
    students: d.views.flatMap((v) => v.kids),
    calls: d.calls, notes: d.notes, requests: d.requests,
    now: d.now, cadenceDays: d.settings.cadenceDays,
    cadenceDaysFor: (f) => cadenceFor(d.settings, f.cadenceId).days,
  }), [d.views, d.calls, d.notes, d.requests, d.now, d.settings]);
}

/** Days since the Students sheet was last synced, if a weekly sync is due (null when it isn't). */
export const SHEET_SYNC_DAYS = 7;
export function useSheetSyncDue(): number | null {
  const { settings, students, now } = useData();
  if (!students.length) return null; // nothing imported yet: Families already says to import
  const last = settings.sheetSyncedAt ?? null;
  const days = last ? Math.floor((now.getTime() - Date.parse(last)) / 86_400_000) : Infinity;
  return days >= SHEET_SYNC_DAYS ? days : null;
}

export const Icon = ({ name, className = "" }: { name: string; className?: string }) => <span className={`icon ${className}`} aria-hidden="true">{name}</span>;

function Brand() {
  return <Link to="/" className="brand"><img className="mark" src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" />Touchbase</Link>;
}

function TopBar() {
  const { center, setCenter, email, isInstructor } = useData();
  const shortlist = useShortlist().length;
  const reminders = useNotifications().filter((n) => n.kind !== "never").length + (useSheetSyncDue() != null ? 1 : 0);
  const onFamily = useLocation().pathname.startsWith("/family");
  return (
    <header className="topbar">
      <div className="inner">
        <Brand />
        <nav aria-label="Main">
          <NavLink to="/" end className={({ isActive }) => (isActive || onFamily ? "active" : "")}>Families</NavLink>
          <NavLink to="/calling">Calling</NavLink>
          <NavLink to="/reminders">Reminders {reminders > 0 && <span className="count-pill">{reminders}</span>}</NavLink>
          <NavLink to="/insights">Insights</NavLink>
          {isInstructor && <NavLink to="/instructor">Instructor {shortlist > 0 && <span className="count-pill">{shortlist}</span>}</NavLink>}
        </nav>
        <div className="right">
          <label>
            <span className="sr-only">Center</span>
            <select value={center} onChange={(e) => setCenter(e.target.value as Center | "all")}>
              <option value="all">Natomas &amp; Folsom</option>
              {CENTERS.map((c) => <option key={c} value={c}>{c} only</option>)}
            </select>
          </label>
          <NavLink to="/settings" title={email} style={{ fontSize: 14 }}>Settings</NavLink>
        </div>
      </div>
    </header>
  );
}

function Gate({ children }: { children: ReactNode }) {
  const { status, error, email } = useData();
  if (status === "ready") return <>{children}</>;
  const signIn = () => (DEMO
    ? signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: "demo-staff", email: "staff@example.com", email_verified: true })))
    : signInWithPopup(auth, googleProvider)
  ).catch((err) => {
    if (err?.code !== "auth/popup-closed-by-user") void report("warn", "signin.failed", err);
  });
  return (
    <main style={{ minHeight: "100vh", display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 32 }}>
      <div className="row" style={{ maxWidth: 448, width: "100%", margin: "0 auto" }}>
        <Brand /><span className="spacer" /><span className="badge plain">Staff portal</span>
      </div>
      <section className="card pad stack" style={{ maxWidth: 448, width: "100%", margin: "0 auto", gap: 16 }}>
        <div className="stack">
          <span className="row label-sm muted" style={{ gap: 8 }}><span style={{ width: 8, height: 8, borderRadius: 9999, background: "var(--primary)" }} />Natomas &amp; Folsom centers</span>
          <h1>{status === "no-access" ? "You're not on the staff list yet" : "Sign in to Touchbase"}</h1>
          {status === "signed-out" && <p className="muted small">Review call history, log quick notes, and keep track of follow-ups for Natomas and Folsom families.</p>}
          {status === "no-access" && <p className="muted small"><b>{email}</b> can't open the notes yet. Ask the center owner to add it in Settings, then reload this page.</p>}
          {status === "error" && <p className="muted small">The notes couldn't load: {error}</p>}
          {status === "loading" && <p className="muted small">Loading…</p>}
        </div>
        <div className="stack" style={{ gap: 16, paddingTop: 16, borderTop: "1px solid var(--line)" }}>
          {status === "signed-out" && <button className="btn primary big" onClick={signIn}><GoogleMark />{DEMO ? "Sign in to the demo" : "Sign in with Google"}</button>}
          {status === "no-access" && <button className="btn big" onClick={() => signOut(auth)}>Use a different account</button>}
          {status === "error" && <button className="btn big" onClick={() => location.reload()}>Reload</button>}
          <div className="row" style={{ alignItems: "flex-start", background: "var(--container-low)", borderRadius: 6, padding: 16, gap: 8 }}>
            <Icon name="lock" className="muted" />
            <p className="label-sm muted">Use the Google account your center added. Notes stay inside the center and are never emailed or texted to families.</p>
          </div>
        </div>
      </section>
      <footer className="row label-sm muted" style={{ maxWidth: 448, width: "100%", margin: "0 auto" }}>
        <span>For Natomas and Folsom staff</span><span className="spacer" /><span>Need access? Ask the center owner.</span>
      </footer>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" style={{ background: "#fff", borderRadius: 4, padding: 1 }}>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.8 6.1C12.3 13.5 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.8c4.3-4 6.9-9.9 6.9-17.2z" />
      <path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6.1C1 16.5 0 20.1 0 24s1 7.5 2.6 10.8l7.8-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.7-4-13.6-9.6l-7.8 6.1C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}
