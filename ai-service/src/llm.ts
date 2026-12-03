// Gemini on Vertex AI over REST, authenticated with the Cloud Run service account.
import { GoogleAuth } from "google-auth-library";
import { currentContext, type Logger } from "./log.ts";

export interface Llm {
  readonly model: string;
  /** Returns parsed JSON matching `schema`. */
  json(args: { system: string; user: string; schema: object; maxOutputTokens?: number }): Promise<unknown>;
}

export class ModelError extends Error {
  status = 502;
  detail: Record<string, unknown>;
  constructor(message: string, detail: Record<string, unknown>) {
    super(message);
    this.name = "ModelError";
    this.detail = detail;
  }
}

export function vertexGemini(opts: { project: string; model: string; location?: string; log: Logger }): Llm {
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
  const location = opts.location ?? "global";
  const host = location === "global" ? "aiplatform.googleapis.com" : `${location}-aiplatform.googleapis.com`;
  const url = `https://${host}/v1/projects/${opts.project}/locations/${location}/publishers/google/models/${opts.model}:generateContent`;
  const { log, model } = opts;

  return {
    model,
    async json({ system, user, schema, maxOutputTokens = 2048 }) {
      const started = Date.now();
      const token = await auth.getAccessToken().catch((cause) => {
        throw new ModelError("Could not get a Google access token for Vertex", { stage: "auth", cause: String(cause) });
      });
      let res: Response;
      try {
        res = await fetch(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          signal: AbortSignal.timeout(60_000),
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: user }] }],
            generationConfig: {
              responseMimeType: "application/json",
              responseSchema: schema,
              temperature: 0.2,
              maxOutputTokens,
              ...(model.startsWith("gemini-3") ? { thinkingConfig: { thinkingLevel: "low" } } : {}),
            },
          }),
        });
      } catch (cause) {
        throw new ModelError("Vertex request failed (network or timeout)", { stage: "fetch", model, ms: Date.now() - started, cause: String(cause) });
      }
      const raw = await res.text();
      const ms = Date.now() - started;
      if (!res.ok) {
        throw new ModelError(`Vertex returned HTTP ${res.status}`, { stage: "http", model, httpStatus: res.status, ms, body: raw.slice(0, 1000) });
      }
      let data: {
        candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
        promptFeedback?: unknown;
      };
      try {
        data = JSON.parse(raw);
      } catch {
        throw new ModelError("Vertex response was not JSON", { stage: "decode", model, ms, body: raw.slice(0, 1000) });
      }
      const c = data.candidates?.[0];
      const u = data.usageMetadata ?? {};
      const usage = { input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) };
      const ctx = currentContext();
      if (ctx) {
        ctx.usage.input += usage.input;
        ctx.usage.output += usage.output;
        ctx.usage.calls++;
      }
      log.info("model call", { model, ms, usage, finishReason: c?.finishReason ?? null });

      if (!c) throw new ModelError("Vertex returned no candidates (possibly blocked)", { stage: "candidates", model, promptFeedback: data.promptFeedback });
      if (c.finishReason && c.finishReason !== "STOP") {
        throw new ModelError(`Model stopped early (${c.finishReason})`, { stage: "finish", model, finishReason: c.finishReason, usage });
      }
      const text = (c.content?.parts ?? []).filter((p) => typeof p.text === "string" && !p.thought).map((p) => p.text).join("");
      try {
        return JSON.parse(text);
      } catch {
        throw new ModelError("Model output was not valid JSON", { stage: "parse", model, output: text.slice(0, 1000) });
      }
    },
  };
}
