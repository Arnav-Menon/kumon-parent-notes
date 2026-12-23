import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { buildShortlist, formatPhone, type ShortlistItem, type ShortlistReason } from "@parent-notes/shared";
import { Icon } from "../App.tsx";
import { authorName, fmtDate, useData } from "../lib/data.tsx";
import { addReview } from "../lib/writes.ts";
import { report } from "../lib/report.ts";
import { useToast } from "../components/Toast.tsx";

/** The instructor's shortlist, limited to the selected center. */
export function useShortlist() {
  const { views, students, calls, notes, requests, reviews, now } = useData();
  return useMemo(() => {
    const visible = new Set(views.map((v) => v.family.id));
    return buildShortlist({ students, calls, notes, requests, reviews, now }).filter((i) => visible.has(i.familyId));
  }, [views, students, calls, notes, requests, reviews, now]);
}

export function Instructor() {
  const items = useShortlist();
  const { reviews, viewById } = useData();
  const recent = [...reviews].sort((a, b) => b.at.localeCompare(a.at)).filter((r) => viewById.has(r.familyId)).slice(0, 8);
  return (
    <div className="column">
      <section className="stack xs">
        <h1>For the instructor</h1>
        <p className="small muted">
          Families worth a call from you personally: ones staff flagged, notes the AI read as a concern, and parents waiting 2+ weeks on a request.
          Mark a family handled once you've dealt with it. It comes back only if something new comes up.
        </p>
      </section>

      {items.length === 0 ? (
        <section className="card pad row" style={{ gap: 12 }}><Icon name="task_alt" className="green" /><span>Nobody needs you right now.</span></section>
      ) : (
        <section className="stack" style={{ gap: 16 }}>
          {items.map((i) => <ShortlistCard key={i.familyId} item={i} />)}
        </section>
      )}

      {recent.length > 0 && (
        <section className="stack">
          <h2>Recently handled</h2>
          <div className="list">
            {recent.map((r) => (
              <div className="li" key={r.id} style={{ alignItems: "flex-start", gap: 24 }}>
                <div className="stack xs" style={{ width: 120, flexShrink: 0 }}>
                  <span className="mono" style={{ fontWeight: 600, fontSize: 14 }}>{fmtDate(r.at)}</span>
                  <span className="label-sm muted">{authorName(r.by)}</span>
                </div>
                <div className="stack xs" style={{ flex: 1 }}>
                  <Link to={`/family/${r.familyId}`} style={{ color: "var(--ink)" }}>{viewById.get(r.familyId)?.name}</Link>
                  {r.note && <span className="small muted">{r.note}</span>}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function ShortlistCard({ item }: { item: ShortlistItem }) {
  const { viewById, email, now } = useData();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const v = viewById.get(item.familyId);
  if (!v) return null;
  const kid = new Map(v.kids.map((k) => [k.id, k.first]));
  const phone = formatPhone(v.family.phone);
  const flagged = item.reasons.some((r) => r.kind === "flag");

  async function handled() {
    setSaving(true);
    try { await addReview(item.familyId, note, email); toast(`${v!.name} marked handled.`); }
    catch (err) { void report("error", "review.add", err); toast("Couldn't save that.", true); setSaving(false); }
  }
  const label = (r: ShortlistReason) => {
    const who = r.studentId && v.kids.length > 1 ? ` about ${kid.get(r.studentId) ?? "a child"}` : "";
    if (r.kind === "flag") return <><span className="badge red" style={{ fontSize: 12 }}>Staff asked you to call</span><span className="small muted">{authorName(r.by ?? "")}, {fmtDate(r.at)}</span></>;
    if (r.kind === "concern") return <><span className="badge amber" style={{ fontSize: 12 }}>Concern{who}</span><span className="small muted">{fmtDate(r.at)}, {authorName(r.by ?? "")}</span></>;
    return <><span className="badge plain" style={{ fontSize: 12 }}>Parent waiting {Math.floor((now.getTime() - Date.parse(r.at)) / 86_400_000)} days</span></>;
  };

  return (
    <article className="card fcard" style={{ borderColor: flagged ? "var(--error)" : undefined }}>
      <header className="row wrap" style={{ alignItems: "flex-start", gap: 8 }}>
        <div className="stack xs" style={{ flex: 1, minWidth: 0 }}>
          <h2><Link to={`/family/${v.family.id}`}>{v.name}</Link></h2>
          <p className="small muted">{v.kids.length > 1 ? `${v.kidNames}, ${v.centers}` : v.centers}{phone && <> · <span className="mono" style={{ fontSize: 13 }}>{phone}</span></>}</p>
        </div>
        <span className="label-sm muted">{item.reasons.length} {item.reasons.length === 1 ? "thing" : "things"} to look at</span>
      </header>
      <div className="stack" style={{ gap: 12 }}>
        {item.reasons.slice(0, 4).map((r, k) => (
          <div className="stack xs" key={k}>
            <div className="row wrap" style={{ gap: 8 }}>{label(r)}</div>
            <p>{r.kind === "request" ? `Parent asked: ${r.text}` : r.text}</p>
          </div>
        ))}
        {item.reasons.length > 4 && <span className="small muted">and {item.reasons.length - 4} more on the family page.</span>}
        {item.lastReviewed && <p className="label-sm muted">Last handled {fmtDate(item.lastReviewed.at)} by {authorName(item.lastReviewed.by)}{item.lastReviewed.note ? `: ${item.lastReviewed.note}` : "."}</p>}
      </div>
      {open ? (
        <div className="stack" style={{ gap: 8, paddingTop: 8, borderTop: "1px solid var(--line)" }}>
          <textarea className="input" autoFocus placeholder="What did you do? For example: Called mom, agreed to cut math to 5 pages a day." value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
          <div className="row">
            <button className="btn primary" disabled={saving} onClick={() => void handled()}>{saving ? "Saving…" : "Mark handled"}</button>
            <button className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <footer>
          <Link className="btn ghost" to={`/family/${v.family.id}`}><Icon name="call" />Open family</Link>
          <button className="btn tonal small" onClick={() => setOpen(true)}><Icon name="check" />Mark handled</button>
        </footer>
      )}
    </article>
  );
}
