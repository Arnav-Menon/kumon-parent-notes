import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { callTypeLabel, formatPhone, isConversation, type CallType } from "@parent-notes/shared";
import { summarize } from "../lib/ai.ts";
import { ago, fmtDate, useData, type FamilyView } from "../lib/data.tsx";
import { report } from "../lib/report.ts";
import { closeRequest, saveSummary, snoozeFamily } from "../lib/writes.ts";
import { NoteBoxes, useCallDrafts, useSaveCall } from "../components/CallForm.tsx";
import { useToast } from "../components/Toast.tsx";

export function FamilyPage() {
  const { id } = useParams();
  const { viewById, status } = useData();
  const v = id ? viewById.get(id) : undefined;
  const [logging, setLogging] = useState(false);
  if (!v) return <div className="column"><Link to="/">Families</Link><p>{status === "ready" ? "This family isn't in the list (it may be archived, or in the other center)." : "Loading…"}</p></div>;
  return (
    <div className="column" style={{ gap: 22 }}>
      <FamilyHeader v={v} />
      <Actions v={v} onLog={() => setLogging(true)} />
      <AiSummary v={v} />
      <OpenRequests v={v} />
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
    <div className="stack" style={{ gap: 6 }}>
      <Link to="/">Families</Link>
      <h1>{v.name}</h1>
      <span className="muted" style={{ fontSize: 18 }}>{v.kids.length > 1 ? `${v.kidNames} at ${v.centers}` : v.centers}</span>
      <div className="row" style={{ flexWrap: "wrap" }}>
        {phone ? (
          <>
            <span style={{ font: "600 26px var(--display)" }}>{phone}</span>
            <button className="btn ghost" onClick={() => navigator.clipboard.writeText(phone).then(() => toast("Phone number copied."))}>Copy</button>
          </>
        ) : <span className="muted">No phone number on file</span>}
        {v.family.email && <span className="muted">{v.family.email}</span>}
        <span className="spacer" />
        <span style={{ fontWeight: 600 }} className={st === "due" ? "red" : st === "tried" ? "amber" : st === "ok" ? "green" : "muted"}>
          {v.lastTalkedAt ? `Last talked ${ago(v.lastTalkedAt, now)}` : "Never talked to yet"}
        </span>
      </div>
    </div>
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
      <button className="btn primary" onClick={onLog}>Log a call</button>
      {v.status.state === "snoozed" ? (
        <><span className="muted">No reminders until {v.family.snoozeUntil}.</span><button className="btn ghost" onClick={() => snooze(null)}>Remove snooze</button></>
      ) : picking ? (
        <><label className="muted" htmlFor="snooze">No reminders until</label><input id="snooze" type="date" className="input" style={{ width: 170 }} value={until} onChange={(e) => setUntil(e.target.value)} />
          <button className="btn" onClick={() => snooze(until)}>Snooze</button><button className="btn ghost" onClick={() => setPicking(false)}>Cancel</button></>
      ) : <button className="btn" onClick={() => setPicking(true)}>Snooze</button>}
    </div>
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
    <section className="marker-block" aria-live="polite">
      <div className="row">
        <span className="muted small" style={{ fontWeight: 600 }}>Summary of past calls, written by AI</span>
        <span className="spacer" />
        <button className="btn ghost small" disabled={busy} onClick={() => void update()}>{busy ? "Writing…" : "Update"}</button>
      </div>
      {cached ? <p style={{ fontSize: 17, margin: 0 }}>{cached.text}</p> : <p className="muted" style={{ margin: 0 }}>{busy ? "Reading the notes…" : "No summary yet."}</p>}
      {questions.length > 0 && <p style={{ margin: 0, fontWeight: 600 }}>Worth asking: {questions.join(" ")}</p>}
      {failed && <p className="small red" style={{ margin: 0 }}>Couldn't write a summary: {failed}</p>}
    </section>
  );
}

function OpenRequests({ v }: { v: FamilyView }) {
  const { email } = useData();
  const toast = useToast();
  if (!v.openRequests.length) return null;
  return (
    <section className="stack">
      {v.openRequests.map((r) => (
        <div className="row" key={r.id} style={{ flexWrap: "wrap" }}>
          <span className="hl">Parent asked</span>
          <span style={{ flex: 1 }}>{r.text}. Open since {fmtDate(r.openedAt)}.</span>
          <button className="btn small" onClick={() => closeRequest(r.id, email).then(() => toast("Marked done.")).catch((err) => { void report("error", "request.close", err); toast("Couldn't update the request.", true); })}>Mark done</button>
        </div>
      ))}
    </section>
  );
}

function History({ v }: { v: FamilyView }) {
  const kidName = new Map(v.kids.map((k) => [k.id, k.first]));
  if (!v.calls.length) return <p className="muted">No calls logged yet.</p>;
  return (
    <section className="stack" style={{ gap: 0 }}>
      <h2 style={{ marginBottom: 10 }}>Past calls</h2>
      {v.calls.map((c) => {
        const notes = v.notes.filter((n) => n.callId === c.id && n.text.trim());
        return (
          <div key={c.id} className="row" style={{ alignItems: "flex-start", gap: 20, padding: "14px 0", borderTop: "1px solid var(--rule)" }}>
            <div style={{ width: 130, flexShrink: 0 }}>
              <div style={{ font: "600 17px var(--display)" }}>{fmtDate(c.at)}</div>
              <div className="muted small">{callTypeLabel[c.type]}, {c.authorEmail.split("@")[0]}</div>
            </div>
            <div className="stack" style={{ flex: 1 }}>
              {!isConversation(c.type) && !notes.length && <span className="muted">Nobody picked up.</span>}
              {notes.map((n) => (
                <div key={n.id}>
                  {v.kids.length > 1 && <b>{kidName.get(n.studentId)} </b>}
                  <span>{n.text}</span>
                  {n.ai?.sentiment === "concern" && <span className="small red" style={{ marginLeft: 8, fontWeight: 600 }}>Concern</span>}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

const TYPES: [CallType, string][] = [["talked", "We talked"], ["in_person", "In person"], ["no_answer", "No answer"], ["left_message", "Left message"]];

function LogCallPanel({ v, onClose }: { v: FamilyView; onClose: () => void }) {
  const [type, setType] = useState<CallType>("talked");
  const [when, setWhen] = useState<string | null>(null);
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
    if (await save(type, talked ? drafts : {}, at)) onClose();
  }
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="panel" role="dialog" aria-label={`Log a call with ${v.name}`}>
        <div className="row"><h2>Call with {v.kids.length > 1 ? `the ${v.name}` : v.name}</h2><span className="spacer" /><button className="btn ghost" onClick={onClose}>Close</button></div>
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
        <span className="spacer" />
        {talked && <span className="muted small">Saving restarts the 14-day clock for this family. AI tags each note after you save.</span>}
        <button className="btn primary big" disabled={saving} onClick={() => void submit()}>{saving ? "Saving…" : talked ? "Save call" : `Log ${type === "no_answer" ? "no answer" : "message"}`}</button>
      </div>
    </>
  );
}
