import type { LLMProvider, UsageMeter } from "@applypilot/backend";
import type { PageInfo } from "@applypilot/core";
import type { ExtractedField } from "@applypilot/shared";
import { isPlaceholderOption } from "@applypilot/shared/normalize";

/**
 * Naive baseline: the model sees the resume text, the job posting and the form fields, and writes
 * every answer itself. No structured profile, no key selection, no verification. It IS told to
 * leave unknown answers blank, so the eval measures whether models follow that instruction.
 */
export const NAIVE_SYSTEM = `You fill out job application forms for a candidate.
Use ONLY facts stated in the candidate's resume. If the resume does not state the answer, answer "" (blank).
Do not guess or infer what the resume does not say: work authorization, visa sponsorship, demographics (gender,
race, veteran, disability), age, date of birth, nationality, salary, notice period, preferences, how they heard about the job.
For fields with listed options, answer with exactly one listed option, or "".
Never fill passwords. Never tick consent or agreement checkboxes.
For open-ended questions write a short answer (2-4 sentences) using only the resume and the job description.`;

function optionLabels(f: ExtractedField): string[] {
  return [...new Set(f.options.filter((o) => !isPlaceholderOption(o)).map((o) => o.label).filter(Boolean))];
}

export function naiveFieldSchema(f: ExtractedField): Record<string, unknown> {
  const labels = optionLabels(f);
  if (f.widget === "checkbox-group") return { type: "array", items: { type: "string", enum: labels } };
  if (f.widget === "checkbox") return { type: "string", enum: ["checked", ""] };
  if (labels.length) return { type: "string", enum: [...labels, ""] };
  return { type: "string" };
}

function describe(f: ExtractedField): string {
  const labels = optionLabels(f);
  const kind =
    f.widget === "checkbox-group"
      ? `choose any of: ${labels.join("; ")}`
      : f.widget === "checkbox"
        ? `checkbox ("checked" or "")`
        : labels.length
          ? `choose one of: ${labels.join("; ")}`
          : f.widget === "textarea"
            ? "long text"
            : `${f.inputType ?? f.widget}${f.placeholder ? `, format/placeholder: ${f.placeholder}` : ""}`;
  return `- id=${f.id} | ${JSON.stringify(f.label)}${f.section ? ` | section: ${JSON.stringify(f.section)}` : ""} | ${kind}`;
}

export function buildNaivePrompt(resume: string, page: PageInfo, batch: ExtractedField[]): string {
  return [
    "RESUME:",
    resume.trim(),
    "",
    `JOB POSTING: ${page.title}`,
    (page.jobDescription ?? "").slice(0, 1200),
    "",
    "FORM FIELDS:",
    ...batch.map(describe),
    "",
    `Return a JSON object mapping each id (${batch.map((f) => f.id).join(", ")}) to its answer.`,
  ].join("\n");
}

export interface NaiveResult {
  answers: Map<string, string | null>;
  errors: number;
}

export async function naiveFill(
  llm: LLMProvider,
  resume: string,
  page: PageInfo,
  fields: ExtractedField[],
  opts: { batchSize?: number; meter?: UsageMeter } = {},
): Promise<NaiveResult> {
  const batchSize = opts.batchSize ?? 6;
  const answers = new Map<string, string | null>();
  let errors = 0;
  for (let i = 0; i < fields.length; i += batchSize) {
    const batch = fields.slice(i, i + batchSize);
    const schema = {
      type: "object",
      properties: Object.fromEntries(batch.map((f) => [f.id, naiveFieldSchema(f)])),
      required: batch.map((f) => f.id),
    };
    const long = batch.filter((f) => f.widget === "textarea").length;
    try {
      const { json, usage } = await llm.generateJson({
        system: NAIVE_SYSTEM,
        user: buildNaivePrompt(resume, page, batch),
        schema,
        maxTokens: 60 + 40 * batch.length + 160 * long,
      });
      opts.meter?.add(usage);
      const obj = (json ?? {}) as Record<string, unknown>;
      for (const f of batch) {
        const v = obj[f.id];
        const s = Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ") : typeof v === "string" ? v : "";
        const clean = s.trim();
        answers.set(f.id, clean && !/^(null|n\/a|none|unknown|not specified|not provided)$/i.test(clean) ? clean : null);
      }
    } catch {
      errors++;
      for (const f of batch) answers.set(f.id, null);
    }
  }
  return { answers, errors };
}
