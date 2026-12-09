import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { DAY_MS, TAGS, isConversation, isTag } from "@parent-notes/shared";
import { digest, tagNote } from "../lib/ai.ts";
import { daysSince, useData } from "../lib/data.tsx";
import { addAiToNote, saveSummary } from "../lib/writes.ts";
import { report } from "../lib/report.ts";
import { Icon } from "../App.tsx";

const TAG_BATCH = 100; // the AI service allows 120 calls per person per hour

export function Insights() {
  const { views, notes, calls, summaries, center, now, settings, email } = useData();
  const [tagging, setTagging] = useState<{ done: number; total: number; failed: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const famIds = useMemo(() => new Set(views.map((v) => v.family.id)), [views]);
  const myCalls = calls.filter((c) => famIds.has(c.familyId) && isConversation(c.type));
  const myNotes = notes.filter((n) => famIds.has(n.familyId));

  // Families with a real conversation in the 14 days before each week's end, for the last 8 weeks.
  const weeks = useMemo(() => Array.from({ length: 8 }, (_, i) => {
    const end = now.getTime() - (7 - i) * 7 * DAY_MS;
    const from = end - settings.cadenceDays * DAY_MS;
    const fams = new Set(myCalls.filter((c) => { const t = Date.parse(c.at); return t > from && t <= end; }).map((c) => c.familyId));
    return { label: new Date(end).toLocaleDateString("en-US", { month: "short", day: "numeric" }), value: fams.size };
  }), [myCalls, now, settings.cadenceDays]);
  const current = weeks.at(-1)!.value;
  const max = Math.max(1, ...weeks.map((w) => w.value));

  const since = now.getTime() - 56 * DAY_MS;
  const topics = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of myNotes) if (Date.parse(n.at) > since) for (const t of n.ai?.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts].filter(([t]) => isTag(t)).sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [myNotes, since]);

  const month = now.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const scope = `${center === "all" ? "both centers" : center}, ${month}`;
  const digestId = `digest-${center}-${now.toISOString().slice(0, 7)}`;
  const cached = summaries.find((s) => s.id === digestId);
  const recentWithText = myNotes.filter((n) => n.text.trim() && isConversation(n.type) && Date.parse(n.at) > now.getTime() - 31 * DAY_MS);

  async function runDigest() {
    setBusy(true); setFailed(null);
    try {
      const res = await digest(scope, recentWithText.slice(0, 400).map((n) => ({ id: n.id, at: n.at, type: n.type, text: n.text })));
      await saveSummary(digestId, { text: res.overview, basedOn: recentWithText.map((n) => n.id).slice(0, 400), model: res.model, kind: "digest", scope, themes: res.themes });
    } catch (err) { setFailed((err as Error).message); } finally { setBusy(false); }
  }
  const themes = (Array.isArray(cached?.themes) ? cached!.themes : []) as { title: string; detail: string; noteIds: string[]; count: number }[];
  const noteFamily = new Map(notes.map((n) => [n.id, n.familyId]));

  const untagged = myNotes.filter((n) => n.text.trim() && !n.ai);
  const tagged = myNotes.filter((n) => n.ai).length;
  async function tagUntagged() {
    const todo = untagged.slice(0, TAG_BATCH);
    let done = 0, bad = 0;
    setTagging({ done, total: todo.length, failed: 0 });
    const queue = [...todo];
    await Promise.all(Array.from({ length: 3 }, async () => {
      for (let n = queue.shift(); n; n = queue.shift()) {
        try { await addAiToNote(n.id, await tagNote(n.text), email); } catch (err) { bad++; void report("warn", "note.tag_backfill", err, { noteId: n.id }); }
        done++; setTagging({ done, total: todo.length, failed: bad });
      }
    }));
  }
  const monthKey = now.toISOString().slice(0, 7);
  const notesThisMonth = myNotes.filter((n) => n.text.trim() && n.at.startsWith(monthKey)).length;
  const overdue = views.filter((v) => (v.status.state === "due" || v.status.state === "tried") && (daysSince(v.lastTalkedAt, now) ?? 0) >= 30).length;
  const reach = views.length ? Math.round((current / views.length) * 1000) / 10 : 0;
  const shortMonth = now.toLocaleDateString("en-US", { month: "short" });

  return (
    <div className="column">
      <section className="stack" style={{ gap: 16 }}>
        <div className="stack xs">
          <h1>Insights</h1>
          <p><span style={{ font: "700 16px var(--head)", color: "var(--primary)" }} className="mono">{current} of {views.length} families</span> heard from us in the last {settings.cadenceDays} days.</p>
        </div>
        <div className="grid3">
          <div className="card kpi"><span className="label-sm muted">{settings.cadenceDays}-day family reach</span><b>{reach}%</b></div>
          <div className="card kpi"><span className="label-sm muted">Notes logged in {shortMonth}</span><b>{notesThisMonth}</b></div>
          <div className="card kpi"><span className="label-sm muted">Overdue 30+ days</span><b className={overdue ? "red" : ""}>{overdue} {overdue === 1 ? "family" : "families"}</b></div>
        </div>
      </section>

      <section className="grid2">
        <article className="card pad stack" style={{ gap: 16 }}>
          <header className="row"><h2>Weekly outreach</h2><span className="spacer" /><span className="label-sm muted">Last 8 weeks</span></header>
          <div className="bars" role="img" aria-label={`Families talked to in the ${settings.cadenceDays} days before each week: ` + weeks.map((w) => `${w.label}: ${w.value}`).join(", ")}>
            {weeks.map((w, i) => {
              const last = i === weeks.length - 1;
              return (
                <div className="bar" key={w.label} title={`${w.label}: ${w.value} families`}>
                  {w.value > 0 && <span style={last ? { color: "var(--primary)" } : undefined}>{w.value}</span>}
                  <i className={w.value === 0 ? "zero" : last ? "now" : ""} style={{ height: `${Math.max(4, (w.value / max) * 128)}px` }} />
                  <span style={last ? { color: "var(--ink)" } : undefined}>{w.label}</span>
                </div>
              );
            })}
          </div>
        </article>

        <article className="card pad stack" style={{ gap: 16, justifyContent: "space-between" }}>
          <header className="stack xs">
            <h2>What calls were about, tagged by AI</h2>
            <p className="small muted">{topics.length ? "Topics from the last 8 weeks of notes." : "Topics appear automatically as notes are tagged."}</p>
          </header>
          <div className="row wrap" style={{ gap: 8, alignContent: "flex-start", flex: 1 }}>
            {topics.map(([t, n]) => <span className="chip" key={t}>{TAGS[t as keyof typeof TAGS]} <span className="mono">{n}</span></span>)}
          </div>
          <footer className="row" style={{ paddingTop: 8, borderTop: "1px solid var(--line)" }}>
            <span className="label-sm muted">
              {tagging ? `Tagging ${tagging.done} of ${tagging.total}${tagging.failed ? `, ${tagging.failed} failed` : ""}` : `Based on ${tagged} tagged ${tagged === 1 ? "note" : "notes"}`}
            </span>
            <span className="spacer" />
            {untagged.length > 0 && (!tagging || tagging.done === tagging.total) && (
              <button className="btn ghost small" onClick={() => void tagUntagged()}>Tag {untagged.length > TAG_BATCH ? `the next ${TAG_BATCH}` : untagged.length} untagged {untagged.length === 1 ? "note" : "notes"}</button>
            )}
          </footer>
        </article>
      </section>

      <section className="ai">
        <div className="row" style={{ alignItems: "flex-start", gap: 16, flexWrap: "wrap" }}>
          <Icon name="auto_awesome" />
          <div className="stack xs" style={{ flex: 1, minWidth: 220 }}>
            <h2>What parents said in {month}</h2>
            <p className="small">{cached ? `Summarized by AI from ${cached.basedOn.length} notes.` : recentWithText.length ? `Write a short AI summary of the ${recentWithText.length} parent notes from the past month.` : "No notes with text in the last month yet."}</p>
          </div>
          <button className="btn primary" disabled={busy || !recentWithText.length} onClick={() => void runDigest()}>{busy ? "Reading notes…" : cached ? "Update" : "Write the summary"}</button>
        </div>
        {cached && <p style={{ paddingLeft: 36 }}>{cached.text}</p>}
        {themes.map((t) => (
          <div className="row" key={t.title} style={{ alignItems: "baseline", paddingLeft: 36 }}>
            <span style={{ flex: 1 }}><b>{t.title}.</b> {t.detail}</span>
            {noteFamily.get(t.noteIds[0]) && <Link to={`/family/${noteFamily.get(t.noteIds[0])}`}>{t.count} {t.count === 1 ? "note" : "notes"}</Link>}
          </div>
        ))}
        {failed && <span className="small red" style={{ paddingLeft: 36 }}>Couldn't write the summary: {failed}</span>}
      </section>
    </div>
  );
}
