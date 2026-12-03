// Builds a tiny .xlsx in memory for tests (shared strings for text, numbers inline).
import { strToU8, zipSync } from "fflate";
import { colName } from "../src/importer.ts";

type Cell = string | number | null | undefined;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function makeXlsx(sheets: { name: string; rows: Cell[][] }[]): Uint8Array {
  const strings: string[] = [];
  const sIndex = (s: string) => {
    const i = strings.indexOf(s);
    return i >= 0 ? i : strings.push(s) - 1;
  };
  const files: Record<string, Uint8Array> = {};
  const sheetEntries: string[] = [];
  const rels: string[] = [];
  sheets.forEach((sheet, i) => {
    const rowsXml = sheet.rows
      .map((cells, r) => {
        const cs = cells
          .map((v, c) => {
            if (v == null || v === "") return "";
            const ref = `${colName(c + 1)}${r + 1}`;
            return typeof v === "number" ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="s"><v>${sIndex(v)}</v></c>`;
          })
          .join("");
        return `<row r="${r + 1}">${cs}</row>`;
      })
      .join("");
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(
      `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`,
    );
    sheetEntries.push(`<sheet name="${esc(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`);
    rels.push(`<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`);
  });
  files["xl/workbook.xml"] = strToU8(
    `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetEntries.join("")}</sheets></workbook>`,
  );
  files["xl/_rels/workbook.xml.rels"] = strToU8(
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`,
  );
  files["xl/sharedStrings.xml"] = strToU8(
    `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${strings.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join("")}</sst>`,
  );
  return zipSync(files);
}

/** A sheet shaped like the real centers' tabs, with made-up students. */
export function centerSheet(name: string, students: Cell[][]): { name: string; rows: Cell[][] } {
  // A..F roster, G..N levels, P/Q round 1, R/S round 2.
  const h1: Cell[] = ["Enroll Date:", "LastName", "FirstName", null, "Email", "Phone", "Math", 46419, "Math", "Math", "Reading", 46419, "Reading", "Reading", null, "Calls"];
  const h2: Cell[] = [null, null, null, null, null, null, "KIS", "ASHR1", "ASH2", "ASHR3 or above", "KIS", "ASHR1", "ASH2", "ASHR3 or above", null, 46327, null, 46357];
  const h3: Cell[] = [null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, "Date", "Comments", "Date", "Comments"];
  return { name, rows: [h1, h2, h3, ...students] };
}
