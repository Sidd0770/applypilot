import type { ProfileInput } from "@applypilot/shared";
import type { LLMProvider, UsageMeter } from "../llm/provider";
import { parseContact, parseRange, splitSections, type SectionName } from "./sections";

/**
 * Resume → profile draft. Contact details, dates and skills lists are parsed by code; a local model only
 * splits the education / experience / projects sections into entries. Every value the model returns must be
 * found in the resume text (bullets are snapped back to the original line), otherwise it is dropped and
 * reported. Nothing here can produce work authorization, EEO, salary or preference answers.
 */

export interface Dropped {
  section: string;
  field: string;
  value: string;
  why: string;
}

export interface ResumeDraft {
  profile: ProfileInput;
  /** values the model produced that are not in the resume (never used) */
  dropped: Dropped[];
  /** sections found, for the confirmation UI */
  sections: SectionName[];
  warnings: string[];
  usedModel: boolean;
}

// ---------------- grounding ----------------

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
const toks = (s: string) => norm(s).split(" ").filter(Boolean);

export class Grounder {
  private readonly hay: string;
  private readonly lines: string[];
  constructor(text: string) {
    this.hay = ` ${norm(text)} `;
    // bullet-ish lines without their markers
    this.lines = text.split("\n").map((l) => l.replace(/^[\s\-–—•*·▪●]+/, "").trim()).filter((l) => l.length > 0);
  }

  /** scalar values must appear verbatim (modulo case/punctuation) */
  has(value: string): boolean {
    const n = norm(value);
    return n.length > 0 && this.hay.includes(` ${n} `);
  }

  /** the original resume line a bullet came from, if the model's version is close enough to it */
  snap(bullet: string): string | null {
    const b = toks(bullet);
    if (!b.length) return null;
    let best: { line: string; f1: number } | null = null;
    for (const line of this.lines) {
      const l = toks(line);
      const bag = new Map<string, number>();
      for (const t of l) bag.set(t, (bag.get(t) ?? 0) + 1);
      let hit = 0;
      for (const t of b) {
        const n = bag.get(t) ?? 0;
        if (n) {
          hit++;
          bag.set(t, n - 1);
        }
      }
      if (!hit) continue;
      const p = hit / b.length;
      const r = hit / l.length;
      const f1 = (2 * p * r) / (p + r);
      if (!best || f1 > best.f1) best = { line, f1 };
    }
    return best && best.f1 >= 0.75 ? best.line : null;
  }
}

// ---------------- model calls ----------------

const str = { type: "string" };
const strs = { type: "array", items: str, maxItems: 12 };
const SCHEMAS = {
  education: {
    type: "object",
    properties: { entries: { type: "array", maxItems: 6, items: { type: "object", properties: { school: str, degree: str, major: str, minor: str, gpa: str, dates: str, honors: strs, coursework: strs }, required: ["school", "degree", "major", "dates"] } } },
    required: ["entries"],
  },
  experience: {
    type: "object",
    properties: { entries: { type: "array", maxItems: 12, items: { type: "object", properties: { company: str, title: str, location: str, dates: str, bullets: strs, techStack: strs }, required: ["company", "title", "dates", "bullets"] } } },
    required: ["entries"],
  },
  projects: {
    type: "object",
    properties: { entries: { type: "array", maxItems: 10, items: { type: "object", properties: { name: str, role: str, dates: str, description: str, bullets: strs, techStack: strs, links: strs }, required: ["name", "bullets"] } } },
    required: ["entries"],
  },
} as const;

type Kind = keyof typeof SCHEMAS;

export const EXTRACT_SYSTEM = `You split one section of a resume into structured entries.
Copy every value exactly as it is written in the resume text. Never add, infer, expand or reword anything.
If a value is not written in the section, use "" (or [] for lists). Dates: copy the date text as written, e.g. "May 2024 – Aug 2024".
Bullets: copy each bullet line as written, without the bullet symbol. techStack: only technologies written in that entry.`;

const HINT: Record<Kind, string> = {
  education: "Each entry is one school/degree. degree = the degree as written (e.g. \"Bachelor of Science\"), major = field of study.",
  experience: "Each entry is one job or internship: company, job title, location, dates, bullets.",
  projects: "Each entry is one project: name, optional role, one-line description if written, bullets, technologies, links (URLs written for it).",
};

