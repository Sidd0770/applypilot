import type { Embedder, EmbedKind, LLMProvider, StructuredRequest, Usage } from "./provider";

export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** Hard privacy guard: profile data may only ever be sent to a model server on this machine. */
export function assertLoopback(baseUrl: string): URL {
  const url = new URL(baseUrl);
  if (!LOOPBACK.has(url.hostname)) throw new Error(`refusing non-local model server ${url.hostname}: inference must stay on this machine`);
  return url;
}

type FetchFn = typeof fetch;

interface ClientOpts {
  baseUrl?: string;
  fetch?: FetchFn;
  timeoutMs?: number;
}

async function post<T>(opts: Required<ClientOpts>, path: string, body: unknown): Promise<T> {
  const res = await opts.fetch(new URL(path, opts.baseUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(opts.timeoutMs),
  });
  if (!res.ok) throw new Error(`ollama ${path} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

function resolve(opts: ClientOpts): Required<ClientOpts> {
  const baseUrl = opts.baseUrl ?? DEFAULT_OLLAMA_URL;
  assertLoopback(baseUrl);
  return { baseUrl, fetch: opts.fetch ?? fetch, timeoutMs: opts.timeoutMs ?? 120_000 };
}

export interface OllamaLLMOptions extends ClientOpts {
  model: string;
  /** context window; 2048 keeps a 4B Q4 model + KV cache inside 4 GB VRAM */
  numCtx?: number;
  temperature?: number;
  keepAlive?: string;
  /** reasoning models (qwen3…) can be told not to think; leave undefined for models without the flag */
  think?: boolean;
}

interface ChatResponse {
  message: { content: string };
  prompt_eval_count?: number;
  eval_count?: number;
  total_duration?: number;
}

/** Thinking is pure latency for key selection; only models that support the flag get it. */
export function defaultThink(model: string): boolean | undefined {
  return /^(qwen3|deepseek-r1|magistral)/.test(model) ? false : undefined;
}

interface TagsResponse {
  models: { name: string; remote_host?: string; remote_model?: string }[];
}

const CLOUD_NAME_RE = /(^|[:\-])cloud($|[:\-])/i;

/**
 * Ollama "cloud" models are proxied by the local server to ollama.com, so a loopback URL is not
 * enough: refuse any model whose name or metadata says it runs remotely.
 */
export async function assertLocalModel(client: { baseUrl: string; fetch: FetchFn }, model: string): Promise<void> {
  if (CLOUD_NAME_RE.test(model)) throw new Error(`refusing cloud model ${model}: inference must stay on this machine`);
  const res = await client.fetch(new URL("/api/tags", client.baseUrl), { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`ollama /api/tags ${res.status}`);
  const { models } = (await res.json()) as TagsResponse;
  const entry = models.find((m) => m.name === model || m.name === `${model}:latest`);
  if (!entry) throw new Error(`model ${model} is not installed (run: ollama pull ${model})`);
  if (entry.remote_host || entry.remote_model) throw new Error(`refusing remote model ${model} (${entry.remote_host ?? "remote"}): inference must stay on this machine`);
}

export class OllamaLLM implements LLMProvider {
  readonly name: string;
  private client: Required<ClientOpts>;
  private verified: Promise<void> | undefined;

  constructor(private opts: OllamaLLMOptions) {
    if (CLOUD_NAME_RE.test(opts.model)) throw new Error(`refusing cloud model ${opts.model}: inference must stay on this machine`);
    this.client = resolve(opts);
    this.name = `ollama:${opts.model}`;
  }

  async generateJson(req: StructuredRequest): Promise<{ json: unknown; usage: Usage }> {
    this.verified ??= assertLocalModel(this.client, this.opts.model).catch((e) => {
      this.verified = undefined; // allow retry after e.g. starting Ollama
      throw e;
    });
    await this.verified;
    const think = this.opts.think ?? defaultThink(this.opts.model);
    const t0 = performance.now();
    const res = await post<ChatResponse>(this.client, "/api/chat", {
      model: this.opts.model,
      stream: false,
      format: req.schema,
      keep_alive: this.opts.keepAlive ?? "15m",
      ...(think === undefined ? {} : { think }),
      options: {
        temperature: this.opts.temperature ?? 0,
        num_ctx: this.opts.numCtx ?? 2048,
        num_predict: req.maxTokens ?? 400,
        seed: 7,
      },
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.user },
      ],
    });
    const usage: Usage = {
      promptTokens: res.prompt_eval_count ?? 0,
      completionTokens: res.eval_count ?? 0,
      ms: performance.now() - t0,
    };
    let json: unknown;
    try {
      json = JSON.parse(res.message.content);
    } catch {
      throw new Error(`model returned non-JSON: ${res.message.content.slice(0, 200)}`);
    }
    return { json, usage };
  }
}

export interface OllamaEmbedderOptions extends ClientOpts {
  model?: string;
  /** run on CPU (default) so a 4 GB GPU keeps the LLM resident instead of swapping models */
  cpu?: boolean;
}

/** nomic-embed-text expects task prefixes. */
const PREFIX: Record<string, Record<EmbedKind, string>> = {
  "nomic-embed-text": { query: "search_query: ", document: "search_document: " },
};

export class OllamaEmbedder implements Embedder {
  readonly name: string;
  private client: Required<ClientOpts>;
  private model: string;
  private cpu: boolean;
  private verified: Promise<void> | undefined;

  constructor(opts: OllamaEmbedderOptions = {}) {
    this.client = resolve(opts);
    this.cpu = opts.cpu ?? true;
    this.model = opts.model ?? "nomic-embed-text";
    if (CLOUD_NAME_RE.test(this.model)) throw new Error(`refusing cloud model ${this.model}`);
    this.name = `ollama:${this.model}`;
  }

  async embed(texts: string[], kind: EmbedKind): Promise<number[][]> {
    if (texts.length === 0) return [];
    this.verified ??= assertLocalModel(this.client, this.model).catch((e) => {
      this.verified = undefined;
      throw e;
    });
    await this.verified;
    const prefix = PREFIX[this.model.split(":")[0]!]?.[kind] ?? "";
    const res = await post<{ embeddings: number[][] }>(this.client, "/api/embed", {
      model: this.model,
      input: texts.map((t) => prefix + t),
      keep_alive: "15m",
      ...(this.cpu ? { options: { num_gpu: 0 } } : {}),
    });
    return res.embeddings;
  }
}

export async function listLocalModels(baseUrl = DEFAULT_OLLAMA_URL, f: FetchFn = fetch): Promise<string[]> {
  assertLoopback(baseUrl);
  const res = await f(new URL("/api/tags", baseUrl), { signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`ollama /api/tags ${res.status}`);
  const body = (await res.json()) as TagsResponse;
  // never offer remote/cloud models
  return body.models.filter((m) => !m.remote_host && !m.remote_model && !CLOUD_NAME_RE.test(m.name)).map((m) => m.name);
}
