import { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { signOut } from "firebase/auth";
import { importStudentsWorkbook, type ImportResult } from "@parent-notes/shared";
import { auth, db } from "../lib/firebase.ts";
import { useData } from "../lib/data.tsx";
import { report } from "../lib/report.ts";
import { addStaff, writeImport } from "../lib/writes.ts";
import { useToast } from "../components/Toast.tsx";

export function Settings() {
  const { email } = useData();
  return (
    <div className="column" style={{ gap: 36 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h1>Settings</h1>
        <span className="muted">Signed in as {email}. <button className="btn ghost small" onClick={() => signOut(auth)}>Sign out</button></span>
      </div>
      <Staff />
      <Import />
    </div>
  );
}

function Staff() {
  const { email } = useData();
  const toast = useToast();
  const [list, setList] = useState<string[]>([]);
  const [add, setAdd] = useState("");
  useEffect(() => { getDoc(doc(db, "config/access")).then((s) => setList((s.get("allowedEmails") as string[]) ?? [])).catch(() => {}); }, []);
  async function submit() {
    const e = add.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return toast("That doesn't look like an email address.", true);
    const next = [...new Set([...list, e])];
    try { await addStaff(next, email); setList(next); setAdd(""); toast(`${e} can now sign in.`); }
    catch (err) { void report("error", "staff.add", err); toast("Couldn't update the staff list.", true); }
  }
  async function remove(e: string) {
    if (e === email) return;
    const next = list.filter((x) => x !== e);
    try { await addStaff(next, email); setList(next); toast(`${e} removed.`); }
    catch (err) { void report("error", "staff.remove", err); toast("Couldn't update the staff list.", true); }
  }
  return (
    <section className="stack" style={{ gap: 12 }}>
      <h2>Staff who can sign in</h2>
      <div className="sheet">
        {list.map((e) => <div className="item" key={e} style={{ padding: "12px 20px" }}><span style={{ flex: 1 }}>{e}</span>{e !== email && <button className="btn ghost small" onClick={() => remove(e)}>Remove</button>}</div>)}
      </div>
      <div className="row">
        <input className="input" placeholder="Google email address" value={add} onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} />
        <button className="btn" onClick={submit}>Add</button>
      </div>
    </section>
  );
}

function Import() {
  const { email, families, students, calls, notes } = useData();
  const toast = useToast();
  const [res, setRes] = useState<ImportResult | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const existing = { families: new Set(families.map((f) => f.id)), students: new Set(students.map((s) => s.id)), calls: new Set(calls.map((c) => c.id)), notes: new Set(notes.map((n) => n.id)) };
  const newCount = res ? res.families.filter((f) => !existing.families.has(f.id)).length + res.students.filter((s) => !existing.students.has(s.id)).length : 0;

  async function pick(file: File) {
    try { setRes(importStudentsWorkbook(new Uint8Array(await file.arrayBuffer()), { importerEmail: email })); }
    catch (err) { void report("warn", "import.parse", err); toast(`Couldn't read that file: ${(err as Error).message}`, true); }
  }
  async function commit() {
    if (!res) return;
    try {
      setProgress("Starting…");
      const n = await writeImport(res, existing, (d, t) => setProgress(`Saved ${d} of ${t}`));
      void report("info", "import.done", undefined, { written: n });
      toast(n ? `Imported ${n} records.` : "Nothing new to import."); setRes(null);
    } catch (err) { void report("error", "import.write", err); toast("The import stopped partway. Run it again; it continues where it left off.", true); }
    finally { setProgress(null); }
  }
  return (
    <section className="stack" style={{ gap: 12 }}>
      <h2>Import the Students sheet</h2>
      <p className="muted" style={{ margin: 0 }}>Reads the Natomas and Folsom tabs, including the call columns. The file stays in your browser; only the students and notes are saved. Running it again adds new students only.</p>
      <input type="file" accept=".xlsx" onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
      {res && (
        <div className="sheet stack" style={{ padding: 20 }}>
          {Object.entries(res.stats).map(([c, s]) => <span key={c}><b>{c}:</b> {s.students} students in {s.families} families, {s.notes} notes from {s.calls} calls.</span>)}
          {res.issues.length > 0 && (
            <details><summary>{res.issues.length} rows to check</summary>
              <ul>{res.issues.map((i, k) => <li key={k}>{i.sheet} row {i.row}: {i.message}</li>)}</ul>
            </details>
          )}
          <div className="row">
            <button className="btn primary" disabled={!!progress} onClick={() => void commit()}>{progress ?? (newCount ? `Import ${newCount} new families and students` : "Import")}</button>
            <button className="btn ghost" onClick={() => setRes(null)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}