/** Keep prompts inside a small context window: split long sections before a line that starts a new dated entry. */
export function chunkSection(text: string, max = 2400): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let cur = "";
  for (const line of text.split("\n")) {
    const startsEntry = /\b(19|20)\d{2}\b/.test(line) && !/^[\-–•*·]/.test(line);
    if (cur.length + line.length > max || (startsEntry && cur.length > max * 0.6)) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
    }
    cur += `${line}\n`;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const unreachable = (e: unknown) => /ECONNREFUSED|fetch failed|not reachable/i.test(String((e as Error)?.message ?? e));

/** One section; a malformed model answer skips the section (reported) instead of failing the import. */
async function trySection(llm: LLMProvider, kind: Kind, text: string, warnings: string[], meter?: UsageMeter): Promise<Record<string, unknown>[]> {
  try {
    return await callSection(llm, kind, text, meter);
  } catch (e) {
    if (unreachable(e)) throw e; // the server falls back to the deterministic parts
    warnings.push(`The model could not read your ${kind} section (${(e as Error).message.slice(0, 80)}). Add it in the editor or try another model.`);
    return [];
  }
}

async function callSection(llm: LLMProvider, kind: Kind, text: string, meter?: UsageMeter): Promise<Record<string, unknown>[]> {
  const entries: Record<string, unknown>[] = [];
  for (const chunk of chunkSection(text)) {
    const { json, usage } = await llm.generateJson({
      system: EXTRACT_SYSTEM,
      user: `${HINT[kind]}\n\nRESUME SECTION (${kind.toUpperCase()}):\n${chunk}`,
      schema: SCHEMAS[kind] as unknown as Record<string, unknown>,
      // small models pretty-print JSON (whitespace costs tokens): give room, or the output is cut mid-object
      maxTokens: Math.min(2500, 400 + chunk.length),
    });
    meter?.add(usage);
    const e = (json as { entries?: unknown })?.entries;
    if (Array.isArray(e)) entries.push(...(e.filter((x) => x && typeof x === "object") as Record<string, unknown>[]));
  }
  return entries;
}

// ---------------- assembling the draft ----------------

const RANGE_RE = /((?:[A-Za-z]{3,9}\.? )?(?:19|20)\d{2}|\d{1,2}\/(?:19|20)\d{2})\s*(?:–|—|-|to)\s*((?:[A-Za-z]{3,9}\.? )?(?:19|20)\d{2}|\d{1,2}\/(?:19|20)\d{2}|present|current|now)/i;
const URLS_RE = /\b(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/[^\s,|·•)]*)?/gi;
const bareUrl = (u: string) => u.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/.,;]+$/, "");

class Builder {
  readonly dropped: Dropped[] = [];
  private readonly urls: Set<string>;
  private readonly lines: string[];
  constructor(private readonly g: Grounder, text: string) {
    this.urls = new Set([...text.matchAll(URLS_RE)].map((m) => bareUrl(m[0])));
    this.lines = text.split("\n");
  }

  /** Dates read by code from the line naming the entry (or the next line); the model's copy is the fallback. */
  dates(section: string, anchor: string, modelDates: unknown) {
    const i = this.lines.findIndex((l) => l.toLowerCase().includes(anchor.toLowerCase()));
    for (const l of i >= 0 ? [this.lines[i]!, this.lines[i + 1] ?? ""] : []) {
      const m = RANGE_RE.exec(l);
      if (m) return parseRange(m[0]);
    }
    return parseRange(this.text(section, "dates", modelDates));
  }

  /** links must be complete URLs written in the resume */
  links(section: string, v: unknown): string[] {
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const x of v) {
      if (typeof x !== "string" || !x.trim()) continue;
      if (this.urls.has(bareUrl(x))) out.push(/^https?:\/\//i.test(x) ? x.trim() : `https://${x.trim()}`);
      else this.dropped.push({ section, field: "links", value: x, why: "not a URL written in the resume" });
    }
    return [...new Set(out)];
  }

