import { useMemo, type ReactNode } from "react";
import { HashRouter, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { GoogleAuthProvider, signInWithCredential, signInWithPopup, signOut } from "firebase/auth";
import { buildNotifications, CENTERS, type Center } from "@parent-notes/shared";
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
  }), [d.views, d.calls, d.notes, d.requests, d.now, d.settings.cadenceDays]);
}

function TopBar() {
  const { center, setCenter, email } = useData();
  const reminders = useNotifications().filter((n) => n.kind !== "never").length;
  const onFamily = useLocation().pathname.startsWith("/family");
  return (
    <header className="topbar">
      <span className="brand">Parent Notes</span>
      <nav aria-label="Main">
        <NavLink to="/" end className={({ isActive }) => (isActive || onFamily ? "active" : "")}>Families</NavLink>
        <NavLink to="/calling">Calling</NavLink>
        <NavLink to="/reminders">Reminders {reminders > 0 && <span className="badge">{reminders}</span>}</NavLink>
        <NavLink to="/insights">Insights</NavLink>
      </nav>
      <div className="right">
        <label>
          <span className="sr-only" style={{ position: "absolute", left: -9999 }}>Center</span>
          <select value={center} onChange={(e) => setCenter(e.target.value as Center | "all")}>
            <option value="all">Natomas and Folsom</option>
            {CENTERS.map((c) => <option key={c} value={c}>{c} only</option>)}
          </select>
        </label>
        <NavLink to="/settings" title={email}>Settings</NavLink>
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
    <main>
      <div className="column" style={{ maxWidth: 520, paddingTop: 80 }}>
        <h1>Parent Notes</h1>
        {status === "loading" && <p className="muted">Loading…</p>}
        {status === "signed-out" && (
          <>
            <p style={{ fontSize: 18 }}>Notes from calls with Natomas and Folsom families. Sign in with the Google account your center added.</p>
            <div><button className="btn primary big" onClick={signIn}>{DEMO ? "Sign in to the demo" : "Sign in with Google"}</button></div>
          </>
        )}
        {status === "no-access" && (
          <>
            <p style={{ fontSize: 18 }}><b>{email}</b> isn't on the staff list yet. Ask the center owner to add it in Settings, then reload this page.</p>
            <div><button className="btn" onClick={() => signOut(auth)}>Use a different account</button></div>
          </>
        )}
        {status === "error" && (
          <>
            <p style={{ fontSize: 18 }}>The notes couldn't load: {error}</p>
            <div><button className="btn" onClick={() => location.reload()}>Reload</button></div>
          </>
        )}
      </div>
    </main>
  );
}
