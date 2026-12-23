// Re-syncing the Students sheet: compare a fresh import with what's already saved and work out
// the smallest set of changes. Pure, so it can be tested and previewed before anything is written.
import type { ImportResult } from "./importer.ts";
import type { Call, Center, Family, Note, Student } from "./types.ts";

type StudentDetails = Pick<Student, "enrollDate" | "format" | "levels">;

export interface SyncPlan {
  /** Families that don't exist yet (new parents). */
  newFamilies: Family[];
  /** Students not seen before, already pointed at the right family id. */
  newStudents: Student[];
  /** Archived students who are on the sheet again. */
  returning: Student[];
  /** Saved students whose enroll date, format or levels changed on the sheet. */
  detailChanges: { id: string; name: string; changes: Partial<StudentDetails> }[];
  /** Saved families whose phone or email changed on the sheet. History stays with the family. */
  contactChanges: { id: string; name: string; phone: string | null; email: string | null }[];
  /** Active students no longer on the sheet (only for centers the sheet covers). Archived only if staff choose. */
  left: Student[];
  newCalls: Call[];
  newNotes: Note[];
  /** Things the sync couldn't sort out on its own. */
  issues: string[];
}

export interface SavedData {
  families: Family[];
  students: Student[];
  calls: Pick<Call, "id">[];
  notes: Pick<Note, "id">[];
}

const nameKey = (s: Pick<Student, "center" | "first" | "last">) => `${s.center}|${s.last.trim().toLowerCase()}|${s.first.trim().toLowerCase()}`;
const fullName = (s: Pick<Student, "first" | "last">) => `${s.first} ${s.last}`.trim();
const sameLevels = (a: Record<string, string>, b: Record<string, string>) => {
  const ka = Object.keys(a ?? {}), kb = Object.keys(b ?? {});
  return ka.length === kb.length && ka.every((k) => a[k] === b[k]);
};

