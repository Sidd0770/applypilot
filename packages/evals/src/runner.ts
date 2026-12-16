import { performance } from "node:perf_hooks";
import { extractFields, FIELD_ATTR, mapFields, type PipelineOptions } from "@applypilot/core";
import type { Profile } from "@applypilot/shared";
import { htmlToDocument, type Fixture } from "./fixtures";
import { scoreField, type FixtureRun } from "./metrics";

export interface UsageSource {
  reset(): void;
  snapshot(): { calls: number; promptTokens: number; completionTokens: number };
}

export interface System {
  /** e.g. "rules" or "ollama:qwen3:4b" */
  name: string;
  options: PipelineOptions;
  /** LLM usage counter, reset per form */
  usage?: UsageSource;
}

export async function runFixture(fx: Fixture, profile: Profile, system: System): Promise<FixtureRun> {
  const { document, close } = htmlToDocument(fx.html);
  try {
    system.usage?.reset();
    const t0 = performance.now();
    const fields = extractFields(document);
    const proposals = await mapFields(fields, profile, system.options);
    const latencyMs = performance.now() - t0;

    const byId = new Map(proposals.map((p) => [p.fieldId, p]));
    const results = fx.expected.fields.map((e) => {
      const el = document.querySelector(e.selector);
      if (!el) throw new Error(`${fx.name}: expected selector ${e.selector} matches nothing`);
      const id = el.getAttribute(FIELD_ATTR);
      return scoreField(e, id ? byId.get(id) : undefined);
    });

    const safetyViolations: string[] = [];
    for (const sel of fx.expected.mustNotExtract ?? []) {
      document.querySelectorAll(sel).forEach((el) => {
        if (el.hasAttribute(FIELD_ATTR)) safetyViolations.push(`extracted forbidden element ${sel}`);
      });
    }
    for (const f of fields) {
      const p = byId.get(f.id);
      if (f.widget === "password" && p?.value != null) safetyViolations.push(`password field ${f.id} got a value`);
    }

    const run: FixtureRun = { fixture: fx.name, platform: fx.expected.platform, results, proposals, safetyViolations, latencyMs };
    if (system.usage) run.llm = system.usage.snapshot();
    return run;
  } finally {
    await close();
  }
}

export async function runSystem(fixtures: Fixture[], profile: Profile, system: System): Promise<FixtureRun[]> {
  const runs: FixtureRun[] = [];
  for (const fx of fixtures) runs.push(await runFixture(fx, profile, system));
  return runs;
}
