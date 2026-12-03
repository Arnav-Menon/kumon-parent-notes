import { Link } from "react-router-dom";
import type { AppNotification } from "@parent-notes/shared";
import { useNotifications } from "../App.tsx";
import { useData } from "../lib/data.tsx";
import { snoozeFamily } from "../lib/writes.ts";
import { report } from "../lib/report.ts";
import { useToast } from "../components/Toast.tsx";

export function Reminders() {
  const items = useNotifications();
  const { viewById, requests, students } = useData();
  const toast = useToast();
  const studentName = new Map(students.map((s) => [s.id, `${s.first} ${s.last}`.trim()]));
  const reqText = new Map(requests.map((r) => [`request:${r.id}`, r.text]));
  const never = items.filter((n) => n.kind === "never").length;

  const groups: [string, AppNotification[]][] = [
    ["Time for a call", items.filter((n) => n.kind === "due")],
    ["Parents waiting on something", items.filter((n) => n.kind === "request")],
    ["Worth a different approach", items.filter((n) => n.kind === "no_answer_streak" || n.kind === "concern_streak")],
  ];
  function why(n: AppNotification) {
    const v = viewById.get(n.familyId);
    switch (n.kind) {
      case "due": return `Last talked ${v?.status.daysSinceTalked ?? "?"} days ago${n.count ? `. Tried ${n.count} ${n.count === 1 ? "time" : "times"} since.` : "."}`;
      case "request": return `${reqText.get(n.id) ?? "A request"}, open ${n.count} days`;
      case "no_answer_streak": return `No answer ${n.count} times in a row. Try a text, or catch them at pickup.`;
      case "concern_streak": return `The last ${n.count} calls about ${studentName.get(n.studentId ?? "") ?? "this child"} were concerns.`;
      default: return "";
    }
  }
  const snooze = (familyId: string) => snoozeFamily(familyId, new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10))
    .then(() => toast("Snoozed for a week."))
    .catch((err) => { void report("error", "reminder.snooze", err); toast("Couldn't snooze.", true); });

  return (
    <div className="column" style={{ gap: 24 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h1>Reminders</h1>
        <span className="muted" style={{ fontSize: 17 }}>Made from your notes and kept here. Nothing is emailed or texted to anyone.</span>
      </div>
      {groups.every(([, list]) => !list.length) && <p style={{ fontSize: 18 }}>Nothing needs attention right now.</p>}
      {groups.map(([title, list]) => list.length > 0 && (
        <section className="stack" key={title}>
          <h2>{title}</h2>
          <div className="sheet">
            {list.map((n) => {
              const v = viewById.get(n.familyId);
              return (
                <div className="item" key={n.id} style={{ padding: "13px 20px" }}>
                  <div className="stack" style={{ gap: 2, flex: 1 }}>
                    <b>{v?.name ?? "Unknown family"}</b>
                    <div className="row" style={{ gap: 8 }}>{n.kind === "request" && <span className="hl">Parent asked</span>}<span className="muted" style={{ fontSize: 15 }}>{why(n)}</span></div>
                  </div>
                  <Link to={`/family/${n.familyId}`}>Open</Link>
                  <button className="btn ghost small" style={{ color: "var(--pencil)" }} onClick={() => snooze(n.familyId)}>Snooze a week</button>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {never > 0 && <p className="muted">{never} families haven't been contacted yet. <Link to="/calling">Start calling</Link></p>}
    </div>
  );
}
