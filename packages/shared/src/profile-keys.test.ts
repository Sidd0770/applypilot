import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ProfileSchema } from "./profile";
import { getProfileValue, isKnownKey, SCALAR_PROFILE_KEYS } from "./profile-keys";

const persona = ProfileSchema.parse(JSON.parse(readFileSync(new URL("../../../fixtures/profiles/test-persona.json", import.meta.url), "utf8")));
const minimal = ProfileSchema.parse({ identity: { firstName: "A", lastName: "B" }, contact: { email: "a@b.c" } });

describe("ProfileSchema", () => {
  it("parses the test persona and fills defaults on a minimal profile", () => {
    expect(persona.experience).toHaveLength(2);
    expect(minimal.answerBank).toEqual([]);
    expect(minimal.workAuth.authorizedToWork).toEqual({});
  });
  it("rejects malformed dates", () => {
    expect(() =>
      ProfileSchema.parse({ identity: { firstName: "A", lastName: "B" }, contact: { email: "a@b.c" }, education: [{ school: "X", endDate: "May 2025" }] }),
    ).toThrow();
  });
});

describe("getProfileValue", () => {
  it("derives composite values", () => {
    expect(getProfileValue(persona, "identity.fullName")).toBe("Jordan Alex Rivera");
    expect(getProfileValue(persona, "contact.location")).toBe("Austin, Texas, United States");
    expect(getProfileValue(persona, "skills.spokenLanguageNames")).toBe("English, Spanish");
  });

  it("does not treat a past internship as the current employer", () => {
    expect(getProfileValue(persona, "experience.current.company")).toBeUndefined();
    expect(getProfileValue(persona, "experience.mostRecent.company")).toBe("Lumen Analytics");
  });

  it("resolves indexed keys most-recent-first", () => {
    expect(getProfileValue(persona, "experience.0.company")).toBe("Lumen Analytics");
    expect(getProfileValue(persona, "experience.1.company")).toBe("Northwind Robotics");
    expect(getProfileValue(persona, "experience.2.company")).toBeUndefined();
    expect(getProfileValue(persona, "projects.0.url")).toBe("https://github.com/jordan-rivera-example/tinyrag");
  });

  it("answers work authorization per country and refuses to guess", () => {
    expect(getProfileValue(persona, "workAuth.authorized", { label: "Are you authorized to work in the US?" })).toBe(true);
    const two = { ...persona, workAuth: { ...persona.workAuth, authorizedToWork: { "United States": true, Canada: false } } };
    expect(getProfileValue(two, "workAuth.authorized", { label: "Can you work in Canada?" })).toBe(false);
    const noHome = { ...two, contact: { ...two.contact, address: {} } };
    expect(getProfileValue(noHome, "workAuth.authorized", { label: "Are you authorized to work?" })).toBeUndefined();
  });

  it("returns undefined for every key the minimal profile lacks (never a placeholder)", () => {
    for (const key of SCALAR_PROFILE_KEYS) {
      const v = getProfileValue(minimal, key);
      if (["identity.firstName", "identity.lastName", "identity.fullName", "contact.email"].includes(key)) expect(v).toBeTruthy();
      else expect(v, key).toBeUndefined();
    }
  });

  it("knows which keys exist", () => {
    expect(isKnownKey("contact.email")).toBe(true);
    expect(isKnownKey("education.3.gpa")).toBe(true);
    expect(isKnownKey("contact.ssn")).toBe(false);
  });
});
