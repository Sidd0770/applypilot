import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createLlmKeyMapper, OllamaEmbedder, OllamaLLM, UsageMeter } from "@applypilot/backend";
import { loadFixtures, loadPersona, REPO_ROOT } from "./fixtures";
import { renderReport, summarize, type SystemResult } from "./report";
import { runSystem, type System } from "./runner";

const { values } = parseArgs({
  options: {
    systems: { type: "string", default: "rules" },
    "num-ctx": { type: "string", default: "2048" },
    out: { type: "string", default: join(REPO_ROOT, "packages", "evals", "reports") },
  },
});

async function resolveSystem(name: string): Promise<System> {
  if (name === "rules") return { name: "rules (baseline)", options: {} };
  const m = /^ollama:([^+]+)(\+noverify)?$/.exec(name);
  if (!m) throw new Error(`unknown system "${name}" (use "rules", "ollama:<model>" or "ollama:<model>+noverify")`);
  const verify = !m[2];
  const llm = new OllamaLLM({ model: m[1]!, numCtx: Number(values["num-ctx"]) });
  const meter = new UsageMeter();
  // warm-up so model load time is not counted as per-form latency
  await llm.generateJson({ system: "Reply with JSON.", user: "ok", schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] }, maxTokens: 10 });
  const mapper = createLlmKeyMapper({ llm, embedder: new OllamaEmbedder(), meter, verify });
  return { name: `rules + ${m[1]}${verify ? " + verify" : " (no verify)"}`, options: { mapper, mapperMethod: "llm" }, usage: meter };
}

const fixtures = loadFixtures();
const persona = loadPersona();
const results: SystemResult[] = [];
for (const name of values.systems!.split(",").map((s) => s.trim()).filter(Boolean)) {
  const system = await resolveSystem(name);
  console.error(`running ${system.name}…`);
  results.push(summarize(system.name, await runSystem(fixtures, persona, system)));
}

const date = new Date().toISOString().slice(0, 10);
const md = renderReport(results, { date, fixtures: fixtures.length });
mkdirSync(values.out!, { recursive: true });
const slug = values.systems!.replace(/[^a-z0-9]+/gi, "-");
writeFileSync(join(values.out!, `${date}-${slug}.md`), md);
writeFileSync(join(values.out!, "latest.md"), md);
writeFileSync(join(values.out!, `${date}-${slug}.json`), JSON.stringify(results, null, 2));
console.log(md);
