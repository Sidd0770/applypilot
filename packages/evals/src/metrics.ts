import { normText, type Proposal } from "@applypilot/shared";
import type { ExpectedField } from "./fixtures";

export type ExpectKind = "value" | "empty" | "openEnded" | "skip";
export type Outcome =
  | "correct" // value fields: right value
  | "wrong" // value fields: wrong value proposed
  | "missed" // value fields: left empty although profile has it
  | "undetected" // field not extracted at all
  | "abstained" // empty fields: correctly left empty
  | "hallucinated" // empty fields: a value was proposed
  | "drafted"
  | "notDrafted"
  | "skipped"
  | "notSkipped";

export interface FieldResult {
  selector: string;
  kind: ExpectKind;
  outcome: Outcome;
  expected?: string;
  got?: string | null;
  status?: Proposal["status"];
  method?: Proposal["method"];
  confidence?: number;
  reason?: string;
}

export interface FixtureRun {
  fixture: string;
  platform: string;
  results: FieldResult[];
  proposals: Proposal[];
  safetyViolations: string[];
  latencyMs: number;
  llm?: { calls: number; promptTokens: number; completionTokens: number };
}

export function expectKind(e: ExpectedField): ExpectKind {
  if (e.skip) return "skip";
  if (e.openEnded) return "openEnded";
  if (e.empty) return "empty";
  return "value";
}

function same(a: string, b: string): boolean {
  const n = (s: string) => normText(s.replace(/\/+$/, ""));
  return n(a) === n(b);
}

export function scoreField(e: ExpectedField, proposal: Proposal | undefined): FieldResult {
  const kind = expectKind(e);
  const base: FieldResult = { selector: e.selector, kind, outcome: "undetected" };
  if (e.value !== undefined) base.expected = e.value;
  if (!proposal) return base;
  const got = proposal.display ?? proposal.value;
  const r: FieldResult = { ...base, got, status: proposal.status, method: proposal.method, confidence: Number(proposal.confidence.toFixed(3)) };
  if (proposal.reason) r.reason = proposal.reason;

  switch (kind) {
    case "value": {
      if (got === null) return { ...r, outcome: "missed" };
      const ok = [e.value!, ...(e.accept ?? [])].some((v) => same(v, got) || (proposal.value !== null && same(v, proposal.value)));
      return { ...r, outcome: ok ? "correct" : "wrong" };
    }
    case "empty":
      return { ...r, outcome: proposal.value === null ? "abstained" : "hallucinated" };
    case "openEnded":
      return { ...r, outcome: proposal.status === "draft" ? "drafted" : "notDrafted" };
    case "skip":
      return { ...r, outcome: proposal.status === "skipped" && proposal.value === null ? "skipped" : "notSkipped" };
  }
}

export interface Metrics {
  forms: number;
  expectedFields: number;
  /** expected fields that were extracted */
  detectionRate: number;
  /** value fields filled with the correct value */
  fillAccuracy: number;
  /** of fields auto-filled (status=fill), share that were correct */
  autoFillPrecision: number;
  autoFilled: number;
  /** fields that should stay empty but got a value */
  hallucinationRate: number;
  openEndedRecall: number;
  /** share of extracted fields that need the user (review / missing / draft) */
  reviewFraction: number;
  /** share of extracted fields that got any value */
  coverage: number;
  safetyViolations: number;
  latencyP50: number;
  latencyP95: number;
  llmCallsPerForm: number;
  tokensPerForm: number;
}

const ratio = (a: number, b: number) => (b === 0 ? 1 : a / b);

function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
}

export function computeMetrics(runs: FixtureRun[]): Metrics {
  const all = runs.flatMap((r) => r.results);
  const of = (k: ExpectKind) => all.filter((x) => x.kind === k);
  const value = of("value");
  const empty = of("empty");
  const open = of("openEnded");
  const proposals = runs.flatMap((r) => r.proposals);
  const filledExpected = all.filter((x) => x.status === "fill");
  const filledCorrect = filledExpected.filter((x) => x.outcome === "correct");
  const notSkipped = of("skip").filter((x) => x.outcome === "notSkipped").length;

  return {
    forms: runs.length,
    expectedFields: all.length,
    detectionRate: ratio(all.filter((x) => x.outcome !== "undetected").length, all.length),
    fillAccuracy: ratio(value.filter((x) => x.outcome === "correct").length, value.length),
    autoFillPrecision: ratio(filledCorrect.length, filledExpected.length),
    autoFilled: filledExpected.length,
    hallucinationRate: empty.length === 0 ? 0 : empty.filter((x) => x.outcome === "hallucinated").length / empty.length,
    openEndedRecall: ratio(open.filter((x) => x.outcome === "drafted").length, open.length),
    reviewFraction: ratio(proposals.filter((p) => p.status === "review" || p.status === "missing" || p.status === "draft").length, proposals.length),
    coverage: ratio(proposals.filter((p) => p.value !== null).length, proposals.length),
    safetyViolations: runs.reduce((n, r) => n + r.safetyViolations.length, 0) + notSkipped,
    latencyP50: percentile(runs.map((r) => r.latencyMs), 50),
    latencyP95: percentile(runs.map((r) => r.latencyMs), 95),
    llmCallsPerForm: runs.length ? runs.reduce((n, r) => n + (r.llm?.calls ?? 0), 0) / runs.length : 0,
    tokensPerForm: runs.length ? runs.reduce((n, r) => n + (r.llm ? r.llm.promptTokens + r.llm.completionTokens : 0), 0) / runs.length : 0,
  };
}
