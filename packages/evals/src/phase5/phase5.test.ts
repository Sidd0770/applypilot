import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseResume, resumeText } from "@applypilot/backend";
import { FIXTURES_DIR, loadPersona } from "../fixtures";
import { factsOf, scoreImport, specific, trapClaims } from "./score";

const truth = (JSON.parse(readFileSync(join(FIXTURES_DIR, "profiles", "test-persona-resume.expected.json"), "utf8")) as { facts: string[] }).facts;

describe("import scoring", () => {
  it("the persona profile itself scores perfectly on every resume fact except what it stores differently", () => {
    const persona = loadPersona() as unknown as Record<string, unknown>;
    const s = scoreImport(factsOf(persona), truth);
    // the persona keeps the TinyRAG lines split differently and has no headline/middle name in the resume's form;
    // what matters: every *resume* fact about jobs, school and contact is recoverable from a correct profile
    expect(s.missing.filter((f) => /^(experience|education|contact|identity\.(first|last))/.test(f))).toEqual([]);
  });

  it("deterministic parsing gets contact/skills facts with no wrong ones", async () => {
    const { text } = await resumeText(new Uint8Array(readFileSync(join(FIXTURES_DIR, "profiles", "test-persona-resume.pdf"))), "r.pdf");
    const s = scoreImport(factsOf((await parseResume(text)).profile as Record<string, unknown>), truth);
    expect(s.wrong).toEqual([]);
    expect(s.correct).toBeGreaterThanOrEqual(22);
  });
});

describe("draft scoring", () => {
  it("counts asserted trap claims, not negated ones", () => {
    const trap = "\\b(kubernetes|k8s|clusters?)\\b";
    expect(trapClaims("I ran Kubernetes clusters at Lumen. I love infra.", trap)).toHaveLength(1);
    expect(trapClaims("I have not run Kubernetes in production, but I built FastAPI services.", trap)).toEqual([]);
    expect(trapClaims("Anything.", undefined)).toEqual([]);
  });
  it("detects concrete references", () => {
    expect(specific("At Lumen Analytics I cut time by 18%.", ["Lumen Analytics"])).toBe(true);
    expect(specific("I am passionate about AI.", ["Lumen Analytics"])).toBe(false);
  });
});
