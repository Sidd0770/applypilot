import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { LLMProvider, StructuredRequest } from "../llm/provider";
import { chunkSection, Grounder, parseResume, parseSkills } from "./extract";
import { parseContact, parseDate, parseRange, splitSections } from "./sections";
import { detectFormat, resumeText } from "./text";

const fixture = (ext: string) => new Uint8Array(readFileSync(new URL(`../../../../fixtures/profiles/test-persona-resume.${ext}`, import.meta.url)));
const TXT = new TextDecoder().decode(fixture("txt"));

/** Scripted model: answers per section; records prompts. */
function fakeLlm(answers: Record<string, unknown>): LLMProvider & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    name: "fake",
    prompts,
    async generateJson(req: StructuredRequest) {
      prompts.push(req.user);
      const kind = /RESUME SECTION \((\w+)\)/.exec(req.user)?.[1]?.toLowerCase() ?? "";
      return { json: answers[kind] ?? { entries: [] }, usage: { promptTokens: 10, completionTokens: 10, ms: 1 } };
    },
  };
}

describe("resume text extraction", () => {
  it("reads the same text from TXT, PDF and DOCX", async () => {
    const texts = await Promise.all(["txt", "pdf", "docx"].map(async (e) => (await resumeText(fixture(e), `r.${e}`)).text));
    for (const t of texts) {
      expect(t).toContain("JORDAN ALEX RIVERA");
      expect(t).toContain("Lumen Analytics — Machine Learning Intern");
      expect(t).toContain("Recall@5 of 0.82");
    }
    expect(detectFormat(fixture("pdf"))).toBe("pdf");
    expect(detectFormat(fixture("docx"))).toBe("docx");
  });

  it("rejects legacy .doc and empty/scanned files", async () => {
    expect(() => detectFormat(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), "cv.doc")).toThrow(/\.docx or PDF/);
    await expect(resumeText(new TextEncoder().encode("   "), "x.txt")).rejects.toThrow(/could not read/);
  });
});

describe("deterministic resume parsing", () => {
  it("splits sections by headings", () => {
    const s = splitSections(TXT);
    expect(s.header).toMatch(/^JORDAN ALEX RIVERA/);
    expect(s.education).toMatch(/^University of Texas at Austin/);
    expect(s.experience).toContain("Northwind Robotics");
    expect(s.projects).toMatch(/^TinyRAG/);
    expect(s.skills).toMatch(/^Languages:/);
  });

  it("reads contact details literally", () => {
    const s = splitSections(TXT);
    expect(parseContact(s.header, TXT)).toMatchObject({
      firstName: "Jordan",
      middleName: "Alex",
      lastName: "Rivera",
      email: "jordan.rivera@example.com",
      phone: "+1 512 555 0142",
      city: "Austin",
      state: "Texas",
      headline: "ML engineer focused on applied NLP and evaluation",
      links: { linkedin: "https://linkedin.com/in/jordan-rivera-example", github: "https://github.com/jordan-rivera-example", website: "https://jordanrivera.example.dev", other: [] },
    });
  });

  it("does not mistake email parts or tech names for websites", () => {
    const c = parseContact("Ana Li\nana.li@uni.edu · Node.js fan", "Ana Li\nana.li@uni.edu · Node.js fan\nSkills: Next.js");
    expect(c.links).toEqual({ other: [] });
  });

  it("parses dates and ranges without inventing precision", () => {
    expect(parseDate("Aug 2021")).toBe("2021-08");
    expect(parseDate("Sept. 2020")).toBe("2020-09");
    expect(parseDate("05/2024")).toBe("2024-05");
    expect(parseDate("2023")).toBe("2023");
    expect(parseDate("Summer 2023")).toBeUndefined();
    expect(parseRange("May 2024 – Aug 2024")).toEqual({ start: "2024-05", end: "2024-08", current: false });
    expect(parseRange("Jan 2025 - Present")).toEqual({ start: "2025-01", current: true });
    expect(parseRange("Expected May 2026")).toEqual({ end: "2026-05", current: false });
    expect(parseRange(undefined)).toEqual({ current: false });
  });

  it("buckets labelled skills", () => {
    expect(parseSkills("Languages: Python, SQL · Frameworks: React\nSpoken: English (native), Spanish")).toEqual({
      languages: ["Python", "SQL"],
      frameworks: ["React"],
      tools: [],
      spokenLanguages: [{ language: "English", proficiency: "native" }, { language: "Spanish" }],
    });
  });

  it("splits long sections before dated entries", () => {
    const long = Array.from({ length: 6 }, (_, i) => `Company ${i} — Engineer Jan 20${10 + i} – Dec 20${10 + i}\n${"- did a thing\n".repeat(20)}`).join("");
    const chunks = chunkSection(long, 800);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(1100);
    expect(chunks.join("\n").replace(/\s+/g, "")).toBe(long.replace(/\s+/g, ""));
  });
});

describe("grounding", () => {
  const g = new Grounder(TXT);
  it("accepts verbatim values, rejects invented ones", () => {
    expect(g.has("Lumen Analytics")).toBe(true);
    expect(g.has("university of texas at austin")).toBe(true);
    expect(g.has("Stanford University")).toBe(false);
    expect(g.has("Senior ML Engineer")).toBe(false);
  });
  it("snaps lightly-edited bullets back to the original line and rejects rewrites", () => {
    expect(g.snap("Built a retrieval augmented support assistant that cut median ticket handling time by 18%")).toBe(
      "Built a retrieval-augmented support assistant that cut median ticket handling time by 18%",
    );
    expect(g.snap("Led a team of 12 engineers to ship a recommender system")).toBeNull();
  });
});

