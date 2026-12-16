import { timingSafeEqual } from "node:crypto";
import { performance } from "node:perf_hooks";
import { mapFields, repeatBlockWarnings, type KeyMapper, type PipelineOptions } from "@applypilot/core";
import { AnswerBankEntrySchema, DraftRequestSchema, MapFieldsRequestSchema, type DraftResponse, type MapFieldsResponse, type ResumeParseResponse } from "@applypilot/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import type { DB } from "./db/db";
import { DOCUMENT_KINDS, DocumentStore, LogStore, ProfileStore, type DocumentKind } from "./db/stores";
import { createDrafter } from "./draft/draft";
import type { Embedder, LLMProvider } from "./llm/provider";
import { parseResume } from "./resume/extract";
import { resumeText } from "./resume/text";

export interface ServerDeps {
  db: DB;
  token: string;
  logger?: boolean;
  /** returns a key mapper backed by a local model, or undefined when no model is configured */
  getMapper?: (model?: string) => { mapper: KeyMapper; model: string } | undefined;
  /** local model for resume import and drafting (context up to 4k) */
  getLlm?: (model?: string) => { llm: LLMProvider; embedder?: Embedder; model: string } | undefined;
}

const modelDown = (e: unknown) => /ECONNREFUSED|fetch failed|ollama/i.test(String((e as Error)?.message ?? e));

/** Only the extension may call us from a browser context; plain local tools (no Origin) are allowed with the token. */
const EXTENSION_ORIGIN_RE = /^chrome-extension:\/\/[a-p]{32}$/;

function tokenOk(given: string | string[] | undefined, expected: string): boolean {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function buildServer({ db, token, logger = false, getMapper, getLlm }: ServerDeps): FastifyInstance {
  const app = Fastify({ logger, bodyLimit: 2 * 1024 * 1024 });
  const profiles = new ProfileStore(db);
  const logs = new LogStore(db);
  const documents = new DocumentStore(db, profiles);

  // raw uploads (resume etc.), max 10 MB
  app.addContentTypeParser(
    ["application/pdf", "application/octet-stream", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain"],
    { parseAs: "buffer", bodyLimit: 10 * 1024 * 1024 },
    (_req, body, done) => done(null, body),
  );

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

  // ---- documents ----
  app.post("/documents", async (req, reply) => {
    const q = req.query as { kind?: string; filename?: string };
    if (!DOCUMENT_KINDS.includes(q.kind as DocumentKind)) return reply.code(400).send({ error: `kind must be one of ${DOCUMENT_KINDS.join(", ")}` });
    const filename = (q.filename ?? "").replace(/[\\/\x00-\x1f]/g, "").slice(0, 200);
    if (!filename) return reply.code(400).send({ error: "filename required" });
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return reply.code(400).send({ error: "file bytes required as request body" });
    const doc = documents.put(q.kind as DocumentKind, filename, req.headers["content-type"] ?? "application/octet-stream", req.body);
    return reply.code(201).send({ id: doc.id, kind: doc.kind, filename: doc.filename, mime: doc.mime, size: doc.bytes.length });
  });
  app.get("/documents/:id", async (req, reply) => {
    const doc = documents.get((req.params as { id: string }).id);
    if (!doc) return reply.code(404).send({ error: "not found" });
    return reply.header("content-type", doc.mime).header("x-filename", encodeURIComponent(doc.filename)).send(doc.bytes);
  });

  // ---- mapping ----
  app.post("/map-fields", async (req, reply) => {
    const body = MapFieldsRequestSchema.parse(req.body);
    const profile = profiles.get();
    if (!profile) return reply.code(409).send({ error: "create a profile first" });
    const t0 = performance.now();
    const warnings: string[] = [];
    const opts: PipelineOptions = {};
    if (body.options.autoFillThreshold !== undefined) opts.autoFillThreshold = body.options.autoFillThreshold;
    let model: string | undefined;
    if (body.options.useLlm) {
      const m = getMapper?.(body.options.model);
      if (m) {
        opts.mapper = m.mapper;
        model = m.model;
      } else warnings.push("no local model configured: rules only");
    }
    const proposals = await mapFields(body.fields, profile, opts);
    if (proposals.some((p) => p.reason?.startsWith("model error"))) warnings.push("local model failed for some fields (is Ollama running?)");
    warnings.push(...repeatBlockWarnings(proposals, profile));
    const byStatus: Record<string, number> = {};
    for (const p of proposals) byStatus[p.status] = (byStatus[p.status] ?? 0) + 1;
    const res: MapFieldsResponse = { proposals, stats: { total: proposals.length, byStatus, ms: performance.now() - t0 }, warnings };
    if (model) res.model = model;
    return res;
  });

  // ---- resume import: a draft for the user to confirm, never saved here ----
  app.post("/resume/parse", async (req, reply) => {
    const q = req.query as { filename?: string; documentId?: string; useLlm?: string; model?: string };
    let bytes: Buffer | undefined;
    let filename = q.filename ?? "";
    let mime = req.headers["content-type"] ?? "";
    if (q.documentId) {
      const doc = documents.get(q.documentId);
      if (!doc) return reply.code(404).send({ error: "document not found" });
      ({ bytes, filename, mime } = doc);
    } else if (Buffer.isBuffer(req.body)) bytes = req.body;
    if (!bytes?.length) return reply.code(400).send({ error: "send the resume file as the request body (PDF, DOCX or TXT)" });
    let text: string;
    try {
      ({ text } = await resumeText(new Uint8Array(bytes), filename, mime));
    } catch (e) {
      return reply.code(422).send({ error: (e as Error).message });
    }
    const m = q.useLlm === "false" ? undefined : getLlm?.(q.model);
    let draft;
    try {
      draft = await parseResume(text, m ? { llm: m.llm } : {});
    } catch (e) {
      if (!m || !modelDown(e)) throw e;
      draft = await parseResume(text);
      draft.warnings.unshift("The local model is not reachable (is Ollama running?): only contact details and skills were read.");
    }
    const res: ResumeParseResponse = { ...draft, profile: draft.profile as Record<string, unknown>, textChars: text.length };
    if (m && draft.usedModel) res.model = m.model;
    return res;
  });

  // ---- open-ended answers drafted from profile facts (always reviewed by the user) ----
  app.post("/draft", async (req, reply) => {
    const body = DraftRequestSchema.parse(req.body);
    const profile = profiles.get();
    if (!profile) return reply.code(409).send({ error: "create a profile first" });
    const m = getLlm?.(body.model);
    if (!m) return reply.code(503).send({ error: "no local model configured" });
    const t0 = performance.now();
    try {
      const { firstDraftUnsupported: _first, ...out } = await createDrafter({ llm: m.llm, ...(m.embedder ? { embedder: m.embedder } : {}) }).draft(body, profile);
      const res: DraftResponse = { ...out, model: m.model, ms: performance.now() - t0 };
      return res;
    } catch (e) {
      if (modelDown(e)) return reply.code(503).send({ error: "the local model is not reachable: start Ollama (ollama serve)" });
      throw e;
    }
  });

  // ---- logs (local only, used for evals) ----
  app.post("/log", async (req, reply) => reply.code(201).send({ id: logs.add(req.body as never) }));
  app.get("/log", async (req) => {
    const limit = Number((req.query as { limit?: string }).limit ?? 50);
    return logs.list(Number.isFinite(limit) ? limit : 50);
  });

  return app;
}
