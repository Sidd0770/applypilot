import { readFileSync } from "node:fs";
import { mapFields } from "@applypilot/core";
import { ProfileSchema, type ExtractedField } from "@applypilot/shared";
import { describe, expect, it, vi } from "vitest";
import { buildSchema, createLlmKeyMapper, VERIFY_PROMPT } from "./mapper";
import { assertLoopback, listLocalModels, OllamaEmbedder, OllamaLLM } from "./ollama";
import { cosine, UsageMeter, type Embedder, type LLMProvider, type StructuredRequest } from "./provider";

const persona = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../../../../fixtures/profiles/test-persona.json", import.meta.url), "utf8")));

let n = 0;
const field = (label: string, extra: Partial<ExtractedField> = {}): ExtractedField => ({
  id: `m${++n}`,
  widget: "text",
  label,
  required: false,
  options: [],
  framePath: [],
  inShadowDom: false,
  ...extra,
});

/** Scripted LLM: answers by looking up the field label in `answers`. Records requests. */
class FakeLLM implements LLMProvider {
  readonly name = "fake";
  requests: StructuredRequest[] = [];
  verifyRequests: StructuredRequest[] = [];
  constructor(
    private answers: Record<string, { key: string; confidence: number }>,
    /** labels the verifier rejects */
    private reject: string[] = [],
  ) {}
  async generateJson(req: StructuredRequest) {
    if (req.system === VERIFY_PROMPT) {
      this.verifyRequests.push(req);
      const out: Record<string, boolean> = {};
      for (const m of req.user.matchAll(/id=(\S+) \| question: "([^"]+)"/g)) out[m[1]!] = !this.reject.includes(m[2]!);
      return { json: out, usage: { promptTokens: 50, completionTokens: 10, ms: 2 } };
    }
    this.requests.push(req);
    const out: Record<string, unknown> = {};
    for (const m of req.user.matchAll(/id=(\S+) \| label: "([^"]+)"/g)) out[m[1]!] = this.answers[m[2]!] ?? { key: "NONE", confidence: 0.9 };
    return { json: out, usage: { promptTokens: 100, completionTokens: 20, ms: 5 } };
  }
}

/** Bag-of-letters embedder: deterministic, good enough to rank obvious matches. */
class FakeEmbedder implements Embedder {
  readonly name = "fake-embed";
  async embed(texts: string[]) {
    return texts.map((t) => {
      const v = new Array(26).fill(0);
      for (const ch of t.toLowerCase()) if (ch >= "a" && ch <= "z") v[ch.charCodeAt(0) - 97]++;
      return v;
    });
  }
}

describe("buildSchema", () => {
  it("restricts each field to its own candidate keys plus NONE", () => {
    const s = buildSchema(new Map([["f1", ["contact.email", "contact.phone"]]])) as {
      properties: Record<string, { properties: { key: { enum: string[] } } }>;
      required: string[];
    };
    expect(s.properties.f1!.properties.key.enum).toEqual(["contact.email", "contact.phone", "NONE"]);
    expect(s.required).toEqual(["f1"]);
  });
});

