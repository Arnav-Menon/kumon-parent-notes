import { createServer } from "node:http";
import { createHandler } from "./app.ts";
import { firebaseAuthenticator } from "./auth.ts";
import { vertexGemini } from "./llm.ts";
import { createLogger, errorFields } from "./log.ts";

const log = createLogger({
  component: "ai-service",
  revision: process.env.K_REVISION ?? "local",
});

process.on("unhandledRejection", (reason) => log.critical("unhandled promise rejection", errorFields(reason)));
process.on("uncaughtException", (err) => {
  log.critical("uncaught exception; exiting", errorFields(err));
  process.exit(1);
});

const project = process.env.GOOGLE_CLOUD_PROJECT;
if (!project) {
  log.critical("GOOGLE_CLOUD_PROJECT is required");
  process.exit(1);
}

const model = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";
const location = process.env.VERTEX_LOCATION ?? "global";
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const perHour = Number(process.env.RATE_LIMIT_PER_HOUR ?? 120);
if (!allowedOrigins.length) log.warn("ALLOWED_ORIGINS is empty: browsers will be refused");

const handler = createHandler({
  llm: vertexGemini({ project, model, location, log }),
  auth: firebaseAuthenticator(process.env.FIREBASE_PROJECT_ID ?? project, log),
  allowedOrigins,
  log,
  project,
  rateLimit: { max: perHour, windowMs: 60 * 60_000 },
});

const port = Number(process.env.PORT ?? 8080);
const server = createServer(handler);
server.listen(port, () => log.info("started", { port, model, location, allowedOrigins, perHour, node: process.version }));

process.on("SIGTERM", () => {
  log.info("SIGTERM received; closing");
  server.close(() => process.exit(0));
});
