import type { KeyMapper } from "@applypilot/core";
import { createLlmKeyMapper } from "./mapper";
import { OllamaEmbedder, OllamaLLM } from "./ollama";
import type { UsageMeter } from "./provider";

export * from "./provider";
export * from "./ollama";
export * from "./mapper";

export interface OllamaMapperConfig {
  model: string;
  baseUrl?: string;
  embedModel?: string;
  numCtx?: number;
  meter?: UsageMeter;
}

/** Ollama-backed key mapper: nomic-embed-text ranks candidate keys, the LLM selects among them. */
export function ollamaMapper(c: OllamaMapperConfig): KeyMapper {
  const base = c.baseUrl === undefined ? {} : { baseUrl: c.baseUrl };
  const llm = new OllamaLLM({ ...base, model: c.model, ...(c.numCtx ? { numCtx: c.numCtx } : {}) });
  const embedder = new OllamaEmbedder({ ...base, model: c.embedModel ?? "nomic-embed-text" });
  return createLlmKeyMapper({ llm, embedder, ...(c.meter ? { meter: c.meter } : {}) });
}
