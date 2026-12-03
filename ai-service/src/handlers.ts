// The three AI jobs. Pure functions over an Llm, so they are testable without Vertex.
// Inputs are validated and scrubbed; outputs are checked against what was asked.
import { TAGS, TAG_IDS, isTag, type Tag } from "../../shared/src/tags.ts";
import type { Llm } from "./llm.ts";

export class BadRequest extends Error {
  status = 400;
}

const MAX_NOTE = 4000;
const MAX_NOTES = 60;
const MAX_DIGEST_NOTES = 400;

/** Remove phone numbers and emails before anything goes to the model. */
export function scrub(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g, "[phone]");
}

function str(v: unknown, name: string, max: number, required = true): string {
  if (v == null || v === "") {
    if (required) throw new BadRequest(`${name} is required`);
    return "";
  }
  if (typeof v !== "string") throw new BadRequest(`${name} must be text`);
  return scrub(v.slice(0, max));
}

function list(v: unknown, name: string, max: number): unknown[] {
  if (!Array.isArray(v)) throw new BadRequest(`${name} must be a list`);
  if (v.length > max) throw new BadRequest(`${name}: at most ${max}`);
  return v;
}

const tagList = TAG_IDS.map((t) => `- ${t}: ${TAGS[t]}`).join("\n");
const CONTEXT =
  "You help staff at a Kumon tutoring center (math and reading worksheets, done on paper or a tablet) keep notes from phone calls with parents. " +
  "Notes are written quickly by staff; only use what the notes say. Never invent facts.";

// ---------- /tag ----------

export interface TagResult {
  tags: Tag[];
  sentiment: "positive" | "neutral" | "concern";
  requests: string[];
}

const TAG_SCHEMA = {
  type: "OBJECT",
  properties: {
    tags: { type: "ARRAY", items: { type: "STRING", enum: TAG_IDS } },
    sentiment: { type: "STRING", enum: ["positive", "neutral", "concern"] },
    requests: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["tags", "sentiment", "requests"],
};

export async function tagNote(llm: Llm, body: Record<string, unknown>): Promise<TagResult & { model: string }> {
  const text = str(body.text, "text", MAX_NOTE);
  const out = (await llm.json({
    system:
      `${CONTEXT}\nTag one call note.\n` +
      `tags: 0–4 that clearly apply, only from:\n${tagList}\n` +
      "sentiment: the parent's overall view. positive = happy / going well; neutral = mixed or nothing notable; concern = a problem, complaint or worry that needs follow-up.\n" +
      "requests: things the parent asked the center to do (e.g. 'Send more text updates about test results'), as short imperative phrases. Empty if none.",
    user: `Note:\n"""${text}"""`,
    schema: TAG_SCHEMA,
    maxOutputTokens: 512,
  })) as Partial<TagResult>;
  return {
    tags: [...new Set((out.tags ?? []).filter(isTag))].slice(0, 4),
    sentiment: out.sentiment === "positive" || out.sentiment === "concern" ? out.sentiment : "neutral",
    requests: (out.requests ?? []).filter((r): r is string => typeof r === "string" && r.trim() !== "").map((r) => r.trim().slice(0, 200)).slice(0, 3),
    model: llm.model,
  };
}

// ---------- /summarize ----------

const SUMMARY_SCHEMA = {
  type: "OBJECT",
  properties: {
    summary: { type: "STRING" },
    themes: { type: "ARRAY", items: { type: "STRING", enum: TAG_IDS } },
    openQuestions: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["summary", "themes", "openQuestions"],
};

interface InNote {
  id: string;
  at: string;
  type: string;
  text: string;
}

function notesIn(v: unknown, max: number): InNote[] {
  return list(v, "notes", max).map((n, i) => {
    if (!n || typeof n !== "object") throw new BadRequest(`notes[${i}] must be an object`);
    const o = n as Record<string, unknown>;
    return {
      id: str(o.id, `notes[${i}].id`, 100),
      at: str(o.at, `notes[${i}].at`, 40).slice(0, 10),
      type: str(o.type, `notes[${i}].type`, 20),
      text: str(o.text, `notes[${i}].text`, MAX_NOTE, false),
    };
  });
}

export async function summarizeStudent(llm: Llm, body: Record<string, unknown>) {
  const firstName = str(body.firstName, "firstName", 60);
  const notes = notesIn(body.notes, MAX_NOTES);
  if (!notes.length) throw new BadRequest("notes is empty");
  const lines = notes
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((n) => `${n.at} [${n.type}] ${n.text || "(no text)"}`)
    .join("\n");
  const out = (await llm.json({
    system:
      `${CONTEXT}\nSummarize the call history for one student, ${firstName}, for a staff member about to call the parent.\n` +
      "summary: 2–3 short sentences: how things are going now, what changed over time, anything to follow up on. Plain language, no headings.\n" +
      `themes: up to 4 recurring topics, only from:\n${tagList}\n` +
      "openQuestions: up to 3 things worth asking about on the next call, based only on the notes.",
    user: `Notes, oldest first:\n${lines}`,
    schema: SUMMARY_SCHEMA,
    maxOutputTokens: 1024,
  })) as { summary?: string; themes?: unknown[]; openQuestions?: unknown[] };
  return {
    summary: String(out.summary ?? "").slice(0, 1200),
    themes: [...new Set((out.themes ?? []).filter(isTag))].slice(0, 4),
    openQuestions: (out.openQuestions ?? []).filter((q): q is string => typeof q === "string").map((q) => q.slice(0, 200)).slice(0, 3),
    basedOn: notes.map((n) => n.id),
    model: llm.model,
  };
}

// ---------- /digest ----------

const DIGEST_SCHEMA = {
  type: "OBJECT",
  properties: {
    overview: { type: "STRING" },
    themes: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING" },
          detail: { type: "STRING" },
          noteIds: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: ["title", "detail", "noteIds"],
      },
    },
  },
  required: ["overview", "themes"],
};

export async function digest(llm: Llm, body: Record<string, unknown>) {
  const scope = str(body.scope, "scope", 100);
  const notes = notesIn(body.notes, MAX_DIGEST_NOTES).filter((n) => n.text);
  if (!notes.length) throw new BadRequest("no notes with text");
  const lines = notes.map((n) => `[${n.id}] ${n.at}: ${n.text}`).join("\n");
  const out = (await llm.json({
    system:
      `${CONTEXT}\nWrite a digest of what parents said across many calls (${scope}).\n` +
      "overview: 2–3 sentences on the overall picture.\n" +
      "themes: 3–7 themes, most common first. title: a few words. detail: one sentence on what parents said. noteIds: the ids (from the brackets) of every note that supports the theme. Every theme needs at least one id.",
    user: `Notes:\n${lines}`,
    schema: DIGEST_SCHEMA,
    maxOutputTokens: 4096,
  })) as { overview?: string; themes?: { title?: string; detail?: string; noteIds?: unknown[] }[] };
  const known = new Set(notes.map((n) => n.id));
  const themes = (out.themes ?? [])
    .map((t) => ({
      title: String(t.title ?? "").slice(0, 80),
      detail: String(t.detail ?? "").slice(0, 300),
      noteIds: [...new Set((t.noteIds ?? []).filter((id): id is string => typeof id === "string" && known.has(id)))],
    }))
    .filter((t) => t.title && t.noteIds.length)
    .map((t) => ({ ...t, count: t.noteIds.length }))
    .slice(0, 7);
  return { overview: String(out.overview ?? "").slice(0, 1200), themes, noteCount: notes.length, model: llm.model };
}