describe("parseResume", () => {
  it("without a model: contact, links, headline, skills; never work-auth/EEO/salary", async () => {
    const d = await parseResume(TXT);
    expect(d.usedModel).toBe(false);
    expect(d.profile.identity).toMatchObject({ firstName: "Jordan", lastName: "Rivera" });
    expect(d.profile.skills?.languages).toEqual(["Python", "TypeScript", "SQL"]);
    expect(d.profile.experience).toBeUndefined();
    expect(d.warnings.join(" ")).toMatch(/local model/);
    for (const k of ["workAuth", "eeo", "eligibility", "preferences", "answerBank"]) expect(d.profile).not.toHaveProperty(k);
  });

  it("with a model: keeps grounded entries, drops what the model made up", async () => {
    const llm = fakeLlm({
      education: { entries: [{ school: "University of Texas at Austin", degree: "Bachelor of Science", major: "Computer Science", gpa: "3.8/4.0", dates: "Aug 2021 – May 2025", honors: ["Dean's List", "Summa Cum Laude"], coursework: ["Machine Learning"] }] },
      experience: {
        entries: [
          {
            company: "Lumen Analytics",
            title: "Machine Learning Intern",
            location: "Austin, TX",
            dates: "May 2024 – Aug 2024",
            bullets: ["Built a retrieval-augmented support assistant that cut median ticket handling time by 18%", "Led a team of 12 engineers", "Python, PyTorch, FAISS, FastAPI"],
            techStack: ["Python", "PyTorch", "FAISS", "FastAPI", "Kubernetes"],
          },
          { company: "Google", title: "Software Engineer", dates: "2022", bullets: [] },
          { company: "Northwind Robotics", title: "Software Engineering Intern", location: "Remote", dates: "Jun 2023 – Aug 2023", bullets: ["Shipped a TypeScript telemetry dashboard used by 40 field engineers"], techStack: [] },
        ],
      },
      projects: { entries: [{ name: "TinyRAG", description: "", bullets: ["Local-first retrieval QA over personal notes running on a 4 GB GPU"], techStack: [], links: ["github.com/jordan-rivera-example/tinyrag"] }] },
    });
    const d = await parseResume(TXT, { llm });
    expect(d.usedModel).toBe(true);
    expect(d.profile.education).toEqual([
      { school: "University of Texas at Austin", degree: "Bachelor of Science", major: "Computer Science", gpa: "3.8", startDate: "2021-08", endDate: "2025-05", coursework: ["Machine Learning"], honors: ["Dean's List"] },
    ]);
    const [lumen, northwind, ...rest] = d.profile.experience!;
    expect(rest).toEqual([]); // "Google" is not in the resume
    expect(lumen).toMatchObject({ company: "Lumen Analytics", type: "internship", startDate: "2024-05", endDate: "2024-08", current: false, techStack: ["Python", "PyTorch", "FAISS", "FastAPI"] });
    expect(lumen!.bullets).toEqual(["Built a retrieval-augmented support assistant that cut median ticket handling time by 18%"]);
    expect(northwind).toMatchObject({ location: "Remote", startDate: "2023-06" });
    expect(d.profile.projects?.[0]).toMatchObject({ name: "TinyRAG", links: ["https://github.com/jordan-rivera-example/tinyrag"] });
    const dropped = d.dropped.map((x) => `${x.section}.${x.field}=${x.value}`);
    expect(dropped).toEqual(expect.arrayContaining(["education.honors=Summa Cum Laude", "experience.bullets=Led a team of 12 engineers", "experience.techStack=Kubernetes", "experience.company=Google"]));
    expect(llm.prompts.every((p) => p.length < 4000)).toBe(true);
  });

  it("reads dates by code, rejects heading lines as bullets and partial links, survives a broken section", async () => {
    const llm: LLMProvider = {
      name: "fake",
      async generateJson(req: StructuredRequest) {
        if (req.user.includes("(EDUCATION)")) throw new Error("model returned non-JSON: {\"entries\": [{\"schoo");
        if (req.user.includes("(EXPERIENCE)"))
          return { json: { entries: [{ company: "Lumen Analytics", title: "Machine Learning Intern", dates: "Aug 2:2021", bullets: [] }] }, usage: { promptTokens: 1, completionTokens: 1, ms: 1 } };
        return {
          json: { entries: [{ name: "TinyRAG", bullets: ["TinyRAG — github.com/jordan-rivera-example/tinyrag", "Local-first retrieval QA over personal notes running on a 4 GB GPU"], links: ["github.com", "github.com/jordan-rivera-example/tinyrag"] }] },
          usage: { promptTokens: 1, completionTokens: 1, ms: 1 },
        };
      },
    };
    const d = await parseResume(TXT, { llm });
    expect(d.profile.education).toEqual([]);
    expect(d.warnings.join(" ")).toMatch(/could not read your education section/);
    expect(d.profile.experience?.[0]).toMatchObject({ startDate: "2024-05", endDate: "2024-08" }); // from the resume line, not "Aug 2:2021"
    expect(d.profile.projects?.[0]?.bullets).toEqual(["Local-first retrieval QA over personal notes running on a 4 GB GPU"]);
    expect(d.profile.projects?.[0]?.links).toEqual(["https://github.com/jordan-rivera-example/tinyrag"]);
    expect(d.dropped.map((x) => x.why)).toEqual(expect.arrayContaining(["this is the entry's heading line", "not a URL written in the resume"]));
  });

  it("lets a dead model connection propagate (the server falls back)", async () => {
    const down: LLMProvider = { name: "down", generateJson: () => Promise.reject(new Error("fetch failed (ECONNREFUSED)")) };
    await expect(parseResume(TXT, { llm: down })).rejects.toThrow(/ECONNREFUSED/);
  });
});
