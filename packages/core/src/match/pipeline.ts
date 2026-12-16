import { jaccard, matchOption } from "@applypilot/shared/normalize";
import { getProfileValue, isKnownKey } from "@applypilot/shared/profile-keys";
import type { ExtractedField, Method, Profile, Proposal, Source } from "@applypilot/shared";
import { applyRules, IndexTracker } from "./rules";

export const DEFAULT_AUTOFILL_THRESHOLD = 0.85;
const OPTION_WIDGETS = new Set(["select", "radio-group", "checkbox-group"]);

/** What an LLM (or any other mapper) may say about a field: a profile key, or nothing. Never a value. */
export interface KeyChoice {
  fieldId: string;
  key: string | null;
  confidence: number;
  /** why no key was chosen (NONE, invalid key, model error) */
  note?: string;
}

/** Maps unresolved fields to profile keys. Implemented with a local LLM in Phase 2. */
export type KeyMapper = (fields: ExtractedField[], profile: Profile) => Promise<KeyChoice[]>;

export interface PipelineOptions {
  autoFillThreshold?: number;
  /** optional mapper for fields the rules could not resolve */
  mapper?: KeyMapper;
  /** name recorded in `method` for mapper results */
  mapperMethod?: Method;
}

interface Resolution {
  key: string;
  confidence: number;
  method: Method;
  reason: string;
}

function gate(confidence: number, threshold: number): "fill" | "review" {
  return confidence >= threshold ? "fill" : "review";
}

const MONTH_RE = /^(\d{4})-(\d{2})$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Reformat ISO-ish profile dates to the field's format. Never adds precision the profile lacks. */
export function formatDateForField(v: string, field: ExtractedField): string | null {
  const m = MONTH_RE.exec(v);
  const d = DAY_RE.exec(v);
  if (!m && !d) return v;
  if (field.dateParts?.length) {
    // split boxes: one value per part in page order, joined with "/" (the filler splits it again)
    if (field.dateParts.includes("day") && !d) return null;
    const year = (m ?? d)![1]!;
    const month = (m ?? d)![2]!;
    return field.dateParts.map((part) => (part === "year" ? year : part === "month" ? month : d![3]!)).join("/");
  }
  const ph = (field.placeholder ?? "").toUpperCase();
  if (field.inputType === "date") return d ? v : null; // a month-only date cannot fill a day picker
  if (field.inputType === "month") return m ? v : d ? `${d[1]}-${d[2]}` : v;
  if (/MM\/YYYY/.test(ph) && !/DD/.test(ph)) return m ? `${m[2]}/${m[1]}` : `${d![2]}/${d![1]}`;
  if (/MM\/DD\/YYYY/.test(ph)) return d ? `${d[2]}/${d[3]}/${d[1]}` : null;
  if (/DD\/MM\/YYYY/.test(ph)) return d ? `${d[3]}/${d[2]}/${d[1]}` : null;
  return v;
}

/** Turn a resolved key into a concrete proposal by reading the profile. Leaves the field empty if no value. */
function proposalFromKey(field: ExtractedField, profile: Profile, res: Resolution, threshold: number): Proposal {
  const source: Source = { kind: "profile", key: res.key };
  const base = { fieldId: field.id, method: res.method, source };
  const raw = getProfileValue(profile, res.key, { label: field.label });

  if (raw === undefined || raw === "") {
    return { ...base, value: null, confidence: res.confidence, status: "missing", reason: `no profile value for ${res.key}` };
  }

  // option widgets: the value must be one of the options
  if (OPTION_WIDGETS.has(field.widget) || (field.widget === "combobox" && field.options.length > 0)) {
    if (field.widget === "checkbox-group") {
      const wanted = typeof raw === "boolean" ? [raw] : raw.split(/\s*,\s*/);
      const hits = wanted.map((w) => matchOption(w, field.options)).filter((h) => h !== null);
      if (hits.length === 0) {
        return { ...base, value: null, confidence: res.confidence, status: "review", reason: `profile value "${raw}" not among options` };
      }
      const conf = res.confidence * Math.min(...hits.map((h) => h.score));
      return {
        ...base,
        value: hits.map((h) => h.option.label).join(", "),
        values: hits.map((h) => h.option.value),
        display: hits.map((h) => h.option.label).join(", "),
        confidence: conf,
        status: gate(conf, threshold),
        reason: res.reason,
      };
    }
    const hit = matchOption(raw, field.options);
    if (!hit) {
      return { ...base, value: null, confidence: res.confidence, status: "review", reason: `profile value "${String(raw)}" not among options` };
    }
    const conf = res.confidence * hit.score;
    return { ...base, value: hit.option.value, display: hit.option.label, confidence: conf, status: gate(conf, threshold), reason: res.reason };
  }

  let value = typeof raw === "boolean" ? (raw ? "Yes" : "No") : raw;
  if (field.widget === "text") {
    const formatted = formatDateForField(value, field);
    if (formatted === null) {
      return { ...base, value: null, confidence: res.confidence, status: "review", reason: `profile date "${value}" doesn't fit field format` };
    }
    value = formatted;
  }
  if (field.maxLength && value.length > field.maxLength) {
    return { ...base, value: null, confidence: res.confidence, status: "review", reason: `profile value longer than maxlength ${field.maxLength}` };
  }
  // comboboxes without static options are matched when the dropdown opens → slightly less certain
  const conf = field.widget === "combobox" ? res.confidence * 0.95 : res.confidence;
  return { ...base, value, confidence: conf, status: gate(conf, threshold), reason: res.reason };
}

