import { readFileSync } from "node:fs";
import { ProfileSchema, type ExtractedField } from "@applypilot/shared";
import { describe, expect, it } from "vitest";
import { formatDateForField, mapFields, type KeyMapper } from "./pipeline";

const persona = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../../../../fixtures/profiles/test-persona.json", import.meta.url), "utf8")));
const minimal = ProfileSchema.parse({ identity: { firstName: "Ann", lastName: "Lee" }, contact: { email: "ann@example.com" } });

let n = 0;
const field = (label: string, extra: Partial<ExtractedField> = {}): ExtractedField => ({
  id: `p${++n}`,
  widget: "text",
  label,
  required: false,
  options: [],
  framePath: [],
  inShadowDom: false,
  ...extra,
});
const yn = [
  { value: "", label: "Select" },
  { value: "y", label: "Yes" },
  { value: "n", label: "No" },
];

describe("mapFields", () => {
  it("fills high-confidence rule matches from the profile", async () => {
    const [p] = await mapFields([field("Email")], persona);
    expect(p).toMatchObject({ value: "jordan.rivera@example.com", status: "fill", method: "rule", source: { kind: "profile", key: "contact.email" } });
  });

  it("leaves the field empty and flags it when the profile lacks the value", async () => {
    const [p] = await mapFields([field("What are your salary expectations?")], persona);
    expect(p).toMatchObject({ value: null, status: "missing" });
  });

  it("picks option values for selects and radio groups", async () => {
    const [sel, radio] = await mapFields(
      [field("Are you at least 18 years of age?", { widget: "select", options: yn }), field("Willing to relocate?", { widget: "radio-group", options: yn })],
      persona,
    );
    expect(sel).toMatchObject({ value: "y", display: "Yes", status: "fill" });
    expect(radio).toMatchObject({ value: "y", display: "Yes" });
  });

  it("does not choose an option when none matches the profile value", async () => {
    const [p] = await mapFields([field("Degree", { widget: "select", options: [{ value: "1", label: "Diploma" }] })], persona);
    expect(p).toMatchObject({ value: null, status: "review" });
  });

  it("answers from the answer bank, and lowers confidence for weaker matches", async () => {
    const [exact, fuzzy] = await mapFields(
      [field("How did you hear about this job?"), field("Do you have a non-compete agreement with your current employer?", { widget: "select", options: yn })],
      persona,
    );
    expect(exact).toMatchObject({ value: "LinkedIn", method: "memory", status: "fill" });
    expect(fuzzy).toMatchObject({ value: "n", method: "memory", status: "review" });
  });

  it("marks open-ended questions as drafts and passwords/consent as skipped", async () => {
    const ps = await mapFields(
      [field("Why us?", { widget: "textarea" }), field("Password", { widget: "password" }), field("I agree to the terms", { widget: "checkbox" })],
      persona,
    );
    expect(ps.map((p) => p.status)).toEqual(["draft", "skipped", "skipped"]);
    expect(ps.every((p) => p.value === null)).toBe(true);
  });

  it("checks multiple boxes for list values", async () => {
    const opts = [
      { value: "en", label: "English" },
      { value: "es", label: "Spanish" },
      { value: "fr", label: "French" },
    ];
    const [p] = await mapFields([field("Which languages do you speak?", { widget: "checkbox-group", options: opts })], persona);
    expect(p?.values).toEqual(["en", "es"]);
  });

  it("refuses values longer than maxlength instead of truncating", async () => {
    const [p] = await mapFields([field("Email", { maxLength: 5 })], persona);
    expect(p).toMatchObject({ value: null, status: "review" });
  });

  it("uses the mapper only for leftovers, validates its keys and still reads values from the profile", async () => {
    const seen: string[] = [];
    const mapper: KeyMapper = async (fields) => {
      seen.push(...fields.map((f) => f.label));
      return [
        { fieldId: fields[0]!.id, key: "education.latest.school", confidence: 0.8 },
        { fieldId: fields[1]!.id, key: "contact.ssn", confidence: 0.99 }, // unknown key → ignored
      ];
    };
    const ps = await mapFields([field("Email"), field("Alma mater"), field("Tax number")], persona, { mapper });
    expect(seen).toEqual(["Alma mater", "Tax number"]);
    expect(ps[1]).toMatchObject({ value: "University of Texas at Austin", method: "llm", status: "review" });
    expect(ps[2]).toMatchObject({ value: null, status: "missing" });
  });

  it("never invents: with a minimal profile every value comes from the profile", async () => {
    const labels = ["First name", "Last name", "Email", "Phone", "LinkedIn", "City", "School", "Degree", "GPA", "Salary", "Gender", "Current company"];
    const ps = await mapFields(labels.map((l) => field(l)), minimal);
    const allowed = new Set(["Ann", "Lee", "ann@example.com"]);
    for (const p of ps) if (p.value !== null) expect(allowed.has(p.value), `${p.fieldId}=${p.value}`).toBe(true);
    expect(ps.filter((p) => p.value !== null)).toHaveLength(3);
  });
});

describe("formatDateForField", () => {
  const f = (extra: Partial<ExtractedField>) => field("d", extra);
  it("reformats to the placeholder format without inventing precision", () => {
    expect(formatDateForField("2024-05", f({ placeholder: "MM/YYYY" }))).toBe("05/2024");
    expect(formatDateForField("2025-07-01", f({ placeholder: "MM/DD/YYYY" }))).toBe("07/01/2025");
    expect(formatDateForField("2024-05", f({ inputType: "date" }))).toBeNull();
    expect(formatDateForField("2025-07-01", f({ inputType: "date" }))).toBe("2025-07-01");
    expect(formatDateForField("not a date", f({}))).toBe("not a date");
  });

  it("splits dates over month / day / year boxes, and refuses a day the profile does not have", () => {
    expect(formatDateForField("2024-05", f({ dateParts: ["month", "year"] }))).toBe("05/2024");
    expect(formatDateForField("2025-07-01", f({ dateParts: ["month", "year"] }))).toBe("07/2025");
    expect(formatDateForField("2025-07-01", f({ dateParts: ["day", "month", "year"] }))).toBe("01/07/2025");
    expect(formatDateForField("2024-05", f({ dateParts: ["month", "day", "year"] }))).toBeNull();
    expect(formatDateForField("2025-05", f({ dateParts: ["year"] }))).toBe("2025");
  });
});
