import { normText } from "@applypilot/shared/normalize";
import type { ExtractedField } from "@applypilot/shared";

export type RuleResult =
  | { kind: "key"; key: string; confidence: number; via: string }
  | { kind: "openEnded"; via: string }
  | { kind: "skip"; reason: string };

/** HTML autocomplete tokens → profile keys (most reliable signal). */
const AUTOCOMPLETE: Record<string, string> = {
  "given-name": "identity.firstName",
  "family-name": "identity.lastName",
  "additional-name": "identity.middleName",
  name: "identity.fullName",
  nickname: "identity.preferredName",
  email: "contact.email",
  tel: "contact.phone",
  "tel-national": "contact.phone",
  "tel-country-code": "contact.phoneCountryCode",
  "street-address": "contact.address.line1",
  "address-line1": "contact.address.line1",
  "address-line2": "contact.address.line2",
  "address-level2": "contact.address.city",
  "address-level1": "contact.address.state",
  "postal-code": "contact.address.postalCode",
  country: "contact.address.country",
  "country-name": "contact.address.country",
  organization: "experience.current.company",
  "organization-title": "experience.current.title",
  url: "links.website",
};

interface LabelRule {
  key: string;
  re: RegExp;
  /** only for these widgets */
  widgets?: ExtractedField["widget"][];
  confidence?: number;
}

/** Ordered: first match wins, so specific rules come before generic ones. Applied to normText(label). */
const LABEL_RULES: LabelRule[] = [
  // documents
  { key: "documents.resume", re: /\b(resume|cv|curriculum vitae)\b/, widgets: ["file"] },
  { key: "documents.coverLetter", re: /\bcover letter\b/, widgets: ["file"] },
  { key: "documents.transcript", re: /\btranscript\b/, widgets: ["file"] },

  // work authorization & eligibility (before address rules: "…in the United States")
  { key: "workAuth.requiresSponsorship", re: /\bsponsor(ship)?\b/ },
  { key: "workAuth.authorized", re: /\b(legally )?authori[sz]ed to work\b|\bwork authori[sz]ation\b|\beligible to work\b|\bright to work\b/ },
  { key: "workAuth.visaStatus", re: /\b(visa|immigration) status\b/ },
  { key: "eligibility.over18", re: /\b(at least|over|older than) 18\b|\b18 years\b|\bage of 18\b/ },
  { key: "eligibility.hasDriversLicense", re: /\bdriver s licen[cs]e\b|\bdriving licen[cs]e\b/ },
  { key: "eligibility.willingBackgroundCheck", re: /\bbackground (check|screening)\b/ },
  { key: "preferences.willingToRelocate", re: /\brelocat(e|ing|ion)\b/ },
  { key: "preferences.salaryExpectation", re: /\bsalary\b|\bcompensation\b|\bpay (range|expectation)/ },
  { key: "preferences.noticePeriod", re: /\bnotice period\b/ },
  { key: "preferences.earliestStartDate", re: /\b(earliest )?start date\b|\bavailab(le|ility) to start\b|\bwhen can you start\b|\bdate available\b/ },

  // EEO (explicit user choices only)
  { key: "eeo.hispanicOrLatino", re: /\bhispanic\b|\blatin[oax]\b/ },
  { key: "eeo.sexualOrientation", re: /\bsexual orientation\b/ },
  { key: "eeo.gender", re: /\bgender\b|^sex$/ },
  { key: "eeo.race", re: /\brace\b|\bethnicity\b/ },
  { key: "eeo.veteranStatus", re: /\bveteran\b/ },
  { key: "eeo.disabilityStatus", re: /\bdisabilit(y|ies)\b/ },

  // name
  { key: "identity.preferredName", re: /\bpreferred (first )?name\b|\bnickname\b/ },
  { key: "identity.firstName", re: /\b(legal )?first name\b|\bgiven name\b|\bforename\b/ },
  { key: "identity.lastName", re: /\b(legal )?last name\b|\bsurname\b|\bfamily name\b/ },
  { key: "identity.middleName", re: /\bmiddle name\b/ },
  { key: "identity.fullName", re: /^((your|full|legal) )*name$|\bfull (legal )?name\b/ },
  { key: "identity.pronouns", re: /\bpronouns?\b/ },

  // contact
  { key: "contact.email", re: /\be ?mail\b/ },
  // "Mobile number (with country code)" is a phone number, not a country-code field
  { key: "contact.phoneCountryCode", re: /^(?!.*\b(number|no)\b).*(\b(phone )?country (phone )?code\b|\bdialing code\b)/ },
  { key: "contact.phone", re: /\b(phone|mobile|cell|telephone)\b/ },

  // links
  { key: "links.linkedin", re: /\blinked ?in\b/ },
  { key: "links.github", re: /\bgit ?hub\b/ },
  { key: "links.portfolio", re: /\bportfolio\b/ },
  { key: "links.twitter", re: /\btwitter\b|\bx com\b/ },
  { key: "links.website", re: /\b(personal )?(website|web site|blog|homepage)\b|^url$/, confidence: 0.88 },

  // education
  { key: "education.latest.school", re: /\b(school|university|college|institution)\b/ },
  { key: "education.latest.degree", re: /\bdegree\b|\blevel of education\b|\beducation level\b|\bhighest (level of )?education\b/ },
  { key: "education.latest.major", re: /\bmajor\b|\bdiscipline\b|\bfield of study\b|\barea of study\b|\bconcentration\b/ },
  { key: "education.latest.gpa", re: /\bgpa\b|\bgrade (point )?average\b/ },
  { key: "education.latest.graduationDate", re: /\bgraduation (date|year)\b|\b(expected )?graduation\b/ },

  // experience
  { key: "experience.current.company", re: /\bcurrent (company|employer|organi[sz]ation)\b/ },
  { key: "experience.current.title", re: /\bcurrent (job )?(title|role|position)\b/ },
  { key: "experience.mostRecent.company", re: /\b(most recent|latest|previous) (company|employer)\b/ },
  { key: "experience.mostRecent.title", re: /\b(most recent|latest|previous) (job )?(title|role|position)\b/ },

  // address (after work-auth so "United States" questions don't land here)
  { key: "contact.address.postalCode", re: /\bzip\b|\bpostal\b|\bpost ?code\b/ },
  { key: "contact.address.line2", re: /\baddress (line )?2\b|\bapt\b|\bsuite\b/ },
  { key: "contact.address.line1", re: /\bstreet\b|\baddress (line )?1\b|^(home |mailing )?address$/ },
  { key: "contact.location", re: /\blocation\b|\bwhere are you (currently )?(located|based)\b/ },
  { key: "contact.address.city", re: /\bcity\b|\btown\b/ },
  { key: "contact.address.state", re: /\bstate\b|\bprovince\b/ },
  { key: "contact.address.country", re: /\bcountry\b/ },

  // skills
  { key: "skills.spokenLanguageNames", re: /\blanguages?\b.*\bspeak\b|\bspoken languages?\b|\blanguages? spoken\b/ },
  { key: "skills.all", re: /^(technical )?skills$/ },
  { key: "headline", re: /\bheadline\b/ },
];

