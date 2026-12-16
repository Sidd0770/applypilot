import { describe, expect, it } from "vitest";
import type { ExtractedField, Proposal } from "@applypilot/shared";
import type { FillSession } from "../messages";
import { carryOver, choices, decide, display, finalActions, grouped, handsOff, logEntry, canDraft, guessRole, rowsOf, saveTarget, setPath, yesNo } from "./model";

const field = (id: string, over: Partial<ExtractedField> = {}): ExtractedField =>
  ({ id, widget: "text", label: `Label ${id}`, options: [], required: false, framePath: [], ...over }) as ExtractedField;
const prop = (fieldId: string, over: Partial<Proposal> = {}): Proposal => ({ fieldId, value: null, confidence: 0, method: "none", source: null, status: "missing", ...over });

const YES_NO_OPTIONS = [
  { value: "", label: "Select..." },
  { value: "1", label: "Yes" },
  { value: "0", label: "No" },
];

function session(): FillSession {
  return {
    tabId: 1,
    url: "https://jobs.example.com/apply",
    at: "2026-12-16T00:00:00Z",
    platform: "greenhouse",
    fields: [
      field("f1", { label: "First name" }),
      field("f2", { label: "Phone" }),
      field("f3", { label: "Salary expectation" }),
      field("f4", { label: "Why us?", widget: "textarea" }),
      field("f5", { label: "Sponsorship?", widget: "select", options: YES_NO_OPTIONS }),
      field("f6", { label: "Password", widget: "password" }),
      field("f7", { label: "I agree to the privacy policy", widget: "checkbox" }),
    ],
    proposals: [
      prop("f1", { value: "Jordan", status: "fill", method: "rule", confidence: 0.98, source: { kind: "profile", key: "identity.firstName" } }),
      prop("f2", { value: "+1 512", status: "fill", method: "rule", confidence: 0.95, source: { kind: "profile", key: "contact.phone" } }),
      prop("f3", { status: "missing", reason: "no profile value" }),
      prop("f4", { status: "draft" }),
      prop("f5", { value: "0", display: "No", status: "review", method: "llm", confidence: 0.7, source: { kind: "profile", key: "workAuth.requiresSponsorship" } }),
      prop("f6", { status: "skipped" }),
      prop("f7", { status: "skipped" }),
    ],
    results: [
      { fieldId: "f1", ok: true },
      { fieldId: "f2", ok: false, reason: "value did not stick" },
    ],
    warnings: [],
    decisions: {},
  };
}

