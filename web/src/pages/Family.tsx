import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { callTypeLabel, formatPhone, isConversation, type CallType } from "@parent-notes/shared";
import { summarize } from "../lib/ai.ts";
import { ago, authorName, fmtDate, toneFor, useData, type FamilyView } from "../lib/data.tsx";
import { Icon } from "../App.tsx";
import { report } from "../lib/report.ts";
import { closeRequest, saveSummary, setFamilyCadence, snoozeFamily } from "../lib/writes.ts";
import { FlagBox, NoteBoxes, useCallDrafts, useSaveCall } from "../components/CallForm.tsx";
import { useToast } from "../components/Toast.tsx";

export function FamilyPage() {
  const { id } = useParams();
  const { viewById, status } = useData();
  const v = id ? viewById.get(id) : undefined;
  const [params, setParams] = useSearchParams();
  const logging = params.get("log") === "1";
  const setLogging = (on: boolean) => setParams(on ? { log: "1" } : {}, { replace: true });
  if (!v) return <div className="column"><Link to="/">Families</Link><p>{status === "ready" ? "This family isn't in the list (it may be archived, or in the other center)." : "Loading…"}</p></div>;
  return (
    <div className="column narrow">
      <FamilyHeader v={v} />
      <Actions v={v} onLog={() => setLogging(true)} />
      <AiSummary v={v} />
      <OpenRequests v={v} />
      <InstructorNotes v={v} />
      <History v={v} />
      {logging && <LogCallPanel v={v} onClose={() => setLogging(false)} />}
    </div>
  );
}

export function FamilyHeader({ v }: { v: FamilyView }) {
  const { now } = useData();
  const toast = useToast();
  const st = v.status.state;
  const phone = formatPhone(v.family.phone);
  return (
    <header className="stack" style={{ gap: 16 }}>
      <Link to="/" className="small row" style={{ gap: 4 }}><Icon name="arrow_back" className="small" />Families</Link>
      <div className="row wrap" style={{ gap: 8 }}>
        <span className="badge plain">{v.centers}</span>
        <span className={`badge ${st === "snoozed" ? "plain" : toneFor(v, now)}`}>
          {v.lastTalkedAt ? `Last talked ${ago(v.lastTalkedAt, now)}` : "Not contacted yet"}{st === "tried" ? ", tried since" : ""}
        </span>
      </div>
      <div className="stack xs">
        <h1 className="display">{v.name}</h1>
        {v.kids.length > 1 && <p className="muted">{v.kidNames}</p>}
      </div>
      <div className="phonebox">
        {phone ? (
          <>
            <span className="phone-lg">{phone}</span>
            <button className="btn small" onClick={() => navigator.clipboard.writeText(phone).then(() => toast("Phone number copied."))}><Icon name="content_copy" />Copy</button>
          </>
        ) : <span className="muted">No phone number on file</span>}
        {v.family.email && <span className="small muted">{v.family.email}</span>}
      </div>
    </header>
  );
}

function Actions({ v, onLog }: { v: FamilyView; onLog: () => void }) {
  const toast = useToast();
  const [picking, setPicking] = useState(false);
  const [until, setUntil] = useState(() => new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10));
  const snooze = (date: string | null) => snoozeFamily(v.family.id, date)
    .then(() => { setPicking(false); toast(date ? `Snoozed until ${date}.` : "Snooze removed."); })
    .catch((err) => { void report("error", "family.snooze", err); toast("Couldn't change the snooze.", true); });
  return (
    <div className="row" style={{ flexWrap: "wrap" }}>
      <button className="btn primary" onClick={onLog}><Icon name="edit_note" />Log a call</button>
      {v.status.state === "snoozed" ? (
        <><span className="muted">No reminders until {v.family.snoozeUntil}.</span><button className="btn ghost" onClick={() => snooze(null)}>Remove snooze</button></>
      ) : picking ? (
        <><label className="muted" htmlFor="snooze">No reminders until</label><input id="snooze" type="date" className="input" style={{ width: 170 }} value={until} onChange={(e) => setUntil(e.target.value)} />
          <button className="btn" onClick={() => snooze(until)}>Snooze</button><button className="btn ghost" onClick={() => setPicking(false)}>Cancel</button></>
      ) : <button className="btn" onClick={() => setPicking(true)}>Snooze</button>}
      <span className="spacer" />
      <CadencePicker v={v} />
    </div>
  );
}

