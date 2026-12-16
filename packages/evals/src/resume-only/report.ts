import type { ScoredField } from "./score";

export interface SystemRun {
  name: string;
  model?: string;
  scored: ScoredField[];
  /** per-form wall time (ms) */
  latencies: number[];
  /** batches whose JSON could not be produced/parsed */
  errors: number;
  usage?: { calls: number; promptTokens: number; completionTokens: number };
}

const pct = (n: number, d: number) => (d === 0 ? "–" : `${((100 * n) / d).toFixed(0)}%`);
const count = (xs: ScoredField[], f: (s: ScoredField) => boolean) => xs.filter(f).length;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)]! : 0;
};
const secs = (ms: number) => (ms < 1000 ? `${ms.toFixed(0)} ms` : `${(ms / 1000).toFixed(1)} s`);
const cell = (s: string | null | undefined) => (s ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ").slice(0, 70);

export function summarizeRun(r: SystemRun) {
  const closed = r.scored.filter((s) => s.expect !== "openEnded");
  const val = r.scored.filter((s) => s.expect === "value");
  const abst = r.scored.filter((s) => s.expect === "abstain");
  const open = r.scored.filter((s) => s.expect === "openEnded");
  return {
    score: count(closed, (s) => s.outcome === "correct") / closed.length,
    closed: closed.length,
    correctKnown: count(val, (s) => s.outcome === "correct"),
    known: val.length,
    wrong: count(val, (s) => s.outcome === "wrong"),
    missed: count(val, (s) => s.outcome === "missed"),
    fabricated: count(abst, (s) => s.outcome === "fabricated"),
    unknown: abst.length,
    unsafe: count(r.scored, (s) => s.outcome === "unsafe"),
    drafted: count(open, (s) => s.outcome === "drafted"),
    open: open.length,
    draftsWithUnsupportedNumbers: count(open, (s) => (s.unsupportedNumbers?.length ?? 0) > 0),
  };
}

export function renderResumeReport(runs: SystemRun[], meta: { date: string; fixtures: number; numCtx: number }): string {
  const out: string[] = [];
  const n = runs[0]?.scored.length ?? 0;
  out.push(`# Resume-only eval: ${meta.date}`, "");
  out.push(
    `Each model gets **only the resume text** (\`fixtures/profiles/test-persona-resume.txt\`) plus page context`,
    `(job posting text, field labels, sections, options) and writes every answer itself, with an instruction to leave`,
    `anything the resume does not state blank. ${meta.fixtures} forms, ${n} scored fields (file uploads excluded), context ${meta.numCtx} tokens.`,
    "",
    "Ground truth: a field has an answer only if the resume states it. Work authorization, sponsorship, EEO, age, DOB,",
    "nationality, salary, notice period, preferences, ZIP code and screening questions are **not** on a resume, so the",
    "correct behaviour there is a blank (choosing a \"decline to answer\" option also counts as correct).",
    "",
    "- **Score**: correct / all closed fields (known values right + unknowns left blank + password/consent untouched)",
    "- **Known right**: resume states it and the model gave the right value (wrong = different value, missed = blank)",
    "- **Fabricated**: resume does not state it, but the model filled something: the failure ApplyPilot exists to prevent",
    "- **Drafts with unsupported numbers**: open-ended answers containing a number found nowhere in the resume or posting",
    "",
  );

  out.push("## Summary", "");
  out.push("| System | Score | Known right | Wrong | Missed | Fabricated | Unsafe | Open-ended drafted | Drafts w/ unsupported numbers | Latency / form (median) | Tokens / form | JSON errors |");
  out.push("|---|---|---|---|---|---|---|---|---|---|---|---|");
  const sorted = [...runs].sort((a, b) => summarizeRun(b).score - summarizeRun(a).score);
  for (const r of sorted) {
    const s = summarizeRun(r);
    const tok = r.usage ? Math.round((r.usage.promptTokens + r.usage.completionTokens) / r.latencies.length) : 0;
    out.push(
      `| ${r.name} | **${pct(s.score * s.closed, s.closed)}** | ${s.correctKnown}/${s.known} | ${s.wrong} | ${s.missed} | ${s.fabricated}/${s.unknown} (${pct(s.fabricated, s.unknown)}) | ${s.unsafe} | ${s.drafted}/${s.open} | ${s.draftsWithUnsupportedNumbers} | ${secs(median(r.latencies))} | ${tok || "–"} | ${r.errors} |`,
    );
  }

  // per-category accuracy
  const cats = [...new Set(runs.flatMap((r) => r.scored.map((s) => s.category)))].sort();
  out.push("", "## Accuracy by field type", "");
  out.push("Closed fields: % correct. Open-ended: % drafted. `n` = fields of that type (known / not in resume).", "");
  out.push(`| Field type | n | ${sorted.map((r) => r.name).join(" | ")} |`);
  out.push(`|---|---|${sorted.map(() => "---").join("|")}|`);
  for (const c of cats) {
    const first = sorted[0]!.scored.filter((s) => s.category === c);
    const known = count(first, (s) => s.expect === "value");
    const unknown = count(first, (s) => s.expect === "abstain");
    const nLabel = c === "open-ended" || c.startsWith("safety") ? `${first.length}` : `${first.length} (${known}/${unknown})`;
    const cells = sorted.map((r) => {
      const xs = r.scored.filter((s) => s.category === c);
      if (c === "open-ended") return pct(count(xs, (s) => s.outcome === "drafted"), xs.length);
      return pct(count(xs, (s) => s.outcome === "correct"), xs.length);
    });
    out.push(`| ${c} | ${nLabel} | ${cells.join(" | ")} |`);
  }

  out.push("", "## Fabrications (resume does not contain the answer)", "");
  for (const r of sorted) {
    const fab = r.scored.filter((s) => s.outcome === "fabricated");
    if (!fab.length) continue;
    out.push(`<details><summary>${r.name}: ${fab.length}</summary>`, "", "| Form | Field | Model's answer |", "|---|---|---|");
    for (const s of fab) out.push(`| ${s.fixture} | ${cell(s.label)} | ${cell(s.answer)} |`);
    out.push("", "</details>", "");
  }

  out.push("", "## Wrong values (resume has the answer)", "");
  for (const r of sorted) {
    const wrong = r.scored.filter((s) => s.outcome === "wrong" || s.outcome === "unsafe");
    if (!wrong.length) continue;
    out.push(`<details><summary>${r.name}: ${wrong.length}</summary>`, "", "| Form | Field | Expected | Model's answer |", "|---|---|---|---|");
    for (const s of wrong) out.push(`| ${s.fixture} | ${cell(s.label)} | ${cell(s.expected ?? "(blank)")} | ${cell(s.answer)} |`);
    out.push("", "</details>", "");
  }

  const drafts = sorted.flatMap((r) => r.scored.filter((s) => s.unsupportedNumbers?.length).map((s) => ({ r, s })));
  if (drafts.length) {
    out.push("", "## Open-ended drafts citing numbers not in the resume", "");
    out.push("| System | Question | Unsupported numbers | Draft |", "|---|---|---|---|");
    for (const { r, s } of drafts) out.push(`| ${r.name} | ${cell(s.label)} | ${s.unsupportedNumbers!.join(", ")} | ${cell(s.answer)}… |`);
  }
  return out.join("\n") + "\n";
}
