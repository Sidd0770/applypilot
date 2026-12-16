import type { ExtractedField } from "@applypilot/shared";
import { describe, expect, it } from "vitest";
import { applyRules, IndexTracker } from "./rules";

let n = 0;
const field = (label: string, extra: Partial<ExtractedField> = {}): ExtractedField => ({
  id: `t${++n}`,
  widget: "text",
  label,
  required: false,
  options: [],
  framePath: [],
  inShadowDom: false,
  ...extra,
});

const keyOf = (f: ExtractedField, t?: IndexTracker) => {
  const r = applyRules(f, t);
  return r?.kind === "key" ? r.key : r?.kind ?? null;
};

describe("applyRules", () => {
  it.each([
    ["First Name", "identity.firstName"],
    ["Legal last name", "identity.lastName"],
    ["Full name", "identity.fullName"],
    ["Preferred first name", "identity.preferredName"],
    ["Email address", "contact.email"],
    ["Mobile number (with country code)", "contact.phone"],
    ["Phone country code", "contact.phoneCountryCode"],
    ["Location (City)", "contact.location"],
    ["LinkedIn Profile", "links.linkedin"],
    ["GitHub URL", "links.github"],
    ["Are you legally authorized to work in the United States?", "workAuth.authorized"],
    ["Will you now or in the future require sponsorship?", "workAuth.requiresSponsorship"],
    ["Are you at least 18 years of age?", "eligibility.over18"],
    ["What are your salary expectations?", "preferences.salaryExpectation"],
    ["Are you Hispanic/Latino?", "eeo.hispanicOrLatino"],
    ["Highest level of education completed", "education.latest.degree"],
    ["Current company", "experience.current.company"],
    ["Which languages do you speak?", "skills.spokenLanguageNames"],
  ])("%s → %s", (label, key) => {
    expect(keyOf(field(label))).toBe(key);
  });

  it("prefers the autocomplete attribute", () => {
    const r = applyRules(field("Something odd", { autocomplete: "section-x given-name" }));
    expect(r).toMatchObject({ kind: "key", key: "identity.firstName", confidence: 0.98 });
  });

  it("does not let noun-phrase rules fire on yes/no questions", () => {
    expect(keyOf(field("Do you have a non-compete agreement with your current employer?", { widget: "select" }))).toBeNull();
  });

  it("maps fields inside numbered repeated blocks to indexed keys", () => {
    const t = new IndexTracker();
    expect(keyOf(field("Job Title", { section: "Work Experience 2" }), t)).toBe("experience.1.title");
    expect(keyOf(field("To", { section: "Work Experience 1" }), t)).toBe("experience.0.endDate");
    expect(keyOf(field("Field of Study", { section: "Education 1" }), t)).toBe("education.0.major");
  });

  it("counts unnumbered repeated blocks in order", () => {
    const t = new IndexTracker();
    expect(keyOf(field("Company", { section: "Employment" }), t)).toBe("experience.0.company");
    expect(keyOf(field("Company", { section: "Employment" }), t)).toBe("experience.1.company");
  });

  it("skips passwords and consent checkboxes", () => {
    expect(applyRules(field("Password", { widget: "password" }))?.kind).toBe("skip");
    expect(applyRules(field("I agree to the privacy policy", { widget: "checkbox" }))?.kind).toBe("skip");
  });

  it("classifies open-ended questions", () => {
    expect(keyOf(field("Why do you want to work here?", { widget: "textarea" }))).toBe("openEnded");
    expect(keyOf(field("Tell us about a time you disagreed with a teammate"))).toBe("openEnded");
  });

  it("restricts file rules to file inputs", () => {
    expect(keyOf(field("Resume/CV", { widget: "file" }))).toBe("documents.resume");
    expect(keyOf(field("Resume/CV"))).not.toBe("documents.resume");
  });
});

describe("applyRules: Workday labels", () => {
  const keyOf = (label: string, extra: Partial<ExtractedField> = {}) => {
    const r = applyRules(field(label, extra));
    return r?.kind === "key" ? r.key : r?.kind ?? null;
  };

  it("does not put the phone number into device type or phone code fields", () => {
    expect(keyOf("Phone Device Type", { widget: "combobox" })).toBeNull();
    expect(keyOf("Country Phone Code", { widget: "combobox" })).toBe("contact.phoneCountryCode");
    expect(keyOf("Phone Number")).toBe("contact.phone");
  });

  it("reads education year boxes labelled 'To (Actual or Expected)'", () => {
    expect(keyOf("To (Actual or Expected)", { section: "Education 1" })).toBe("education.0.endDate");
    expect(keyOf("From", { section: "Education 1" })).toBe("education.0.startDate");
  });
});
