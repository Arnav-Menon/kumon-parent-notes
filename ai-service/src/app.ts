// HTTP layer: CORS, auth, per-user rate limits, routing, and one structured log line per request.
import type { IncomingMessage, ServerResponse } from "node:http";
import { Unauthorized, type Authenticator } from "./auth.ts";
import type { Llm } from "./llm.ts";
import { digest, summarizeStudent, tagNote, BadRequest } from "./handlers.ts";
import { errorFields, newContext, runWithContext, type Logger } from "./log.ts";

export interface AppOptions {
  llm: Llm;
  auth: Authenticator;
  allowedOrigins: string[];
  log: Logger;
  /** Used to link log lines to Cloud Trace. */
  project?: string;
  /** AI requests per user per window. */
  rateLimit?: { max: number; windowMs: number };
  /** Client log reports per user (or per IP when signed out) per window. */
  clientLogLimit?: { max: number; windowMs: number };
}

const MAX_BODY = 512 * 1024;
const MAX_CLIENT_LOG = 16 * 1024;

type Route = (llm: Llm, body: Record<string, unknown>) => Promise<unknown>;
const aiRoutes: Record<string, { run: Route; describe: (body: Record<string, unknown>, out: any) => Record<string, unknown> }> = {
  "/tag": {
    run: tagNote,
    describe: (b, o) => ({ input: { textChars: String(b.text ?? "").length }, result: o && { tags: o.tags, sentiment: o.sentiment, requests: o.requests?.length } }),
  },
  "/summarize": {
    run: summarizeStudent,
    describe: (b, o) => ({ input: { notes: Array.isArray(b.notes) ? b.notes.length : null }, result: o && { themes: o.themes, basedOn: o.basedOn?.length } }),
  },
  "/digest": {
    run: digest,
    describe: (b, o) => ({ input: { scope: b.scope, notes: Array.isArray(b.notes) ? b.notes.length : null }, result: o && { themes: o.themes?.length, noteCount: o.noteCount } }),
  },
};

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function createHandler(opts: AppOptions) {
  const { log } = opts;
  const aiLimiter = limiter(opts.rateLimit ?? { max: 120, windowMs: 60 * 60_000 });
  const clientLogLimiter = limiter(opts.clientLogLimit ?? { max: 300, windowMs: 60 * 60_000 });

  return function handle(req: IncomingMessage, res: ServerResponse) {
    const ctx = newContext(header(req, "x-cloud-trace-context"), opts.project);
    return runWithContext(ctx, async () => {
      const started = Date.now();
      const path = (req.url ?? "").split("?")[0];
      ctx.route = path;
      const origin = header(req, "origin");
      const corsOk = !!origin && opts.allowedOrigins.includes(origin);
      const cors = corsOk ? { "Access-Control-Allow-Origin": origin!, "Access-Control-Expose-Headers": "X-Request-Id", Vary: "Origin" } : {};
      let status = 200;
      let body: Record<string, unknown> = {};
      let described: Record<string, unknown> = {};
      let failure: unknown = null;

      const finish = (s: number, b: unknown, extraHeaders: Record<string, string> = {}) => {
        status = s;
        res.writeHead(s, { "Content-Type": "application/json", "X-Request-Id": ctx.requestId, ...cors, ...extraHeaders });
        res.end(JSON.stringify(b));
      };

      try {
        if (req.method === "OPTIONS") {
          status = corsOk ? 204 : 403;
          res.writeHead(status, corsOk
            ? { ...cors, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "3600" }
            : {});
          res.end();
          return;
        }
        if (req.method === "GET" && path === "/health") return finish(200, { ok: true, model: opts.llm.model });

        if (origin && !corsOk) throw new HttpError(403, "Origin not allowed.");

        if (req.method === "POST" && path === "/log") {
          body = await readJson(req, MAX_CLIENT_LOG);
          // Signed-out reports are accepted (sign-in failures are worth seeing) but limited per IP.
          let who: string;
          try {
            ctx.user = await opts.auth.verify(header(req, "authorization"));
            who = ctx.user;
          } catch {
            who = `ip:${clientIp(req)}`;
          }
          if (!clientLogLimiter.allow(who)) throw new HttpError(429, "Too many log reports.");
          writeClientLog(log, body, who);
          return finish(204, {});
        }

        const route = aiRoutes[path];
        if (req.method !== "POST" || !route) throw new HttpError(404, "Not found.");

        ctx.user = await opts.auth.verify(header(req, "authorization"));
        if (!aiLimiter.allow(ctx.user)) throw new HttpError(429, "Too many AI requests; try again later.");

        body = await readJson(req, MAX_BODY);
        const out = await route.run(opts.llm, body);
        described = route.describe(body, out);
        return finish(200, out);
      } catch (err) {
        failure = err;
        const s = err instanceof HttpError || err instanceof BadRequest || err instanceof Unauthorized
          ? (err as { status: number }).status
          : (err as { status?: number }).status ?? 500;
        if (aiRoutes[path]) described = aiRoutes[path].describe(body, null);
        return finish(s, { error: s >= 500 ? "AI service error. Try again." : (err as Error).message, requestId: ctx.requestId });
      } finally {
        // Skip noise: health checks, accepted CORS preflights, and /log (which writes its own line).
        const quiet = (req.method === "GET" && path === "/health") || (req.method === "OPTIONS" && status === 204) || path === "/log";
        if (!quiet) {
          const latencyMs = Date.now() - started;
          const fields: Record<string, unknown> = {
            httpRequest: {
              requestMethod: req.method,
              requestUrl: path,
              status,
              latency: `${(latencyMs / 1000).toFixed(3)}s`,
              userAgent: header(req, "user-agent"),
              remoteIp: clientIp(req),
            },
            latencyMs,
            origin: origin ?? null,
            usage: ctx.usage.calls ? ctx.usage : undefined,
            ...described,
          };
          if (failure) {
            Object.assign(fields, errorFields(failure));
            if (failure instanceof Unauthorized) fields.authReason = failure.reason;
            // Keep the request body on server errors so the failing input can be replayed.
            if (status >= 500) fields.requestBody = JSON.stringify(body).slice(0, 4000);
          }
          const msg = `${req.method} ${path} ${status} ${latencyMs}ms`;
          if (status >= 500) log.error(msg, fields);
          else if (status >= 400) log.warn(msg, fields);
          else log.info(msg, fields);
        }
      }
    });
  };
}

