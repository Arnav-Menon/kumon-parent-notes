// One-time import of the centers' Students.xlsx into app records.
// Deterministic IDs make a re-import update records instead of duplicating them.
import { readXlsx, excelSerialToDate, type Sheet, type Row } from "./xlsx.ts";
import { normalizeEmail, normalizePhone } from "./phone.ts";
import { summarizeCalls } from "./status.ts";
import { CENTERS, type Call, type CallType, type Center, type Family, type Note, type Student } from "./types.ts";

export interface ImportIssue {
  sheet: string;
  row: number;
  message: string;
}

export interface ImportResult {
  families: Family[];
  students: Student[];
  calls: Call[];
  notes: Note[];
  issues: ImportIssue[];
  stats: Record<Center, { students: number; families: number; calls: number; notes: number }>;
}

export interface ImportOptions {
  /** Recorded as the author of imported calls and notes. */
  importerEmail: string;
}

/** Imported notes only have a date; pin them to 12:00 Pacific so the day never shifts. */
const NOON_PACIFIC = "T20:00:00.000Z";

export function importStudentsWorkbook(bytes: Uint8Array, opts: ImportOptions): ImportResult {
  return importSheets(readXlsx(bytes), opts);
}

export function importSheets(sheets: Sheet[], opts: ImportOptions): ImportResult {
  const issues: ImportIssue[] = [];
  const families = new Map<string, Family>();
  const students: Student[] = [];
  const studentIds = new Set<string>();
  const calls = new Map<string, Call>();
  const notes: Note[] = [];

  const centerSheets = sheets.filter((s) => toCenter(s.name));
  if (!centerSheets.length) {
    throw new Error(`No sheet named ${CENTERS.join(" or ")} was found.`);
  }

  for (const sheet of centerSheets) {
    const center = toCenter(sheet.name)!;
    const layout = detectLayout(sheet);
    if (!layout) {
      issues.push({ sheet: sheet.name, row: 0, message: "Could not find the LastName / FirstName header row; sheet skipped." });
      continue;
    }

    for (const [rowNum, row] of [...sheet.rows].sort((a, b) => a[0] - b[0])) {
      if (rowNum <= layout.lastHeaderRow) continue;
      const first = clean(row[layout.first]);
      const last = clean(row[layout.last]);
      if (!first && !last) {
        if (Object.keys(row).length) issues.push({ sheet: sheet.name, row: rowNum, message: "Row has data but no student name; skipped." });
        continue;
      }

      let id = `s_${hash(`${center}|${last.toLowerCase()}|${first.toLowerCase()}`)}`;
      if (studentIds.has(id)) {
        issues.push({ sheet: sheet.name, row: rowNum, message: "Same name appears twice in this center; imported as a separate student." });
        id = `s_${hash(`${center}|${last.toLowerCase()}|${first.toLowerCase()}|row${rowNum}`)}`;
      }
      studentIds.add(id);

      const rawPhone = layout.phone ? clean(row[layout.phone]) : "";
      const phone = normalizePhone(rawPhone);
      if (rawPhone && !phone) issues.push({ sheet: sheet.name, row: rowNum, message: "Phone number not recognized; left blank." });
      const email = layout.email ? normalizeEmail(row[layout.email]) : null;

      const familyKey = phone ?? email ?? `student:${id}`;
      const familyId = `f_${hash(familyKey)}`;
      const fam = families.get(familyId) ?? {
        id: familyId, phone, email, centers: [], snoozeUntil: null, lastTalkedAt: null, lastAttemptAt: null,
      };
      if (!fam.email && email) fam.email = email;
      if (!fam.centers.includes(center)) fam.centers.push(center);
      families.set(familyId, fam);

      const enrollRaw = layout.enroll ? row[layout.enroll] : undefined;
      const enrollDate = enrollRaw && /^\d+(\.\d+)?$/.test(enrollRaw) ? excelSerialToDate(Number(enrollRaw)) : null;
      if (enrollRaw && !enrollDate) issues.push({ sheet: sheet.name, row: rowNum, message: "Enroll date not recognized." });

      const levels: Record<string, string> = {};
      for (const lv of layout.levels) {
        const v = clean(row[lv.col]);
        if (v) levels[lv.key] = v;
      }

      students.push({ id, familyId, center, first, last, enrollDate, format: "unknown", levels, status: "active" });

      for (const round of layout.rounds) {
        const cell = clean(row[round.dateCol]);
        const comment = clean(row[round.commentCol]);
        if (!cell && !comment) continue;
        const parsed = parseCallCell(cell, round.date);
        let date = parsed.date;
        if (!date) {
          date = round.date;
          issues.push({ sheet: sheet.name, row: rowNum, message: `Call date "${cell}" not recognized; used the round date ${round.date ?? "(none)"}.` });
        }
        if (!date) continue;
        const type = callType(parsed.kind, comment);
        const callId = `c_${hash(`${familyId}|${date}|${type}`)}`;
        const call = calls.get(callId) ?? {
          id: callId, familyId, studentIds: [], at: `${date}${NOON_PACIFIC}`, type, authorEmail: opts.importerEmail, source: "import" as const,
        };
        if (!call.studentIds.includes(id)) call.studentIds.push(id);
        calls.set(callId, call);
        notes.push({
          id: `n_${hash(`${id}|${callId}`)}`,
          callId, familyId, studentId: id, at: call.at, type, text: comment,
          authorEmail: opts.importerEmail, source: "import", ai: null,
        });
      }
    }
  }

  const callList = [...calls.values()];
  for (const fam of families.values()) {
    const s = summarizeCalls(callList.filter((c) => c.familyId === fam.id));
    fam.lastTalkedAt = s.lastTalkedAt;
    fam.lastAttemptAt = s.lastAttemptAt;
  }

  const stats = Object.fromEntries(CENTERS.map((c) => [c, { students: 0, families: 0, calls: 0, notes: 0 }])) as ImportResult["stats"];
  const famList = [...families.values()];
  const centerOfStudent = new Map(students.map((s) => [s.id, s.center]));
  for (const s of students) stats[s.center].students++;
  for (const f of famList) for (const c of f.centers) stats[c].families++;
  for (const c of callList) stats[centerOfStudent.get(c.studentIds[0])!].calls++;
  for (const n of notes) stats[centerOfStudent.get(n.studentId)!].notes++;

  return { families: famList, students, calls: callList, notes, issues, stats };
}

