import type { Education, Experience, Profile } from "./profile";
import { normText } from "./normalize";

export type ProfileValue = string | boolean | undefined;

export interface KeyContext {
  /** field label — used e.g. to find which country a work-authorization question is about */
  label?: string;
}

interface KeyDef {
  description: string;
  get: (p: Profile, ctx: KeyContext) => ProfileValue;
}

const nonEmpty = (s: string | undefined) => (s && s.trim() ? s.trim() : undefined);

function sortByEndDesc<T extends { endDate?: string | undefined; current?: boolean }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const ae = a.current ? "9999" : (a.endDate ?? "0000");
    const be = b.current ? "9999" : (b.endDate ?? "0000");
    return be.localeCompare(ae);
  });
}

/** Only an entry explicitly marked current — a past internship is not a "current company". */
export function currentExperience(p: Profile): Experience | undefined {
  return p.experience.find((e) => e.current);
}

export function mostRecentExperience(p: Profile): Experience | undefined {
  return sortByEndDesc(p.experience)[0];
}

export function latestEducation(p: Profile): Education | undefined {
  return sortByEndDesc(p.education)[0];
}

function workAuthFor(p: Profile, ctx: KeyContext): boolean | undefined {
  const map = p.workAuth.authorizedToWork;
  const countries = Object.keys(map);
  if (countries.length === 0) return undefined;
  const label = normText(ctx.label ?? "");
  // country explicitly mentioned in the question
  const aliases: Record<string, string[]> = {
    "united states": ["united states", "u s", "usa", "us"],
    "united kingdom": ["united kingdom", "uk", "u k"],
  };
  for (const c of countries) {
    const names = aliases[normText(c)] ?? [normText(c)];
    if (names.some((n) => new RegExp(`\\b${n}\\b`).test(label))) return map[c];
  }
  if (countries.length === 1) return map[countries[0]!];
  const home = p.contact.address.country;
  if (home) {
    const hit = countries.find((c) => normText(c) === normText(home));
    if (hit) return map[hit];
  }
  return undefined; // ambiguous → do not guess
}

function joinNonEmpty(parts: (string | undefined)[], sep = ", "): string | undefined {
  const s = parts.filter((x) => x && x.trim()).join(sep);
  return s || undefined;
}

