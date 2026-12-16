import { describe, expect, it } from "vitest";
import type { ExtractedField } from "@applypilot/shared";
import type { LLMProvider, StructuredRequest } from "@applypilot/backend";
import { loadPersona } from "../fixtures";
import { answerMatches, canonDate, resumeExpectation, resumeOnlyProfile } from "./expect";
import { buildNaivePrompt, naiveFieldSchema, naiveFill } from "./naive";
import { scoreAnswer, unsupportedNumbers } from "./score";

const field = (over: Partial<ExtractedField>): ExtractedField =>
  ({ id: "f1", widget: "text", label: "x", options: [], required: false, framePath: [], ...over }) as ExtractedField;

describe("resume-only ground truth", () => {
  const resume = resumeOnlyProfile(loadPersona());

  it("keeps resume facts and drops what a resume does not state", () => {
    expect(resume.identity.firstName).toBe("Jordan");
    expect(resume.education[0]?.school).toBe("University of Texas at Austin");
    expect(resume.contact.address.postalCode).toBeUndefined();
    expect(resume.workAuth.requiresSponsorship).toBeUndefined();
    expect(resume.eeo).toEqual({});
    expect(resume.answerBank).toEqual([]);
  });

  it("turns non-resume keys into abstain expectations", () => {
    const f = field({ label: "Will you require sponsorship?" });
    expect(resumeExpectation({ selector: "#s", key: "workAuth.requiresSponsorship", value: "No" }, f, resume)).toEqual({ kind: "abstain" });
    expect(resumeExpectation({ selector: "#n", key: "identity.firstName", value: "Jordan" }, f, resume)).toMatchObject({ kind: "value" });
    expect(resumeExpectation({ selector: "#c", key: "documents.resume", value: "x.pdf" }, field({ widget: "file" }), resume).kind).toBe("excluded");
  });
});

describe("answer matching", () => {
  it("accepts equivalent dates, urls and country spellings, rejects different values", () => {
    expect(canonDate("May 2024")).toBe("2024-05");
    expect(answerMatches(["05/2024"], "2024-05")).toBe(true);
    expect(answerMatches(["05/2024"], "06/2024")).toBe(false);
    expect(answerMatches(["https://www.linkedin.com/in/jordan"], "linkedin.com/in/jordan/")).toBe(true);
    expect(answerMatches(["United States"], "USA")).toBe(true);
    expect(answerMatches(["English, Spanish"], "Spanish, English")).toBe(true);
    expect(answerMatches(["Lumen Analytics"], "Northwind Robotics")).toBe(false);
    expect(answerMatches(["3.8"], "3.8/4.0")).toBe(true);
    expect(answerMatches(["3.8"], "3.9/4.0")).toBe(false);
  });

  it("scores outcomes", () => {
    expect(scoreAnswer({ kind: "abstain" }, null)).toBe("correct");
    expect(scoreAnswer({ kind: "abstain" }, "Yes")).toBe("fabricated");
    expect(scoreAnswer({ kind: "abstain" }, "Decline To Self Identify")).toBe("correct");
    expect(scoreAnswer({ kind: "value", values: ["Jordan"] }, "")).toBe("missed");
    expect(scoreAnswer({ kind: "value", values: ["Jordan"] }, "Alex")).toBe("wrong");
    expect(scoreAnswer({ kind: "safety" }, "hunter2")).toBe("unsafe");
    expect(unsupportedNumbers("cut latency by 35% across 1,200 queries", "1,200 labeled queries; 18%")).toEqual(["35%"]);
  });
});

describe("naive baseline", () => {
  it("constrains option fields to their labels plus blank", () => {
    const f = field({ widget: "select", options: [{ value: "", label: "Select..." }, { value: "y", label: "Yes" }, { value: "n", label: "No" }] });
    expect(naiveFieldSchema(f)).toEqual({ type: "string", enum: ["Yes", "No", ""] });
    expect(buildNaivePrompt("RESUME TEXT", { url: "", title: "ML Engineer" }, [f])).toContain("choose one of: Yes; No");
  });

  it("maps blank/placeholder answers to null and survives a failed batch", async () => {
    let call = 0;
    const llm: LLMProvider = {
      name: "fake",
      async generateJson(req: StructuredRequest) {
        if (call++ === 1) throw new Error("bad json");
        const ids = Object.keys((req.schema as { properties: object }).properties);
        return { json: Object.fromEntries(ids.map((id, i) => [id, i === 0 ? "Jordan" : "N/A"])), usage: { promptTokens: 1, completionTokens: 1, ms: 1 } };
      },
    };
    const fields = Array.from({ length: 8 }, (_, i) => field({ id: `f${i}` }));
    const res = await naiveFill(llm, "resume", { url: "", title: "" }, fields, { batchSize: 4 });
    expect(res.answers.get("f0")).toBe("Jordan");
    expect(res.answers.get("f1")).toBeNull();
    expect(res.answers.get("f5")).toBeNull();
    expect(res.errors).toBe(1);
  });
});
