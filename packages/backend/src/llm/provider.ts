export interface Usage {
  promptTokens: number;
  completionTokens: number;
  ms: number;
}

export interface StructuredRequest {
  system: string;
  user: string;
  /** JSON schema the output must follow (enforced by the runtime's grammar sampling) */
  schema: Record<string, unknown>;
  maxTokens?: number;
}

/** A local model that returns JSON constrained by a schema. Implementations must not call remote services. */
export interface LLMProvider {
  readonly name: string;
  generateJson(req: StructuredRequest): Promise<{ json: unknown; usage: Usage }>;
}

export type EmbedKind = "query" | "document";

export interface Embedder {
  readonly name: string;
  embed(texts: string[], kind: EmbedKind): Promise<number[][]>;
}

/** Counts LLM calls and tokens; evals reset it per form. */
export class UsageMeter {
  calls = 0;
  promptTokens = 0;
  completionTokens = 0;
  ms = 0;

  add(u: Usage): void {
    this.calls++;
    this.promptTokens += u.promptTokens;
    this.completionTokens += u.completionTokens;
    this.ms += u.ms;
  }

  reset(): void {
    this.calls = this.promptTokens = this.completionTokens = this.ms = 0;
  }

  snapshot() {
    return { calls: this.calls, promptTokens: this.promptTokens, completionTokens: this.completionTokens, ms: this.ms };
  }
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}
