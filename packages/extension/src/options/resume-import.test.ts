import { describe, expect, it } from "vitest";
import { applyImport, fillEmpty, newEntries, summarize } from "./resume-import";

const draft = {
  identity: { firstName: "Jordan", lastName: "Rivera", middleName: "Alex" },
  contact: { email: "jordan@example.com", phone: "+1 512", address: { city: "Austin", state: "Texas" } },
  links: { linkedin: "https://linkedin.com/in/j", github: "https://github.com/j", other: [] },
  headline: "ML engineer",
  education: [{ school: "UT Austin", degree: "BS" }],
  experience: [
    { company: "Lumen", title: "ML Intern", bullets: ["a"] },
    { company: "Northwind", title: "SWE Intern", bullets: [] },
  ],
  skills: { languages: ["Python", "SQL"], frameworks: [], tools: ["Docker"], spokenLanguages: [{ language: "English" }] },
};

describe("resume import merge", () => {
  it("fills only empty fields and never overwrites what the user typed", () => {
    const [out, n] = fillEmpty({ email: "mine@x.com", address: { city: "" } }, draft.contact);
    expect(out).toEqual({ email: "mine@x.com", phone: "+1 512", address: { city: "Austin", state: "Texas" } });
    expect(n).toBe(3);
  });

  it("adds only entries that are not already there", () => {
    expect(newEntries("experience", [{ company: "lumen", title: "ml intern" }], draft.experience)).toEqual([draft.experience[1]]);
  });

  it("applies only the chosen sections", () => {
    const current = { identity: { firstName: "Jo", lastName: "" }, contact: { email: "" }, experience: [{ company: "Lumen", title: "ML Intern", bullets: ["mine"] }], skills: { languages: ["python"], frameworks: [], tools: [], spokenLanguages: [] } };
    const out = applyImport(current, draft, ["identity", "experience", "skills"]);
    expect(out.identity).toEqual({ firstName: "Jo", lastName: "Rivera", middleName: "Alex" });
    expect(out.contact).toEqual({ email: "" }); // not chosen
    expect(out.experience).toEqual([{ company: "Lumen", title: "ML Intern", bullets: ["mine"] }, draft.experience[1]]);
    expect(out.skills).toEqual({ languages: ["python", "SQL"], frameworks: [], tools: ["Docker"], spokenLanguages: [{ language: "English" }] });
    expect(out).not.toHaveProperty("education");
  });

  it("summarizes what each section would change", () => {
    const s = summarize({ experience: [{ company: "Lumen", title: "ML Intern" }] }, draft);
    const by = Object.fromEntries(s.map((x) => [x.key, x]));
    expect(by.identity!.found).toBe("Jordan Alex Rivera");
    expect(by.experience).toMatchObject({ found: "2 entries", effect: "add 1 new entry" });
    expect(by.education).toMatchObject({ found: "1 entry", effect: "add 1 new entry" });
    expect(by.projects).toBeUndefined(); // nothing found
  });
});
