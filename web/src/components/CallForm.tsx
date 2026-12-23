import { useState } from "react";
import type { CallType } from "@parent-notes/shared";
import { tagNote, type TagResult } from "../lib/ai.ts";
import { useData, type FamilyView } from "../lib/data.tsx";
import { report } from "../lib/report.ts";
import { addAiToNote, saveCall } from "../lib/writes.ts";
import { useToast } from "./Toast.tsx";

interface Draft {
  text: string;
  ai: TagResult | null;
  /** The text the AI result belongs to; a later edit makes it stale. */
  aiFor: string;
  checking: boolean;
  accepted: string[];
  ignored: string[];
}
const blank = (): Draft => ({ text: "", ai: null, aiFor: "", checking: false, accepted: [], ignored: [] });
export const ALL_GOOD = "All good. Parent is happy with the amount and difficulty of work.";

export function useCallDrafts(view: FamilyView) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(view.kids.map((k) => [k.id, blank()])));
  const update = (id: string, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [id]: { ...(d[id] ?? blank()), ...patch } }));
  return { drafts, update, reset: () => setDrafts(Object.fromEntries(view.kids.map((k) => [k.id, blank()]))) };
}

/** One note box per child, with AI request detection when the box loses focus. */
export function NoteBoxes({ view, drafts, update, big = false }: { view: FamilyView; drafts: Record<string, Draft>; update: (id: string, p: Partial<Draft>) => void; big?: boolean }) {
  const openTexts = view.openRequests.map((r) => r.text.toLowerCase());
  async function check(id: string) {
    const d = drafts[id];
    const text = d?.text.trim() ?? "";
    if (text.length < 15 || d.aiFor === text || text === ALL_GOOD) return;
    update(id, { checking: true });
    try {
      const ai = await tagNote(text);
      update(id, { ai, aiFor: text, checking: false });
    } catch {
      update(id, { checking: false }); // the note still saves; tagging retries after save
    }
  }
  return (
    <>
      {view.kids.map((k) => {
        const d = drafts[k.id] ?? blank();
        const fresh = d.ai && d.aiFor === d.text.trim();
        const suggestions = fresh ? d.ai!.requests.filter((r) => !d.ignored.includes(r)) : [];
        return (
          <div className="stack" key={k.id}>
            <div className="row">
              <label htmlFor={`note-${k.id}`} style={{ font: big ? "600 20px var(--head)" : "600 14px var(--body)" }}>{k.first}</label>
              <span className="spacer" />
              {/* Shown in this row, not under the box, so nothing below moves while a click is in progress. */}
              {d.checking && <span className="label-sm muted">Checking for requests…</span>}
              <button type="button" className="btn ghost small" onClick={() => update(k.id, { text: ALL_GOOD })}>Fill in "all good"</button>
            </div>
            <textarea
              id={`note-${k.id}`}
              className="input"
              placeholder={`What did the parent share about ${k.first}?`}
              value={d.text}
              onChange={(e) => update(k.id, { text: e.target.value })}
              onBlur={() => void check(k.id)}
            />
            {suggestions.map((r) => {
              const already = openTexts.some((t) => t.includes(r.toLowerCase().slice(0, 20)));
              const accepted = d.accepted.includes(r);
              return (
                <div key={r} className="ai" style={{ padding: 12, gap: 8 }}>
                  <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
                    <span className="small">Sounds like a request:</span><b className="small">{r}</b>
                  </div>
                  {already ? <span className="label-sm">Already an open request for this family.</span> : accepted ? (
                    <div className="row"><span className="small">Will be added as an open request.</span><button type="button" className="btn ghost small" onClick={() => update(k.id, { accepted: d.accepted.filter((x) => x !== r) })}>Undo</button></div>
                  ) : (
                    <div className="row">
                      <button type="button" className="btn small primary" onClick={() => update(k.id, { accepted: [...d.accepted, r] })}>Add as open request</button>
                      <button type="button" className="btn ghost small" onClick={() => update(k.id, { ignored: [...d.ignored, r] })}>Ignore</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

/** "The instructor should call this family": null = not flagged, a string = flagged with this reason. */
export function FlagBox({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  return (
    <div className="stack" style={{ gap: 8, padding: 12, borderRadius: 6, background: value !== null ? "var(--error-container)" : "var(--container-low)" }}>
      <label className="row small" style={{ gap: 8, fontWeight: 600 }}>
        <input type="checkbox" checked={value !== null} onChange={(e) => onChange(e.target.checked ? "" : null)} />
        The instructor should call this family
      </label>
      {value !== null && (
        <input className="input" autoFocus placeholder="Why? For example: Mom wants to talk about cutting back to 3 days" value={value} maxLength={500} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

/** Saves the call. Notes whose AI tags are missing or stale are tagged in the background afterwards. */
export function useSaveCall(view: FamilyView) {
  const { email } = useData();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  async function save(type: CallType, drafts: Record<string, Draft>, at = new Date().toISOString(), flag: string | null = null) {
    setSaving(true);
    try {
      const notes = view.kids.map((k) => {
        const d = drafts[k.id] ?? blank();
        const text = d.text.trim();
        return { studentId: k.id, text, ai: d.ai && d.aiFor === text ? d.ai : null };
      });
      const requests = view.kids.flatMap((k) => (drafts[k.id]?.accepted ?? []).map((text) => ({ studentId: k.id, text })));
      const { noteIds } = await saveCall({
        familyId: view.family.id, studentIds: view.kids.map((k) => k.id), type, at, notes, requests,
        existingCalls: view.calls, email, flag: flag === null ? null : flag.trim() || "Asked for a call from the instructor.",
      });
      toast(type === "no_answer" ? `Logged no answer for ${view.name}.` : `Saved the call with ${view.name}.`);
      for (const n of notes) {
        const id = noteIds[n.studentId];
        if (id && !n.ai && n.text.length >= 3) {
          tagNote(n.text).then((ai) => addAiToNote(id, ai, email)).catch((err) => report("warn", "note.tag", err, { noteId: id }));
        }
      }
      return true;
    } catch (err) {
      void report("error", "call.save", err, { familyId: view.family.id, type });
      toast("Couldn't save the call. Check your connection and try again.", true);
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { save, saving };
}
