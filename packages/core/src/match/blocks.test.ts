import { describe, expect, it } from "vitest";
import type { Profile, Proposal } from "@applypilot/shared";
import { repeatBlockWarnings } from "./blocks";

const prop = (key: string): Proposal => ({ fieldId: key, value: "x", confidence: 0.9, method: "rule", source: { kind: "profile", key }, status: "fill" });
const profile = (jobs: number, schools: number) => ({ experience: Array.from({ length: jobs }, () => ({})), education: Array.from({ length: schools }, () => ({})), projects: [] }) as unknown as Profile;

describe("repeatBlockWarnings", () => {
  it("warns when the profile has more jobs than the page has blocks", () => {
    const w = repeatBlockWarnings([prop("experience.0.title"), prop("experience.0.company"), prop("experience.1.title"), prop("education.0.school")], profile(3, 1));
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/3 jobs but this page has room for 2/);
    expect(w[0]).toMatch(/Add Another/);
  });

  it("is quiet when the page has enough blocks, or none of that kind", () => {
    expect(repeatBlockWarnings([prop("experience.0.title"), prop("experience.1.title")], profile(2, 4))).toEqual([]);
    expect(repeatBlockWarnings([prop("contact.email")], profile(5, 5))).toEqual([]);
  });
});
