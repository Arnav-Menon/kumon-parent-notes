import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { formatPhone } from "@parent-notes/shared";
import { ago, fmtDate, useData, type FamilyView } from "../lib/data.tsx";
import { NoteBoxes, useCallDrafts, useSaveCall } from "../components/CallForm.tsx";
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

  if (!queue.length) return <div className="column"><h1>Calling</h1><p style={{ fontSize: 18 }}>Nobody needs a call right now.</p><div><Link className="btn" to="/">Back to families</Link></div></div>;
  if (stopped || i >= queue.length) {
    return (
      <div className="column" style={{ maxWidth: 680 }}>
        <h1>{i >= queue.length ? "That's everyone." : "Nice work."}</h1>
        <p style={{ fontSize: 18 }}>You logged {done} {done === 1 ? "call" : "calls"} this session.</p>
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
  const [step, setStep] = useState<"card" | "notes">("card");
  const { drafts, update } = useCallDrafts(v);
  const { save, saving } = useSaveCall(v);
  const phone = formatPhone(v.family.phone);
  const lastCall = v.calls.find((c) => c.type !== "no_answer" && c.type !== "left_message");
  const lastNotes = lastCall ? v.notes.filter((n) => n.callId === lastCall.id && n.text.trim()) : [];
  const kidName = new Map(v.kids.map((k) => [k.id, k.first]));
  const questions = summaries.find((s) => s.id === v.family.id)?.themes;

  const header = (
    <div className="row" style={{ gap: 16 }}>
      <span className="muted" style={{ fontWeight: 600 }}>Call {pos} of {total}</span>
      <div className="progress" aria-hidden><div style={{ width: `${((pos - 1) / total) * 100}%` }} /></div>
      <button className="btn ghost" onClick={onStop}>Stop calling</button>
    </div>
  );

  if (step === "notes") {
    return (
      <div className="column" style={{ maxWidth: 680, gap: 18 }}>
        {header}
        <div className="stack" style={{ gap: 4 }}>
          <h1 style={{ fontSize: 36 }}>How {v.kids.length > 1 ? "are" : "is"} {v.kidNames} doing?</h1>
          <span className="muted" style={{ fontSize: 17 }}>A sentence or two each is plenty. You can fix typos later.</span>
        </div>
        <NoteBoxes view={v} drafts={drafts} update={update} big />
        <div className="row">
          <button className="btn ghost" onClick={() => setStep("card")}>Back</button>
          <span className="spacer" />
          <button className="btn" disabled={saving} onClick={async () => (await save("talked", drafts)) && onSaved(true)}>Save and stop</button>
          <button className="btn primary big" disabled={saving} onClick={async () => (await save("talked", drafts)) && onSaved(false)}>{saving ? "Saving…" : "Save, next family"}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="column" style={{ maxWidth: 680, gap: 10 }}>
      {header}
      <div style={{ height: 14 }} />
      <h1 className="calling-name">{v.name}</h1>
      <span className="muted" style={{ fontSize: 18 }}>
        {v.kids.length > 1 ? `${v.kidNames} at ${v.centers}.` : `${v.centers}.`} {v.lastTalkedAt ? `Last talked ${ago(v.lastTalkedAt, now)}.` : "Not contacted yet."}
      </span>
      <div className="row" style={{ padding: "14px 0 18px", flexWrap: "wrap" }}>
        <span className="calling-phone">{phone || "No phone on file"}</span>
        {phone && <button className="btn small" onClick={() => navigator.clipboard.writeText(phone).then(() => toast("Phone number copied."))}>Copy</button>}
      </div>
      {(lastCall || v.openRequests.length > 0) && (
        <div className="sheet stack" style={{ padding: "16px 20px", gap: 8 }}>
          {lastCall && <span className="muted small" style={{ fontWeight: 600 }}>Last time, {fmtDate(lastCall.at)}</span>}
          {lastNotes.map((n) => <span key={n.id} style={{ fontSize: 17 }}>{v.kids.length > 1 && <b>{kidName.get(n.studentId)} </b>}{n.text}</span>)}
          {v.openRequests.map((r) => <div className="row" key={r.id}><span className="hl">Still open</span><span>{r.text}</span></div>)}
          {Array.isArray(questions) && questions[0] && <div className="row"><span className="muted" style={{ fontWeight: 600 }}>AI suggests asking:</span><span>{String(questions[0])}</span></div>}
        </div>
      )}
      <div style={{ height: 14 }} />
      <div className="row">
        <button className="btn primary big" style={{ flex: 1 }} onClick={() => setStep("notes")}>They picked up</button>
        <button className="btn big" style={{ flex: 1 }} disabled={saving} onClick={async () => (await save("no_answer", {})) && onSaved(false)}>No answer</button>
        <button className="btn ghost big" onClick={onSkip}>Skip</button>
      </div>
      {upcoming.length > 0 && <span className="muted">After this: {upcoming.join(", ")}</span>}
    </div>
  );
}
