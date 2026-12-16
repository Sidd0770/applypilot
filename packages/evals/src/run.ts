import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadFixtures, loadPersona, REPO_ROOT } from "./fixtures";
import { renderReport, summarize, type SystemResult } from "./report";
import { runSystem, type System } from "./runner";

const { values } = parseArgs({
  options: {
    systems: { type: "string", default: "rules" },
    out: { type: "string", default: join(REPO_ROOT, "packages", "evals", "reports") },
  },
});

function resolveSystem(name: string): System {
  if (name === "rules") return { name: "rules (baseline)", options: {} };
  throw new Error(`unknown system "${name}" (LLM systems arrive in Phase 2)`);
}

const fixtures = loadFixtures();
const persona = loadPersona();
const results: SystemResult[] = [];
for (const name of values.systems!.split(",").map((s) => s.trim()).filter(Boolean)) {
  const system = resolveSystem(name);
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
