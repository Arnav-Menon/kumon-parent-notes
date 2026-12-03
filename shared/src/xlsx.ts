// Minimal .xlsx reader (values only) that runs in both the browser and Node.
import { unzipSync, strFromU8 } from "fflate";
import { XMLParser } from "fast-xml-parser";

export type Row = Record<string, string>; // column letter -> cell text
export interface Sheet {
  name: string;
  /** 1-based row number -> cells. Empty cells are absent. */
  rows: Map<number, Row>;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  parseTagValue: false,
  trimValues: false,
  isArray: (name) => ["sheet", "si", "r", "row", "c", "Relationship"].includes(name),
});

const asArray = <T>(v: T | T[] | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

/** Text of a <t> node, which may be a string or { "#text": ... } when it has attributes. */
function tText(t: unknown): string {
  if (t == null) return "";
  if (typeof t === "string") return t;
  if (typeof t === "object" && "#text" in (t as object)) return String((t as { "#text": unknown })["#text"]);
  return "";
}

/** Shared string: plain <t>, or rich text runs <r><t>. */
function siText(si: Record<string, unknown>): string {
  if ("t" in si) return tText(si.t);
  return asArray(si.r as Record<string, unknown>[]).map((r) => tText(r.t)).join("");
}

export function readXlsx(bytes: Uint8Array): Sheet[] {
  const files = unzipSync(bytes);
  const read = (p: string) => (files[p] ? strFromU8(files[p]) : null);

  const wbXml = read("xl/workbook.xml");
  if (!wbXml) throw new Error("Not an .xlsx file (xl/workbook.xml missing).");
  const relsXml = read("xl/_rels/workbook.xml.rels") ?? "";
  const rels = new Map<string, string>();
  for (const r of asArray(parser.parse(relsXml)?.Relationships?.Relationship)) {
    const target = String(r["@Target"]).replace(/^\/?xl\//, "").replace(/^\//, "");
    rels.set(r["@Id"], `xl/${target}`);
  }

  const sstXml = read("xl/sharedStrings.xml");
  const shared = sstXml ? asArray(parser.parse(sstXml)?.sst?.si).map(siText) : [];

  const sheets: Sheet[] = [];
  for (const s of asArray(parser.parse(wbXml)?.workbook?.sheets?.sheet)) {
    const path = rels.get(s["@r:id"]);
    const xml = path ? read(path) : null;
    if (!xml) continue;
    const rows = new Map<number, Row>();
    for (const r of asArray(parser.parse(xml)?.worksheet?.sheetData?.row)) {
      const row: Row = {};
      for (const c of asArray(r.c as Record<string, unknown>[])) {
        const ref = String(c["@r"] ?? "");
        const col = ref.match(/^[A-Z]+/)?.[0];
        if (!col) continue;
        let val: string;
        if (c["@t"] === "s") val = shared[Number(c.v)] ?? "";
        else if (c["@t"] === "inlineStr") val = siText((c.is ?? {}) as Record<string, unknown>);
        else val = c.v == null ? "" : String(c.v);
        if (val.trim() !== "") row[col] = val;
      }
      if (Object.keys(row).length) rows.set(Number(r["@r"]), row);
    }
    sheets.push({ name: String(s["@name"]), rows });
  }
  return sheets;
}

/** Excel 1900-system serial -> YYYY-MM-DD. */
export function excelSerialToDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  const ms = Date.UTC(1899, 11, 30) + Math.round(serial) * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}
