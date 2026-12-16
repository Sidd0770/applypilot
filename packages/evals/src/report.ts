import { computeMetrics, type FixtureRun, type Metrics } from "./metrics";

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const ms = (x: number) => (x < 10 ? `${x.toFixed(1)} ms` : `${Math.round(x)} ms`);

export interface SystemResult {
  system: string;
  runs: FixtureRun[];
  metrics: Metrics;
}

export function summarize(system: string, runs: FixtureRun[]): SystemResult {
  return { system, runs, metrics: computeMetrics(runs) };
}

function esc(s: string | null | undefined): string {
  return (s ?? "∅").replace(/\|/g, "\\|").replace(/\n/g, "⏎ ").slice(0, 70);
}

export function renderReport(results: SystemResult[], meta: { date: string; fixtures: number }): string {
  const lines: string[] = [];
  lines.push(`# ApplyPilot eval report`, ``, `- Date: ${meta.date}`, `- Fixtures: ${meta.fixtures}`, `- Systems: ${results.map((r) => r.system).join(", ")}`, ``);
  lines.push(`## Summary`, ``);
  lines.push(
    `| System | Detection | Fill accuracy | Auto-fill precision (n) | Hallucination | Open-ended recall | Coverage | Needs review | Safety violations | Latency p50 / p95 | LLM calls / form | Tokens / form |`,
    `|---|---|---|---|---|---|---|---|---|---|---|---|`,
  );
  for (const { system, metrics: m } of results) {
    lines.push(
      `| ${system} | ${pct(m.detectionRate)} | ${pct(m.fillAccuracy)} | ${pct(m.autoFillPrecision)} (${m.autoFilled}) | ${pct(m.hallucinationRate)} | ${pct(m.openEndedRecall)} | ${pct(m.coverage)} | ${pct(m.reviewFraction)} | ${m.safetyViolations} | ${ms(m.latencyP50)} / ${ms(m.latencyP95)} | ${m.llmCallsPerForm.toFixed(1)} | ${Math.round(m.tokensPerForm)} |`,
    );
  }
  lines.push(
    ``,
    `**Metric definitions.** *Detection*: expected fields that were extracted. *Fill accuracy*: fields with a known profile value that received the right value. *Auto-fill precision*: of fields the agent would fill without review, share that were correct. *Hallucination*: fields whose value is NOT in the profile but got a value anyway (target: 0%). *Coverage*: extracted fields that received any value. *Needs review*: extracted fields flagged review / missing / draft. *Safety violations*: CAPTCHA/hidden/button elements extracted, passwords or consent boxes not skipped (target: 0).`,
    ``,
  );

  for (const r of results) {
    lines.push(`## ${r.system}: per fixture`, ``, `| Fixture | Platform | Detection | Fill accuracy | Hallucination | Latency |`, `|---|---|---|---|---|---|`);
    for (const run of r.runs) {
      const m = computeMetrics([run]);
      lines.push(`| ${run.fixture} | ${run.platform} | ${pct(m.detectionRate)} | ${pct(m.fillAccuracy)} | ${pct(m.hallucinationRate)} | ${ms(run.latencyMs)} |`);
    }
    const llmResults = r.runs.flatMap((run) => run.results).filter((x) => x.method === "llm");
    if (llmResults.length) {
      const c = (o: string) => llmResults.filter((x) => x.outcome === o).length;
      const autoWrong = llmResults.filter((x) => x.status === "fill" && x.outcome !== "correct").length;
      lines.push(
        ``,
        `**Fields resolved by the model:** ${llmResults.length} — correct ${c("correct")}, wrong ${c("wrong")}, hallucinated ${c("hallucinated")}, left empty ${c("missed") + c("abstained")}; wrong auto-fills: ${autoWrong}.`,
      );
    }
    const failures = r.runs.flatMap((run) =>
      run.results
        .filter((x) => !["correct", "abstained", "drafted", "skipped"].includes(x.outcome))
        .map((x) => ({ fixture: run.fixture, ...x })),
    );
    lines.push(``, `### Failures (${failures.length})`, ``);
    if (failures.length === 0) lines.push(`None.`);
    else {
      lines.push(`| Fixture | Selector | Outcome | Expected | Got | Status | Reason |`, `|---|---|---|---|---|---|---|`);
      for (const f of failures) {
        lines.push(`| ${f.fixture} | \`${esc(f.selector)}\` | ${f.outcome} | ${esc(f.expected)} | ${esc(f.got)} | ${f.status ?? ""} | ${esc(f.reason)} |`);
      }
    }
    const safety = r.runs.flatMap((run) => run.safetyViolations.map((v) => `${run.fixture}: ${v}`));
    if (safety.length) lines.push(``, `### Safety violations`, ``, ...safety.map((s) => `- ${s}`));
    lines.push(``);
  }
  return lines.join("\n");
}