describe("createLlmKeyMapper", () => {
  it("maps leftovers through the model and reads values from the profile", async () => {
    const llm = new FakeLLM({ "Alma mater": { key: "education.latest.school", confidence: 0.9 } });
    const meter = new UsageMeter();
    const mapper = createLlmKeyMapper({ llm, meter });
    const [p] = await mapFields([field("Alma mater")], persona, { mapper });
    expect(p).toMatchObject({ value: "University of Texas at Austin", method: "llm", source: { kind: "profile", key: "education.latest.school" } });
    expect(p!.confidence).toBeCloseTo(0.9 * 0.84); // default scale keeps LLM picks below the auto-fill bar
    expect(p!.status).toBe("review");
    expect(meter.calls).toBe(2); // select + verify
  });

  it("never auto-fills a model pick by default, even at confidence 1", async () => {
    const llm = new FakeLLM({ "Alma mater": { key: "education.latest.school", confidence: 1 } });
    const [p] = await mapFields([field("Alma mater")], persona, { mapper: createLlmKeyMapper({ llm }) });
    expect(p!.status).toBe("review");
  });

  it("drops picks the verifier rejects, and only verifies picks that have a value", async () => {
    const llm = new FakeLLM(
      {
        "What should we call you?": { key: "contact.email", confidence: 0.9 },
        "Alma mater": { key: "education.latest.school", confidence: 0.9 },
        Salary: { key: "preferences.salaryExpectation", confidence: 0.9 },
      },
      ["What should we call you?"],
    );
    const ps = await mapFields([field("What should we call you?"), field("Alma mater"), field("Salary")], persona, { mapper: createLlmKeyMapper({ llm }) });
    expect(ps[0]).toMatchObject({ value: null, status: "missing", reason: "verification rejected contact.email" });
    expect(ps[1]!.value).toBe("University of Texas at Austin");
    expect(ps[2]).toMatchObject({ value: null, status: "missing" }); // key fine, but profile has no salary
    expect(llm.verifyRequests[0]!.user).not.toContain("Salary");
    expect(llm.verifyRequests[0]!.user).toContain('proposed answer: "jordan.rivera@example.com"');
  });

  it("shows the verifier the option that would be selected, not the raw profile value", async () => {
    const opts = [
      { value: "", label: "—" },
      { value: "q2", label: "Bachelor's degree" },
      { value: "q3", label: "Master's degree" },
    ];
    const llm = new FakeLLM({ "Highest qualification": { key: "education.latest.degree", confidence: 0.9 } });
    const [p] = await mapFields([field("Highest qualification", { widget: "select", options: opts })], persona, { mapper: createLlmKeyMapper({ llm }) });
    expect(llm.verifyRequests[0]!.user).toContain(`proposed answer: "Bachelor's degree"`);
    expect(p).toMatchObject({ value: "q2", display: "Bachelor's degree" });
  });

  it("can skip verification (for ablation)", async () => {
    const llm = new FakeLLM({ "What should we call you?": { key: "contact.email", confidence: 0.9 } }, ["What should we call you?"]);
    const [p] = await mapFields([field("What should we call you?")], persona, { mapper: createLlmKeyMapper({ llm, verify: false }) });
    expect(p!.value).toBe("jordan.rivera@example.com");
    expect(llm.verifyRequests).toHaveLength(0);
  });

  it("treats NONE, off-list keys and garbage confidence safely", async () => {
    const llm = new FakeLLM({
      Nationality: { key: "NONE", confidence: 0.9 },
      "Tax ID": { key: "contact.ssn", confidence: 1 },
      Phone: { key: "contact.phone", confidence: 85 },
    });
    const mapper = createLlmKeyMapper({ llm });
    const choices = await mapper([field("Nationality"), field("Tax ID"), field("Phone")], persona);
    expect(choices[0]).toMatchObject({ key: null, note: "model chose NONE" });
    expect(choices[1]).toMatchObject({ key: null, note: "model returned invalid key contact.ssn" });
    expect(choices[2]!.key).toBe("contact.phone");
    expect(choices[2]!.confidence).toBeCloseTo(0.85 * 0.84); // percent normalised to 0..1
  });

  it("batches fields and sends only the top-k candidate keys per field", async () => {
    const llm = new FakeLLM({});
    const mapper = createLlmKeyMapper({ llm, embedder: new FakeEmbedder(), batchSize: 2, topK: 3 });
    // (all NONE → nothing to verify)
    await mapper([field("a"), field("b"), field("c")], persona);
    expect(llm.requests).toHaveLength(2);
    const schema = llm.requests[0]!.schema as { properties: Record<string, { properties: { key: { enum: string[] } } }> };
    for (const p of Object.values(schema.properties)) expect(p.properties.key.enum).toHaveLength(4);
    // the prompt lists only the union of candidates, not the whole profile
    expect(llm.requests[0]!.user.match(/^- [a-z]/gm)!.length).toBeLessThanOrEqual(3 * 2 + 2);
  });

  it("only offers document keys to file inputs", async () => {
    const llm = new FakeLLM({});
    await createLlmKeyMapper({ llm })([field("Attach", { widget: "file" })], persona);
    const enumKeys = (llm.requests[0]!.schema as { properties: Record<string, { properties: { key: { enum: string[] } } }> }).properties;
    expect(Object.values(enumKeys)[0]!.properties.key.enum.every((k) => k === "NONE" || k.startsWith("documents."))).toBe(true);
  });

  it("turns a model failure into flagged, empty fields", async () => {
    const llm: LLMProvider = { name: "broken", generateJson: async () => Promise.reject(new Error("connect ECONNREFUSED")) };
    const [p] = await mapFields([field("Alma mater")], persona, { mapper: createLlmKeyMapper({ llm }) });
    expect(p).toMatchObject({ value: null, status: "missing" });
    expect(p!.reason).toMatch(/^model error/);
  });
});