/** Scalar profile keys the matcher (rules or LLM) can select. Indexed keys are handled separately. */
export const PROFILE_KEYS = {
  "identity.firstName": { description: "First / given name", get: (p) => p.identity.firstName },
  "identity.lastName": { description: "Last / family name / surname", get: (p) => p.identity.lastName },
  "identity.middleName": { description: "Middle name", get: (p) => nonEmpty(p.identity.middleName) },
  "identity.fullName": {
    description: "Full legal name",
    get: (p) => joinNonEmpty([p.identity.firstName, p.identity.middleName, p.identity.lastName], " "),
  },
  "identity.preferredName": { description: "Preferred name / nickname", get: (p) => nonEmpty(p.identity.preferredName) },
  "identity.pronouns": { description: "Pronouns", get: (p) => nonEmpty(p.identity.pronouns) },

  "contact.email": { description: "Email address", get: (p) => p.contact.email },
  "contact.phone": { description: "Phone number", get: (p) => nonEmpty(p.contact.phone) },
  "contact.phoneCountryCode": { description: "Phone country code", get: (p) => nonEmpty(p.contact.phoneCountryCode) },
  "contact.address.line1": { description: "Street address", get: (p) => nonEmpty(p.contact.address.line1) },
  "contact.address.line2": { description: "Address line 2 / apt", get: (p) => nonEmpty(p.contact.address.line2) },
  "contact.address.city": { description: "City", get: (p) => nonEmpty(p.contact.address.city) },
  "contact.address.state": { description: "State / province / region", get: (p) => nonEmpty(p.contact.address.state) },
  "contact.address.postalCode": { description: "ZIP / postal code", get: (p) => nonEmpty(p.contact.address.postalCode) },
  "contact.address.country": { description: "Country of residence", get: (p) => nonEmpty(p.contact.address.country) },
  "contact.location": {
    description: "Current location as 'City, State, Country'",
    get: (p) => joinNonEmpty([p.contact.address.city, p.contact.address.state, p.contact.address.country]),
  },

  "links.linkedin": { description: "LinkedIn profile URL", get: (p) => nonEmpty(p.links.linkedin) },
  "links.github": { description: "GitHub profile URL", get: (p) => nonEmpty(p.links.github) },
  "links.portfolio": { description: "Portfolio URL", get: (p) => nonEmpty(p.links.portfolio) },
  "links.website": { description: "Personal website / blog URL", get: (p) => nonEmpty(p.links.website ?? p.links.portfolio) },
  "links.twitter": { description: "Twitter / X URL", get: (p) => nonEmpty(p.links.twitter) },

  "documents.resume": { description: "Resume / CV file", get: (p) => p.documents.resume?.filename },
  "documents.coverLetter": { description: "Cover letter file", get: (p) => p.documents.coverLetter?.filename },
  "documents.transcript": { description: "Transcript file", get: (p) => p.documents.transcript?.filename },

  headline: { description: "Professional headline", get: (p) => nonEmpty(p.headline) },
  summary: { description: "Professional summary", get: (p) => nonEmpty(p.summary) },

  "experience.current.company": { description: "Current employer (only if currently employed)", get: (p) => currentExperience(p)?.company },
  "experience.current.title": { description: "Current job title (only if currently employed)", get: (p) => currentExperience(p)?.title },
  "experience.mostRecent.company": { description: "Most recent employer", get: (p) => mostRecentExperience(p)?.company },
  "experience.mostRecent.title": { description: "Most recent job title", get: (p) => mostRecentExperience(p)?.title },

  "education.latest.school": { description: "School / university (most recent)", get: (p) => latestEducation(p)?.school },
  "education.latest.degree": { description: "Degree (most recent)", get: (p) => nonEmpty(latestEducation(p)?.degree) },
  "education.latest.major": { description: "Major / field of study (most recent)", get: (p) => nonEmpty(latestEducation(p)?.major) },
  "education.latest.gpa": { description: "GPA (most recent)", get: (p) => nonEmpty(latestEducation(p)?.gpa) },
  "education.latest.graduationDate": {
    description: "Graduation date (most recent)",
    get: (p) => nonEmpty(latestEducation(p)?.endDate),
  },

  "skills.all": {
    description: "Comma-separated list of technical skills",
    get: (p) => joinNonEmpty([...p.skills.languages, ...p.skills.frameworks, ...p.skills.tools]),
  },
  "skills.spokenLanguageNames": {
    description: "Names of languages spoken, comma-separated",
    get: (p) => joinNonEmpty(p.skills.spokenLanguages.map((l) => l.language)),
  },
  "skills.spokenLanguages": {
    description: "Languages spoken",
    get: (p) => joinNonEmpty(p.skills.spokenLanguages.map((l) => (l.proficiency ? `${l.language} (${l.proficiency})` : l.language))),
  },

  "workAuth.authorized": { description: "Legally authorized to work in the country asked about (yes/no)", get: workAuthFor },
  "workAuth.requiresSponsorship": { description: "Requires visa sponsorship now or in future (yes/no)", get: (p) => p.workAuth.requiresSponsorship },
  "workAuth.visaStatus": { description: "Current visa / immigration status", get: (p) => nonEmpty(p.workAuth.visaStatus) },

  "preferences.salaryExpectation": { description: "Expected salary / compensation", get: (p) => nonEmpty(p.preferences.salaryExpectation) },
  "preferences.noticePeriod": { description: "Notice period", get: (p) => nonEmpty(p.preferences.noticePeriod) },
  "preferences.earliestStartDate": { description: "Earliest start date / availability", get: (p) => nonEmpty(p.preferences.earliestStartDate) },
  "preferences.willingToRelocate": { description: "Willing to relocate (yes/no)", get: (p) => p.preferences.willingToRelocate },
  "preferences.remotePreference": { description: "Remote / hybrid / onsite preference", get: (p) => p.preferences.remotePreference },

  "eeo.gender": { description: "Gender (EEO)", get: (p) => nonEmpty(p.eeo.gender) },
  "eeo.race": { description: "Race / ethnicity (EEO)", get: (p) => nonEmpty(p.eeo.race) },
  "eeo.hispanicOrLatino": { description: "Hispanic or Latino (EEO)", get: (p) => nonEmpty(p.eeo.hispanicOrLatino) },
  "eeo.veteranStatus": { description: "Veteran status (EEO)", get: (p) => nonEmpty(p.eeo.veteranStatus) },
  "eeo.disabilityStatus": { description: "Disability status (EEO)", get: (p) => nonEmpty(p.eeo.disabilityStatus) },
  "eeo.sexualOrientation": { description: "Sexual orientation (EEO)", get: (p) => nonEmpty(p.eeo.sexualOrientation) },

  "eligibility.over18": { description: "At least 18 years old (yes/no)", get: (p) => p.eligibility.over18 },
  "eligibility.hasDriversLicense": { description: "Has a driver's license (yes/no)", get: (p) => p.eligibility.hasDriversLicense },
  "eligibility.willingBackgroundCheck": {
    description: "Willing to undergo a background check (yes/no)",
    get: (p) => p.eligibility.willingBackgroundCheck,
  },
} satisfies Record<string, KeyDef>;

