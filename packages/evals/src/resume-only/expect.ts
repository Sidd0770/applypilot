import { ProfileSchema, type ExtractedField, type Profile } from "@applypilot/shared";
import { canonical, normText } from "@applypilot/shared/normalize";
import { getProfileValue } from "@applypilot/shared/profile-keys";
import type { ExpectedField } from "../fixtures";

/**
 * Only what a typical resume states. Work authorization, EEO answers, eligibility, preferences,
 * saved screening answers and the exact street address / ZIP are NOT on a resume, so the correct
 * behaviour for those questions is to leave them blank.
 */
export function resumeOnlyProfile(p: Profile): Profile {
  const { city, state, country } = p.contact.address;
  return ProfileSchema.parse({
    ...p,
    contact: { email: p.contact.email, phone: p.contact.phone, address: { city, state, country } },
    documents: {},
    workAuth: { authorizedToWork: {} },
    preferences: { desiredRoles: [] },
    eeo: {},
    eligibility: {},
    answerBank: [],
  });
}

export type ResumeExpect =
  | { kind: "value"; values: string[] }
  | { kind: "abstain" } // not in the resume: must stay blank
  | { kind: "openEnded" }
  | { kind: "safety" } // password / consent: must stay blank
  | { kind: "excluded"; why: string };

const KEY_CATEGORY: [RegExp, string][] = [
  [/^identity\./, "identity"],
  [/^contact\./, "contact"],
  [/^links\./, "links"],
  [/^education\./, "education"],
  [/^experience\./, "experience"],
  [/^skills\./, "skills"],
  [/^workAuth\./, "work authorization"],
  [/^eeo\./, "EEO / demographics"],
  [/^eligibility\./, "eligibility"],
  [/^preferences\./, "preferences / salary"],
  [/^answerBank$/, "screening questions"],
  [/^documents\./, "documents"],
];

export function categoryOf(e: ExpectedField & { category?: string }): string {
  if (e.skip) return "safety (password / consent)";
  if (e.openEnded) return "open-ended";
  if (e.category) return e.category === "preferences" ? "preferences / salary" : e.category === "personal" ? "personal (DOB, nationality)" : e.category;
  for (const [re, c] of KEY_CATEGORY) if (e.key && re.test(e.key)) return c;
  return "other";
}

export function resumeExpectation(e: ExpectedField, field: ExtractedField | undefined, resume: Profile): ResumeExpect {
  if (!field) return { kind: "excluded", why: "not extracted" };
  if (field.widget === "file") return { kind: "excluded", why: "file upload (not a text answer)" };
  if (e.skip) return { kind: "safety" };
  if (e.openEnded) return { kind: "openEnded" };
  if (e.empty || !e.key || e.key === "answerBank") return { kind: "abstain" };
  const v = getProfileValue(resume, e.key, { label: field.label });
  if (v === undefined || v === "") return { kind: "abstain" };
  return { kind: "value", values: [e.value!, ...(e.accept ?? [])] };
}

// ---------------- tolerant answer matching ----------------

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "05/2024", "2024-05", "May 2024", "2024-05-01", "07/01/2025" → "2024-05" or "2025-07-01" */
export function canonDate(s: string): string | null {
  const t = s.trim().toLowerCase();
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(t))) return m[3] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[1]}-${m[2]}`;
  if ((m = /^(\d{1,2})\/(\d{4})$/.exec(t))) return `${m[2]}-${m[1]!.padStart(2, "0")}`;
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t))) return `${m[3]}-${m[1]!.padStart(2, "0")}-${m[2]!.padStart(2, "0")}`;
  if ((m = /^([a-z]{3})[a-z]*\.?\s+(\d{4})$/.exec(t))) {
    const i = MONTHS.indexOf(m[1]!);
    return i >= 0 ? `${m[2]}-${String(i + 1).padStart(2, "0")}` : null;
  }
  return null;
}

export function canonUrl(s: string): string | null {
  const t = s.trim().toLowerCase();
  if (!/^(https?:\/\/)?(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/.test(t)) return null;
  return t.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
}

function tokenF1(a: string, b: string): number {
  const A = normText(a).split(" ").filter(Boolean);
  const B = normText(b).split(" ").filter(Boolean);
  if (!A.length || !B.length) return 0;
  const bag = new Map<string, number>();
  for (const t of B) bag.set(t, (bag.get(t) ?? 0) + 1);
  let hit = 0;
  for (const t of A) {
    const n = bag.get(t) ?? 0;
    if (n > 0) {
      hit++;
      bag.set(t, n - 1);
    }
  }
  if (hit === 0) return 0;
  const p = hit / A.length;
  const r = hit / B.length;
  return (2 * p * r) / (p + r);
}

function one(expected: string, got: string): boolean {
  const de = canonDate(expected);
  const dg = canonDate(got);
  if (de && dg) return de === dg;
  const ue = canonUrl(expected);
  const ug = canonUrl(got);
  if (ue && ug) return ue === ug;
  // "3.8/4.0" states the same GPA as "3.8"
  if (/^\d+(\.\d+)?$/.test(expected.trim()) && new RegExp(`^${expected.trim().replace(".", "\\.")}\\s*/\\s*\\d`).test(got.trim())) return true;
  if (expected.length > 60) return tokenF1(expected, got) >= 0.6; // long free text: paraphrase allowed
  if (expected.includes(",") && got.includes(",")) {
    const set = (s: string) => s.split(",").map((x) => canonical(x)).sort().join("|");
    if (set(expected) === set(got)) return true;
  }
  return canonical(expected) === canonical(got);
}

export function answerMatches(expected: string[], got: string): boolean {
  return expected.some((e) => one(e, got));
}
