// Sends errors and notable events to the AI service's /log endpoint, which writes them
// to Cloud Logging with component="web" (see docs/LOGGING.md). Never throws.
import { auth, DEMO } from "./firebase.ts";
import { AI_URL } from "./firebase-config.ts";


type Level = "error" | "warn" | "info";

export async function report(level: Level, event: string, err?: unknown, context?: Record<string, unknown>) {
  const e = err as { message?: string; stack?: string; code?: string } | undefined;
  if (level === "error") console.error(`[${event}]`, err, context);
  if (DEMO) return; // demo mode never writes to the real logs
  try {
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    await fetch(`${AI_URL}/log`, {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        level,
        event,
        message: e?.code ? `${e.code}: ${e.message}` : e?.message ?? (err ? String(err) : undefined),
        stack: e?.stack,
        url: location.hash || location.pathname,
        appVersion: __APP_VERSION__,
        context,
      }),
    });
  } catch {
    /* logging must never break the app */
  }
}

export function installGlobalErrorReporting() {
  window.addEventListener("error", (ev) => void report("error", "window.error", ev.error ?? ev.message));
  window.addEventListener("unhandledrejection", (ev) => void report("error", "unhandledrejection", ev.reason));
}

/** A readable message for a failed action, including the request id when the server gave one. */
export function describeError(err: unknown): string {
  const e = err as { message?: string; code?: string; requestId?: string };
  if (e?.code === "permission-denied") return "You don't have permission to do that. Ask the owner to add your email to the staff list.";
  if (e?.code === "unavailable") return "You're offline. Your change is saved on this device and will sync when you're back online.";
  const base = e?.message ?? "Something went wrong.";
  return e?.requestId ? `${base} (reference ${e.requestId})` : base;
}