describe("side panel model", () => {
  it("groups fields: auto-filled, failed fills back to review, missing, drafts, skipped", () => {
    const groups = Object.fromEntries(grouped(rowsOf(session())).map(([g, rs]) => [g, rs.map((r) => r.field.id)]));
    expect(groups).toEqual({ review: ["f2", "f5"], missing: ["f3"], draft: ["f4"], done: ["f1"], skipped: ["f6", "f7"] });
    expect(rowsOf(session()).find((r) => r.field.id === "f2")?.fillError).toBe("value did not stick");
  });

  it("moves fields by user decision", () => {
    const s = session();
    s.decisions = { f3: { action: "edited", value: "$120k", ok: true }, f5: { action: "skipped", value: null }, f1: { action: "edited", value: "Jo", ok: false, error: "rejected" } };
    const g = Object.fromEntries(rowsOf(s).map((r) => [r.field.id, r.group]));
    expect(g).toMatchObject({ f3: "done", f5: "skipped", f1: "review" });
  });

  it("distinguishes accepted vs edited, and shows option labels", () => {
    const rows = rowsOf(session());
    const f5 = rows.find((r) => r.field.id === "f5")!;
    expect(decide(f5, "0", []).action).toBe("accepted");
    expect(decide(f5, "1", []).action).toBe("edited");
    expect(display(f5.field, "1")).toBe("Yes");
    expect(choices(f5.field).map((o) => o.label)).toEqual(["Yes", "No"]);
    const f3 = rows.find((r) => r.field.id === "f3")!;
    expect(decide(f3, "$120k", []).action).toBe("edited");
  });

  it("never lets the panel write passwords or consent checkboxes", () => {
    const rows = rowsOf(session());
    expect(handsOff(rows.find((r) => r.field.id === "f6")!.field)).toMatch(/never/);
    expect(handsOff(rows.find((r) => r.field.id === "f7")!.field)).toBeTruthy();
    expect(handsOff(rows.find((r) => r.field.id === "f1")!.field)).toBeNull();
  });

  it("saves hand-typed answers to the matching profile field, else to the answer bank", () => {
    const s = session();
    s.fields.push(field("f8", { label: "How did you hear about us?" }), field("f9", { label: "Current employer" }));
    s.proposals.push(prop("f8"), prop("f9", { source: { kind: "profile", key: "experience.current.company" } }));
    s.proposals[2] = prop("f3", { status: "missing", source: { kind: "profile", key: "preferences.salaryExpectation" } });
    const rows = rowsOf(s);
    const r = (id: string) => rows.find((x) => x.field.id === id)!;
    expect(saveTarget(r("f3"), decide(r("f3"), "$120k", []))).toEqual({ kind: "profile", key: "preferences.salaryExpectation", label: "Salary expectation", value: "$120k" });
    expect(saveTarget(r("f5"), decide(r("f5"), "1", []))).toMatchObject({ kind: "profile", key: "workAuth.requiresSponsorship", value: true });
    expect(saveTarget(r("f8"), decide(r("f8"), "A friend", []))).toEqual({ kind: "answerBank", question: "How did you hear about us?", answer: "A friend" });
    expect(saveTarget(r("f9"), decide(r("f9"), "Acme", []))).toBeNull(); // derived key: edit experience in the profile
    expect(saveTarget(r("f5"), decide(r("f5"), "0", []))).toBeNull(); // accepted proposal: nothing new to save
    expect(saveTarget(r("f6"), { action: "edited", value: "pw" })).toBeNull();
  });

  it("parses yes/no answers and writes nested profile paths without mutation", () => {
    expect(yesNo("No, I will not require sponsorship")).toBe(false);
    expect(yesNo("Yes")).toBe(true);
    expect(yesNo("Maybe later")).toBeUndefined();
    const p = { preferences: { desiredRoles: ["ML"] } };
    expect(setPath(p, "preferences.salaryExpectation", "$1")).toEqual({ preferences: { desiredRoles: ["ML"], salaryExpectation: "$1" } });
    expect(p).toEqual({ preferences: { desiredRoles: ["ML"] } });
  });

  it("builds the /log entry from what the user kept", () => {
    const s = session();
    s.decisions = { f3: { action: "edited", value: "$120k", ok: true }, f4: { action: "skipped", value: null } };
    expect(finalActions(s)).toEqual([
      { fieldId: "f1", value: "Jordan", action: "accepted" },
      { fieldId: "f2", value: null, action: "skipped" },
      { fieldId: "f3", value: "$120k", action: "edited" },
      { fieldId: "f4", value: null, action: "skipped" },
      { fieldId: "f5", value: null, action: "skipped" },
      { fieldId: "f6", value: null, action: "skipped" },
      { fieldId: "f7", value: null, action: "skipped" },
    ]);
    expect(logEntry(s)).toMatchObject({ url: s.url, platform: "greenhouse" });
  });

  it("reads role and company from page titles", () => {
    expect(guessRole("Job Application for Machine Learning Engineer at Globex")).toEqual({ jobTitle: "Machine Learning Engineer", company: "Globex" });
    expect(guessRole("ML Engineer at Acme | Careers")).toEqual({ jobTitle: "ML Engineer", company: "Acme" });
    expect(guessRole("Apply now")).toEqual({});
  });

  it("offers drafting for open-ended questions only", () => {
    const rows = rowsOf(session());
    expect(rows.filter(canDraft).map((r) => r.field.id)).toEqual(["f4"]);
  });
});

describe("multi-step applications", () => {
  const page2 = (): FillSession => ({
    ...session(),
    at: "2026-12-16T00:05:00Z",
    fields: [field("f1", { label: "Job Title" }), field("f2", { label: "Company" })],
    proposals: [prop("f1", { value: "ML Intern", status: "fill", confidence: 0.9 }), prop("f2", { value: "Lumen", status: "fill", confidence: 0.9 })],
    results: [
      { fieldId: "f1", ok: true },
      { fieldId: "f2", ok: true },
    ],
    decisions: {},
  });

  it("keeps the previous page of the same application, and logs both with per-page ids", () => {
    const next = carryOver(session(), page2());
    expect(next.earlierSteps).toHaveLength(1);
    const log = logEntry(next);
    expect(log.fields!.map((f) => f.id)).toEqual(["s1:f1", "s1:f2", "s1:f3", "s1:f4", "s1:f5", "s1:f6", "s1:f7", "s2:f1", "s2:f2"]);
    expect(log.final).toContainEqual({ fieldId: "s1:f1", value: "Jordan", action: "accepted" });
    expect(log.final).toContainEqual({ fieldId: "s2:f1", value: "ML Intern", action: "accepted" });
  });

  it("a re-fill of the same page replaces it; another job, a logged application or no earlier fill starts fresh", () => {
    const two = carryOver(session(), page2());
    expect(carryOver(two, page2()).earlierSteps).toHaveLength(1); // same page again: not duplicated
    expect(carryOver(session(), session()).earlierSteps).toBeUndefined();
    expect(carryOver({ ...session(), loggedAt: "2026-12-16T00:01:00Z" }, page2()).earlierSteps).toBeUndefined();
    expect(carryOver(session(), { ...page2(), url: "https://jobs.example.com/other-job/apply" }).earlierSteps).toBeUndefined();
    expect(carryOver(undefined, page2()).earlierSteps).toBeUndefined();
  });
});
