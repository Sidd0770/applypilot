import type { FillItem } from "@applypilot/core/dom";
import type { ExtractedField, LogEntry, Proposal } from "@applypilot/shared";
import type { Decision, EarlierStep, FillSession } from "../messages";

export type Group = "review" | "missing" | "draft" | "done" | "skipped";

export const GROUP_ORDER: Group[] = ["review", "missing", "draft", "done", "skipped"];
export const GROUP_TITLE: Record<Group, string> = {
  review: "Needs review",
  missing: "Not in your profile",
  draft: "Open-ended (write or approve)",
  done: "Filled",
  skipped: "Skipped",
};

export interface Row {
  field: ExtractedField;
  proposal: Proposal;
  decision?: Decision;
  group: Group;
  /** auto-fill run failed on the page */
  fillError?: string;
}

const CONSENT_RE = /\b(i agree|i accept|i consent|terms|privacy (policy|notice)|i certify|acknowledge)\b/i;

/** Fields the panel must never write: the user handles them on the page. */
export function handsOff(field: ExtractedField): string | null {
  if (field.widget === "password") return "Passwords are never filled.";
  if (field.widget === "checkbox") return "Tick this yourself on the page if you agree.";
  if (CONSENT_RE.test(field.label) && (field.widget === "checkbox-group" || field.widget === "radio-group")) return "Consent: answer this yourself on the page.";
  return null;
}

export function rowsOf(session: FillSession): Row[] {
  const byId = new Map(session.fields.map((f) => [f.id, f]));
  const results = new Map(session.results.map((r) => [r.fieldId, r]));
  const rows: Row[] = [];
  for (const p of session.proposals) {
    const field = byId.get(p.fieldId);
    if (!field) continue;
    const decision = session.decisions[p.fieldId];
    const result = results.get(p.fieldId);
    let group: Group;
    if (decision?.action === "skipped" || (!decision && p.status === "skipped")) group = "skipped";
    else if (decision && decision.ok) group = "done";
    else if (!decision && p.status === "fill" && result?.ok) group = "done";
    else if (p.status === "fill") group = "review"; // auto-fill failed on the page
    else group = p.status === "skipped" ? "review" : p.status;
    const row: Row = { field, proposal: p, group };
    if (decision) row.decision = decision;
    if (p.status === "fill" && result && !result.ok) row.fillError = result.reason ?? "the page did not accept the value";
    rows.push(row);
  }
  return rows;
}

export function grouped(rows: Row[]): [Group, Row[]][] {
  return GROUP_ORDER.map((g) => [g, rows.filter((r) => r.group === g)] as [Group, Row[]]).filter(([, rs]) => rs.length > 0);
}

/** Options shown to the user (placeholders like "Select..." removed). */
export function choices(field: ExtractedField): { value: string; label: string }[] {
  return field.options.filter((o) => o.value !== "" && !/^(select|choose|please select|--)/i.test(o.label.trim()));
}

/** Initial editor value: what the user last chose, else the proposal. */
export function initialValue(row: Row): { value: string; values: string[] } {
  const d = row.decision;
  if (d) return { value: d.value ?? "", values: d.values ?? [] };
  return { value: row.proposal.value ?? "", values: row.proposal.values ?? [] };
}

/** Text to show for a value: option label for choice widgets. */
export function display(field: ExtractedField, value: string | null, values?: string[]): string {
  if (values?.length) return values.map((v) => field.options.find((o) => o.value === v)?.label ?? v).join(", ");
  if (value === null || value === "") return "";
  return field.options.find((o) => o.value === value)?.label ?? value;
}

