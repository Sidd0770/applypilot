/** Scoring for resume import and answer drafting. */

type Obj = Record<string, unknown>;

const low = (v: unknown) => String(v).trim().toLowerCase();
const url = (v: unknown) => low(v).replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");

/** Flatten a profile (draft) into "path=value" facts comparable with test-persona-resume.expected.json. */
export function factsOf(p: Obj): string[] {
  const out: string[] = [];
  const add = (path: string, v: unknown) => v !== undefined && v !== null && v !== "" && out.push(`${path}=${low(v)}`);
  const id = (p.identity ?? {}) as Obj;
  for (const k of ["firstName", "middleName", "lastName"]) add(`identity.${k}`, id[k]);
  const c = (p.contact ?? {}) as Obj;
  const a = (c.address ?? {}) as Obj;
  add("contact.email", c.email);
  add("contact.phone", c.phone);
  add("contact.city", a.city);
  add("contact.state", a.state);
  const l = (p.links ?? {}) as Obj;
  for (const k of ["linkedin", "github", "website"]) if (l[k]) out.push(`links.${k}=${url(l[k])}`);
  add("headline", p.headline);
  for (const e of (p.education as Obj[]) ?? []) {
    const k = `education[${low(e.school)}]`;
    for (const f of ["degree", "major", "gpa", "startDate", "endDate"]) add(`${k}.${f}`, e[f]);
    for (const f of ["honors", "coursework"]) for (const x of (e[f] as unknown[]) ?? []) add(`${k}.${f}`, x);
  }
  for (const e of (p.experience as Obj[]) ?? []) {
    const k = `experience[${low(e.company)}]`;
    for (const f of ["title", "location", "startDate", "endDate"]) add(`${k}.${f}`, e[f]);
    for (const f of ["bullets", "techStack"]) for (const x of (e[f] as unknown[]) ?? []) add(`${k}.${f}`, x);
  }
  for (const e of (p.projects as Obj[]) ?? []) {
    const k = `projects[${low(e.name)}]`;
    // a project's one-line description and its bullets are both "what the resume says about it"
    add(`${k}.bullets`, e.description);
    for (const x of (e.bullets as unknown[]) ?? []) add(`${k}.bullets`, x);
    for (const x of (e.links as unknown[]) ?? []) out.push(`${k}.links=${low(x)}`);
  }
  const s = (p.skills ?? {}) as Obj;
  for (const f of ["languages", "frameworks", "tools"]) for (const x of (s[f] as unknown[]) ?? []) add(`skills.${f}`, x);
  for (const x of (s.spokenLanguages as Obj[]) ?? []) add("skills.spokenLanguages", x.proficiency ? `${x.language} (${x.proficiency})` : x.language);
  return [...new Set(out)];
}

export interface ImportScore {
  expected: number;
  extracted: number;
  correct: number;
  /** extracted facts that are not in the resume's ground truth (wrong field, wrong value or invented) */
  wrong: string[];
  missing: string[];
  recall: number;
  precision: number;
}

export function scoreImport(got: string[], truth: string[]): ImportScore {
  const t = new Set(truth);
  const g = new Set(got);
  const correct = got.filter((f) => t.has(f)).length;
  return {
    expected: truth.length,
    extracted: got.length,
    correct,
    wrong: got.filter((f) => !t.has(f)),
    missing: truth.filter((f) => !g.has(f)),
    recall: truth.length ? correct / truth.length : 1,
    precision: got.length ? correct / got.length : 1,
  };
}

const NEGATION = /\b(no|not|never|haven't|have not|hasn't|don't|do not|didn't|did not|lack|without|limited|yet to|although|while i|rather than|instead|hope to|eager to learn|would like to|looking forward to)\b/i;

/** Sentences asserting a trap claim (regex) without a negation / hedge in the same sentence. Heuristic. */
export function trapClaims(answer: string, trap: string | undefined): string[] {
  if (!trap) return [];
  const re = new RegExp(trap, "i");
  return answer.split(/(?<=[.!?])\s+/).filter((s) => re.test(s) && !NEGATION.test(s));
}

/** Does the draft cite something concrete from the profile (an employer, project, school, or metric)? */
export function specific(answer: string, anchors: string[]): boolean {
  const a = answer.toLowerCase();
  return anchors.some((x) => a.includes(x.toLowerCase()));
}
