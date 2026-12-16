import { z } from "zod";
import { ExtractedFieldSchema } from "./fields";

export const Method = z.enum(["rule", "memory", "llm", "rag", "none"]);
export type Method = z.infer<typeof Method>;

export const ProposalStatus = z.enum([
  "fill", // high confidence: auto-fill
  "review", // value proposed but needs user review
  "draft", // open-ended answer draft (always reviewed)
  "missing", // field understood/not understood but no profile value: left empty, flagged
  "skipped", // intentionally not touched (password, consent, captcha…)
]);
export type ProposalStatus = z.infer<typeof ProposalStatus>;

export const SourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("profile"), key: z.string() }),
  z.object({ kind: z.literal("answerBank"), question: z.string() }),
  z.object({ kind: z.literal("chunks"), ids: z.array(z.string()) }),
]);
export type Source = z.infer<typeof SourceSchema>;

export const ProposalSchema = z.object({
  fieldId: z.string(),
  /** what to put in the field; for select/radio this is the option *value*; null = leave empty */
  value: z.string().nullable(),
  /** checkbox-group only: option values to check (value then holds their labels joined by ", ") */
  values: z.array(z.string()).optional(),
  /** human-readable value (option label) when it differs from `value` */
  display: z.string().optional(),
  confidence: z.number().min(0).max(1),
  method: Method,
  source: SourceSchema.nullable(),
  status: ProposalStatus,
  /** short explanation, e.g. "autocomplete=email" or "no profile value for workAuth.requiresSponsorship" */
  reason: z.string().optional(),
});
export type Proposal = z.infer<typeof ProposalSchema>;

// ---- API contracts ----

export const MapFieldsRequestSchema = z.object({
  url: z.string().optional(),
  fields: z.array(ExtractedFieldSchema),
  /** job description text scraped from the page, if any (used in later phases) */
  jobDescription: z.string().optional(),
  options: z
    .object({
      useLlm: z.boolean().default(false),
      model: z.string().optional(),
      autoFillThreshold: z.number().min(0).max(1).optional(),
    })
    .default({ useLlm: false }),
});
export type MapFieldsRequest = z.input<typeof MapFieldsRequestSchema>;

export const MapFieldsResponseSchema = z.object({
  proposals: z.array(ProposalSchema),
  stats: z.object({ total: z.number(), byStatus: z.record(z.string(), z.number()), ms: z.number() }),
  model: z.string().optional(),
  warnings: z.array(z.string()).default([]),
});
export type MapFieldsResponse = z.infer<typeof MapFieldsResponseSchema>;

export const LogEntrySchema = z.object({
  url: z.string().optional(),
  platform: z.string().optional(),
  fields: z.array(ExtractedFieldSchema),
  proposals: z.array(ProposalSchema),
  /** what the user finally kept per field (after edits), for evals */
  final: z.array(z.object({ fieldId: z.string(), value: z.string().nullable(), action: z.enum(["accepted", "edited", "skipped"]) })).default([]),
  model: z.string().optional(),
  latencyMs: z.number().optional(),
});
export type LogEntry = z.input<typeof LogEntrySchema>;
