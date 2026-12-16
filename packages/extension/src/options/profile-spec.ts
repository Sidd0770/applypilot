/** Declarative description of the profile editor. Mirrors packages/shared/src/profile.ts. */

export type Spec =
  | { k: "text"; label: string; hint?: string; multiline?: boolean; suggest?: string[]; required?: boolean }
  | { k: "bool"; label: string; hint?: string }
  | { k: "enum"; label: string; options: string[] }
  | { k: "list"; label: string; hint?: string }
  | { k: "group"; label: string; fields: Record<string, Spec> }
  | { k: "items"; label: string; item: Record<string, Spec>; title: (v: Record<string, unknown>) => string; blank: Record<string, unknown> }
  | { k: "authorized"; label: string; hint?: string };

const DATE = "YYYY, YYYY-MM or YYYY-MM-DD";
const t = (label: string, extra: Partial<Extract<Spec, { k: "text" }>> = {}): Spec => ({ k: "text", label, ...extra });
const DECLINE = ["Decline to self-identify", "Prefer not to say"];

export const SECTIONS: { key: string; title: string; spec: Record<string, Spec> }[] = [
  {
    key: "basics",
    title: "Basics",
    spec: {
      identity: {
        k: "group",
        label: "Name",
        fields: { firstName: t("First name", { required: true }), middleName: t("Middle name"), lastName: t("Last name", { required: true }), preferredName: t("Preferred name"), pronouns: t("Pronouns", { suggest: ["she/her", "he/him", "they/them"] }) },
      },
      contact: {
        k: "group",
        label: "Contact",
        fields: {
          email: t("Email", { required: true }),
          phone: t("Phone"),
          phoneCountryCode: t("Phone country code", { hint: "e.g. +1" }),
          address: { k: "group", label: "Address", fields: { line1: t("Street"), line2: t("Line 2"), city: t("City"), state: t("State / region"), postalCode: t("Postal code"), country: t("Country") } },
        },
      },
      links: {
        k: "group",
        label: "Links",
        fields: {
          linkedin: t("LinkedIn"),
          github: t("GitHub"),
          portfolio: t("Portfolio"),
          website: t("Website"),
          twitter: t("X / Twitter"),
          other: { k: "items", label: "Other links", item: { label: t("Label"), url: t("URL") }, title: (v) => String(v.label || v.url || "Link"), blank: { label: "", url: "" } },
        },
      },
      headline: t("Headline", { hint: "one line, e.g. ML engineer focused on applied NLP" }),
      summary: t("Summary", { multiline: true }),
    },
  },
  {
    key: "background",
    title: "Education & experience",
    spec: {
      education: {
        k: "items",
        label: "Education (most recent first)",
        title: (v) => [v.degree, v.school].filter(Boolean).join(", ") || "New education",
        blank: { school: "" },
        item: { school: t("School", { required: true }), degree: t("Degree", { suggest: ["Bachelor of Science", "Bachelor of Arts", "Master of Science", "PhD"] }), major: t("Major"), minor: t("Minor"), gpa: t("GPA"), startDate: t("Start", { hint: DATE }), endDate: t("End / graduation", { hint: DATE }), coursework: { k: "list", label: "Coursework" }, honors: { k: "list", label: "Honors" } },
      },
      experience: {
        k: "items",
        label: "Experience (most recent first)",
        title: (v) => [v.title, v.company].filter(Boolean).join(" at ") || "New role",
        blank: { company: "", title: "", current: false },
        item: {
          company: t("Company", { required: true }),
          title: t("Title", { required: true }),
          type: { k: "enum", label: "Type", options: ["internship", "full-time", "part-time", "contract", "research", "volunteer"] },
          location: t("Location"),
          startDate: t("Start", { hint: DATE }),
          endDate: t("End", { hint: DATE }),
          current: { k: "bool", label: "I currently work here", hint: "only then is it used for \"current employer\" questions" },
          bullets: { k: "list", label: "What you did (one per line)" },
          techStack: { k: "list", label: "Tech stack" },
        },
      },
      projects: {
        k: "items",
        label: "Projects",
        title: (v) => String(v.name || "New project"),
        blank: { name: "" },
        item: { name: t("Name", { required: true }), role: t("Role"), startDate: t("Start", { hint: DATE }), endDate: t("End", { hint: DATE }), description: t("Description", { multiline: true }), bullets: { k: "list", label: "Highlights" }, results: { k: "list", label: "Results / metrics" }, techStack: { k: "list", label: "Tech stack" }, links: { k: "list", label: "Links" } },
      },
      skills: {
        k: "group",
        label: "Skills",
        fields: {
          languages: { k: "list", label: "Programming languages" },
          frameworks: { k: "list", label: "Frameworks" },
          tools: { k: "list", label: "Tools" },
          spokenLanguages: { k: "items", label: "Spoken languages", item: { language: t("Language"), proficiency: t("Proficiency", { suggest: ["native", "fluent", "professional", "conversational", "basic"] }) }, title: (v) => String(v.language || "Language"), blank: { language: "" } },
        },
      },
      certifications: { k: "items", label: "Certifications", item: { name: t("Name"), issuer: t("Issuer"), date: t("Date", { hint: DATE }) }, title: (v) => String(v.name || "Certification"), blank: { name: "" } },
      awards: { k: "items", label: "Awards", item: { name: t("Name"), issuer: t("Issuer"), date: t("Date", { hint: DATE }) }, title: (v) => String(v.name || "Award"), blank: { name: "" } },
      publications: { k: "items", label: "Publications", item: { title: t("Title"), venue: t("Venue"), date: t("Date", { hint: DATE }), url: t("URL") }, title: (v) => String(v.title || "Publication"), blank: { title: "" } },
    },
  },
  {
    key: "questions",
    title: "Application questions",
    spec: {
      workAuth: {
        k: "group",
        label: "Work authorization",
        fields: {
          authorizedToWork: { k: "authorized", label: "Authorized to work (no restrictions) in", hint: "one country per line, answer yes or no" },
          requiresSponsorship: { k: "bool", label: "Will you need visa sponsorship?" },
          visaStatus: t("Visa / immigration status"),
        },
      },
      preferences: {
        k: "group",
        label: "Preferences",
        fields: {
          desiredRoles: { k: "list", label: "Desired roles" },
          salaryExpectation: t("Salary expectation", { hint: "exactly as you want it written" }),
          noticePeriod: t("Notice period"),
          earliestStartDate: t("Earliest start date", { hint: "YYYY-MM-DD" }),
          willingToRelocate: { k: "bool", label: "Willing to relocate?" },
          remotePreference: { k: "enum", label: "Work arrangement", options: ["remote", "hybrid", "onsite", "any"] },
        },
      },
      eligibility: {
        k: "group",
        label: "Eligibility",
        fields: { over18: { k: "bool", label: "18 or older?" }, hasDriversLicense: { k: "bool", label: "Driver's license?" }, willingBackgroundCheck: { k: "bool", label: "Willing to undergo a background check?" } },
      },
      eeo: {
        k: "group",
        label: "Voluntary self-identification (EEO): only what you choose; leave blank to be asked each time",
        fields: {
          gender: t("Gender", { suggest: [...DECLINE, "Female", "Male", "Non-binary"] }),
          race: t("Race / ethnicity", { suggest: DECLINE }),
          hispanicOrLatino: t("Hispanic or Latino", { suggest: [...DECLINE, "Yes", "No"] }),
          veteranStatus: t("Veteran status", { suggest: [...DECLINE, "I am not a protected veteran", "I identify as one or more of the classifications of protected veteran"] }),
          disabilityStatus: t("Disability status", { suggest: [...DECLINE, "No, I do not have a disability and have not had one in the past", "Yes, I have a disability (or previously had a disability)"] }),
          sexualOrientation: t("Sexual orientation", { suggest: DECLINE }),
        },
      },
      answerBank: {
        k: "items",
        label: "Saved answers (reused for matching questions)",
        item: { question: t("Question", { required: true }), answer: t("Answer", { multiline: true, required: true }) },
        title: (v) => String(v.question || "New answer"),
        blank: { question: "", answer: "" },
      },
    },
  },
];