/** Sub-field rules inside a repeated "Work Experience N" / "Education N" / "Project N" block. */
const INDEXED_RULES: Record<"experience" | "education" | "projects", [string, RegExp][]> = {
  experience: [
    ["description", /\b(role )?description\b|\bresponsibilities\b|\bsummary\b|\baccomplishments\b/],
    ["company", /\bcompany\b|\bemployer\b|\borgani[sz]ation\b/],
    ["title", /\b(job )?title\b|\bposition\b|^role$/],
    ["location", /\blocation\b/],
    ["startDate", /^(from|start|start date|date from)$/],
    ["endDate", /^(to|end|end date|date to)$/],
  ],
  education: [
    ["school", /\bschool\b|\buniversity\b|\bcollege\b|\binstitution\b/],
    ["degree", /\bdegree\b/],
    ["major", /\bfield of study\b|\bmajor\b|\bdiscipline\b/],
    ["gpa", /\bgpa\b|\bgrade\b|\boverall result\b/],
    ["startDate", /^(from|start|start date)( actual or expected)?$/],
    ["endDate", /^(to|end|end date|graduation date)( actual or expected)?$/],
  ],
  projects: [
    ["name", /\bproject (name|title)\b|^(name|title)$/],
    ["description", /\bdescription\b/],
    ["url", /\burl\b|\blink\b/],
    ["role", /^role$/],
  ],
};

function sectionGroup(section: string | undefined): "experience" | "education" | "projects" | undefined {
  const s = normText(section ?? "");
  if (/\b(work |professional )?experience\b|\bemployment\b|\bwork history\b/.test(s)) return "experience";
  if (/\beducation\b|\bacademic\b/.test(s)) return "education";
  if (/\bprojects?\b/.test(s)) return "projects";
  return undefined;
}

