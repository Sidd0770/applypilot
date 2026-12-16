/** Deterministic resume parsing: section split, contact details, date ranges. No model involved. */

export type SectionName = "header" | "summary" | "education" | "experience" | "projects" | "skills" | "certifications" | "awards" | "publications" | "other";

const HEADINGS: [SectionName, RegExp][] = [
  ["summary", /^(summary|profile|about( me)?|objective|professional summary)$/],
  ["education", /^(education|academic background|academics|education and training)$/],
  ["experience", /^((work|professional|relevant|industry) )?(experience|employment( history)?|work history|internships?)$/],
  ["projects", /^((selected|personal|academic|technical|key) )?projects$/],
  ["skills", /^((technical|core|key) )?skills( (and|&) (tools|technologies|interests))?$|^technologies$|^tech stack$/],
  ["certifications", /^(certifications?|licenses?( (and|&) certifications?)?)$/],
  ["awards", /^(awards?|honou?rs( (and|&) awards)?|achievements)$/],
  ["publications", /^(publications?|papers)$/],
];

function headingOf(line: string): SectionName | null {
  const t = line.toLowerCase().replace(/[:\-–—_|•]+$/g, "").replace(/\s+/g, " ").trim();
  if (!t || t.length > 40) return null;
  for (const [name, re] of HEADINGS) if (re.test(t)) return name;
  return null;
}

export function splitSections(text: string): Record<SectionName, string> {
  const out = { header: "", summary: "", education: "", experience: "", projects: "", skills: "", certifications: "", awards: "", publications: "", other: "" } as Record<SectionName, string>;
  let cur: SectionName = "header";
  for (const line of text.split("\n")) {
    const h = headingOf(line);
    if (h) {
      cur = h;
      continue;
    }
    out[cur] += `${line}\n`;
  }
  for (const k of Object.keys(out) as SectionName[]) out[k] = out[k].trim();
  return out;
}

// ---------------- contact details ----------------

const EMAIL_RE = /[\w.+-]+@[\w-]+(\.[\w-]+)+/;
const PHONE_RE = /(\+\d{1,3}[\s.-]?)?(\(?\d{2,4}\)?[\s.-]?)?\d{3,4}[\s.-]?\d{3,4}\b/;
const URL_RE = /\b(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/[^\s,|·•)]*)?/gi;
const URL_TEST = new RegExp(URL_RE.source, "i"); // non-global copy: .test() on a /g regex is stateful
const LOCATION_RE = /\b([A-Z][a-zA-Z.]+(?: [A-Z][a-zA-Z.]+)*),\s*([A-Z]{2}|[A-Z][a-z]+(?: [A-Z][a-z]+)*)\b/;

const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina",
  SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", DC: "District of Columbia",
};

export interface Contact {
  firstName?: string;
  middleName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  city?: string;
  state?: string;
  links: { linkedin?: string; github?: string; website?: string; other: string[] };
  headline?: string;
}

