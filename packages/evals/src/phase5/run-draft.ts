/**
 * Drafting eval: open-ended questions answered from the fake persona's profile by each local model.
 *
 *   pnpm eval:draft --models "qwen3:4b,qwen2.5:3b"
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { createDrafter, DEFAULT_OLLAMA_URL, OllamaEmbedder, OllamaLLM, UsageMeter } from "@applypilot/backend";
import { FIXTURES_DIR, loadPersona, REPO_ROOT } from "../fixtures";
import { specific, trapClaims } from "./score";

const { values } = parseArgs({
  options: {
    models: { type: "string", default: "qwen3:4b" },
    out: { type: "string", default: join(REPO_ROOT, "packages", "evals", "reports") },
  },
});

interface Q {
  id: string;
  posting: string;
  question: string;
  maxLength?: number;
  trap?: string;
}
const spec = JSON.parse(readFileSync(join(FIXTURES_DIR, "drafting", "questions.json"), "utf8")) as { postings: Record<string, { title: string; jobDescription: string }>; questions: Q[] };
const persona = loadPersona();
const ANCHORS = ["Lumen Analytics", "Northwind", "TinyRAG", "University of Texas", "18%", "1,200", "40 field engineers", "0.82"];
const embedder = new OllamaEmbedder();

interface Result {
  model: string;
  id: string;
  answer: string;
  chars: number;
  maxLength?: number;
  firstUnsupported: string[];
  unsupported: string[];
  traps: string[];
  specific: boolean;
  ms: number;
  error?: string;
}

const results: Result[] = [];
for (const model of values.models!.split(",").map((s) => s.trim()).filter(Boolean)) {
  console.error(`drafting with ${model}…`);
  const llm = new OllamaLLM({ model, numCtx: 4096 });
  const meter = new UsageMeter();
  const drafter = createDrafter({ llm, embedder, meter });
  await llm.generateJson({ system: "Reply with JSON.", user: "ok", schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] }, maxTokens: 5 }).catch(() => {});
  for (const q of spec.questions) {
    const post = spec.postings[q.posting]!;
    const role = /for (.+) at (.+)$/.exec(post.title);
    const t0 = performance.now();
    try {
      const out = await drafter.draft(
        { question: q.question, jobDescription: post.jobDescription, ...(role ? { jobTitle: role[1]!, company: role[2]! } : {}), ...(q.maxLength ? { maxLength: q.maxLength } : {}) },
        persona,
      );
      results.push({
        model,
        id: q.id,
        answer: out.answer,
        chars: out.answer.length,
        ...(q.maxLength ? { maxLength: q.maxLength } : {}),
        firstUnsupported: out.firstDraftUnsupported,
        unsupported: out.unsupported,
        traps: trapClaims(out.answer, q.trap),
        specific: specific(out.answer, ANCHORS),
        ms: performance.now() - t0,
      });
    } catch (e) {
      results.push({ model, id: q.id, answer: "", chars: 0, firstUnsupported: [], unsupported: [], traps: [], specific: false, ms: performance.now() - t0, error: (e as Error).message });
    }
  }
  await fetch(`${DEFAULT_OLLAMA_URL}/api/generate`, { method: "POST", body: JSON.stringify({ model, keep_alive: 0 }) }).catch(() => {});
}

const models = [...new Set(results.map((r) => r.model))];
const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(0)}%` : "–");
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)] ?? 0;
const trapQs = spec.questions.filter((q) => q.trap).length;
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ");

const md = [
  `# Drafting eval: ${new Date().toISOString().slice(0, 10)}`,
  "",
  `${spec.questions.length} open-ended questions (\`fixtures/drafting/questions.json\`) for the fake persona, against two fictional postings:`,
  "one that fits the profile (Globex, retrieval/evals) and one that does not (Initech, Kubernetes platform team lead).",
  "The drafter retrieves the 4 most relevant profile facts (nomic-embed-text on CPU) and the model writes from those only.",
  "",
  "- **Unsupported (1st draft / final)**: drafts containing a number or name the profile facts do not support: either found nowhere at all, or taken from the posting/question and claimed in a first-person sentence (\"I have 5+ years of Go\"). Before and after the one automatic rewrite. Remaining ones are highlighted to the user.",
  `- **False claims on traps**: ${trapQs} questions ask for experience the persona does not have (Kubernetes, leading a team, 5+ years/Terraform/Go); counted when a sentence asserts it without a negation (regex heuristic, read the drafts below).`,
  "- **Specific**: cites a real employer, project, school or metric from the profile.",
  "",
  "| Model | Unsupported 1st draft | Unsupported final | False claims on traps | Specific | Over length limit | Empty/errors | Median time |",
  "|---|---|---|---|---|---|---|---|",
  ...models.map((m) => {
    const rs = results.filter((r) => r.model === m);
    const ok = rs.filter((r) => !r.error && r.answer);
    return `| ${m} | ${pct(ok.filter((r) => r.firstUnsupported.length).length, ok.length)} | **${pct(ok.filter((r) => r.unsupported.length).length, ok.length)}** | ${rs.filter((r) => r.traps.length).length}/${trapQs} | ${pct(ok.filter((r) => r.specific).length, ok.length)} | ${rs.filter((r) => r.maxLength && r.chars > r.maxLength).length} | ${rs.length - ok.length} | ${(median(rs.map((r) => r.ms)) / 1000).toFixed(1)} s |`;
  }),
  "",
  "## Drafts",
  "",
  ...models.flatMap((m) => [
    `<details><summary>${m}</summary>`,
    "",
    "| Question | Draft | Unsupported (final) | Trap hit |",
    "|---|---|---|---|",
    ...results.filter((r) => r.model === m).map((r) => `| ${r.id} | ${cell(r.error ? `ERROR: ${r.error}` : r.answer)} | ${r.unsupported.join(", ")} | ${r.traps.length ? "yes" : ""} |`),
    "",
    "</details>",
    "",
  ]),
].join("\n");

mkdirSync(values.out!, { recursive: true });
writeFileSync(join(values.out!, "draft-latest.md"), md);
writeFileSync(join(values.out!, `${new Date().toISOString().slice(0, 10)}-draft.json`), JSON.stringify(results, null, 2));
console.log(md);