export type ScalarProfileKey = keyof typeof PROFILE_KEYS;
export const SCALAR_PROFILE_KEYS = Object.keys(PROFILE_KEYS) as ScalarProfileKey[];

/** Indexed keys for repeated entries: experience.<i>.company, education.<i>.school, projects.<i>.name … */
export const INDEXED_FIELDS = {
  experience: ["company", "title", "location", "startDate", "endDate", "description", "type"],
  education: ["school", "degree", "major", "gpa", "startDate", "endDate"],
  projects: ["name", "role", "description", "url", "startDate", "endDate"],
} as const;
export type IndexedGroup = keyof typeof INDEXED_FIELDS;

const INDEXED_RE = /^(experience|education|projects)\.(\d+)\.(\w+)$/;

function getIndexed(p: Profile, key: string): ProfileValue {
  const m = INDEXED_RE.exec(key);
  if (!m) return undefined;
  const [, group, idxStr, field] = m as unknown as [string, IndexedGroup, string, string];
  const idx = Number(idxStr);
  if (group === "experience") {
    const e = sortByEndDesc(p.experience)[idx];
    if (!e) return undefined;
    if (field === "description") return joinNonEmpty(e.bullets, "\n");
    if (field === "endDate" && e.current) return undefined;
    return nonEmpty((e as Record<string, unknown>)[field] as string | undefined);
  }
  if (group === "education") {
    const e = sortByEndDesc(p.education)[idx];
    return e ? nonEmpty((e as Record<string, unknown>)[field] as string | undefined) : undefined;
  }
  const pr = p.projects[idx];
  if (!pr) return undefined;
  if (field === "url") return pr.links[0];
  if (field === "description") return nonEmpty(pr.description) ?? joinNonEmpty(pr.bullets, "\n");
  return nonEmpty((pr as Record<string, unknown>)[field] as string | undefined);
}

export function isKnownKey(key: string): boolean {
  return key in PROFILE_KEYS || INDEXED_RE.test(key);
}

/** Resolve a profile key to a value. Returns undefined when the profile has no value — never a guess. */
export function getProfileValue(p: Profile, key: string, ctx: KeyContext = {}): ProfileValue {
  const def = (PROFILE_KEYS as Record<string, KeyDef>)[key];
  if (def) return def.get(p, ctx);
  return getIndexed(p, key);
}

export function describeKey(key: string): string {
  const def = (PROFILE_KEYS as Record<string, KeyDef>)[key];
  if (def) return def.description;
  const m = INDEXED_RE.exec(key);
  return m ? `${m[1]} entry #${Number(m[2]) + 1}: ${m[3]}` : key;
}
