import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { DAY_MS, TAGS, isConversation, isTag } from "@parent-notes/shared";
import { digest } from "../lib/ai.ts";
import { useData } from "../lib/data.tsx";
import { saveSummary } from "../lib/writes.ts";

export function Insights() {
  const { views, notes, calls, summaries, center, now, settings } = useData();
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
  const tMax = Math.max(1, ...topics.map(([, n]) => n));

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

  return (
    <div className="column wide" style={{ gap: 24 }}>
      <h1>Insights</h1>
      <p style={{ font: "500 22px/1.3 var(--display)", margin: 0 }}>
        <span style={{ color: "var(--ink)", fontWeight: 700, fontSize: 30 }}>{current} of {views.length} families</span> heard from us in the last {settings.cadenceDays} days.
      </p>
      <div className="row" style={{ alignItems: "stretch", gap: 20, flexWrap: "wrap" }}>
        <section className="sheet stack" style={{ padding: 20, flex: 1, minWidth: 320 }}>
          <b>Families talked to in the past {settings.cadenceDays} days, by week</b>
          <div className="bars" role="img" aria-label={weeks.map((w) => `${w.label}: ${w.value}`).join(", ")}>
            {weeks.map((w, i) => (
              <div className="bar" key={w.label} title={`${w.label}: ${w.value} families`}>
                {i === weeks.length - 1 && <b style={{ color: "var(--graphite)" }}>{w.value}</b>}
                <i style={{ height: `${(w.value / max) * 140}px` }} />
                <span>{w.label}</span>
              </div>
            ))}
          </div>
        </section>
        <section className="sheet stack" style={{ padding: 20, width: 360 }}>
          <b>What calls were about, tagged by AI</b>
          {topics.length === 0 && <span className="muted">Topics appear once notes are tagged.</span>}
          {topics.map(([t, n]) => (
            <div className="row" key={t} style={{ gap: 10 }} title={`${n} notes`}>
              <span style={{ width: 150, fontSize: 14 }}>{TAGS[t as keyof typeof TAGS]}</span>
              <div className="hbar" style={{ width: `${(n / tMax) * 140}px` }} /><b className="small">{n}</b>
            </div>
          ))}
        </section>
      </div>
      <section className="marker-block">
        <div className="row">
          <span className="muted small" style={{ fontWeight: 600 }}>What parents said in {month}, summarized by AI from {cached ? cached.basedOn.length : recentWithText.length} notes</span>
          <span className="spacer" />
          <button className="btn ghost small" disabled={busy || !recentWithText.length} onClick={() => void runDigest()}>{busy ? "Reading notes…" : cached ? "Update" : "Write the summary"}</button>
        </div>
        {!recentWithText.length && <span className="muted">No notes with text in the last month yet.</span>}
        {cached && <p style={{ fontSize: 17, margin: 0 }}>{cached.text}</p>}
        {themes.map((t) => (
          <div className="row" key={t.title} style={{ alignItems: "baseline" }}>
            <span style={{ flex: 1, fontSize: 17 }}><b>{t.title}.</b> {t.detail}</span>
            {noteFamily.get(t.noteIds[0]) && <Link to={`/family/${noteFamily.get(t.noteIds[0])}`}>{t.count} {t.count === 1 ? "note" : "notes"}</Link>}
          </div>
        ))}
        {failed && <span className="small red">Couldn't write the summary: {failed}</span>}
      </section>
    </div>
  );
}