const withScheme = (u: string) => (/^https?:\/\//i.test(u) ? u : `https://${u.replace(/^www\./i, "www.")}`);

function looksLikeName(line: string): boolean {
  if (EMAIL_RE.test(line) || /\d/.test(line)) return false;
  const words = line.replace(/[,.]/g, " ").split(/\s+/).filter(Boolean);
  return words.length >= 2 && words.length <= 4 && words.every((w) => /^[A-Z][a-zA-Z'’-]*$/.test(w) || /^[A-Z'’-]+$/.test(w));
}

const titleCase = (w: string) => (w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w);

/** Contact details from the header (and, for links, the whole resume). Only what is literally there. */
export function parseContact(header: string, fullText: string): Contact {
  const c: Contact = { links: { other: [] } };
  const lines = header.split("\n").filter(Boolean);
  const nameLine = lines.find(looksLikeName);
  if (nameLine) {
    const words = nameLine.split(/\s+/).map(titleCase);
    c.firstName = words[0]!;
    c.lastName = words[words.length - 1]!;
    if (words.length > 2) c.middleName = words.slice(1, -1).join(" ");
  }
  const email = EMAIL_RE.exec(header)?.[0] ?? EMAIL_RE.exec(fullText)?.[0];
  if (email) c.email = email;
  const phone = PHONE_RE.exec(header.replace(EMAIL_RE, ""))?.[0];
  if (phone && phone.replace(/\D/g, "").length >= 7) c.phone = phone.trim();
  for (const line of lines) {
    const m = LOCATION_RE.exec(line.replace(EMAIL_RE, ""));
    if (m && !/@/.test(m[0])) {
      c.city = m[1]!;
      c.state = US_STATES[m[2]!] ?? m[2]!;
      break;
    }
  }
  const emailDomain = email?.split("@")[1]?.toLowerCase();
  // emails contain URL-shaped parts ("jordan.rivera", "example.com"): blank them out first
  for (const m of fullText.replace(new RegExp(EMAIL_RE.source, "g"), " ").matchAll(URL_RE)) {
    const raw = m[0].replace(/[.,;]+$/, "");
    const low = raw.toLowerCase();
    // "Node.js", "Next.js", "main.py": file/tech names, not websites (unless written with http://)
    if (!/^https?:\/\//.test(low) && /\.(js|ts|jsx|tsx|py|rb|java|cpp|md|json|txt|sh)$/.test(low.split("/")[0]!)) continue;
    if (emailDomain && low.replace(/^https?:\/\//, "").replace(/^www\./, "") === emailDomain) continue;
    if (/linkedin\.com\/in\//.test(low)) c.links.linkedin ??= withScheme(raw);
    else if (/github\.com\/[^/]+\/?$/.test(low)) c.links.github ??= withScheme(raw);
    else if (/github\.com\//.test(low)) continue; // repo links belong to projects
    else if (header.includes(raw) && !c.links.website) c.links.website = withScheme(raw);
    else if (header.includes(raw)) c.links.other.push(withScheme(raw));
  }
  // headline: a short non-contact line right after the contact lines in the header
  const rest = lines.filter((l) => l !== nameLine && !EMAIL_RE.test(l) && !URL_TEST.test(l) && !LOCATION_RE.test(l) && !PHONE_RE.test(l));
  const headline = rest.find((l) => l.length >= 10 && l.length <= 120);
  if (headline) c.headline = headline;
  return c;
}

// ---------------- dates ----------------

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", sept: "09", oct: "10", nov: "11", dec: "12" };

/** "Aug 2021", "08/2021", "2021-08", "2021" → PartialDate; anything else → undefined */
export function parseDate(s: string): string | undefined {
  const t = s.trim().toLowerCase().replace(/\.$/, "");
  let m: RegExpExecArray | null;
  if ((m = /^([a-z]{3,9})\.?\s+(\d{4})$/.exec(t))) {
    const mm = MONTHS[m[1]!.slice(0, m[1]!.startsWith("sept") ? 4 : 3)];
    return mm ? `${m[2]}-${mm}` : undefined;
  }
  if ((m = /^(\d{1,2})\/(\d{4})$/.exec(t)) && Number(m[1]) <= 12) return `${m[2]}-${m[1]!.padStart(2, "0")}`;
  if ((m = /^(\d{4})-(\d{2})$/.exec(t))) return `${m[1]}-${m[2]}`;
  if ((m = /^((19|20)\d{2})$/.exec(t))) return m[1];
  return undefined;
}

export interface DateRange {
  start?: string;
  end?: string;
  current: boolean;
}

/** "Aug 2021 – May 2025", "May 2024 - Present", "Expected May 2026", "2023" */
export function parseRange(s: string | undefined): DateRange {
  if (!s) return { current: false };
  const t = s.replace(/^(expected|anticipated|graduat(ed|ing|ion))\s*:?\s*/i, "").trim();
  const parts = t.split(/\s*(?:–|—|-|to|until)\s*/i).filter(Boolean);
  const current = /\b(present|current|now|ongoing)\b/i.test(t);
  const r: DateRange = { current };
  if (parts.length >= 2) {
    const a = parseDate(parts[0]!);
    const b = current ? undefined : parseDate(parts[parts.length - 1]!);
    if (a) r.start = a;
    if (b) r.end = b;
  } else if (parts.length === 1) {
    const d = parseDate(parts[0]!);
    if (d && !current) r.end = d;
  }
  return r;
}