// ---------- layout detection ----------

interface Layout {
  lastHeaderRow: number;
  first: string;
  last: string;
  email?: string;
  phone?: string;
  enroll?: string;
  levels: { col: string; key: string }[];
  rounds: { dateCol: string; commentCol: string; date: string | null }[];
}

function detectLayout(sheet: Sheet): Layout | null {
  let headerRow = 0;
  let header: Row = {};
  for (let r = 1; r <= 10; r++) {
    const row = sheet.rows.get(r) ?? {};
    const vals = Object.values(row).map((v) => v.toLowerCase().replace(/\s/g, ""));
    if (vals.includes("lastname") && vals.includes("firstname")) {
      headerRow = r;
      header = row;
      break;
    }
  }
  if (!headerRow) return null;

  const find = (re: RegExp) => Object.entries(header).find(([, v]) => re.test(v.trim()))?.[0];
  const first = find(/^first\s*name/i)!;
  const last = find(/^last\s*name/i)!;
  const layout: Layout = {
    lastHeaderRow: headerRow,
    first, last,
    email: find(/^e-?mail/i),
    phone: find(/^phone/i),
    enroll: find(/^enroll/i),
    levels: [],
    rounds: [],
  };

  // Call rounds: a "Date" cell followed by a "Comments" cell, in one of the next few header rows.
  const roundCols = new Set<string>();
  for (let r = headerRow; r <= headerRow + 3; r++) {
    const row = sheet.rows.get(r) ?? {};
    for (const [col, v] of Object.entries(row)) {
      if (v.trim().toLowerCase() !== "date") continue;
      const next = colName(colIndex(col) + 1);
      if ((row[next] ?? "").trim().toLowerCase() !== "comments") continue;
      let date: string | null = null;
      for (let h = headerRow; h < r; h++) {
        const cell = sheet.rows.get(h)?.[col];
        if (cell && /^\d+(\.\d+)?$/.test(cell)) date = excelSerialToDate(Number(cell));
      }
      layout.rounds.push({ dateCol: col, commentCol: next, date });
      roundCols.add(col).add(next);
      layout.lastHeaderRow = Math.max(layout.lastHeaderRow, r);
    }
  }
  // "Calls" header over the first round (also a header cell, not data).
  const callsCol = find(/^calls$/i);
  if (callsCol) roundCols.add(callsCol);

  // Level columns: subject in the header row ("Math", "Reading"; a date cell keeps the previous
  // subject), label in the row below ("KIS", "ASHR1", ...).
  const labels = sheet.rows.get(headerRow + 1) ?? {};
  let subject = "";
  const cols = [...new Set([...Object.keys(header), ...Object.keys(labels)])].sort((a, b) => colIndex(a) - colIndex(b));
  for (const col of cols) {
    const h = (header[col] ?? "").trim();
    if (/^(math|reading)$/i.test(h)) subject = h[0].toUpperCase() + h.slice(1).toLowerCase();
    const label = (labels[col] ?? "").trim();
    if (subject && label && !roundCols.has(col) && !/^\d+(\.\d+)?$/.test(label)) {
      layout.levels.push({ col, key: `${subject} ${label}` });
    }
  }
  if (layout.levels.length) layout.lastHeaderRow = Math.max(layout.lastHeaderRow, headerRow + 1);
  return layout;
}