export function planSync(sheet: ImportResult, saved: SavedData): SyncPlan {
  const plan: SyncPlan = { newFamilies: [], newStudents: [], returning: [], detailChanges: [], contactChanges: [], left: [], newCalls: [], newNotes: [], issues: [] };
  const savedFamilies = new Map(saved.families.map((f) => [f.id, f]));
  const savedById = new Map(saved.students.map((s) => [s.id, s]));
  // Students with a repeated name get a row number in their id, which shifts when rows move.
  // Matching on name + family as well keeps them from looking new.
  const savedByNameFamily = new Map(saved.students.map((s) => [`${nameKey(s)}|${s.familyId}`, s]));
  const savedByName = new Map<string, Student[]>();
  for (const s of saved.students) savedByName.set(nameKey(s), [...(savedByName.get(nameKey(s)) ?? []), s]);
  const sheetFamilies = new Map(sheet.families.map((f) => [f.id, f]));

  const match = (s: Student): Student | undefined => {
    const byId = savedById.get(s.id);
    if (byId) return byId;
    const byNameFamily = savedByNameFamily.get(`${nameKey(s)}|${s.familyId}`);
    if (byNameFamily) return byNameFamily;
    // Only a unique name match counts: two saved kids with this name could be different children.
    const byName = savedByName.get(nameKey(s)) ?? [];
    return byName.length === 1 ? byName[0] : undefined;
  };

  // 1. Students already saved whose row now has a different phone/email land in a different sheet family.
  //    If that sheet family is brand new and all of them come from one saved family, the parent's contact
  //    details changed: keep the saved family (and its call history) and update its phone/email.
  const matched = new Map<string, Student>(); // sheet student id -> saved student
  const movedFrom = new Map<string, Set<string>>(); // sheet family id -> saved family ids
  for (const s of sheet.students) {
    const m = match(s);
    if (!m) continue;
    matched.set(s.id, m);
    if (m.familyId !== s.familyId) movedFrom.set(s.familyId, (movedFrom.get(s.familyId) ?? new Set()).add(m.familyId));
  }
  const remap = new Map<string, string>(); // sheet family id -> saved family id
  for (const [sheetFamilyId, from] of movedFrom) {
    const kids = sheet.students.filter((s) => s.familyId === sheetFamilyId);
    const names = kids.map(fullName).join(", ");
    if (savedFamilies.has(sheetFamilyId)) {
      plan.issues.push(`${names}: the sheet now lists them under another saved family's phone/email. Left as is; check by hand.`);
    } else if (from.size > 1) {
      plan.issues.push(`${names}: saved in different families but now share one phone/email on the sheet. Left as is; check by hand.`);
    } else {
      const savedFamilyId = [...from][0];
      remap.set(sheetFamilyId, savedFamilyId);
      const f = sheetFamilies.get(sheetFamilyId);
      const old = savedFamilies.get(savedFamilyId);
      if (f && old && (f.phone !== old.phone || f.email !== old.email)) {
        plan.contactChanges.push({ id: savedFamilyId, name: names, phone: f.phone ?? old.phone, email: f.email ?? old.email });
      }
    }
  }
  const familyOf = (sheetFamilyId: string) => remap.get(sheetFamilyId) ?? sheetFamilyId;

  // 2. Students: new, returning, or changed details.
  const seen = new Set<string>(); // saved student ids that are still on the sheet
  const queuedFamilies = new Set<string>();
  for (const s of sheet.students) {
    const m = matched.get(s.id);
    if (m) {
      seen.add(m.id);
      if (m.status === "archived") plan.returning.push(m);
      const changes: Partial<StudentDetails> = {};
      if (s.enrollDate && s.enrollDate !== m.enrollDate) changes.enrollDate = s.enrollDate;
      if (s.format !== "unknown" && s.format !== m.format) changes.format = s.format;
      if (!sameLevels(s.levels, m.levels)) changes.levels = s.levels;
      if (Object.keys(changes).length) plan.detailChanges.push({ id: m.id, name: fullName(m), changes });
      continue;
    }
    const familyId = familyOf(s.familyId);
    plan.newStudents.push({ ...s, familyId });
    if (!savedFamilies.has(familyId) && !queuedFamilies.has(familyId)) {
      const f = sheetFamilies.get(s.familyId);
      if (f) { plan.newFamilies.push({ ...f, id: familyId }); queuedFamilies.add(familyId); }
    }
  }

  // 3. Students who dropped off the sheet. Only for centers the sheet actually has rows for,
  //    so a file missing one tab never looks like everyone at that center left.
  const covered = new Set<Center>(sheet.students.map((s) => s.center));
  plan.left = saved.students.filter((s) => s.status === "active" && covered.has(s.center) && !seen.has(s.id));

  // 4. Calls and notes typed into the sheet since the last import.
  const savedCalls = new Set(saved.calls.map((c) => c.id));
  const savedNotes = new Set(saved.notes.map((n) => n.id));
  const studentIdOf = new Map(sheet.students.map((s) => [s.id, matched.get(s.id)?.id ?? s.id]));
  plan.newCalls = sheet.calls.filter((c) => !savedCalls.has(c.id))
    .map((c) => ({ ...c, familyId: familyOf(c.familyId), studentIds: c.studentIds.map((id) => studentIdOf.get(id) ?? id) }));
  plan.newNotes = sheet.notes.filter((n) => !savedNotes.has(n.id))
    .map((n) => ({ ...n, familyId: familyOf(n.familyId), studentId: studentIdOf.get(n.studentId) ?? n.studentId }));

  return plan;
}

/** True when the plan would write nothing (ignoring the optional archive step). */
export const syncIsEmpty = (p: SyncPlan) =>
  !p.newFamilies.length && !p.newStudents.length && !p.returning.length && !p.detailChanges.length && !p.contactChanges.length && !p.newCalls.length && !p.newNotes.length;
