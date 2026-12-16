import type { KeyChoice, KeyMapper } from "@applypilot/core";
import { describeKey, getProfileValue, matchOption, SCALAR_PROFILE_KEYS, type ExtractedField, type Profile } from "@applypilot/shared";
import { cosine, type Embedder, type LLMProvider, UsageMeter } from "./provider";

export interface LlmMapperOptions {
  llm: LLMProvider;
  /** ranks profile keys per field so only a small, relevant slice goes into the prompt */
  embedder?: Embedder;
  batchSize?: number;
  /** candidate keys per field */
  topK?: number;
  meter?: UsageMeter;
  /**
   * Model self-confidence is uncalibrated, and the eval set is too small to calibrate it, so by default
   * LLM picks are scaled below the 0.85 auto-fill bar: they are always shown for review, never auto-filled.
   */
  confidenceScale?: number;
  /** second pass: show the model the stored value and ask whether it really answers the field (default true) */
  verify?: boolean;
}

export const SYSTEM_PROMPT = `You map fields of a job application form to keys of the applicant's stored profile.
For each form field choose the ONE profile key whose value correctly answers that field, or "NONE".
Rules:
- Choose a key only if it means the same thing the field asks for. Similar is not enough:
  country of residence is not nationality or citizenship; a past job is not the current employer;
  a graduation date is not years of experience; a phone number is not a country code.
- Never choose a key just because it has a value. If no key answers the field, choose "NONE".
- A key marked (not provided) can still be the right answer; choose it if it matches.
- For yes/no questions, choose the key whose yes/no value answers the question.
- confidence is a number from 0 to 1: how sure you are that the key answers the field.`;

export const VERIFY_PROMPT = `You check proposed answers on a job application form.
For each item you get a form question and a proposed answer taken from the applicant's profile
(with what that profile entry means). Answer true only if the proposed answer is a correct, direct
answer to that exact question. Answer false if it answers a different question, even a related one
(e.g. an email is not a name, a country of residence is not a date of birth or nationality,
a company name is not a number of years, willingness to relocate is not willingness to work onsite).`;

const NONE = "NONE";

function fieldText(f: ExtractedField): string {
  const parts = [f.label];
  if (f.section) parts.push(`(section: ${f.section})`);
  const opts = f.options.map((o) => o.label).filter(Boolean);
  if (opts.length) parts.push(`options: ${opts.slice(0, 8).join(", ")}`);
  if (f.helpText) parts.push(f.helpText);
  return parts.join(" ");
}

function candidatePool(f: ExtractedField): string[] {
  return SCALAR_PROFILE_KEYS.filter((k) => (f.widget === "file") === k.startsWith("documents."));
}

function preview(profile: Profile, key: string, label: string): string {
  const v = getProfileValue(profile, key, { label });
  if (v === undefined || v === "") return "(not provided)";
  if (typeof v === "boolean") return v ? "yes" : "no";
  const s = v.replace(/\s+/g, " ");
  return JSON.stringify(s.length > 60 ? `${s.slice(0, 57)}...` : s);
}

/** Exported for tests: the JSON schema with a per-field enum of allowed keys. */
export function buildSchema(candidates: Map<string, string[]>): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const [fid, keys] of candidates) {
    properties[fid] = {
      type: "object",
      properties: { key: { type: "string", enum: [...keys, NONE] }, confidence: { type: "number" } },
      required: ["key", "confidence"],
    };
  }
  return { type: "object", properties, required: [...candidates.keys()] };
}

export function buildUserPrompt(batch: ExtractedField[], candidates: Map<string, string[]>, profile: Profile): string {
  const keys = [...new Set(batch.flatMap((f) => candidates.get(f.id) ?? []))];
  const label = batch[0]?.label ?? "";
  const lines = ["Profile keys (key | meaning | stored value):"];
  for (const k of keys) lines.push(`- ${k} | ${describeKey(k)} | ${preview(profile, k, label)}`);
  lines.push("", "Form fields:");
  for (const f of batch) {
    const opts = f.options.map((o) => o.label).filter(Boolean);
    lines.push(
      `- id=${f.id} | label: ${JSON.stringify(f.label)} | type: ${f.widget}${f.section ? ` | section: ${JSON.stringify(f.section)}` : ""}${
        opts.length ? ` | options: ${opts.slice(0, 8).join("; ")}` : ""
      }`,
    );
  }
  lines.push("", `Return a JSON object with one entry per field id (${batch.map((f) => f.id).join(", ")}).`);
  return lines.join("\n");
}

/** What would actually be entered: for option widgets the matched option's label, else the profile value. */
function proposedAnswer(field: ExtractedField, profile: Profile, key: string): string | null {
  if (field.options.length === 0) return preview(profile, key, field.label);
  const v = getProfileValue(profile, key, { label: field.label });
  if (v === undefined) return null;
  if (field.widget === "checkbox-group" && typeof v === "string") {
    const labels = v.split(/\s*,\s*/).map((x) => matchOption(x, field.options)?.option.label).filter(Boolean);
    return labels.length ? JSON.stringify(labels.join(", ")) : null;
  }
  const hit = matchOption(v, field.options);
  return hit ? JSON.stringify(hit.option.label) : null;
}

