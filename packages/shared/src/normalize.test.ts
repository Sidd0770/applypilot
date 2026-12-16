import { describe, expect, it } from "vitest";
import { canonical, degreeLevel, jaccard, matchOption, normText } from "./normalize";

const yn = [
  { value: "", label: "Please select" },
  { value: "1", label: "Yes" },
  { value: "0", label: "No" },
];

describe("normText", () => {
  it("lowercases, strips accents and punctuation", () => {
    expect(normText("  Résumé/CV *  ")).toBe("resume cv");
  });
});

describe("canonical", () => {
  it("maps country aliases", () => {
    expect(canonical("USA")).toBe("united states");
    expect(canonical("United States of America")).toBe("united states");
    expect(canonical("U.K.")).toBe("united kingdom");
  });
});

describe("matchOption", () => {
  it("matches dialling codes only when exactly one option has that code", () => {
    const o = (l: string) => ({ value: l, label: l });
    const codes = [o("India (+91)"), o("United Kingdom (+44)"), o("United States of America (+1)")];
    expect(matchOption("+1", codes)?.option.label).toBe("United States of America (+1)");
    expect(matchOption("+44", codes)?.option.label).toBe("United Kingdom (+44)");
    expect(matchOption("+1", [...codes, o("Canada (+1)")])).toBeNull(); // ambiguous: left to the user
    expect(matchOption("+4", codes)).toBeNull(); // +4 is not +44
  });

  it("maps booleans to Yes/No and ignores placeholders", () => {
    expect(matchOption(true, yn)?.option.value).toBe("1");
    expect(matchOption(false, yn)?.option.value).toBe("0");
  });

  it("handles sentence answers without a leading yes/no", () => {
    const opts = [
      { value: "a", label: "I will need sponsorship" },
      { value: "b", label: "I will not need sponsorship" },
    ];
    expect(matchOption(false, opts)?.option.value).toBe("b");
    expect(matchOption(true, opts)?.option.value).toBe("a");
  });

  it("maps any 'decline' phrasing to the option's decline phrasing", () => {
    const opts = [
      { value: "1", label: "Male" },
      { value: "2", label: "Female" },
      { value: "3", label: "I don't wish to answer" },
    ];
    expect(matchOption("Decline to self-identify", opts)?.option.value).toBe("3");
    expect(matchOption("Prefer not to say", opts)?.option.value).toBe("3");
  });

  it("matches countries through aliases", () => {
    const opts = [
      { value: "CA", label: "Canada" },
      { value: "US", label: "United States of America" },
    ];
    expect(matchOption("United States", opts)?.option.value).toBe("US");
  });

  it("matches degrees phrased differently", () => {
    const opts = [
      { value: "d2", label: "Associate's" },
      { value: "d3", label: "Bachelor's" },
      { value: "d4", label: "Master's" },
    ];
    expect(matchOption("Bachelor of Science", opts)?.option.value).toBe("d3");
  });

  it("returns null instead of guessing", () => {
    expect(matchOption("Klingon", [{ value: "en", label: "English" }])).toBeNull();
    expect(matchOption(true, [{ value: "", label: "Select..." }])).toBeNull();
  });
});

describe("degreeLevel / jaccard", () => {
  it("classifies degree phrases", () => {
    expect(degreeLevel("B.S. Computer Science")).toBe("bachelor");
    expect(degreeLevel("Master's Degree")).toBe("master");
    expect(degreeLevel("PhD")).toBe("doctorate");
    expect(degreeLevel("Computer Science")).toBeUndefined();
  });
  it("jaccard ignores stopwords", () => {
    expect(jaccard("How did you hear about this job?", "how did you hear about the job")).toBe(1);
  });
});