// ---------------- value helpers ----------------

type Obj = Record<string, unknown>;

/** true when a value holds at least one non-empty scalar (an item left blank after "+ Add" holds none) */
function hasContent(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(hasContent);
  if (v && typeof v === "object") return Object.values(v).some(hasContent);
  return v !== undefined && v !== null && v !== "" && v !== false;
}

/** Drop empty strings, unset booleans and blank list items so the zod schema accepts the result. */
export function clean(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(clean).filter((x) => x !== undefined && hasContent(x));
  if (v && typeof v === "object") {
    const out: Obj = {};
    for (const [k, x] of Object.entries(v as Obj)) {
      const c = clean(x);
      if (c !== undefined) out[k] = c;
    }
    return out;
  }
  if (typeof v === "string") return v.trim() === "" ? undefined : v.trim();
  return v ?? undefined;
}

export function setIn(obj: Obj, path: (string | number)[], value: unknown): Obj {
  if (path.length === 0) return value as Obj;
  const [head, ...rest] = path;
  const base: Obj | unknown[] = Array.isArray(obj) ? [...obj] : { ...(obj ?? {}) };
  const child = (base as Record<string | number, unknown>)[head!] as Obj;
  (base as Record<string | number, unknown>)[head!] = setIn(child ?? (typeof rest[0] === "number" ? [] : {}), rest, value);
  return base as Obj;
}

export const linesToList = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export function parseAuthorized(s: string): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const line of s.split("\n")) {
    const m = /^\s*(.+?)\s*[:=,-]\s*(yes|no|y|n|true|false)\s*$/i.exec(line);
    if (m) out[m[1]!] = /^(yes|y|true)$/i.test(m[2]!);
  }
  return out;
}

export const formatAuthorized = (r: Record<string, boolean> | undefined) =>
  Object.entries(r ?? {})
    .map(([c, ok]) => `${c}: ${ok ? "yes" : "no"}`)
    .join("\n");

export const BLANK_PROFILE = { identity: { firstName: "", lastName: "" }, contact: { email: "" } };