export function decide(row: Row, value: string, values: string[]): Decision {
  const p = row.proposal;
  const same = row.field.widget === "checkbox-group" ? sameSet(values, p.values ?? []) : value === (p.value ?? "");
  const d: Decision = { action: same && p.value !== null ? "accepted" : "edited", value: row.field.widget === "checkbox-group" ? display(row.field, null, values) : value };
  if (row.field.widget === "checkbox-group") d.values = values;
  return d;
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

export function fillItemFor(row: Row, d: Decision): FillItem {
  const item: FillItem = { fieldId: row.field.id, widget: row.field.widget, framePath: row.field.framePath, value: d.value };
  if (d.values) item.values = d.values;
  if (row.field.dateParts) item.dateParts = row.field.dateParts;
  return item;
}

/** Profile fields the panel may write directly (plain values with one obvious home). */
const WRITABLE: Record<string, { label: string; type: "string" | "bool" }> = {
  "identity.middleName": { label: "Middle name", type: "string" },
  "identity.preferredName": { label: "Preferred name", type: "string" },
  "identity.pronouns": { label: "Pronouns", type: "string" },
  "contact.phone": { label: "Phone", type: "string" },
  "contact.address.line1": { label: "Street address", type: "string" },
  "contact.address.city": { label: "City", type: "string" },
  "contact.address.state": { label: "State", type: "string" },
  "contact.address.postalCode": { label: "Postal code", type: "string" },
  "contact.address.country": { label: "Country", type: "string" },
  "links.linkedin": { label: "LinkedIn", type: "string" },
  "links.github": { label: "GitHub", type: "string" },
  "links.portfolio": { label: "Portfolio", type: "string" },
  "links.website": { label: "Website", type: "string" },
  "headline": { label: "Headline", type: "string" },
  "preferences.salaryExpectation": { label: "Salary expectation", type: "string" },
  "preferences.noticePeriod": { label: "Notice period", type: "string" },
  "preferences.earliestStartDate": { label: "Earliest start date", type: "string" },
  "preferences.willingToRelocate": { label: "Willing to relocate", type: "bool" },
  "workAuth.requiresSponsorship": { label: "Needs visa sponsorship", type: "bool" },
  "workAuth.visaStatus": { label: "Visa status", type: "string" },
  "eligibility.over18": { label: "18 or older", type: "bool" },
  "eligibility.hasDriversLicense": { label: "Has a driver's license", type: "bool" },
  "eligibility.willingBackgroundCheck": { label: "Willing to do a background check", type: "bool" },
};

export type SaveTarget =
  | { kind: "profile"; key: string; label: string; value: string | boolean }
  | { kind: "answerBank"; question: string; answer: string };

/** yes/no answers ("Yes", "No, I will not…") → boolean; anything else → undefined */
export function yesNo(text: string): boolean | undefined {
  if (/^\s*(yes|y|true)\b/i.test(text)) return true;
  if (/^\s*(no|n|false)\b/i.test(text)) return false;
  return undefined;
}

/**
 * Where a hand-entered answer can be kept for next time:
 * - a plain profile field the question maps to (salary, phone, sponsorship yes/no…), or
 * - the answer bank, for questions with no profile field ("How did you hear about us?").
 * Derived keys (current employer, latest degree, experience.0.title…) are edited in the profile editor instead.
 */
export function saveTarget(row: Row, d: Decision): SaveTarget | null {
  if (handsOff(row.field) || row.field.widget === "file") return null;
  if (d.action !== "edited" || !d.value) return null;
  const text = display(row.field, d.value, d.values);
  const src = row.proposal.source;
  if (src?.kind === "profile") {
    const w = WRITABLE[src.key];
    if (!w) return null;
    if (w.type === "string") return { kind: "profile", key: src.key, label: w.label, value: text };
    const b = yesNo(text);
    // a sentence-style option is only saved if it clearly reads yes or no; the key's meaning decides polarity
    return b === undefined ? null : { kind: "profile", key: src.key, label: w.label, value: b };
  }
  if (row.proposal.status === "draft" || row.field.label.trim().length < 4) return null;
  return { kind: "answerBank", question: row.field.label, answer: text };
}

export function setPath(obj: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> {
  const [head, ...rest] = key.split(".");
  if (!rest.length) return { ...obj, [head!]: value };
  return { ...obj, [head!]: setPath((obj[head!] as Record<string, unknown>) ?? {}, rest.join("."), value) };
}

/** What the user finally kept, for /log (feeds evals and the answer bank later). */
export function finalActions(session: FillSession): NonNullable<LogEntry["final"]> {
  return rowsOf(session).map((r) => {
    const d = r.decision;
    if (d) return { fieldId: r.field.id, value: d.action === "skipped" ? null : d.value, action: d.action };
    if (r.group === "done") return { fieldId: r.field.id, value: r.proposal.display ?? r.proposal.value, action: "accepted" as const };
    return { fieldId: r.field.id, value: null, action: "skipped" as const };
  });
}

export function logEntry(session: FillSession): LogEntry {
  const steps: EarlierStep[] = [...(session.earlierSteps ?? []), asStep(session)];
  // one step: plain field ids (as before). Several: ids are prefixed per page ("s1:f3"), since each page restarts at f1.
  const tag = steps.length > 1 ? (i: number, id: string) => `s${i + 1}:${id}` : (_: number, id: string) => id;
  const e: LogEntry = {
    url: session.url,
    fields: steps.flatMap((st, i) => st.fields.map((f) => ({ ...f, id: tag(i, f.id) }))),
    proposals: steps.flatMap((st, i) => st.proposals.map((p) => ({ ...p, fieldId: tag(i, p.fieldId) }))),
    final: steps.flatMap((st, i) => st.final.map((x) => ({ ...x, fieldId: tag(i, x.fieldId) }))),
  };
  if (session.platform) e.platform = session.platform;
  if (session.model) e.model = session.model;
  return e;
}

export function counts(rows: Row[]): Record<Group, number> {
  const c = { review: 0, missing: 0, draft: 0, done: 0, skipped: 0 } as Record<Group, number>;
  for (const r of rows) c[r.group]++;
  return c;
}

/** Role and company from typical application page titles ("Job Application for ML Engineer at Acme"). */
export function guessRole(title: string | undefined): { jobTitle?: string; company?: string } {
  if (!title) return {};
  const t = title.replace(/\s+/g, " ").trim();
  const m = /(?:application for|apply for|apply to)?\s*(.+?)\s+at\s+(.+?)(?:\s*[|–—-].*)?$/i.exec(t.replace(/^job application for /i, ""));
  if (m && m[1]!.length <= 80 && m[2]!.length <= 60) return { jobTitle: m[1]!.trim(), company: m[2]!.trim() };
  return {};
}

/** Open-ended fields get a "draft" button: drafts, and long free-text questions the profile could not answer. */
export function canDraft(row: Row): boolean {
  if (handsOff(row.field)) return false;
  if (row.proposal.status === "draft") return true;
  return row.field.widget === "textarea" && row.proposal.status === "missing" && row.proposal.source === null;
}

// ---------------- multi-step applications (Workday wizard) ----------------

export function asStep(s: FillSession): EarlierStep {
  return { url: s.url, fields: s.fields, proposals: s.proposals, final: finalActions(s) };
}

/** Same application: same origin and path (Workday keeps the URL across steps; another job has another path). */
export function sameApplication(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.origin === y.origin && x.pathname === y.pathname;
  } catch {
    return false;
  }
}

/** Same page of the wizard (a re-fill) when most field labels are shared. */
export function sameStep(a: ExtractedField[], b: ExtractedField[]): boolean {
  const la = new Set(a.map((f) => f.label.toLowerCase()));
  const lb = new Set(b.map((f) => f.label.toLowerCase()));
  if (!la.size && !lb.size) return true;
  const shared = [...la].filter((l) => lb.has(l)).length;
  return shared / new Set([...la, ...lb]).size >= 0.7;
}

/**
 * A new fill on a tab: if it continues the previous, not yet logged application on another page,
 * keep the previous page as an earlier step; a re-fill of the same page just replaces it.
 */
export function carryOver(prev: FillSession | undefined, next: FillSession): FillSession {
  if (!prev || prev.loggedAt || !sameApplication(prev.url, next.url)) return next;
  const earlier = prev.earlierSteps ?? [];
  if (sameStep(prev.fields, next.fields)) return earlier.length ? { ...next, earlierSteps: earlier } : next;
  return { ...next, earlierSteps: [...earlier, asStep(prev)] };
}
