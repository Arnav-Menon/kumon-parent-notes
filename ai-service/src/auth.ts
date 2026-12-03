// Only signed-in staff on the Firestore allow-list may use the AI endpoints.
import { initializeApp, getApps } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { currentContext, errorFields, type Logger } from "./log.ts";

export type AuthReason = "missing_token" | "invalid_token" | "unverified_email" | "not_on_staff_list" | "allow_list_unavailable";

export class Unauthorized extends Error {
  status = 401;
  reason: AuthReason;
  email?: string;
  constructor(message: string, reason: AuthReason, email?: string) {
    super(message);
    this.name = "Unauthorized";
    this.reason = reason;
    this.email = email;
  }
}

export interface Authenticator {
  /** Returns the caller's lower-cased email, or throws Unauthorized. */
  verify(authorization: string | undefined): Promise<string>;
}

export function firebaseAuthenticator(projectId: string, log: Logger, cacheMs = 60_000): Authenticator {
  const app = getApps()[0] ?? initializeApp({ projectId });
  const auth = getAuth(app);
  const db = getFirestore(app);
  let cache: { at: number; emails: Set<string> } | null = null;

  async function allowed(): Promise<Set<string>> {
    if (cache && Date.now() - cache.at < cacheMs) return cache.emails;
    try {
      const snap = await db.doc("config/access").get();
      const emails = new Set(((snap.get("allowedEmails") as string[] | undefined) ?? []).map((e) => e.toLowerCase()));
      if (!snap.exists) log.warn("config/access does not exist; nobody can use the AI service", { component: "auth" });
      cache = { at: Date.now(), emails };
      return emails;
    } catch (err) {
      log.error("could not read the staff allow-list", { component: "auth", ...errorFields(err) });
      // Keep serving from a stale list rather than locking everyone out on a blip.
      if (cache) return cache.emails;
      throw Object.assign(new Unauthorized("Could not check the staff list. Try again.", "allow_list_unavailable"), { status: 503 });
    }
  }

  return {
    async verify(header) {
      const token = header?.match(/^Bearer (.+)$/)?.[1];
      if (!token) throw new Unauthorized("Sign in first.", "missing_token");
      let decoded;
      try {
        decoded = await auth.verifyIdToken(token);
      } catch (err) {
        const code = (err as { code?: string }).code;
        log.debug("token rejected", { component: "auth", code });
        throw new Unauthorized(code === "auth/id-token-expired" ? "Sign-in expired. Reload the page." : "Invalid sign-in. Reload the page.", "invalid_token");
      }
      const email = decoded.email?.toLowerCase();
      if (!email || !decoded.email_verified) throw new Unauthorized("Your Google email is not verified.", "unverified_email", email);
      const ctx = currentContext();
      if (ctx) ctx.user = email;
      if (!(await allowed()).has(email)) throw new Unauthorized("Not on the staff list.", "not_on_staff_list", email);
      return email;
    },
  };
}
