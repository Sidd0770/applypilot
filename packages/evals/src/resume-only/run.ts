/**
 * Resume-only eval: how well does each local open-weight model fill application fields when all it gets
 * is the resume text plus page context (job posting + field labels/options)?
 *
 *   pnpm eval:resume --systems "naive:qwen3:4b,naive:llama3.2:3b,pipeline:rules,pipeline:qwen3:4b"
 *
 * naive:<model>     model writes every answer itself from resume + context
 * pipeline:rules    ApplyPilot rules on a profile holding only what the resume states (no LLM)
 * pipeline:<model>  ApplyPilot rules + LLM key selection + verify, same resume-only profile
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { createLlmKeyMapper, DEFAULT_OLLAMA_URL, OllamaEmbedder, OllamaLLM, UsageMeter } from "@applypilot/backend";
import { extractFields, FIELD_ATTR, mapFields, pageInfo, type PipelineOptions } from "@applypilot/core";
import type { ExtractedField } from "@applypilot/shared";
import { FIXTURES_DIR, htmlToDocument, loadFixtures, loadPersona, REPO_ROOT } from "../fixtures";
import { categoryOf, resumeExpectation, resumeOnlyProfile } from "./expect";
import { naiveFill } from "./naive";
import { renderResumeReport, type SystemRun } from "./report";
import { scoreAnswer, unsupportedNumbers, type ScoredField } from "./score";

const { values } = parseArgs({
  options: {
    systems: { type: "string", default: "pipeline:rules" },
    "num-ctx": { type: "string", default: "4096" },
    out: { type: "string", default: join(REPO_ROOT, "packages", "evals", "reports") },
  },
});

const resumeText = readFileSync(join(FIXTURES_DIR, "profiles", "test-persona-resume.txt"), "utf8");
const profile = resumeOnlyProfile(loadPersona());
const fixtures = loadFixtures();
const numCtx = Number(values["num-ctx"]);

type Answerer = (fields: ExtractedField[], doc: Document) => Promise<{ answers: Map<string, string | null>; errors: number }>;

async function unload(model: string): Promise<void> {
  await fetch(`${DEFAULT_OLLAMA_URL}/api/generate`, { method: "POST", body: JSON.stringify({ model, keep_alive: 0 }) }).catch(() => {});
}

async function warm(llm: OllamaLLM): Promise<void> {
  await llm.generateJson({ system: "Reply with JSON.", user: "ok", schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] }, maxTokens: 10 });
}

async function makeSystem(spec: string): Promise<{ name: string; model?: string; meter?: UsageMeter; answer: Answerer }> {
  const [kind, ...rest] = spec.split(":");
  const model = rest.join(":");
  if (kind === "pipeline") {
    const opts: PipelineOptions = {};
    let meter: UsageMeter | undefined;
    if (model !== "rules") {
      const llm = new OllamaLLM({ model, numCtx: 2048 });
      await warm(llm);
      meter = new UsageMeter();
      opts.mapper = createLlmKeyMapper({ llm, embedder: new OllamaEmbedder(), meter });
      opts.mapperMethod = "llm";
    }
    return {
      name: model === "rules" ? "ApplyPilot rules" : `ApplyPilot rules + ${model}`,
      model: model === "rules" ? undefined : model,
      meter,
      answer: async (fields) => {
        const proposals = await mapFields(fields, profile, opts);
        const answers = new Map<string, string | null>();
        for (const p of proposals) {
          const v = p.display ?? (p.values?.length ? p.values.join(", ") : p.value);
          answers.set(p.fieldId, (p.status === "fill" || p.status === "review") && v ? v : null);
        }
        return { answers, errors: 0 };
      },
    };
  }
  if (kind === "naive") {
    const llm = new OllamaLLM({ model, numCtx });
    await warm(llm);
    const meter = new UsageMeter();
    return {
      name: model,
      model,
      meter,
      answer: (fields, doc) => naiveFill(llm, resumeText, pageInfo(doc), fields.filter((f) => f.widget !== "file"), { meter }),
    };
  }
  throw new Error(`unknown system "${spec}" (naive:<model>, pipeline:rules, pipeline:<model>)`);
}

const runs: SystemRun[] = [];
for (const spec of values.systems!.split(",").map((s) => s.trim()).filter(Boolean)) {
  const sys = await makeSystem(spec);
  console.error(`running ${sys.name}…`);
  const scored: ScoredField[] = [];
  const latencies: number[] = [];
  let errors = 0;
  sys.meter?.reset();
  for (const fx of fixtures) {
    const { document, close } = htmlToDocument(fx.html);
    try {
      const fields = extractFields(document);
      const byId = new Map(fields.map((f) => [f.id, f]));
      const t0 = performance.now();
      const res = await sys.answer(fields, document);
      latencies.push(performance.now() - t0);
      errors += res.errors;
      const jd = pageInfo(document).jobDescription ?? "";
      for (const e of fx.expected.fields) {
        const id = document.querySelector(e.selector)?.getAttribute(FIELD_ATTR) ?? undefined;
        const field = id ? byId.get(id) : undefined;
        const exp = resumeExpectation(e, field, profile);
        if (exp.kind === "excluded") continue;
        const answer = res.answers.get(field!.id) ?? null;
        const s: ScoredField = {
          fixture: fx.name,
          selector: e.selector,
          label: field!.label,
          category: categoryOf(e),
          expect: exp.kind,
          answer,
          outcome: scoreAnswer(exp, answer),
        };
        if (exp.kind === "value") s.expected = exp.values[0];
        if (exp.kind === "openEnded" && answer) s.unsupportedNumbers = unsupportedNumbers(answer, `${resumeText}\n${jd}\n${field!.label}`);
        scored.push(s);
      }
    } finally {
      await close();
    }
  }
  runs.push({ name: sys.name, model: sys.model, scored, latencies, errors, usage: sys.meter?.snapshot() });
  if (sys.model) await unload(sys.model);
}

const date = new Date().toISOString().slice(0, 10);
const md = renderResumeReport(runs, { date, fixtures: fixtures.length, numCtx });
mkdirSync(values.out!, { recursive: true });
writeFileSync(join(values.out!, `${date}-resume-only.md`), md);
writeFileSync(join(values.out!, "resume-only-latest.md"), md);
writeFileSync(join(values.out!, `${date}-resume-only.json`), JSON.stringify(runs, null, 2));
console.log(md);