  text(section: string, field: string, v: unknown): string | undefined {
    if (typeof v !== "string" || !v.trim()) return undefined;
    const s = v.trim();
    if (this.g.has(s)) return s;
    this.dropped.push({ section, field, value: s, why: "not found in the resume" });
    return undefined;
  }

  list(section: string, field: string, v: unknown): string[] {
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const x of v) {
      const s = this.text(section, field, x);
      if (s && !out.includes(s)) out.push(s);
    }
    return out;
  }

  /** heading: the entry's name/company; its own heading line (name + date/URL/dash) is not a bullet */
  bullets(section: string, v: unknown, heading = ""): string[] {
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    const isHeading = (line: string) => !!heading && line.toLowerCase().includes(heading.toLowerCase()) && (RANGE_RE.test(line) || /[—–|]|https?:|\.[a-z]{2,}\//i.test(line));
    for (const x of v) {
      if (typeof x !== "string" || !x.trim()) continue;
      const line = this.g.snap(x);
      if (line && isHeading(line)) this.dropped.push({ section, field: "bullets", value: x, why: "this is the entry's heading line" });
      else if (line && !out.includes(line)) out.push(line);
      else if (!line) this.dropped.push({ section, field: "bullets", value: x, why: "no matching line in the resume" });
    }
    return out;
  }
}

const SKILL_BUCKETS: [RegExp, "languages" | "frameworks" | "tools" | "spoken"][] = [
  [/^spoken|^languages spoken|^human languages/i, "spoken"],
  [/^(programming )?languages?$/i, "languages"],
  [/^(frameworks?|libraries|frameworks (and|&) libraries)$/i, "frameworks"],
  [/^(tools?|platforms?|technologies|infrastructure|devops|cloud|databases?)( (and|&) \w+)?$/i, "tools"],
];

/** "Languages: Python, TypeScript · Frameworks: PyTorch" → buckets (deterministic). Unlabelled items go to tools. */
export function parseSkills(text: string): { languages: string[]; frameworks: string[]; tools: string[]; spokenLanguages: { language: string; proficiency?: string }[] } {
  const out = { languages: [] as string[], frameworks: [] as string[], tools: [] as string[], spokenLanguages: [] as { language: string; proficiency?: string }[] };
  for (const seg of text.split(/\n|·|\||•/)) {
    const m = /^\s*([A-Za-z &/]{3,40}):\s*(.+)$/.exec(seg);
    const label = m?.[1]?.trim() ?? "";
    const items = (m ? m[2]! : seg).split(/,|;/).map((s) => s.trim()).filter((s) => s.length > 0 && s.length <= 60);
    const bucket = m ? (SKILL_BUCKETS.find(([re]) => re.test(label))?.[1] ?? "tools") : "tools";
    for (const item of items) {
      if (bucket === "spoken") {
        const sp = /^(.+?)\s*\(([^)]+)\)$/.exec(item);
        out.spokenLanguages.push(sp ? { language: sp[1]!.trim(), proficiency: sp[2]!.trim() } : { language: item });
      } else if (!out[bucket].includes(item)) out[bucket].push(item);
    }
  }
  return out;
}