/** What the instructor did about this family (from the instructor page). */
function InstructorNotes({ v }: { v: FamilyView }) {
  const { reviews } = useData();
  const mine = reviews.filter((r) => r.familyId === v.family.id).sort((a, b) => b.at.localeCompare(a.at));
  if (!mine.length) return null;
  return (
    <section className="stack">
      <h2>Instructor follow-ups</h2>
      <div className="list">
        {mine.map((r) => (
          <div className="li" key={r.id} style={{ alignItems: "flex-start", gap: 24 }}>
            <div className="stack xs" style={{ width: 120, flexShrink: 0 }}>
              <span className="mono" style={{ fontWeight: 600, fontSize: 14 }}>{fmtDate(r.at)}</span>
              <span className="label-sm muted">{authorName(r.by)}</span>
            </div>
            <span style={{ flex: 1 }}>{r.note || "Marked handled."}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function CadencePicker({ v }: { v: FamilyView }) {
  const { settings } = useData();
  const toast = useToast();
  const def = settings.cadences.find((c) => c.id === settings.defaultCadenceId);
  // "" = the default group, so the family follows the default if it's changed later.
  const value = v.family.cadenceId && settings.cadences.some((c) => c.id === v.family.cadenceId) ? v.family.cadenceId : "";
  const change = (id: string) => setFamilyCadence(v.family.id, id || null)
    .then(() => toast(`${v.name}: call ${(settings.cadences.find((c) => c.id === id) ?? def)?.name.toLowerCase() ?? "on the default schedule"}.`))
    .catch((err) => { void report("error", "family.cadence", err); toast("Couldn't change how often to call.", true); });
  return (
    <label className="row small" style={{ gap: 8 }}>
      <span className="muted">Call</span>
      <select className="input" style={{ width: "auto", padding: "6px 10px" }} value={value} onChange={(e) => void change(e.target.value)}>
        <option value="">{def ? `${def.name.toLowerCase()} (default)` : "default"}</option>
        {settings.cadences.filter((c) => c.id !== settings.defaultCadenceId).map((c) => <option key={c.id} value={c.id}>{c.name.toLowerCase()}</option>)}
      </select>
    </label>
  );
}

function AiSummary({ v }: { v: FamilyView }) {
  const { summaries } = useData();
  const cached = summaries.find((s) => s.id === v.family.id);
  const withText = v.notes.filter((n) => n.text.trim() && isConversation(n.type));
  const stale = !cached || withText.some((n) => !cached.basedOn.includes(n.id));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const tried = useRef(false);

  async function update() {
    if (!withText.length) return;
    setBusy(true); setFailed(null);
    try {
      const kidName = new Map(v.kids.map((k) => [k.id, k.first]));
      const res = await summarize(v.kidNames, withText.slice(0, 60).map((n) => ({ id: n.id, at: n.at, type: n.type, text: `${kidName.get(n.studentId) ?? ""}: ${n.text}` })));
      await saveSummary(v.family.id, { text: res.summary, basedOn: res.basedOn, model: res.model, kind: "family", themes: res.openQuestions });
    } catch (err) {
      setFailed((err as Error).message);
    } finally { setBusy(false); }
  }
  // Write the summary automatically the first time a family with notes is opened, or after new notes.
  useEffect(() => {
    if (stale && withText.length && !tried.current) { tried.current = true; void update(); }
  }, [stale, withText.length]);

  if (!withText.length) return null;
  const questions = Array.isArray(cached?.themes) ? (cached!.themes as string[]) : [];
  return (
    <section className="ai" aria-live="polite">
      <div className="row" style={{ gap: 8 }}>
        <Icon name="auto_awesome" />
        <h2>Summary of past calls</h2>
        <span className="label-sm">written by AI</span>
        <span className="spacer" />
        <button className="btn ghost small" disabled={busy} onClick={() => void update()}>{busy ? "Writing…" : "Update"}</button>
      </div>
      {cached ? <p>{cached.text}</p> : <p>{busy ? "Reading the notes…" : "No summary yet."}</p>}
      {questions.length > 0 && <p><b>Worth asking:</b> {questions.join(" ")}</p>}
      {failed && <p className="small red">Couldn't write a summary: {failed}</p>}
    </section>
  );
}

function OpenRequests({ v }: { v: FamilyView }) {
  const { email } = useData();
  const toast = useToast();
  if (!v.openRequests.length) return null;
  return (
    <section className="stack">
      <h2>Parent asked</h2>
      <div className="list">
      {v.openRequests.map((r) => (
        <div className="li" key={r.id}>
          <span className="req"><Icon name="flag" /></span>
          <span style={{ flex: 1 }}>{r.text} <span className="label-sm muted">Open since {fmtDate(r.openedAt)}</span></span>
          <button className="btn small" onClick={() => closeRequest(r.id, email).then(() => toast("Marked done.")).catch((err) => { void report("error", "request.close", err); toast("Couldn't update the request.", true); })}>Mark done</button>
        </div>
      ))}
      </div>
    </section>
  );
}

function History({ v }: { v: FamilyView }) {
  const kidName = new Map(v.kids.map((k) => [k.id, k.first]));
  if (!v.calls.length) return <p className="muted">No calls logged yet.</p>;
  return (
    <section className="stack">
      <h2>Past calls</h2>
      <div className="list">
      {v.calls.map((c) => {
        const notes = v.notes.filter((n) => n.callId === c.id && n.text.trim());
        return (
          <div key={c.id} className="li" style={{ alignItems: "flex-start", gap: 24 }}>
            <div className="stack xs" style={{ width: 120, flexShrink: 0 }}>
              <span className="mono" style={{ fontWeight: 600, fontSize: 14 }}>{fmtDate(c.at)}</span>
              <span className="label-sm muted">{callTypeLabel[c.type]}, {authorName(c.authorEmail)}</span>
            </div>
            <div className="stack" style={{ flex: 1 }}>
              {!isConversation(c.type) && !notes.length && <span className="muted">Nobody picked up.</span>}
              {c.flag && <div className="row wrap" style={{ gap: 8 }}><span className="badge red" style={{ fontFamily: "var(--body)", fontSize: 12 }}>Asked the instructor to call</span><span className="small">{c.flag}</span></div>}
              {notes.map((n) => (
                <div key={n.id}>
                  {v.kids.length > 1 && <b>{kidName.get(n.studentId)} </b>}
                  <span>{n.text}</span>
                  {n.ai?.sentiment === "concern" && <span className="badge red" style={{ marginLeft: 8, fontSize: 12 }}>Concern</span>}
                </div>
              ))}
            </div>
          </div>
        );
      })}
      </div>
    </section>
  );
}

const TYPES: [CallType, string][] = [["talked", "We talked"], ["in_person", "In person"], ["no_answer", "No answer"], ["left_message", "Left message"]];

function LogCallPanel({ v, onClose }: { v: FamilyView; onClose: () => void }) {
  const [type, setType] = useState<CallType>("talked");
  const [when, setWhen] = useState<string | null>(null);
  const [flag, setFlag] = useState<string | null>(null);
  const { drafts, update } = useCallDrafts(v);
  const { save, saving } = useSaveCall(v);
  const talked = isConversation(type);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  async function submit() {
    const at = when ? new Date(when).toISOString() : new Date().toISOString();
    if (await save(type, talked ? drafts : {}, at, flag)) onClose();
  }
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="panel" role="dialog" aria-label={`Log a call with ${v.name}`}>
        <div className="row"><h2>Call with {v.kids.length > 1 ? `the ${v.name}` : v.name}</h2><span className="spacer" /><button className="btn ghost" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
        <div className="segmented" role="group" aria-label="What happened">
          {TYPES.map(([t, label]) => <button key={t} type="button" aria-pressed={type === t} onClick={() => setType(t)}>{label}</button>)}
        </div>
        {when === null ? (
          <span className="muted small">Now. <button className="btn ghost small" onClick={() => setWhen(new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16))}>Change time</button></span>
        ) : (
          <input type="datetime-local" className="input" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="When" />
        )}
        {talked ? <NoteBoxes view={v} drafts={drafts} update={update} /> : (
          <p className="muted" style={{ margin: 0 }}>This is logged for the family. It doesn't restart the 14-day clock, so they stay on the list.</p>
        )}
        <FlagBox value={flag} onChange={setFlag} />
        <span className="spacer" />
        {talked && <span className="muted small">Saving restarts the 14-day clock for this family. AI tags each note after you save.</span>}
        <button className="btn primary big" disabled={saving} onClick={() => void submit()}>{saving ? "Saving…" : talked ? "Save call" : `Log ${type === "no_answer" ? "no answer" : "message"}`}</button>
      </div>
    </>
  );
}
