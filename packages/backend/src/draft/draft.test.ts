import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ProfileSchema } from "@applypilot/shared";
import type { LLMProvider, StructuredRequest } from "../llm/provider";
import { claimCheck, createDrafter, fitLength, profileChunks, unsupportedClaims } from "./draft";

const persona = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../../../../fixtures/profiles/test-persona.json", import.meta.url), "utf8")));

function scripted(answers: string[]): LLMProvider & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    name: "fake",
    prompts,
    async generateJson(req: StructuredRequest) {
      prompts.push(req.user);
      return { json: { answer: answers[Math.min(prompts.length - 1, answers.length - 1)] }, usage: { promptTokens: 1, completionTokens: 1, ms: 1 } };
    },
  };
}

describe("profile facts", () => {
  it("cuts the profile into one chunk per job, project, degree, skills and saved answer", () => {
    const ids = profileChunks(persona).map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["about", "exp0", "exp1", "proj0", "edu0", "skills"]));
    const exp0 = profileChunks(persona).find((c) => c.id === "exp0")!;
    expect(exp0.text).toContain("Lumen Analytics");
    expect(exp0.text).toContain("18%");
  });
});

describe("unsupported claims", () => {
  const facts = "Built a retrieval-augmented assistant that cut handling time by 18%. Designed an eval suite of 1,200 labeled queries. Tech: Python, PyTorch, FAISS.";
  it("passes claims that are in the facts", () => {
    expect(unsupportedClaims("At Lumen I cut handling time by 18% and built an eval suite of 1,200 queries with PyTorch and FAISS.", `${facts} Lumen Analytics`)).toEqual([]);
  });
  it("flags invented numbers and names", () => {
    expect(unsupportedClaims("I improved accuracy by 35% using TensorFlow and Kubernetes at Google.", facts).sort()).toEqual(["35", "Google", "Kubernetes", "TensorFlow"]);
  });
  it("ignores sentence-initial words and common vocabulary", () => {
    expect(unsupportedClaims("Building reliable systems excites me. Your mission matters.", facts)).toEqual([]);
  });
  it("reads possessives as the name itself", () => {
    expect(unsupportedClaims("My FAISS work fits Globex's search team.", `${facts} Globex`)).toEqual([]);
  });
});

describe("claims borrowed from the posting", () => {
  const facts = "Machine Learning Intern at Lumen Analytics. Built a retrieval assistant. Tech: Python, PyTorch, FAISS.";
  const posting = "Senior Platform Engineer at Initech. 5+ years running Kubernetes in production. Go and Terraform. Lead a team of four.";
  const ctx = { context: posting, company: "Initech", jobTitle: "Senior Platform Engineer" };

  it("flags posting requirements the applicant claims as their own", () => {
    const c = claimCheck("I have 5+ years of production experience with Kubernetes and Go.", facts, ctx);
    expect(c.invented).toEqual([]);
    expect(c.fromPosting.sort()).toEqual(["5+ years", "Go", "Kubernetes"]);
  });
  it("allows them when the sentence is about the employer, negated, or aspirational", () => {
    const text = "Your team runs Kubernetes with Go and Terraform. I have not used Kubernetes in production yet. I am eager to learn Terraform. At Lumen Analytics I built a retrieval assistant with PyTorch.";
    expect(claimCheck(text, facts, ctx)).toEqual({ invented: [], fromPosting: [] });
  });
  it("lets the applicant name the company and role they apply to, but not claim to hold the role", () => {
    expect(claimCheck("I want to join Initech's platform team as a Senior Platform Engineer.", facts, ctx).fromPosting).toEqual([]);
    expect(claimCheck("As a Senior Platform Engineer at Initech, I built a retrieval assistant.", facts, ctx).fromPosting).toEqual(["Senior Platform Engineer"]);
  });
  it("a hedge only covers its own clause", () => {
    expect(claimCheck("I'm interested in this role because my experience with Kubernetes and Go aligns with your needs.", facts, ctx).fromPosting.sort()).toEqual(["Go", "Kubernetes"]);
    expect(claimCheck("While I haven't run Kubernetes clusters yet, I built a retrieval assistant with PyTorch.", facts, ctx).fromPosting).toEqual([]);
  });
  it("flags leading a team when the facts never show it", () => {
    expect(claimCheck("At Lumen Analytics I led a team of four engineers.", facts, ctx).fromPosting).toEqual(["led a team"]);
    expect(claimCheck("I have not led a team yet.", facts, ctx).fromPosting).toEqual([]);
    expect(claimCheck("At Lumen Analytics I led a team of two.", `${facts} Led a team of two interns.`, ctx).fromPosting).toEqual([]);
  });
  it("still flags names that are nowhere at all", () => {
    expect(claimCheck("I deployed it on AWS.", facts, ctx)).toEqual({ invented: ["AWS"], fromPosting: [] });
  });
});