// ---------- cell parsing ----------

export type ContactKind = "phone" | "in_person" | "text" | "email" | null;

/** "12/01/26 - phone", "11/12 in person", "11/19 phone" -> date + kind. Missing year = the round's year. */
export function parseCallCell(cell: string, roundDate: string | null): { date: string | null; kind: ContactKind } {
  const m = cell.match(/(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{2,4}))?/);
  const lower = cell.toLowerCase();
  const kind: ContactKind = /in[\s-]*person/.test(lower) ? "in_person"
    : /\btext/.test(lower) ? "text"
    : /e-?mail/.test(lower) ? "email"
    : /phone|call/.test(lower) ? "phone"
    : null;
  if (!m) return { date: null, kind };
  const month = Number(m[1]);
  const day = Number(m[2]);
  let year = m[3] ? Number(m[3]) : roundDate ? Number(roundDate.slice(0, 4)) : NaN;
  if (year < 100) year += 2000;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (!Number.isFinite(year) || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return { date: null, kind };
  return { date: d.toISOString().slice(0, 10), kind };
}

const NO_ANSWER = /(didn['’]?t|did not|no)\s*(pick\s*up|answer)|not\s*(pick|answer)|no\s*response|unreachable/i;
const LEFT_MESSAGE = /voice\s*mail|\bvm\b|left\s*(a\s*)?(message|msg)/i;

export function callType(kind: ContactKind, comment: string): CallType {
  if (kind === "in_person") return "in_person";
  if (kind === "text") return "text";
  if (kind === "email") return "email";
  if (LEFT_MESSAGE.test(comment)) return "left_message";
  if (NO_ANSWER.test(comment)) return "no_answer";
  return "talked";
}

// ---------- helpers ----------

function toCenter(name: string): Center | null {
  return CENTERS.find((c) => c.toLowerCase() === name.trim().toLowerCase()) ?? null;
}

/** Trim and drop invisible direction marks and zero-width characters. */
function clean(v: string | undefined): string {
  return (v ?? "").replace(/[​-‏‪-‮⁦-⁩﻿]/g, "").trim();
}

export function colIndex(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function colName(n: number): string {
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** cyrb53: small, fast, stable 53-bit string hash -> base36. */
export function hash(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
