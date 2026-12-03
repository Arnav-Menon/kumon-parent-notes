import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ago, daysSince, useData, type FamilyView } from "../lib/data.tsx";

export function Families() {
  const { views, now } = useData();
  const [q, setQ] = useState("");
  const [showNever, setShowNever] = useState(false);
  const [showAllDue, setShowAllDue] = useState(false);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return views;
    const digits = s.replace(/\D/g, "");
    return views.filter((v) =>
      v.name.toLowerCase().includes(s) || v.kidNames.toLowerCase().includes(s) ||
      (digits.length >= 3 && (v.family.phone ?? "").includes(digits)));
  }, [views, q]);

  const due = filtered.filter((v) => v.status.state === "due" || v.status.state === "tried")
    .sort((a, b) => (a.lastTalkedAt ?? "").localeCompare(b.lastTalkedAt ?? ""));
  const never = filtered.filter((v) => v.status.state === "never").sort((a, b) => (b.newestEnroll ?? "").localeCompare(a.newestEnroll ?? ""));
  const recent = filtered.filter((v) => v.status.state === "ok" || v.status.state === "snoozed").sort((a, b) => (b.lastTalkedAt ?? "").localeCompare(a.lastTalkedAt ?? ""));
  const longest = due[0] ? daysSince(due[0].lastTalkedAt, now) : null;

  if (!views.length) {
    return (
      <div className="column">
        <h1>Families</h1>
        <p style={{ fontSize: 18 }}>No families yet. Import the Students sheet to get started.</p>
        <div><Link className="btn primary" to="/settings">Import the sheet</Link></div>
      </div>
    );
  }

  return (
    <div className="column">
      <div className="stack" style={{ gap: 10 }}>
        <div className="row">
          <h1>Families</h1>
          <span className="spacer" />
          <input className="input" style={{ width: 300 }} placeholder="Find a family or phone number" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a family" />
        </div>
        <div className="row">
          <p className="muted" style={{ fontSize: 18, margin: 0 }}>
            {due.length ? `${due.length} ${due.length === 1 ? "family needs" : "families need"} a call. The longest wait is ${longest} days.` : "Everyone with past calls is up to date."}
          </p>
          <span className="spacer" />
          {(due.length > 0 || never.length > 0) && <Link className="btn primary" to="/calling">Start calling</Link>}
        </div>
      </div>

      {due.length > 0 && (
        <Group title="Needs a call" count={due.length} action={due.length > 6 && !showAllDue ? <button className="btn ghost" onClick={() => setShowAllDue(true)}>Show all {due.length}</button> : null}>
          {(showAllDue ? due : due.slice(0, 6)).map((v) => <Row key={v.family.id} v={v} />)}
        </Group>
      )}

      {never.length > 0 && (
        showNever ? (
          <Group title="Not contacted yet" count={never.length} subtitle="Newest enrollments first" action={<button className="btn ghost" onClick={() => setShowNever(false)}>Hide</button>}>
            {never.slice(0, 50).map((v) => <Row key={v.family.id} v={v} />)}
          </Group>
        ) : (
          <button className="sheet item" style={{ width: "100%", cursor: "pointer", textAlign: "left" }} onClick={() => setShowNever(true)}>
            <span className="name">Not contacted yet</span>
            <span className="muted" style={{ fontSize: 18 }}>{never.length}</span>
            <span className="spacer" />
            <span style={{ color: "var(--ink)", fontWeight: 600 }}>Show newest first</span>
          </button>
        )
      )}

      {recent.length > 0 && (
        <Group title="Talked to recently" count={recent.length}>
          {recent.slice(0, 20).map((v) => <Row key={v.family.id} v={v} />)}
        </Group>
      )}
      {filtered.length === 0 && <p className="muted">No family matches "{q}".</p>}
    </div>
  );

  function Row({ v }: { v: FamilyView }) {
    const days = daysSince(v.lastTalkedAt, now);
    const st = v.status.state;
    const sub = v.kids.length > 1 ? `${v.kidNames}, ${v.centers}` : v.centers;
    return (
      <Link to={`/family/${v.family.id}`} className="item">
        <div className="stack" style={{ gap: 4, flex: 1 }}>
          <span className="name">{v.name}</span>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <span className="muted" style={{ fontSize: 15 }}>{sub}</span>
            {v.openRequests[0] && <span className="hl">{v.openRequests[0].text}</span>}
          </div>
        </div>
        <div className="count">
          {st === "tried" ? (<><b className="amber" style={{ fontSize: 16 }}>Tried</b><span>{days} days</span></>)
            : st === "never" ? (<><b className="muted" style={{ fontSize: 16 }}>New</b><span>{v.newestEnroll ? `since ${v.newestEnroll.slice(0, 7)}` : ""}</span></>)
            : st === "snoozed" ? (<><b className="muted" style={{ fontSize: 16 }}>Snoozed</b><span>until {v.family.snoozeUntil}</span></>)
            : (<><b className={st === "due" ? "red" : "green"}>{days}</b><span>{st === "due" ? "days" : ago(v.lastTalkedAt, now)}</span></>)}
        </div>
      </Link>
    );
  }
}

function Group({ title, count, subtitle, action, children }: { title: string; count: number; subtitle?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="stack">
      <div className="row baseline">
        <h2>{title}</h2>
        <span className="muted" style={{ fontSize: 18 }}>{count}</span>
        {subtitle && <span className="muted small">{subtitle}</span>}
        <span className="spacer" />
        {action}
      </div>
      <div className="sheet">{children}</div>
    </section>
  );
}