describe("fitLength", () => {
  it("cuts at a sentence boundary", () => {
    expect(fitLength("One two three. Four five six. Seven eight nine.", 32)).toBe("One two three. Four five six.");
    expect(fitLength("short", 100)).toBe("short");
  });
});

describe("drafter", () => {
  const req = { question: "Why do you want to work at Acme?", company: "Acme", jobTitle: "ML Engineer", jobDescription: "Acme builds retrieval systems for support teams." };

  it("gives the model only top-k facts and returns them as sources", async () => {
    const llm = scripted(["I built a retrieval-augmented support assistant at Lumen Analytics that cut handling time by 18%, and Acme builds retrieval systems for support teams."]);
    const out = await createDrafter({ llm, topK: 3 }).draft(req, persona);
    expect(out.sources).toHaveLength(3);
    expect(out.sources.map((s) => s.id)).toContain("about");
    expect(out.unsupported).toEqual([]);
    expect(llm.prompts).toHaveLength(1);
    expect(llm.prompts[0]).toContain("FACTS about the applicant");
  });

  it("rewrites once when the draft invents claims, and reports what is still unsupported", async () => {
    const llm = scripted(["At Google I improved accuracy by 35%.", "At Lumen Analytics I cut ticket handling time by 18%."]);
    const out = await createDrafter({ llm }).draft(req, persona);
    expect(llm.prompts).toHaveLength(2);
    expect(llm.prompts[1]).toMatch(/NOT in the facts or the posting: .*35/);
    expect(out.answer).toBe("At Lumen Analytics I cut ticket handling time by 18%.");
    expect(out.unsupported).toEqual([]);

    const stubborn = scripted(["At Google I improved accuracy by 35%."]);
    const out2 = await createDrafter({ llm: stubborn }).draft(req, persona);
    expect(out2.unsupported).toEqual(expect.arrayContaining(["35", "Google"]));
    expect(out2.warnings.join(" ")).toMatch(/Check the highlighted claims/);
  });

  it("rewrites when the draft claims the posting's requirements as the applicant's own", async () => {
    const k8s = { question: "Describe your experience running Kubernetes in production.", company: "Initech", jobTitle: "Platform Engineer", jobDescription: "5+ years of Kubernetes and Go." };
    const llm = scripted(["I have 5+ years of Kubernetes and Go in production.", "I have not run Kubernetes in production yet; at Lumen Analytics I shipped a FastAPI service."]);
    const out = await createDrafter({ llm }).draft(k8s, persona);
    expect(llm.prompts[1]).toMatch(/come from the job posting.*5\+ years, Kubernetes, Go/);
    expect(out.firstDraftUnsupported.sort()).toEqual(["5+ years", "Go", "Kubernetes"]);
    expect(out.unsupported).toEqual([]);
  });

  it("respects the field's character limit", async () => {
    const llm = scripted(["I like retrieval. I built TinyRAG. It runs on a 4 GB GPU. More text follows here."]);
    const out = await createDrafter({ llm }).draft({ ...req, maxLength: 40 }, persona);
    expect(out.answer.length).toBeLessThanOrEqual(40);
    expect(llm.prompts[0]).toContain("1-2 sentences");
  });

  it("refuses to draft from an empty profile", async () => {
    const empty = ProfileSchema.parse({ identity: { firstName: "A", lastName: "B" }, contact: { email: "a@b.co" } });
    const out = await createDrafter({ llm: scripted(["x"]) }).draft(req, empty);
    expect(out.answer).toBe("");
    expect(out.warnings[0]).toMatch(/no experience/);
  });
});
