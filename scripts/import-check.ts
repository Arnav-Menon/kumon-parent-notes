// Dry-run the importer on a local workbook and print counts only (no names, phones or notes).
// Usage: npm run import:check -- ~/Downloads/Students.xlsx
import { readFileSync } from "node:fs";
import { importStudentsWorkbook } from "../shared/src/importer.ts";

const path = process.argv[2];
if (!path) {
  console.error("Usage: npm run import:check -- <path to Students.xlsx>");
  process.exit(1);
}
const res = importStudentsWorkbook(new Uint8Array(readFileSync(path)), { importerEmail: "dry-run@local" });

console.log("Per center:", res.stats);
console.log("Totals:", {
  students: res.students.length,
  families: res.families.length,
  multiChildFamilies: res.families.filter((f) => res.students.filter((s) => s.familyId === f.id).length > 1).length,
  familiesWithoutPhone: res.families.filter((f) => !f.phone).length,
  crossCenterFamilies: res.families.filter((f) => f.centers.length > 1).length,
  calls: res.calls.length,
  notes: res.notes.length,
  withLevels: res.students.filter((s) => Object.keys(s.levels).length).length,
});
const byType: Record<string, number> = {};
for (const c of res.calls) byType[c.type] = (byType[c.type] ?? 0) + 1;
console.log("Calls by type:", byType);
const byDate: Record<string, number> = {};
for (const c of res.calls) byDate[c.at.slice(0, 10)] = (byDate[c.at.slice(0, 10)] ?? 0) + 1;
console.log("Calls by date:", byDate);
const issues: Record<string, number> = {};
for (const i of res.issues) {
  const key = `${i.sheet}: ${i.message.replace(/"[^"]*"/g, '"…"')}`;
  issues[key] = (issues[key] ?? 0) + 1;
}
console.log("Issues:", issues);