const TAGS = { models: [{ name: "qwen3:4b" }, { name: "llama3.2:3b" }, { name: "nomic-embed-text:latest" }, { name: "deepseek-v3.1:671b", remote_host: "https://ollama.com:443" }] };

/** fetch mock that serves /api/tags and delegates everything else to `handler`; returns calls to the handler only */
function ollamaFetch(handler: () => Response) {
  const calls: RequestInit[] = [];
  const f = vi.fn(async (url: unknown, init?: RequestInit) => {
    if (String(url).endsWith("/api/tags")) return Response.json(TAGS);
    calls.push(init!);
    return handler();
  });
  return { fetch: f as unknown as typeof fetch, calls };
}

describe("Ollama adapter", () => {
  it("refuses cloud / remote models even though the server is local", async () => {
    expect(() => new OllamaLLM({ model: "deepseek-v3.1:671b-cloud" })).toThrow(/cloud/);
    const { fetch: f } = ollamaFetch(() => Response.json({}));
    const remote = new OllamaLLM({ model: "deepseek-v3.1:671b", fetch: f });
    await expect(remote.generateJson({ system: "s", user: "u", schema: {} })).rejects.toThrow(/remote model/);
    const missing = new OllamaLLM({ model: "gemma3:4b", fetch: f });
    await expect(missing.generateJson({ system: "s", user: "u", schema: {} })).rejects.toThrow(/not installed/);
    expect(await listLocalModels(undefined, f)).toEqual(["qwen3:4b", "llama3.2:3b", "nomic-embed-text:latest"]);
  });

  it("refuses non-local servers", () => {
    expect(() => assertLoopback("http://127.0.0.1:11434")).not.toThrow();
    expect(() => assertLoopback("http://localhost:11434")).not.toThrow();
    expect(() => assertLoopback("https://api.example.com")).toThrow(/non-local/);
    expect(() => new OllamaLLM({ model: "x", baseUrl: "http://10.0.0.5:11434" })).toThrow();
  });

  it("sends a schema-constrained, deterministic chat request and parses the JSON reply", async () => {
    const m = ollamaFetch(() => Response.json({ message: { content: '{"f1":{"key":"NONE","confidence":0.5}}' }, prompt_eval_count: 321, eval_count: 12 }));
    const llm = new OllamaLLM({ model: "qwen3:4b", fetch: m.fetch });
    const { json, usage } = await llm.generateJson({ system: "s", user: "u", schema: { type: "object" } });
    expect(json).toEqual({ f1: { key: "NONE", confidence: 0.5 } });
    expect(usage).toMatchObject({ promptTokens: 321, completionTokens: 12 });
    const body = JSON.parse(m.calls[0]!.body as string);
    expect(body).toMatchObject({ model: "qwen3:4b", stream: false, think: false, format: { type: "object" }, options: { temperature: 0, num_ctx: 2048 } });
  });

  it("omits the think flag for models that do not support it, and reports bad JSON", async () => {
    const m = ollamaFetch(() => Response.json({ message: { content: "not json" } }));
    const llm = new OllamaLLM({ model: "llama3.2:3b", fetch: m.fetch });
    await expect(llm.generateJson({ system: "s", user: "u", schema: {} })).rejects.toThrow(/non-JSON/);
    expect(JSON.parse(m.calls[0]!.body as string)).not.toHaveProperty("think");
  });

  it("embeds with nomic task prefixes", async () => {
    const m = ollamaFetch(() => Response.json({ embeddings: [[1, 0]] }));
    const e = new OllamaEmbedder({ fetch: m.fetch });
    expect(await e.embed(["hi"], "query")).toEqual([[1, 0]]);
    expect(JSON.parse(m.calls[0]!.body as string).input).toEqual(["search_query: hi"]);
  });

  it("cosine similarity", () => {
    expect(cosine([1, 0], [1, 0])).toBe(1);
    expect(cosine([1, 0], [0, 1])).toBe(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });
});
