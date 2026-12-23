import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CENTERS, formatPhone, recentConcern, type Center } from "@parent-notes/shared";
import { Icon } from "../App.tsx";
import { daysSince, fmtDate, toneFor, lastNote, useData, type FamilyView } from "../lib/data.tsx";
import { snoozeFamily } from "../lib/writes.ts";
import { report } from "../lib/report.ts";
import { useToast } from "../components/Toast.tsx";

type Tab = "due" | "never" | "recent" | "concern";
const PAGE = 6;

export function Families() {
  const { views, now, center, setCenter } = useData();
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<Tab>("due");
  const [showAll, setShowAll] = useState(false);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return views;
    const digits = s.replace(/\D/g, "");
    return views.filter((v) =>
      v.name.toLowerCase().includes(s) || v.kidNames.toLowerCase().includes(s) ||
      (digits.length >= 3 && (v.family.phone ?? "").includes(digits)));
  }, [views, q]);

  const groups: Record<Tab, FamilyView[]> = {
    due: filtered.filter((v) => v.status.state === "due" || v.status.state === "tried").sort((a, b) => (a.lastTalkedAt ?? "").localeCompare(b.lastTalkedAt ?? "")),
    never: filtered.filter((v) => v.status.state === "never").sort((a, b) => (b.newestEnroll ?? "").localeCompare(a.newestEnroll ?? "")),
    recent: filtered.filter((v) => v.status.state === "ok" || v.status.state === "snoozed").sort((a, b) => (b.lastTalkedAt ?? "").localeCompare(a.lastTalkedAt ?? "")),
    // Latest conversation about a child was tagged a concern by AI, whatever the call schedule says.
    concern: filtered.filter((v) => recentConcern(v.notes)).sort((a, b) => (b.notes[0]?.at ?? "").localeCompare(a.notes[0]?.at ?? "")),
  };
  const dueCount = groups.due.length;
  const longest = groups.due[0] ? daysSince(groups.due[0].lastTalkedAt, now) : null;
  const list = groups[tab];
  const shown = showAll ? list : list.slice(0, PAGE);
  const labels: Record<Tab, string> = { due: "Needs a call", never: "Not contacted yet", recent: "Talked to recently", concern: "Concerns" };

  if (!views.length) {
    return (
      <div className="column">
        <h1>Families</h1>
        <p>No families yet. Import the Students sheet to get started.</p>
        <div><Link className="btn primary" to="/settings">Import the sheet</Link></div>
      </div>
    );
  }

  return (
    <div className="column">
      <section className="pagehead">
        <div className="stack xs">
          <h1>Families</h1>
          <p className="small muted">
            {dueCount
              ? <>{dueCount} {dueCount === 1 ? "family needs" : "families need"} a call. Longest wait is <span className="mono red" style={{ fontWeight: 600 }}>{longest} days</span>.</>
              : "Everyone with past calls is up to date."}
          </p>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <label className="search" style={{ width: 256 }}>
            <span className="sr-only">Find a family or phone number</span>
            <Icon name="search" />
            <input type="search" className="input" placeholder="Find a family or phone number" value={q} onChange={(e) => { setQ(e.target.value); setShowAll(false); }} />
          </label>
          {(dueCount > 0 || groups.never.length > 0) && <Link className="btn primary" to="/calling"><Icon name="call" />Start calling</Link>}
        </div>
      </section>

      <section className="tabbar">
        <div className="tabs" role="tablist" aria-label="Family groups">
          {(Object.keys(labels) as Tab[]).map((t) => (
            <button key={t} role="tab" className="tab" aria-selected={tab === t} onClick={() => { setTab(t); setShowAll(false); }}>
              {labels[t]} <span className="mono">{groups[t].length}</span>
            </button>
          ))}
        </div>
        <div className="centers" role="group" aria-label="Center">
          <span className="label-sm muted">Center:</span>
          {(["all", ...CENTERS] as (Center | "all")[]).map((c) => (
            <button key={c} aria-pressed={center === c} onClick={() => setCenter(c)}>{c === "all" ? "All" : c}</button>
          ))}
        </div>
      </section>

      {list.length === 0 ? (
        <p className="muted">{q ? `No family matches "${q}".` : tab === "due" ? "Nobody needs a call right now." : "Nothing here yet."}</p>
      ) : (
        <section className="grid2" aria-label={labels[tab]}>
          {shown.map((v) => <FamilyCard key={v.family.id} v={v} />)}
        </section>
      )}

      {list.length > PAGE && (
        <div className="row">
          <span className="small muted">Showing {shown.length} of {list.length} families</span>
          <span className="spacer" />
          <button className="btn ghost" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${list.length}`}</button>
        </div>
      )}
    </div>
  );
}

function FamilyCard({ v }: { v: FamilyView }) {
  const { now, settings } = useData();
  const toast = useToast();
  const navigate = useNavigate();
  const days = daysSince(v.lastTalkedAt, now);
  const st = v.status.state;
  const note = lastNote(v);
  const phone = formatPhone(v.family.phone);
  const badge = st === "never" ? <span className="badge plain">New</span>
    : st === "snoozed" ? <span className="badge plain">Snoozed</span>
    : <span className={`badge ${toneFor(v, now)}`}>{days}d</span>;
  const snooze = () => snoozeFamily(v.family.id, new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10))
    .then(() => toast(`Snoozed ${v.name} for a week.`))
    .catch((err) => { void report("error", "family.snooze", err); toast("Couldn't snooze.", true); });
  return (
    <article className="card fcard">
      <header className="row" style={{ alignItems: "flex-start", gap: 8 }}>
        <div className="stack xs" style={{ flex: 1, minWidth: 0 }}>
          <h2><Link to={`/family/${v.family.id}`}>{v.name}</Link></h2>
          <p className="small muted">
            {v.kids.length > 1 ? `${v.kidNames}, ${v.centers}` : v.centers}
            {phone && <> · <span className="mono" style={{ fontSize: 13 }}>{phone}</span></>}
            {v.cadence.id !== settings.defaultCadenceId && <> · {v.cadence.name.toLowerCase()}</>}
          </p>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {recentConcern(v.notes) && <span className="badge red" style={{ fontFamily: "var(--body)", fontSize: 12 }}>Concern</span>}
          {badge}
        </div>
      </header>
      <div className="stack xs">
        {note ? (
          <p className="small muted"><span style={{ color: "var(--ink)", fontWeight: 500, fontSize: 12 }}>{fmtDate(note.at)}:</span> {note.text.length > 140 ? `${note.text.slice(0, 140)}…` : note.text}</p>
        ) : (
          <p className="small muted">{st === "tried" ? "Tried, no answer yet." : "No notes yet."}</p>
        )}
        {v.openRequests[0] && <span><span className="req"><Icon name="flag" className="small" />{v.openRequests[0].text}</span></span>}
      </div>
      <footer>
        <button className="btn ghost" onClick={() => navigate(`/family/${v.family.id}?log=1`)}><Icon name="call" />Call now</button>
        {st !== "snoozed" && st !== "ok" && <button className="btn quiet" onClick={snooze}>Snooze 1w</button>}
      </footer>
    </article>
  );
}
