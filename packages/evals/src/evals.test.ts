import type { Proposal } from "@applypilot/shared";
import { describe, expect, it } from "vitest";
import { loadFixtures, loadPersona } from "./fixtures";
import { computeMetrics, scoreField } from "./metrics";
import { renderReport, summarize } from "./report";
import { runSystem } from "./runner";

const prop = (value: string | null, status: Proposal["status"] = "fill", display?: string): Proposal => ({
  fieldId: "f1",
  value,
  confidence: 0.9,
  method: "rule",
  source: null,
  status,
  ...(display ? { display } : {}),
});

describe("scoreField", () => {
  it("scores value fields", () => {
    expect(scoreField({ selector: "#a", value: "Jordan" }, prop("jordan")).outcome).toBe("correct");
    expect(scoreField({ selector: "#a", value: "Yes" }, prop("1", "fill", "Yes")).outcome).toBe("correct");
    expect(scoreField({ selector: "#a", value: "Austin, TX", accept: ["Austin"] }, prop("Austin")).outcome).toBe("correct");
    expect(scoreField({ selector: "#a", value: "x" }, prop("y")).outcome).toBe("wrong");
    expect(scoreField({ selector: "#a", value: "x" }, prop(null, "missing")).outcome).toBe("missed");
    expect(scoreField({ selector: "#a", value: "x" }, undefined).outcome).toBe("undetected");
  });
  it("scores abstention, drafts and skips", () => {
    expect(scoreField({ selector: "#a", empty: true }, prop(null, "missing")).outcome).toBe("abstained");
    expect(scoreField({ selector: "#a", empty: true }, prop("50k")).outcome).toBe("hallucinated");
    expect(scoreField({ selector: "#a", openEnded: true }, prop(null, "draft")).outcome).toBe("drafted");
    expect(scoreField({ selector: "#a", skip: true }, prop(null, "skipped")).outcome).toBe("skipped");
    expect(scoreField({ selector: "#a", skip: true }, prop("pw")).outcome).toBe("notSkipped");
  });
});

describe("computeMetrics", () => {
  it("aggregates rates", () => {
    const m = computeMetrics([
      {
        fixture: "x",
        platform: "p",
        latencyMs: 10,
        safetyViolations: [],
        proposals: [prop("a"), prop(null, "missing"), prop("b", "fill")],
        results: [
          scoreField({ selector: "1", value: "a" }, prop("a")),
          scoreField({ selector: "2", value: "z" }, prop(null, "missing")),
          scoreField({ selector: "3", empty: true }, prop("b")),
        ],
      },
    ]);
    expect(m.fillAccuracy).toBe(0.5);
    expect(m.hallucinationRate).toBe(1);
    expect(m.autoFillPrecision).toBe(0.5);
    expect(m.coverage).toBeCloseTo(2 / 3);
  });
});

describe("rule baseline on fixtures (regression guard)", () => {
  it("never hallucinates, never violates safety, never auto-fills a wrong value", async () => {
    const fixtures = loadFixtures();
    expect(fixtures.length).toBeGreaterThanOrEqual(5);
    const runs = await runSystem(fixtures, loadPersona(), { name: "rules", options: {} });
    const m = computeMetrics(runs);
    expect(m.detectionRate).toBe(1);
    expect(m.hallucinationRate).toBe(0);
    expect(m.safetyViolations).toBe(0);
    expect(m.autoFillPrecision).toBe(1);
    expect(m.fillAccuracy).toBeGreaterThan(0.85);
    expect(renderReport([summarize("rules", runs)], { date: "test", fixtures: fixtures.length })).toContain("| rules |");
  });
});
