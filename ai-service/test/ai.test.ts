import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHandler } from "../src/app.ts";
import { Unauthorized, type Authenticator } from "../src/auth.ts";
import { createLogger, maskPhones, newContext, runWithContext } from "../src/log.ts";
import { ModelError } from "../src/llm.ts";
import { digest, scrub, summarizeStudent, tagNote } from "../src/handlers.ts";
import type { Llm } from "../src/llm.ts";

/** Fake model: records what it was sent and returns a canned answer. */
function fakeLlm(answer: unknown): Llm & { calls: { system: string; user: string }[] } {
  const calls: { system: string; user: string }[] = [];
  return {
    model: "fake-model",
    calls,
    async json({ system, user }) {
      calls.push({ system, user });
      return answer;
    },
  };
}

describe("scrub", () => {
  it("removes phone numbers and emails", () => {
    expect(scrub("Call mom at (916) 555-0123 or 916.555.0123, email a.b+c@mail.co.uk")).toBe("Call mom at [phone] or [phone], email [email]");
    expect(scrub("Passed test on 12/01/26, level D 100")).toBe("Passed test on 12/01/26, level D 100");
  });
});

describe("tagNote", () => {
  it("keeps only known tags, a valid sentiment and short requests", async () => {
    const llm = fakeLlm({ tags: ["tablet", "communication", "made_up", "tablet"], sentiment: "positive", requests: ["Send more text updates", "", 5] });
    const out = await tagNote(llm, { text: "Wants more text updates since switching to the tablet. Call back at 916-555-0123." });
    expect(out).toEqual({ tags: ["tablet", "communication"], sentiment: "positive", requests: ["Send more text updates"], model: "fake-model" });
    expect(llm.calls[0].user).toContain("[phone]");
    expect(llm.calls[0].user).not.toContain("555-0123");
  });

  it("defaults an unknown sentiment to neutral and rejects empty text", async () => {
    expect((await tagNote(fakeLlm({ tags: [], sentiment: "furious", requests: [] }), { text: "ok" })).sentiment).toBe("neutral");
    await expect(tagNote(fakeLlm({}), { text: "" })).rejects.toThrow(/text is required/);
  });
});

describe("summarizeStudent", () => {
  it("sends notes oldest first and returns which notes it used", async () => {
    const llm = fakeLlm({ summary: "Going well.", themes: ["skills", "nope"], openQuestions: ["How is multiplication?"] });
    const out = await summarizeStudent(llm, {
      firstName: "Ana",
      notes: [
        { id: "n2", at: "2026-12-01T20:00:00.000Z", type: "talked", text: "Better at 2s and 5s." },
        { id: "n1", at: "2026-11-01T20:00:00.000Z", type: "no_answer", text: "" },
      ],
    });
    expect(out).toEqual({ summary: "Going well.", themes: ["skills"], openQuestions: ["How is multiplication?"], basedOn: ["n1", "n2"], model: "fake-model" });
    expect(llm.calls[0].user.indexOf("2026-11-01")).toBeLessThan(llm.calls[0].user.indexOf("2026-12-01"));
  });

  it("caps the number of notes", async () => {
    const notes = Array.from({ length: 61 }, (_, i) => ({ id: `n${i}`, at: "2026-12-01", type: "talked", text: "x" }));
    await expect(summarizeStudent(fakeLlm({}), { firstName: "A", notes })).rejects.toThrow(/at most 60/);
  });
});

describe("digest", () => {
  it("drops note ids the model made up and themes left without evidence", async () => {
    const llm = fakeLlm({
      overview: "Mostly positive.",
      themes: [
        { title: "Tablet updates", detail: "Parents want more updates.", noteIds: ["a", "b", "zzz"] },
        { title: "Invented", detail: "No support.", noteIds: ["nope"] },
      ],
    });
    const out = await digest(llm, {
      scope: "Natomas, November 2026",
      notes: [
        { id: "a", at: "2026-11-02", type: "talked", text: "Wants updates on tablet." },
        { id: "b", at: "2026-11-03", type: "talked", text: "More texts please." },
        { id: "c", at: "2026-11-04", type: "no_answer", text: "" },
      ],
    });
    expect(out.themes).toEqual([{ title: "Tablet updates", detail: "Parents want more updates.", noteIds: ["a", "b"], count: 2 }]);
    expect(out.noteCount).toBe(2);
  });
});

describe("maskPhones", () => {
  it("keeps only the last four digits in every common format", () => {
    expect(maskPhones("call (916) 555-0123 / 916.555.0124 / +1 916 555 0125 / 9165550126")).toBe(
      "call ***-***-0123 / ***-***-0124 / ***-***-0125 / ***-***-0126",
    );
    expect(maskPhones("level D 100, 2026-12-01, id 12345")).toBe("level D 100, 2026-12-01, id 12345");
  });
});