export function buildVerifyPrompt(items: { field: ExtractedField; key: string; answer: string }[]): string {
  const lines = ["Items:"];
  for (const { field, key, answer } of items) {
    const opts = field.options.map((o) => o.label).filter(Boolean);
    lines.push(
      `- id=${field.id} | question: ${JSON.stringify(field.label)}${opts.length ? ` (options: ${opts.slice(0, 8).join("; ")})` : ""} | proposed answer: ${answer} | profile entry: ${describeKey(key)}`,
    );
  }
  lines.push("", `Return a JSON object mapping each id (${items.map((i) => i.field.id).join(", ")}) to true or false.`);
  return lines.join("\n");
}

export function createLlmKeyMapper(o: LlmMapperOptions): KeyMapper {
  const batchSize = o.batchSize ?? 4;
  const topK = o.topK ?? 8;
  const scale = o.confidenceScale ?? 0.84;
  const verify = o.verify ?? true;
  const keyVecs = new Map<string, number[]>();

  /** Reject picks whose stored value does not actually answer the question. */
  async function verifyChoices(batch: ExtractedField[], picked: KeyChoice[], profile: Profile): Promise<KeyChoice[]> {
    const items = picked
      .filter((c): c is KeyChoice & { key: string } => c.key !== null)
      .map((c) => {
        const field = batch.find((f) => f.id === c.fieldId)!;
        return { field, key: c.key, answer: getProfileValue(profile, c.key, { label: field.label }) === undefined ? null : proposedAnswer(field, profile, c.key) };
      })
      // no value, or no matching option: the pipeline leaves the field empty anyway
      .filter((i): i is { field: ExtractedField; key: string; answer: string } => i.answer !== null);
    if (items.length === 0) return picked; // nothing with a value to check (missing values are left empty anyway)
    const { json, usage } = await o.llm.generateJson({
      system: VERIFY_PROMPT,
      user: buildVerifyPrompt(items),
      schema: { type: "object", properties: Object.fromEntries(items.map((i) => [i.field.id, { type: "boolean" }])), required: items.map((i) => i.field.id) },
      maxTokens: 20 + 12 * items.length,
    });
    o.meter?.add(usage);
    const verdict = (json ?? {}) as Record<string, unknown>;
    return picked.map((c) => {
      if (!items.some((i) => i.field.id === c.fieldId)) return c;
      return verdict[c.fieldId] === true ? c : { fieldId: c.fieldId, key: null, confidence: 0, note: `verification rejected ${c.key}` };
    });
  }

  async function rank(fields: ExtractedField[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (!o.embedder) {
      for (const f of fields) out.set(f.id, candidatePool(f));
      return out;
    }
    const missing = SCALAR_PROFILE_KEYS.filter((k) => !keyVecs.has(k));
    if (missing.length) {
      const vecs = await o.embedder.embed(missing.map((k) => `${describeKey(k)} (${k})`), "document");
      missing.forEach((k, i) => keyVecs.set(k, vecs[i]!));
    }
    const fvecs = await o.embedder.embed(fields.map(fieldText), "query");
    fields.forEach((f, i) => {
      const pool = candidatePool(f);
      const scored = pool.map((k) => [k, cosine(fvecs[i]!, keyVecs.get(k)!)] as const).sort((a, b) => b[1] - a[1]);
      out.set(f.id, scored.slice(0, topK).map(([k]) => k));
    });
    return out;
  }

  return async (fields, profile) => {
    const choices: KeyChoice[] = [];
    const candidates = await rank(fields);
    for (let i = 0; i < fields.length; i += batchSize) {
      const batch = fields.slice(i, i + batchSize);
      const batchCands = new Map(batch.map((f) => [f.id, candidates.get(f.id)!]));
      try {
        const { json, usage } = await o.llm.generateJson({
          system: SYSTEM_PROMPT,
          user: buildUserPrompt(batch, batchCands, profile),
          schema: buildSchema(batchCands),
          maxTokens: 30 + 30 * batch.length,
        });
        o.meter?.add(usage);
        const obj = (json ?? {}) as Record<string, { key?: unknown; confidence?: unknown } | undefined>;
        const picked: KeyChoice[] = [];
        for (const f of batch) {
          const ans = obj[f.id];
          const key = typeof ans?.key === "string" ? ans.key : NONE;
          const allowed = batchCands.get(f.id)!;
          const raw = typeof ans?.confidence === "number" && Number.isFinite(ans.confidence) ? ans.confidence : 0;
          const conf = Math.min(1, Math.max(0, raw > 1 && raw <= 100 ? raw / 100 : raw)) * scale;
          if (key !== NONE && allowed.includes(key)) picked.push({ fieldId: f.id, key, confidence: conf });
          else picked.push({ fieldId: f.id, key: null, confidence: 0, note: key === NONE ? "model chose NONE" : `model returned invalid key ${key}` });
        }
        choices.push(...(verify ? await verifyChoices(batch, picked, profile) : picked));
      } catch (err) {
        for (const f of batch) choices.push({ fieldId: f.id, key: null, confidence: 0, note: `model error: ${(err as Error).message.slice(0, 120)}` });
      }
    }
    return choices;
  };
}