/** Errors and events reported by the web app, logged with component "web". */
function writeClientLog(log: Logger, b: Record<string, unknown>, who: string) {
  const level = b.level === "error" || b.level === "warn" ? b.level : "info";
  const event = typeof b.event === "string" ? b.event.slice(0, 100) : "client.event";
  const fields = {
    component: "web",
    reportedBy: who,
    event,
    error: b.message || b.stack ? { message: String(b.message ?? "").slice(0, 2000), stack: String(b.stack ?? "").slice(0, 6000) || undefined } : undefined,
    page: typeof b.url === "string" ? b.url.slice(0, 500) : undefined,
    appVersion: typeof b.appVersion === "string" ? b.appVersion.slice(0, 40) : undefined,
    context: b.context && typeof b.context === "object" ? b.context : undefined,
  };
  const msg = `web ${event}${b.message ? `: ${String(b.message).slice(0, 200)}` : ""}`;
  if (level === "error") log.error(msg, fields);
  else if (level === "warn") log.warn(msg, fields);
  else log.info(msg, fields);
}

function limiter({ max, windowMs }: { max: number; windowMs: number }) {
  const hits = new Map<string, number[]>();
  return {
    allow(key: string) {
      const now = Date.now();
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      return true;
    },
  };
}

function header(req: IncomingMessage, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function clientIp(req: IncomingMessage): string | undefined {
  return header(req, "x-forwarded-for")?.split(",")[0].trim() || req.socket.remoteAddress;
}

async function readJson(req: IncomingMessage, max: number): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new HttpError(413, "Request too large.");
    chunks.push(chunk);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw new HttpError(400, "Body must be a JSON object.");
  }
}
