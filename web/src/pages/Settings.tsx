import { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { signOut } from "firebase/auth";
import { CADENCE_DAYS_MAX, CADENCE_DAYS_MIN, importStudentsWorkbook, planSync, syncIsEmpty, type Cadence, type SyncPlan } from "@parent-notes/shared";
import { auth, db } from "../lib/firebase.ts";
import { ago, useData } from "../lib/data.tsx";
import { report } from "../lib/report.ts";
import { addStaff, saveSettings, setInstructors, writeSync } from "../lib/writes.ts";
import { useToast } from "../components/Toast.tsx";

export function Settings() {
  const { email } = useData();
  return (
    <div className="column" style={{ gap: 40 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h1>Settings</h1>
        <span className="muted">Signed in as {email}. <button className="btn ghost small" onClick={() => signOut(auth)}>Sign out</button></span>
      </div>
      <SheetSync />
      <Frequencies />
      <Staff />
    </div>
  );
}

function Staff() {
  const { email, instructors } = useData();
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
    try { await setInstructors(instructors.filter((x) => x !== e), next, email); setList(next); toast(`${e} removed.`); }
    catch (err) { void report("error", "staff.remove", err); toast("Couldn't update the staff list.", true); }
  }
  async function toggleInstructor(e: string, on: boolean) {
    const next = on ? [...new Set([...instructors, e])] : instructors.filter((x) => x !== e);
    try { await setInstructors(next, list, email); toast(on ? `${e} now sees the instructor page.` : `${e} no longer sees the instructor page.`); }
    catch (err) { void report("error", "staff.instructor", err); toast("Couldn't update the staff list.", true); }
  }
  return (
    <section className="stack" style={{ gap: 12 }}>
      <h2 className="md">Staff who can sign in</h2>
      <p className="small muted">Instructors get the Instructor tab: a short list of families to call personally. {instructors.length ? "" : "Until someone is ticked, everyone sees it."}</p>
      <div className="list">
        {list.map((e) => (
          <div className="li" key={e} style={{ padding: "12px 24px" }}>
            <span style={{ flex: 1 }}>{e}</span>
            <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={instructors.includes(e)} onChange={(ev) => void toggleInstructor(e, ev.target.checked)} />Instructor</label>
            {e !== email && <button className="btn ghost small" onClick={() => remove(e)}>Remove</button>}
          </div>
        ))}
      </div>
      <div className="row">
        <input className="input" placeholder="Google email address" value={add} onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} />
        <button className="btn" onClick={submit}>Add</button>
      </div>
    </section>
  );
}

export function SheetSync() {
  const { email, families, students, calls, notes, settings, now } = useData();
  const toast = useToast();
  const [plan, setPlan] = useState<SyncPlan | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [archive, setArchive] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const first = students.length === 0;

  async function pick(file: File) {
    try {
      const sheet = importStudentsWorkbook(new Uint8Array(await file.arrayBuffer()), { importerEmail: email });
      const p = planSync(sheet, { families, students, calls, notes });
      setPlan(p); setArchive(false);
      setIssues([...sheet.issues.map((i) => `${i.sheet} row ${i.row}: ${i.message}`), ...p.issues]);
    } catch (err) { void report("warn", "sync.parse", err); toast(`Couldn't read that file: ${(err as Error).message}`, true); }
  }
  async function apply() {
    if (!plan) return;
    try {
      setProgress("Starting…");
      const n = await writeSync(plan, archive, (d, t) => setProgress(`Saved ${d} of ${t}`));
      await saveSettings(settings, { sheetSyncedAt: new Date().toISOString(), sheetSyncedBy: email }, email);
      void report("info", "sync.done", undefined, {
        written: n, newFamilies: plan.newFamilies.length, newStudents: plan.newStudents.length, returning: plan.returning.length,
        left: plan.left.length, archived: archive ? plan.left.length : 0, contactChanges: plan.contactChanges.length, newNotes: plan.newNotes.length,
      });
      toast(n ? "Sheet synced." : "Nothing new. Marked as synced."); setPlan(null);
    } catch (err) { void report("error", "sync.write", err); toast("The sync stopped partway. Run it again; it picks up where it left off.", true); }
    finally { setProgress(null); }
  }
  const names = (list: { first: string; last: string }[]) => list.map((s) => `${s.first} ${s.last}`.trim()).join(", ");
  const newKidsInOldFamilies = plan ? plan.newStudents.filter((s) => !plan.newFamilies.some((f) => f.id === s.familyId)) : [];

  return (
    <section className="stack" style={{ gap: 12 }}>
      <div className="row wrap"><h2 className="md">Students sheet</h2><span className="spacer" />
        <span className="label-sm muted">{settings.sheetSyncedAt ? `Last synced ${ago(settings.sheetSyncedAt, now)}${settings.sheetSyncedBy ? ` by ${settings.sheetSyncedBy}` : ""}` : first ? "Not imported yet" : "Not synced since the first import"}</span>
      </div>
      <p className="small muted">
        {first ? "Pick the Students sheet to load every family. " : "Once a week, pick the latest copy of the sheet. You'll see what changed before anything is saved. "}
        The file stays in your browser; only students and notes are saved.
      </p>
      <label className="btn" style={{ alignSelf: "flex-start" }}>
        <input type="file" accept=".xlsx" className="sr-only" onChange={(e) => { if (e.target.files?.[0]) void pick(e.target.files[0]); e.target.value = ""; }} />
        {first ? "Choose the sheet" : "Choose the latest sheet"}
      </label>
      {plan && (
        <div className="card pad stack" style={{ gap: 12 }}>
          {syncIsEmpty(plan) && !plan.left.length && <p>The sheet matches what's saved. Nothing new.</p>}
          {plan.newFamilies.length > 0 && <Change n={plan.newFamilies.length} what={plural(plan.newFamilies.length, "new family", "new families")} detail={names(plan.newStudents.filter((s) => plan.newFamilies.some((f) => f.id === s.familyId)))} />}
          {newKidsInOldFamilies.length > 0 && <Change n={newKidsInOldFamilies.length} what={`${plural(newKidsInOldFamilies.length, "new child", "new children")} in families you already have`} detail={names(newKidsInOldFamilies)} />}
          {plan.returning.length > 0 && <Change n={plan.returning.length} what={`${plural(plan.returning.length, "student", "students")} back on the sheet`} detail={names(plan.returning)} />}
          {plan.contactChanges.length > 0 && <Change n={plan.contactChanges.length} what={`${plural(plan.contactChanges.length, "family", "families")} with a new phone or email (history stays with the family)`} detail={plan.contactChanges.map((c) => c.name).join(", ")} />}
          {plan.detailChanges.length > 0 && <Change n={plan.detailChanges.length} what={`${plural(plan.detailChanges.length, "student", "students")} with updated details (enroll date, paper or tablet, levels)`} detail={plan.detailChanges.map((c) => c.name).join(", ")} />}
          {plan.newNotes.length > 0 && <Change n={plan.newNotes.length} what={`new ${plural(plan.newNotes.length, "note", "notes")} from the sheet's call columns`} />}
          {plan.left.length > 0 && (
            <div className="stack xs" style={{ padding: 12, background: "var(--container-low)", borderRadius: 6 }}>
              <Change n={plan.left.length} what={plan.left.length === 1 ? "student is no longer on the sheet" : "students are no longer on the sheet"} detail={names(plan.left)} />
              <label className="row small" style={{ gap: 8 }}>
                <input type="checkbox" checked={archive} onChange={(e) => setArchive(e.target.checked)} />
                Archive them. They drop off the lists and reminders; their notes are kept, and they come back if they reappear on the sheet.
              </label>
            </div>
          )}
          {issues.length > 0 && (
            <details><summary className="small">{issues.length} rows to check</summary>
              <ul className="small">{issues.map((i, k) => <li key={k}>{i}</li>)}</ul>
            </details>
          )}
          <div className="row">
            <button className="btn primary" disabled={!!progress} onClick={() => void apply()}>
              {progress ?? (syncIsEmpty(plan) && !(archive && plan.left.length) ? "Mark as synced" : "Apply these changes")}
            </button>
            <button className="btn ghost" onClick={() => setPlan(null)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

function Change({ n, what, detail }: { n: number; what: string; detail?: string }) {
  return (
    <div className="stack xs">
      <span><b className="mono">{n}</b> {what}</span>
      {detail && <span className="small muted">{detail.length > 400 ? `${detail.slice(0, 400)}…` : detail}</span>}
    </div>
  );
}

const slug = (name: string) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "group"}-${Math.random().toString(36).slice(2, 6)}`;

function Frequencies() {
  const { settings, families, email } = useData();
  const toast = useToast();
  const [rows, setRows] = useState<Cadence[]>(settings.cadences);
  const [def, setDef] = useState(settings.defaultCadenceId);
  const [saving, setSaving] = useState(false);
  // Follow edits made by someone else, unless this person has unsaved changes.
  const dirty = JSON.stringify(rows) !== JSON.stringify(settings.cadences) || def !== settings.defaultCadenceId;
  useEffect(() => { if (!dirty) { setRows(settings.cadences); setDef(settings.defaultCadenceId); } }, [settings.cadences, settings.defaultCadenceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const using = (id: string) => families.filter((f) => (f.cadenceId ?? null) === id || (id === def && (!f.cadenceId || !rows.some((r) => r.id === f.cadenceId)))).length;
  const set = (i: number, patch: Partial<Cadence>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const bad = rows.find((r) => !r.name.trim() || !Number.isInteger(r.days) || r.days < CADENCE_DAYS_MIN || r.days > CADENCE_DAYS_MAX);

  async function save() {
    if (bad) return toast(`Each group needs a name and a number of days from ${CADENCE_DAYS_MIN} to ${CADENCE_DAYS_MAX}.`, true);
    setSaving(true);
    try {
      await saveSettings(settings, { cadences: rows.map((r) => ({ ...r, name: r.name.trim() })), defaultCadenceId: def }, email);
      toast("Call frequencies saved.");
    } catch (err) { void report("error", "cadences.save", err); toast("Couldn't save the call frequencies.", true); }
    finally { setSaving(false); }
  }

  return (
    <section className="stack" style={{ gap: 12 }}>
      <h2 className="md">How often to call</h2>
      <p className="small muted">Each family is in one group; new families start in the default. A family shows up in Needs a call once this many days pass without a conversation. Change a family's group from its page.</p>
      <div className="list">
        {rows.map((r, i) => (
          <div className="li" key={r.id} style={{ gap: 12, flexWrap: "wrap" }}>
            <input className="input" style={{ flex: 1, minWidth: 160 }} aria-label="Group name" value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
            <label className="row small" style={{ gap: 6 }}>
              <input className="input mono" type="number" min={CADENCE_DAYS_MIN} max={CADENCE_DAYS_MAX} style={{ width: 80 }} value={Number.isNaN(r.days) ? "" : r.days} onChange={(e) => set(i, { days: e.target.valueAsNumber })} />
              days
            </label>
            <label className="row small" style={{ gap: 6, width: 90 }}>
              <input type="radio" name="default-cadence" checked={def === r.id} onChange={() => setDef(r.id)} />Default
            </label>
            <span className="label-sm muted mono" style={{ width: 90 }}>{using(r.id)} {using(r.id) === 1 ? "family" : "families"}</span>
            <button className="btn quiet" disabled={def === r.id || rows.length === 1} title={def === r.id ? "Pick another default first" : undefined}
              onClick={() => setRows(rows.filter((_, k) => k !== i))}>Remove</button>
          </div>
        ))}
      </div>
      <p className="label-sm muted">Removing a group moves its families to the default.</p>
      <div className="row">
        <button className="btn" disabled={rows.length >= 20} onClick={() => setRows([...rows, { id: slug("new"), name: "Every 10 days", days: 10 }])}>Add a group</button>
        <span className="spacer" />
        {dirty && <button className="btn ghost" onClick={() => { setRows(settings.cadences); setDef(settings.defaultCadenceId); }}>Discard</button>}
        <button className="btn primary" disabled={!dirty || saving} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>
      </div>
    </section>
  );
}
