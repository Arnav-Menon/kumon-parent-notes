// Structured logs for Cloud Logging: one JSON object per line on stdout/stderr.
// Each request runs inside a context (AsyncLocalStorage), so every line it produces carries
// the same requestId and trace and can be pulled up together in Logs Explorer.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

export type Severity = "DEBUG" | "INFO" | "NOTICE" | "WARNING" | "ERROR" | "CRITICAL";

export interface RequestContext {
  requestId: string;
  trace?: string;
  route?: string;
  user?: string;
  /** Token usage summed over every model call made by this request. */
  usage: { input: number; output: number; calls: number };
}

const store = new AsyncLocalStorage<RequestContext>();

export function newContext(traceHeader: string | undefined, project: string | undefined): RequestContext {
  const traceId = traceHeader?.split("/")[0];
  return {
    requestId: randomUUID().slice(0, 8),
    trace: traceId && project ? `projects/${project}/traces/${traceId}` : undefined,
    usage: { input: 0, output: 0, calls: 0 },
  };
}

export const runWithContext = <T>(ctx: RequestContext, fn: () => T): T => store.run(ctx, fn);
export const currentContext = () => store.getStore();

/** Phone numbers -> ***-***-1234 (last four kept), anywhere in a string. */
export function maskPhones(text: string): string {
  return text.replace(/(?<!\d)(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?(\d{4})(?!\d)/g, "***-***-$1");
}

function maskDeep(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return maskPhones(v);
  if (depth > 6 || v == null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => maskDeep(x, depth + 1));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskDeep(x, depth + 1)]));
}

export function errorFields(err: unknown) {
  const e = err as Error & { status?: number; cause?: unknown; detail?: unknown };
  return {
    error: {
      name: e?.name,
      message: e?.message ?? String(err),
      status: e?.status,
      detail: e?.detail,
      // Cloud Error Reporting picks up entries whose message or stack_trace holds a stack.
      stack: e?.stack,
      cause: e?.cause instanceof Error ? { message: e.cause.message, stack: e.cause.stack } : e?.cause,
    },
  };
}

export type LogSink = (line: string, severity: Severity) => void;

const defaultSink: LogSink = (line, severity) =>
  (severity === "ERROR" || severity === "CRITICAL" ? process.stderr : process.stdout).write(line + "\n");

export function createLogger(base: Record<string, unknown> = {}, sink: LogSink = defaultSink) {
  function write(severity: Severity, message: string, fields: Record<string, unknown> = {}) {
    const ctx = store.getStore();
    const entry: Record<string, unknown> = {
      severity,
      message: maskPhones(message),
      time: new Date().toISOString(),
      ...base,
      ...(ctx && {
        requestId: ctx.requestId,
        route: ctx.route,
        user: ctx.user,
        ...(ctx.trace && { "logging.googleapis.com/trace": ctx.trace }),
      }),
      ...(maskDeep(fields) as Record<string, unknown>),
    };
    // Error Reporting groups by stack when it is in `stack_trace` on an ERROR entry.
    const stack = (fields.error as { stack?: string } | undefined)?.stack;
    if (severity === "ERROR" && stack) entry.stack_trace = maskPhones(stack);
    sink(JSON.stringify(entry), severity);
  }
  return {
    debug: (m: string, f?: Record<string, unknown>) => write("DEBUG", m, f),
    info: (m: string, f?: Record<string, unknown>) => write("INFO", m, f),
    warn: (m: string, f?: Record<string, unknown>) => write("WARNING", m, f),
    error: (m: string, f?: Record<string, unknown>) => write("ERROR", m, f),
    critical: (m: string, f?: Record<string, unknown>) => write("CRITICAL", m, f),
  };
}

export type Logger = ReturnType<typeof createLogger>;