const NOT_A_VALUE_RE = /\b(phone |device )type\b|\bphone extension\b/;

const CONSENT_RE = /\b(i agree|i consent|i acknowledge|i certify|i confirm|i understand|privacy (policy|notice)|terms (and|&) conditions|terms of (use|service)|gdpr)\b/;
const OPEN_ENDED_RE = /^(why|how|what|describe|tell us|explain|share|please (describe|explain|share|tell))\b|\bcover letter\b|\badditional information\b|\banything else\b/;

const NOUN_PHRASE_KEY_RE = /^(identity|contact|links|education|experience|documents)\.|^skills\.all$|^headline$/;

/** Keys whose rules describe a noun phrase ("Current employer"); they must not fire on questions like
 *  "Do you have a non-compete with your current employer?" */
function isNounPhraseKey(key: string): boolean {
  return NOUN_PHRASE_KEY_RE.test(key);
}

function isYesNoQuestion(label: string): boolean {
  return /^(do|does|did|are|is|have|has|had|will|would|can|could|were|was|should)\b/.test(label) || label.split(" ").length > 12;
}

/** Tracks occurrence counts so repeated blocks without numbers get increasing indices. */
export class IndexTracker {
  private counts = new Map<string, number>();
  next(group: string, sub: string, explicit: number | undefined): number {
    const k = `${group}.${sub}`;
    const n = explicit ?? this.counts.get(k) ?? 0;
    this.counts.set(k, n + 1);
    return n;
  }
}

/**
 * Deterministic mapping of one field to a profile key. Returns null when no rule applies
 * (the field is then a candidate for the LLM stage).
 */
export function applyRules(field: ExtractedField, tracker: IndexTracker = new IndexTracker()): RuleResult | null {
  if (field.widget === "password") return { kind: "skip", reason: "password fields are never filled" };
  const label = normText(field.label);

  if (field.widget === "checkbox") {
    if (CONSENT_RE.test(label)) return { kind: "skip", reason: "legal consent must be given by the user" };
    return null;
  }

  // 1. autocomplete attribute
  const ac = field.autocomplete?.split(/\s+/).pop();
  if (ac && AUTOCOMPLETE[ac]) return { kind: "key", key: AUTOCOMPLETE[ac]!, confidence: 0.98, via: `autocomplete=${ac}` };

  // 2. repeated block (Work Experience 2 → experience.1.*)
  const group = sectionGroup(field.section);
  if (group) {
    for (const [sub, re] of INDEXED_RULES[group]) {
      if (re.test(label)) {
        const num = /(\d+)\s*$/.exec(field.section ?? "");
        const idx = tracker.next(group, sub, num ? Number(num[1]) - 1 : undefined);
        return { kind: "key", key: `${group}.${idx}.${sub}`, confidence: 0.9, via: `section "${field.section}" + label` };
      }
    }
  }

  // 3. label synonyms. Some labels look like a profile field but ask about something else
  //    ("Phone Device Type" is Mobile / Home, not the number): no rule, so they are never auto-filled.
  if (NOT_A_VALUE_RE.test(label)) return null;
  const yesNoQuestion = isYesNoQuestion(label);
  for (const r of LABEL_RULES) {
    if (r.widgets && !r.widgets.includes(field.widget)) continue;
    if (yesNoQuestion && isNounPhraseKey(r.key)) continue;
    if (r.re.test(label)) return { kind: "key", key: r.key, confidence: r.confidence ?? 0.92, via: `label ~ ${r.re.source.slice(0, 40)}` };
  }

  // 4. name / id attributes (weaker: often obfuscated)
  const attrs = normText(`${field.name ?? ""} ${field.domId ?? ""}`.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\[\]-]/g, " "));
  if (attrs) {
    for (const r of LABEL_RULES) {
      if (r.widgets && !r.widgets.includes(field.widget)) continue;
      if (r.re.test(attrs)) return { kind: "key", key: r.key, confidence: 0.85, via: `name/id ~ ${r.re.source.slice(0, 40)}` };
    }
  }

  // 5. open-ended question
  if (field.widget === "textarea") return { kind: "openEnded", via: "textarea" };
  if (field.widget === "text" && OPEN_ENDED_RE.test(label) && label.split(" ").length >= 6) {
    return { kind: "openEnded", via: "question-like text input" };
  }
  return null;
}