export async function parseResume(text: string, opts: { llm?: LLMProvider; meter?: UsageMeter } = {}): Promise<ResumeDraft> {
  const sec = splitSections(text);
  const g = new Grounder(text);
  const b = new Builder(g, text);
  const warnings: string[] = [];
  const contact = parseContact(sec.header, text);

  const profile: ProfileInput = {
    identity: { firstName: contact.firstName ?? "", lastName: contact.lastName ?? "", ...(contact.middleName ? { middleName: contact.middleName } : {}) },
    contact: {
      email: contact.email ?? "",
      ...(contact.phone ? { phone: contact.phone } : {}),
      address: { ...(contact.city ? { city: contact.city } : {}), ...(contact.state ? { state: contact.state } : {}) },
    },
    links: { ...(contact.links.linkedin ? { linkedin: contact.links.linkedin } : {}), ...(contact.links.github ? { github: contact.links.github } : {}), ...(contact.links.website ? { website: contact.links.website } : {}), other: contact.links.other.map((url) => ({ label: "Link", url })) },
  };
  if (!contact.firstName) warnings.push("Could not find your name at the top of the resume.");
  if (!contact.email) warnings.push("No email address found.");
  const summary = sec.summary || contact.headline;
  if (sec.summary) profile.summary = sec.summary.replace(/\n/g, " ");
  else if (summary) profile.headline = summary;
  if (sec.skills) profile.skills = parseSkills(sec.skills);
  for (const k of ["certifications", "awards"] as const) {
    if (sec[k]) profile[k] = sec[k].split("\n").map((l) => l.replace(/^[\-–•*·]\s*/, "").trim()).filter(Boolean).map((name) => ({ name }));
  }

  const found = (Object.keys(sec) as SectionName[]).filter((k) => sec[k]);
  if (!opts.llm) {
    if (sec.education || sec.experience || sec.projects) warnings.push("Education, experience and projects need the local model (Ollama) to be split into entries.");
    return { profile, dropped: b.dropped, sections: found, warnings, usedModel: false };
  }

  if (sec.education) {
    profile.education = (await trySection(opts.llm, "education", sec.education, warnings, opts.meter))
      .map((e) => {
        const school = b.text("education", "school", e.school);
        if (!school) return null;
        const r = b.dates("education", school, e.dates);
        return {
          school,
          ...opt("degree", b.text("education", "degree", e.degree)),
          ...opt("major", b.text("education", "major", e.major)),
          ...opt("minor", b.text("education", "minor", e.minor)),
          ...opt("gpa", gpa(b.text("education", "gpa", e.gpa))),
          ...opt("startDate", r.start),
          ...opt("endDate", r.end),
          coursework: b.list("education", "coursework", e.coursework),
          honors: b.list("education", "honors", e.honors),
        };
      })
      .filter((x) => x !== null);
  }
  if (sec.experience) {
    profile.experience = (await trySection(opts.llm, "experience", sec.experience, warnings, opts.meter))
      .map((e) => {
        const company = b.text("experience", "company", e.company);
        const title = b.text("experience", "title", e.title);
        if (!company || !title) return null;
        const r = b.dates("experience", company, e.dates);
        return {
          company,
          title,
          ...opt("type", /\bintern(ship)?\b/i.test(title) ? ("internship" as const) : undefined),
          ...opt("location", b.text("experience", "location", e.location)),
          ...opt("startDate", r.start),
          ...opt("endDate", r.end),
          current: r.current,
          bullets: b.bullets("experience", e.bullets, company).filter((x) => !isTechLine(x, e.techStack)),
          techStack: b.list("experience", "techStack", e.techStack),
        };
      })
      .filter((x) => x !== null);
  }
  if (sec.projects) {
    profile.projects = (await trySection(opts.llm, "projects", sec.projects, warnings, opts.meter))
      .map((e) => {
        const name = b.text("projects", "name", e.name);
        if (!name) return null;
        const r = b.dates("projects", name, e.dates);
        return {
          name,
          ...opt("role", b.text("projects", "role", e.role)),
          ...opt("startDate", r.start),
          ...opt("endDate", r.end),
          ...opt("description", b.text("projects", "description", e.description)),
          bullets: b.bullets("projects", e.bullets, name),
          techStack: b.list("projects", "techStack", e.techStack),
          links: b.links("projects", e.links),
        };
      })
      .filter((x) => x !== null);
  }
  return { profile, dropped: b.dropped, sections: found, warnings, usedModel: true };
}

const opt = <K extends string, V>(k: K, v: V | undefined): { [P in K]?: V } => (v === undefined ? {} : ({ [k]: v } as { [P in K]: V }));
const gpa = (s: string | undefined) => (s ? (/^(\d+(\.\d+)?)/.exec(s.replace(/^gpa:?\s*/i, ""))?.[1] ?? s) : undefined);

/** "Python, PyTorch, FAISS" bullet that only lists the tech stack */
function isTechLine(line: string, tech: unknown): boolean {
  if (!Array.isArray(tech) || tech.length === 0) return false;
  const items = line.split(/,\s*/);
  return items.length >= 2 && items.every((i) => tech.some((t) => typeof t === "string" && t.toLowerCase() === i.trim().toLowerCase()));
}