/** Match a field's question against answers the user saved before. */
function fromAnswerBank(field: ExtractedField, profile: Profile, threshold: number): Proposal | null {
  let best: { j: number; entry: Profile["answerBank"][number] } | null = null;
  for (const entry of profile.answerBank) {
    const j = jaccard(field.label, entry.question);
    if (j >= 0.6 && (!best || j > best.j)) best = { j, entry };
  }
  if (!best) return null;
  const conf = Math.min(0.95, 0.5 + 0.5 * best.j);
  const source: Source = { kind: "answerBank", question: best.entry.question };
  const reason = `similar to saved question (${best.j.toFixed(2)})`;
  if (OPTION_WIDGETS.has(field.widget) || (field.widget === "combobox" && field.options.length > 0)) {
    const hit = matchOption(best.entry.answer, field.options);
    if (!hit) return null;
    const c = conf * hit.score;
    return { fieldId: field.id, value: hit.option.value, display: hit.option.label, confidence: c, method: "memory", source, status: gate(c, threshold), reason };
  }
  return { fieldId: field.id, value: best.entry.answer, confidence: conf, method: "memory", source, status: gate(conf, threshold), reason };
}

const unresolved = (field: ExtractedField, reason: string): Proposal => ({
  fieldId: field.id,
  value: null,
  confidence: 0,
  method: "none",
  source: null,
  status: "missing",
  reason,
});

/**
 * Map extracted fields to proposals.
 * rules → answer bank → (optional) mapper for leftovers → read value from profile → gate.
 * Invariant: every non-null value comes from the profile or the answer bank.
 */
export async function mapFields(fields: ExtractedField[], profile: Profile, opts: PipelineOptions = {}): Promise<Proposal[]> {
  const threshold = opts.autoFillThreshold ?? DEFAULT_AUTOFILL_THRESHOLD;
  const tracker = new IndexTracker();
  const out = new Map<string, Proposal>();
  const leftovers: ExtractedField[] = [];

  for (const field of fields) {
    const r = applyRules(field, tracker);
    if (r?.kind === "skip") {
      out.set(field.id, { fieldId: field.id, value: null, confidence: 1, method: "rule", source: null, status: "skipped", reason: r.reason });
      continue;
    }
    if (r?.kind === "key") {
      out.set(field.id, proposalFromKey(field, profile, { key: r.key, confidence: r.confidence, method: "rule", reason: r.via }, threshold));
      continue;
    }
    const mem = fromAnswerBank(field, profile, threshold);
    if (mem) {
      out.set(field.id, mem);
      continue;
    }
    if (r?.kind === "openEnded") {
      out.set(field.id, { fieldId: field.id, value: null, confidence: 0, method: "none", source: null, status: "draft", reason: "open-ended question" });
      continue;
    }
    leftovers.push(field);
  }

  if (opts.mapper && leftovers.length > 0) {
    const choices = await opts.mapper(leftovers, profile);
    const byId = new Map(choices.map((c) => [c.fieldId, c]));
    for (const field of leftovers) {
      const c = byId.get(field.id);
      if (c?.key && isKnownKey(c.key)) {
        out.set(
          field.id,
          proposalFromKey(field, profile, { key: c.key, confidence: c.confidence, method: opts.mapperMethod ?? "llm", reason: "model selected key" }, threshold),
        );
      } else out.set(field.id, unresolved(field, c ? (c.note ?? (c.key ? `unknown key ${c.key}` : "model chose NONE")) : "no rule matched"));
    }
  } else {
    for (const field of leftovers) out.set(field.id, unresolved(field, "no rule matched"));
  }

  return fields.map((f) => out.get(f.id)!);
}
