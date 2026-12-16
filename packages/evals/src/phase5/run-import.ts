/**
 * Resume import eval: parse the fake persona's PDF resume with each local model and compare the draft
 * with every fact the resume states.
 *
 *   pnpm eval:import --models "qwen3:4b,qwen2.5:3b"     (the deterministic parser always runs as "no model")
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { DEFAULT_OLLAMA_URL, OllamaLLM, parseResume, resumeText, UsageMeter } from "@applypilot/backend";
import { FIXTURES_DIR, REPO_ROOT } from "../fixtures";
import { factsOf, scoreImport, type ImportScore } from "./score";

const { values } = parseArgs({
  options: {
    models: { type: "string", default: "" },
    out: { type: "string", default: join(REPO_ROOT, "packages", "evals", "reports") },
  },
});

const truth = (JSON.parse(readFileSync(join(FIXTURES_DIR, "profiles", "test-persona-resume.expected.json"), "utf8")) as { facts: string[] }).facts;
const { text } = await resumeText(new Uint8Array(readFileSync(join(FIXTURES_DIR, "profiles", "test-persona-resume.pdf"))), "resume.pdf");

interface Row {
  system: string;
  score: ImportScore;
  dropped: number;
  droppedExamples: string[];
  ms: number;
  tokens: number;
  error?: string;
}

const rows: Row[] = [];
async function run(system: string, llm?: OllamaLLM) {
  const meter = new UsageMeter();
  const t0 = performance.now();
  try {
    const d = await parseResume(text, llm ? { llm, meter } : {});
    rows.push({
      system,
      score: scoreImport(factsOf(d.profile as Record<string, unknown>), truth),
      dropped: d.dropped.length,
      droppedExamples: d.dropped.slice(0, 6).map((x) => `${x.section}.${x.field}: ${x.value}`),
      ms: performance.now() - t0,
      tokens: meter.promptTokens + meter.completionTokens,
    });
  } catch (e) {
    rows.push({ system, score: scoreImport([], truth), dropped: 0, droppedExamples: [], ms: performance.now() - t0, tokens: 0, error: (e as Error).message });
  }
}

await run("no model (deterministic only)");
for (const model of values.models!.split(",").map((s) => s.trim()).filter(Boolean)) {
  console.error(`importing with ${model}…`);
  const llm = new OllamaLLM({ model, numCtx: 4096 });
  await llm.generateJson({ system: "Reply with JSON.", user: "ok", schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] }, maxTokens: 5 }).catch(() => {});
  await run(model, llm);
  await fetch(`${DEFAULT_OLLAMA_URL}/api/generate`, { method: "POST", body: JSON.stringify({ model, keep_alive: 0 }) }).catch(() => {});
}

const pct = (x: number) => `${(100 * x).toFixed(0)}%`;
const md = [
  `# Resume import eval: ${new Date().toISOString().slice(0, 10)}`,
  "",
  `Input: \`fixtures/profiles/test-persona-resume.pdf\` (fake persona). Ground truth: ${truth.length} facts the resume states`,
  "(`test-persona-resume.expected.json`). Contact details, links, dates and skills are parsed by code; the model only splits",
  "education / experience / projects into entries, and every value it returns must be found in the resume text.",
  "",
  "- **Recall**: resume facts that ended up in the draft. **Precision**: draft facts that are true.",
  "- **Caught by grounding**: values the model produced that are not in the resume, dropped before you see the draft.",
  "- **Wrong in draft**: facts that survived but are wrong (e.g. right text in the wrong field). You review before saving.",
  "",
  "| System | Recall | Precision | Correct | Wrong in draft | Caught by grounding | Time | Tokens |",
  "|---|---|---|---|---|---|---|---|",
  ...rows.map((r) => `| ${r.system}${r.error ? ` (error: ${r.error.slice(0, 60)})` : ""} | **${pct(r.score.recall)}** | ${pct(r.score.precision)} | ${r.score.correct}/${r.score.expected} | ${r.score.wrong.length} | ${r.dropped} | ${(r.ms / 1000).toFixed(1)} s | ${r.tokens || "–"} |`),
  "",
  "## Details",
  "",
  ...rows.flatMap((r) => [
    `<details><summary>${r.system}</summary>`,
    "",
    r.score.wrong.length ? `Wrong in draft: ${r.score.wrong.map((x) => `\`${x}\``).join(", ")}` : "Wrong in draft: none",
    "",
    r.score.missing.length ? `Missing: ${r.score.missing.map((x) => `\`${x}\``).join(", ")}` : "Missing: none",
    "",
    r.droppedExamples.length ? `Caught by grounding (first 6): ${r.droppedExamples.map((x) => `\`${x}\``).join(", ")}` : "",
    "",
    "</details>",
    "",
  ]),
].join("\n");

mkdirSync(values.out!, { recursive: true });
writeFileSync(join(values.out!, "import-latest.md"), md);
writeFileSync(join(values.out!, `${new Date().toISOString().slice(0, 10)}-import.json`), JSON.stringify(rows, null, 2));
console.log(md);
