import { Link } from "react-router-dom";
import type { AppNotification } from "@parent-notes/shared";
import { Icon, useNotifications, useSheetSyncDue } from "../App.tsx";
import { lastNote, toneFor, useData } from "../lib/data.tsx";
import { snoozeFamily } from "../lib/writes.ts";
import { report } from "../lib/report.ts";
import { useToast } from "../components/Toast.tsx";

type Group = { title: string; tone: "red" | "amber" | "plain"; items: AppNotification[] };

export function Reminders() {
  const items = useNotifications();
  const { viewById, requests, students, now, settings } = useData();
  const toast = useToast();
  const studentName = new Map(students.map((s) => [s.id, `${s.first} ${s.last}`.trim()]));
  const reqText = new Map(requests.map((r) => [`request:${r.id}`, r.text]));
  const never = items.filter((n) => n.kind === "never").length;
  const days = (n: AppNotification) => viewById.get(n.familyId)?.status.daysSinceTalked ?? 0;
  const due = items.filter((n) => n.kind === "due");
  const syncDays = useSheetSyncDue();
  const red = (n: AppNotification) => { const v = viewById.get(n.familyId); return !!v && toneFor(v, now) === "red"; };

  const groups: Group[] = [
    { title: "Overdue by 2+ weeks", tone: "red", items: due.filter((n) => red(n)) },
    { title: "Time for a call", tone: "amber", items: due.filter((n) => !red(n)) },
    { title: "Parents waiting on something", tone: "amber", items: items.filter((n) => n.kind === "request") },
    { title: "Worth a different approach", tone: "plain", items: items.filter((n) => n.kind === "no_answer_streak" || n.kind === "concern_streak") },
  ];

  function why(n: AppNotification) {
    const v = viewById.get(n.familyId);
    switch (n.kind) {
      case "due": {
        const note = v && lastNote(v);
        const tried = n.count ? ` Tried ${n.count} ${n.count === 1 ? "time" : "times"} since.` : "";
        return note ? `Last note: ${note.text.length > 110 ? `${note.text.slice(0, 110)}…` : note.text}${tried}` : `No notes yet.${tried}`;
      }
      case "request": return `Parent asked: ${reqText.get(n.id) ?? "a request"}`;
      case "no_answer_streak": return `No answer ${n.count} times in a row. Try a text, or catch them at pickup.`;
      case "concern_streak": return `The last ${n.count} calls about ${studentName.get(n.studentId ?? "") ?? "this child"} were concerns.`;
      default: return "";
    }
  }
  function when(n: AppNotification) {
    if (n.kind === "due") {
      const v = viewById.get(n.familyId);
      // Name the group when it isn't the default, so "10 days ago" makes sense for a weekly family.
      return v && v.cadence.id !== settings.defaultCadenceId ? `${days(n)} days ago, ${v.cadence.name.toLowerCase()}` : `${days(n)} days ago`;
    }
    if (n.kind === "request") return `open ${n.count} days`;
    return null;
  }
  const snooze = (familyId: string) => snoozeFamily(familyId, new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10))
    .then(() => toast("Snoozed for a week."))
    .catch((err) => { void report("error", "reminder.snooze", err); toast("Couldn't snooze.", true); });

  return (
    <div className="column">
      <section className="pagehead">
        <div className="stack xs">
          <h1>Reminders</h1>
          <p className="small muted">Made from your notes and kept here. Nothing is emailed or texted to anyone.</p>
        </div>
        {(due.length > 0 || never > 0) && <Link className="btn primary" to="/calling"><Icon name="call" />Call due list</Link>}
      </section>

      {syncDays != null && (
        <section className="card pad-md row wrap" style={{ gap: 12, background: "var(--accent-container)", color: "var(--on-accent-container)" }}>
          <Icon name="sync" />
          <span style={{ flex: 1, minWidth: 220 }}>
            <b>Time to sync the Students sheet.</b>{" "}
            {Number.isFinite(syncDays) ? `It was last synced ${syncDays} days ago.` : "It hasn't been synced since the first import."} New families only show up here after a sync.
          </span>
          <Link className="btn primary small" to="/settings">Sync the sheet</Link>
        </section>
      )}

      {syncDays == null && groups.every((g) => !g.items.length) && <p>Nothing needs attention right now.</p>}

      {groups.map((g) => g.items.length > 0 && (
        <section className="stack" key={g.title}>
          <div className="row">
            <h2>{g.title}</h2><span className="spacer" />
            <span className={`badge ${g.tone}`} style={{ fontSize: 12 }}>{g.items.length} {g.items.length === 1 ? "family" : "families"}</span>
          </div>
          <div className="list">
            {g.items.map((n) => {
              const v = viewById.get(n.familyId);
              const w = when(n);
              return (
                <div className="li" key={n.id}>
                  <div className="stack xs" style={{ flex: 1, minWidth: 0 }}>
                    <div className="row wrap" style={{ gap: 8 }}>
                      <h2>{v?.name ?? "Unknown family"}</h2>
                      {w && <span className="mono label-sm muted">{w}</span>}
                    </div>
                    <p className="small muted">{why(n)}</p>
                  </div>
                  <Link className="btn tonal small" to={`/family/${n.familyId}`}>Open</Link>
                  <button className="btn quiet" onClick={() => snooze(n.familyId)}>Snooze a week</button>
                </div>
              );
            })}
          </div>
        </section>
      ))}

      {never > 0 && <p className="small muted">{never} families haven't been contacted yet. <Link to="/calling">Start calling</Link></p>}
    </div>
  );
}