describe("logger", () => {
  it("adds request context and trace, masks phones, and surfaces stacks for Error Reporting", () => {
    const lines: Record<string, any>[] = [];
    const log = createLogger({ component: "test" }, (l) => lines.push(JSON.parse(l)));
    const ctx = newContext("abc123/1;o=1", "proj");
    runWithContext(ctx, () => log.error("failed for 916-555-0123", { error: { message: "x", stack: "Error: x\n at y" }, note: "mom 916 555 0199" }));
    expect(lines[0]).toMatchObject({
      severity: "ERROR",
      message: "failed for ***-***-0123",
      component: "test",
      requestId: ctx.requestId,
      "logging.googleapis.com/trace": "projects/proj/traces/abc123",
      note: "mom ***-***-0199",
      stack_trace: "Error: x\n at y",
    });
  });
});

describe("HTTP handler", () => {
  let server: Server;
  let base: string;
  const ORIGIN = "https://example.github.io";
  const auth: Authenticator = {
    async verify(h) {
      if (h === "Bearer good") return "staff@example.com";
      if (h === "Bearer stranger") throw new Unauthorized("Not on the staff list.", "not_on_staff_list", "x@example.com");
      throw new Unauthorized("Invalid sign-in. Reload the page.", "invalid_token");
    },
  };
  const logs: Record<string, any>[] = [];
  const llm: Llm = {
    model: "fake-model",
    async json({ user }) {
      if (user.includes("boom")) throw new ModelError("Vertex returned HTTP 429", { stage: "http", httpStatus: 429, body: "quota" });
      return { tags: ["praise"], sentiment: "positive", requests: [] };
    },
  };

  beforeAll(async () => {
    const handler = createHandler({
      llm,
      auth,
      allowedOrigins: [ORIGIN],
      log: createLogger({ component: "ai-service" }, (l) => logs.push(JSON.parse(l))),
      project: "proj",
      rateLimit: { max: 3, windowMs: 60_000 }, // bad requests count toward the limit too
      clientLogLimit: { max: 2, windowMs: 60_000 },
    });
    server = createServer(handler);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const post = (path: string, body: unknown, token = "good", origin = ORIGIN) =>
    fetch(base + path, { method: "POST", headers: { Authorization: `Bearer ${token}`, Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const lastLog = () => logs[logs.length - 1];

  it("answers CORS preflight only for the site's origin", async () => {
    const ok = await fetch(`${base}/tag`, { method: "OPTIONS", headers: { Origin: ORIGIN } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect((await fetch(`${base}/tag`, { method: "OPTIONS", headers: { Origin: "https://evil.example" } })).status).toBe(403);
    expect((await post("/tag", { text: "hi" }, "good", "https://evil.example")).status).toBe(403);
  });

  it("requires staff sign-in and logs why a caller was refused", async () => {
    const res = await post("/tag", { text: "hi" }, "stranger");
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body).toEqual({ error: "Not on the staff list.", requestId: res.headers.get("x-request-id") });
    expect(lastLog()).toMatchObject({ severity: "WARNING", authReason: "not_on_staff_list", requestId: body.requestId, httpRequest: { status: 401, requestUrl: "/tag" } });
  });

  it("logs one line per request with the request id, latency and result summary", async () => {
    const ok = await post("/tag", { text: "Great progress!" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ tags: ["praise"], sentiment: "positive", requests: [], model: "fake-model" });
    expect(lastLog()).toMatchObject({
      severity: "INFO",
      message: expect.stringMatching(/^POST \/tag 200 \d+ms$/),
      requestId: ok.headers.get("x-request-id"),
      user: "staff@example.com",
      input: { textChars: 15 },
      result: { tags: ["praise"], sentiment: "positive", requests: 0 },
    });
    expect(JSON.stringify(lastLog())).not.toContain("Great progress");
  });

  it("logs model failures as errors with the upstream detail and the (masked) input", async () => {
    const res = await post("/tag", { text: "boom, call 916-555-0123" });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("AI service error. Try again.");
    const l = lastLog();
    expect(l.severity).toBe("ERROR");
    expect(l.error).toMatchObject({ name: "ModelError", message: "Vertex returned HTTP 429", detail: { httpStatus: 429, body: "quota" } });
    expect(l.stack_trace).toContain("ModelError");
    expect(l.requestBody).toContain("***-***-0123");
    expect(l.requestBody).not.toContain("555-0123");
  });

  it("rejects bad input and rate-limits per user", async () => {
    expect((await post("/tag", { text: 42 })).status).toBe(400); // 3rd request this window
    expect((await post("/tag", { text: "ok" })).status).toBe(429); // over the limit of 3
    expect((await post("/nope", {})).status).toBe(404);
  });

  it("accepts client error reports (signed in or not) as component=web, rate-limited", async () => {
    const res = await post("/log", { level: "error", event: "note.save", message: "permission-denied", stack: "FirebaseError: ...", url: "/families/f1", context: { familyId: "f1" } });
    expect(res.status).toBe(204);
    expect(lastLog()).toMatchObject({ severity: "ERROR", component: "web", event: "note.save", reportedBy: "staff@example.com", context: { familyId: "f1" } });
    expect((await post("/log", { level: "warn", event: "signin.failed" }, "nobody")).status).toBe(204);
    expect(lastLog()).toMatchObject({ severity: "WARNING", reportedBy: expect.stringMatching(/^ip:/) });
    expect((await post("/log", { event: "x" })).status).toBe(204);
    expect((await post("/log", { event: "x" })).status).toBe(429);
  });
});
