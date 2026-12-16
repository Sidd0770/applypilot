import { timingSafeEqual } from "node:crypto";
import { performance } from "node:perf_hooks";
import { mapFields } from "@applypilot/core";
import { AnswerBankEntrySchema, MapFieldsRequestSchema, type MapFieldsResponse } from "@applypilot/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import type { DB } from "./db/db";
import { LogStore, ProfileStore } from "./db/stores";

export interface ServerDeps {
  db: DB;
  token: string;
  logger?: boolean;
}

/** Only the extension may call us from a browser context; plain local tools (no Origin) are allowed with the token. */
const EXTENSION_ORIGIN_RE = /^chrome-extension:\/\/[a-p]{32}$/;

function tokenOk(given: string | string[] | undefined, expected: string): boolean {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function buildServer({ db, token, logger = false }: ServerDeps): FastifyInstance {
  const app = Fastify({ logger, bodyLimit: 2 * 1024 * 1024 });
  const profiles = new ProfileStore(db);
  const logs = new LogStore(db);

  app.addHook("onRequest", async (req, reply) => {
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (!EXTENSION_ORIGIN_RE.test(origin)) return reply.code(403).send({ error: "origin not allowed" });
      reply.header("access-control-allow-origin", origin);
      reply.header("vary", "origin");
      reply.header("access-control-allow-headers", "content-type, x-applypilot-token");
      reply.header("access-control-allow-methods", "GET, PUT, POST, DELETE, OPTIONS");
    }
    if (req.method === "OPTIONS") return reply.code(204).send();
    if (req.url === "/health") return;
    if (!tokenOk(req.headers["x-applypilot-token"], token)) return reply.code(401).send({ error: "missing or invalid token" });
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: "validation failed", issues: err.issues });
    const e = err as { statusCode?: number; message?: string };
    const status = e.statusCode ?? 500;
    return reply.code(status).send({ error: status === 500 ? "internal error" : (e.message ?? "error") });
  });

  app.get("/health", async () => ({ ok: true }));

  // ---- profile ----
  app.get("/profile", async (_req, reply) => {
    const p = profiles.get();
    return p ?? reply.code(404).send({ error: "no profile yet" });
  });
  app.put("/profile", async (req) => profiles.save(req.body as never));
  app.delete("/profile", async (_req, reply) => {
    profiles.delete();
    return reply.code(204).send();
  });
  app.post("/profile/answers", async (req, reply) => {
    if (!profiles.get()) return reply.code(404).send({ error: "no profile yet" });
    return profiles.addAnswer(AnswerBankEntrySchema.parse(req.body));
  });

  // ---- mapping ----
  app.post("/map-fields", async (req, reply) => {
    const body = MapFieldsRequestSchema.parse(req.body);
    const profile = profiles.get();
    if (!profile) return reply.code(409).send({ error: "create a profile first" });
    const t0 = performance.now();
    const opts = body.options.autoFillThreshold === undefined ? {} : { autoFillThreshold: body.options.autoFillThreshold };
    const proposals = await mapFields(body.fields, profile, opts); // LLM stage is wired in Phase 2
    const byStatus: Record<string, number> = {};
    for (const p of proposals) byStatus[p.status] = (byStatus[p.status] ?? 0) + 1;
    const res: MapFieldsResponse = { proposals, stats: { total: proposals.length, byStatus, ms: performance.now() - t0 } };
    return res;
  });

  // ---- logs (local only, used for evals) ----
  app.post("/log", async (req, reply) => reply.code(201).send({ id: logs.add(req.body as never) }));
  app.get("/log", async (req) => {
    const limit = Number((req.query as { limit?: string }).limit ?? 50);
    return logs.list(Number.isFinite(limit) ? limit : 50);
  });

  return app;
}
