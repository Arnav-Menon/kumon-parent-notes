import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { formatPhone } from "@parent-notes/shared";
import { ago, authorName, daysSince, fmtDate, toneFor, useData, type FamilyView } from "../lib/data.tsx";
import { Icon } from "../App.tsx";
import { FlagBox, NoteBoxes, useCallDrafts, useSaveCall } from "../components/CallForm.tsx";
import { useToast } from "../components/Toast.tsx";

/** Guided calling: one family at a time, due families first, then never-contacted (newest enrollments). */
export function Calling() {
  const { views } = useData();
  const [queue] = useState(() => [
    ...views.filter((v) => v.status.state === "due" || v.status.state === "tried").sort((a, b) => (a.lastTalkedAt ?? "").localeCompare(b.lastTalkedAt ?? "")),
    ...views.filter((v) => v.status.state === "never").sort((a, b) => (b.newestEnroll ?? "").localeCompare(a.newestEnroll ?? "")),
  ].map((v) => v.family.id));
  const [i, setI] = useState(0);
  const [done, setDone] = useState(0);
  const [stopped, setStopped] = useState(false);
  const current = views.find((v) => v.family.id === queue[i]);
  // A family can drop out mid-session (archived, or other center selected): move past it.
  useEffect(() => { if (!current && i < queue.length) setI((n) => n + 1); }, [current, i, queue.length]);

  if (!queue.length) return <div className="column narrow"><h1>Calling</h1><p>Nobody needs a call right now.</p><div><Link className="btn" to="/">Back to families</Link></div></div>;
  if (stopped || i >= queue.length) {
    return (
      <div className="column narrow">
        <h1>{i >= queue.length ? "That's everyone." : "Nice work."}</h1>
        <p>You logged {done} {done === 1 ? "call" : "calls"} this session.</p>
        <div className="row"><Link className="btn primary" to="/">Back to families</Link>{i < queue.length && <button className="btn" onClick={() => setStopped(false)}>Keep calling</button>}</div>
      </div>
    );
  }
  const next = () => setI((n) => n + 1);
  if (!current) return null;
  return <CallStep key={current.family.id} v={current} pos={i + 1} total={queue.length} upcoming={queue.slice(i + 1, i + 4).map((id) => views.find((v) => v.family.id === id)?.name).filter(Boolean) as string[]}
        onSkip={next} onSaved={(stop) => { setDone((d) => d + 1); if (stop) setStopped(true); else next(); }} onStop={() => setStopped(true)} />;
}

function CallStep({ v, pos, total, upcoming, onSkip, onSaved, onStop }: { v: FamilyView; pos: number; total: number; upcoming: string[]; onSkip: () => void; onSaved: (stop: boolean) => void; onStop: () => void }) {
  const { now, summaries } = useData();
  const toast = useToast();
  const { drafts, update } = useCallDrafts(v);
  const { save, saving } = useSaveCall(v);
  const [flag, setFlag] = useState<string | null>(null);
  const phone = formatPhone(v.family.phone);
  const days = daysSince(v.lastTalkedAt, now);
  const lastCall = v.calls.find((c) => c.type !== "no_answer" && c.type !== "left_message");
  const lastNotes = lastCall ? v.notes.filter((n) => n.callId === lastCall.id && n.text.trim()) : [];
  const kidName = new Map(v.kids.map((k) => [k.id, k.first]));
  const questions = summaries.find((s) => s.id === v.family.id)?.themes;

  return (
    <div className="column narrow">
      <div className="row" style={{ gap: 16 }}>
        <span className="mono small muted">Call {pos} of {total}</span>
        <div className="progress" aria-hidden><div style={{ width: `${((pos - 1) / total) * 100}%` }} /></div>
        <button className="btn ghost" onClick={onStop}>Stop calling</button>
      </div>

      <article className="card stack" style={{ padding: 32, gap: 24 }}>
        <header className="stack" style={{ gap: 16 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <span className="badge plain">{v.centers}</span>
            <span className={`badge ${toneFor(v, now)}`}>{v.lastTalkedAt ? `Last talked ${ago(v.lastTalkedAt, now)}` : "Not contacted yet"}</span>
            {v.kids.length > 1 && <><span className="spacer" /><span className="label-sm muted">{v.kidNames}</span></>}
          </div>
          <h1 className="display">{v.name}</h1>
          <div className="phonebox">
            <span className="phone-lg">{phone || "No phone on file"}</span>
            {phone && <button className="btn small" onClick={() => navigator.clipboard.writeText(phone).then(() => toast("Phone number copied."))}><Icon name="content_copy" />Copy</button>}
          </div>
        </header>

        {(lastCall || v.openRequests.length > 0) && (
          <section className="ledger">
            {lastCall && (
              <div className="row label-sm muted"><span>Last time, {fmtDate(lastCall.at)}</span><span className="spacer" /><span>Logged by {authorName(lastCall.authorEmail)}</span></div>
            )}
            {lastNotes.map((n) => <p key={n.id}>{v.kids.length > 1 && <b>{kidName.get(n.studentId)}: </b>}{n.text}</p>)}
            {v.openRequests.map((r) => <span key={r.id}><span className="req"><Icon name="flag" />Still open: {r.text}</span></span>)}
            {Array.isArray(questions) && questions[0] && <p className="small"><span className="muted">AI suggests asking:</span> {String(questions[0])}</p>}
          </section>
        )}

        <div className="stack" style={{ gap: 12 }}>
          <span style={{ fontWeight: 600, fontSize: 14 }}>New call note</span>
          <NoteBoxes view={v} drafts={drafts} update={update} />
        </div>

        <FlagBox value={flag} onChange={setFlag} />

        <footer className="row wrap" style={{ gap: 8 }}>
          <button className="btn primary big" style={{ flex: 1 }} disabled={saving} onClick={async () => (await save("talked", drafts, undefined, flag)) && onSaved(false)}><Icon name="check_circle" />{saving ? "Saving…" : "They picked up"}</button>
          <button className="btn big" style={{ flex: 1 }} disabled={saving} onClick={async () => (await save("no_answer", {}, undefined, flag)) && onSaved(false)}>No answer</button>
          <button className="btn ghost big" onClick={onSkip}>Skip</button>
        </footer>
      </article>
      {upcoming.length > 0 && <p className="small muted"><span style={{ color: "var(--ink)", fontWeight: 600 }}>After this:</span> {upcoming.join(" · ")}</p>}
    </div>
  );
}
