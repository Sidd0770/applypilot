import { readFileSync } from "node:fs";
import type { ExtractedField } from "@applypilot/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { openDb, type DB } from "./db/db";
import { buildServer } from "./server";

const TOKEN = "test-token-123";
const EXT = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const persona = JSON.parse(readFileSync(new URL("../../../fixtures/profiles/test-persona.json", import.meta.url), "utf8"));
const auth = { "x-applypilot-token": TOKEN };

let db: DB;
let app: FastifyInstance;

beforeEach(() => {
  db = openDb(":memory:");
  app = buildServer({ db, token: TOKEN });
});
afterEach(async () => {
  await app.close();
  db.close();
});

const field = (id: string, label: string): ExtractedField => ({ id, label, widget: "text", required: false, options: [], framePath: [], inShadowDom: false });

describe("security", () => {
  it("serves /health without a token", async () => {
    const r = await app.inject({ method: "GET", url: "/health" });
    expect(r.statusCode).toBe(200);
  });

  it("rejects requests without a valid token", async () => {
    expect((await app.inject({ method: "GET", url: "/profile" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/profile", headers: { "x-applypilot-token": "nope" } })).statusCode).toBe(401);
  });

  it("rejects web-page origins, even with the token", async () => {
    const r = await app.inject({ method: "GET", url: "/profile", headers: { ...auth, origin: "https://evil.example" } });
    expect(r.statusCode).toBe(403);
  });

  it("answers CORS preflight for the extension origin only", async () => {
    const ok = await app.inject({ method: "OPTIONS", url: "/map-fields", headers: { origin: EXT } });
    expect(ok.statusCode).toBe(204);
    expect(ok.headers["access-control-allow-origin"]).toBe(EXT);
    const bad = await app.inject({ method: "OPTIONS", url: "/map-fields", headers: { origin: "http://localhost:3000" } });
    expect(bad.statusCode).toBe(403);
  });
});

describe("/profile", () => {
  it("supports create, read, validate, answers and delete", async () => {
    expect((await app.inject({ method: "GET", url: "/profile", headers: auth })).statusCode).toBe(404);

    const put = await app.inject({ method: "PUT", url: "/profile", headers: auth, payload: persona });
    expect(put.statusCode).toBe(200);
    expect(put.json().identity.firstName).toBe("Jordan");

    const got = await app.inject({ method: "GET", url: "/profile", headers: auth });
    expect(got.json().experience).toHaveLength(2);

    const bad = await app.inject({ method: "PUT", url: "/profile", headers: auth, payload: { identity: { firstName: "X" } } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe("validation failed");

    const ans = await app.inject({ method: "POST", url: "/profile/answers", headers: auth, payload: { question: "Notice period?", answer: "2 weeks" } });
    expect(ans.json().answerBank.map((a: { question: string }) => a.question)).toContain("Notice period?");

    expect((await app.inject({ method: "DELETE", url: "/profile", headers: auth })).statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: "/profile", headers: auth })).statusCode).toBe(404);
  });
});

describe("/map-fields", () => {
  it("requires a profile, then returns proposals with stats", async () => {
    const body = { fields: [field("f1", "Email"), field("f2", "Salary expectations")] };
    expect((await app.inject({ method: "POST", url: "/map-fields", headers: auth, payload: body })).statusCode).toBe(409);

    await app.inject({ method: "PUT", url: "/profile", headers: auth, payload: persona });
    const r = await app.inject({ method: "POST", url: "/map-fields", headers: auth, payload: body });
    expect(r.statusCode).toBe(200);
    const { proposals, stats } = r.json();
    expect(proposals[0]).toMatchObject({ fieldId: "f1", value: "jordan.rivera@example.com", status: "fill" });
    expect(proposals[1]).toMatchObject({ fieldId: "f2", value: null, status: "missing" });
    expect(stats.byStatus).toEqual({ fill: 1, missing: 1 });
  });

  it("validates the request body", async () => {
    const r = await app.inject({ method: "POST", url: "/map-fields", headers: auth, payload: { fields: [{ id: 1 }] } });
    expect(r.statusCode).toBe(400);
  });
});

describe("/log", () => {
  it("stores and lists fill logs", async () => {
    const entry = {
      url: "https://boards.example.com/job/1",
      fields: [field("f1", "Email")],
      proposals: [{ fieldId: "f1", value: "a@b.c", confidence: 0.98, method: "rule", source: { kind: "profile", key: "contact.email" }, status: "fill" }],
      final: [{ fieldId: "f1", value: "a@b.c", action: "accepted" }],
    };
    const r = await app.inject({ method: "POST", url: "/log", headers: auth, payload: entry });
    expect(r.statusCode).toBe(201);
    const list = (await app.inject({ method: "GET", url: "/log?limit=10", headers: auth })).json();
    expect(list).toHaveLength(1);
    expect(list[0].entry.final[0].action).toBe("accepted");
  });
});

describe("/documents", () => {
  it("uploads a resume, links it in the profile and serves it back", async () => {
    const pdf = Buffer.from("%PDF-1.4 fake resume");
    const noProfile = await app.inject({ method: "POST", url: "/documents?kind=resume&filename=cv.pdf", headers: { ...auth, "content-type": "application/pdf" }, payload: pdf });
    expect(noProfile.statusCode).toBe(409);

    await app.inject({ method: "PUT", url: "/profile", headers: auth, payload: persona });
    const up = await app.inject({ method: "POST", url: "/documents?kind=resume&filename=Jordan%20CV.pdf", headers: { ...auth, "content-type": "application/pdf" }, payload: pdf });
    expect(up.statusCode).toBe(201);
    const { id } = up.json();
    expect((await app.inject({ method: "GET", url: "/profile", headers: auth })).json().documents.resume).toEqual({ id, filename: "Jordan CV.pdf", mime: "application/pdf" });

    const got = await app.inject({ method: "GET", url: `/documents/${id}`, headers: auth });
    expect(got.statusCode).toBe(200);
    expect(got.rawPayload.equals(pdf)).toBe(true);
    expect(decodeURIComponent(got.headers["x-filename"] as string)).toBe("Jordan CV.pdf");

    // replacing deletes the old file
    const up2 = await app.inject({ method: "POST", url: "/documents?kind=resume&filename=v2.pdf", headers: { ...auth, "content-type": "application/pdf" }, payload: pdf });
    expect((await app.inject({ method: "GET", url: `/documents/${id}`, headers: auth })).statusCode).toBe(404);
    expect(up2.json().filename).toBe("v2.pdf");
  });

  it("validates kind, filename and body", async () => {
    await app.inject({ method: "PUT", url: "/profile", headers: auth, payload: persona });
    const h = { ...auth, "content-type": "application/pdf" };
    expect((await app.inject({ method: "POST", url: "/documents?kind=photo&filename=a.pdf", headers: h, payload: Buffer.from("x") })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/documents?kind=resume", headers: h, payload: Buffer.from("x") })).statusCode).toBe(400);
  });
});

describe("/resume/parse and /draft", () => {
  const pdf = readFileSync(new URL("../../../fixtures/profiles/test-persona-resume.pdf", import.meta.url));
  const fakeLlm = (answer: unknown, fail = false) => ({
    name: "fake",
    async generateJson() {
      if (fail) throw new Error("fetch failed (ECONNREFUSED 127.0.0.1:11434)");
      return { json: answer, usage: { promptTokens: 1, completionTokens: 1, ms: 1 } };
    },
  });
  const withLlm = (answer: unknown, fail = false) => {
    void app.close();
    app = buildServer({ db, token: TOKEN, getLlm: () => ({ llm: fakeLlm(answer, fail), model: "fake:1b" }) });
  };

  it("parses an uploaded PDF into a draft without saving anything", async () => {
    withLlm({ entries: [] });
    const r = await app.inject({ method: "POST", url: "/resume/parse?filename=cv.pdf", headers: { ...auth, "content-type": "application/pdf" }, payload: pdf });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.profile.identity).toMatchObject({ firstName: "Jordan", lastName: "Rivera" });
    expect(body.profile.contact.email).toBe("jordan.rivera@example.com");
    expect(body.usedModel).toBe(true);
    expect(body.model).toBe("fake:1b");
    expect((await app.inject({ method: "GET", url: "/profile", headers: auth })).statusCode).toBe(404);
  });

  it("falls back to the deterministic parts when the model is down, and rejects bad input", async () => {
    withLlm(null, true);
    const r = await app.inject({ method: "POST", url: "/resume/parse?filename=cv.pdf", headers: { ...auth, "content-type": "application/pdf" }, payload: pdf });
    expect(r.statusCode).toBe(200);
    expect(r.json().usedModel).toBe(false);
    expect(r.json().warnings[0]).toMatch(/not reachable/);
    const empty = await app.inject({ method: "POST", url: "/resume/parse", headers: { ...auth, "content-type": "text/plain" }, payload: "hi" });
    expect(empty.statusCode).toBe(422);
  });

  it("drafts from the stored profile; needs a profile and a model", async () => {
    const ask = () => app.inject({ method: "POST", url: "/draft", headers: auth, payload: { question: "Why do you want this role?", company: "Acme" } });
    expect((await ask()).statusCode).toBe(409); // no profile yet
    await app.inject({ method: "PUT", url: "/profile", headers: auth, payload: persona });
    expect((await ask()).statusCode).toBe(503); // no model configured
    withLlm({ answer: "At Lumen Analytics I cut ticket handling time by 18%." });
    const r = await ask();
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ answer: "At Lumen Analytics I cut ticket handling time by 18%.", unsupported: [], model: "fake:1b" });
    expect(r.json().sources.length).toBeGreaterThan(0);
    // nothing was written to the profile
    expect((await app.inject({ method: "GET", url: "/profile", headers: auth })).json().answerBank).toEqual(persona.answerBank);
    withLlm(null, true);
    expect((await ask()).statusCode).toBe(503); // model unreachable
  });
});
