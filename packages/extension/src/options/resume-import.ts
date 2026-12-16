/** Applying a parsed-resume draft to the profile being edited. Pure functions, unit-tested. */

type Obj = Record<string, unknown>;

export type ImportSection = "identity" | "contact" | "links" | "about" | "education" | "experience" | "projects" | "skills" | "credentials";

export interface SectionSummary {
  key: ImportSection;
  title: string;
  /** what the resume provides, in one line */
  found: string;
  /** what would change in the current profile */
  effect: string;
}

const isEmpty = (v: unknown): boolean =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0) || (typeof v === "object" && !Array.isArray(v) && Object.values(v as Obj).every(isEmpty));

/** Fill only keys that are empty in `cur` (never overwrite what the user typed). Returns [result, number of keys filled]. */
export function fillEmpty(cur: Obj | undefined, add: Obj | undefined): [Obj, number] {
  const out: Obj = { ...(cur ?? {}) };
  let n = 0;
  for (const [k, v] of Object.entries(add ?? {})) {
    if (isEmpty(v)) continue;
    const c = out[k];
    if (v && typeof v === "object" && !Array.isArray(v) && (c === undefined || (typeof c === "object" && !Array.isArray(c)))) {
      const [merged, m] = fillEmpty(c as Obj | undefined, v as Obj);
      out[k] = merged;
      n += m;
    } else if (isEmpty(c)) {
      out[k] = v;
      n++;
    }
  }
  return [out, n];
}

const KEY: Record<"education" | "experience" | "projects", (e: Obj) => string> = {
  education: (e) => `${e.school}|${e.degree ?? ""}`.toLowerCase(),
  experience: (e) => `${e.company}|${e.title}`.toLowerCase(),
  projects: (e) => String(e.name).toLowerCase(),
};

/** Entries from the resume not already in the list (matched by school+degree / company+title / name). */
export function newEntries(kind: keyof typeof KEY, cur: unknown, add: unknown): Obj[] {
  const have = new Set(((cur as Obj[] | undefined) ?? []).map(KEY[kind]));
  return ((add as Obj[] | undefined) ?? []).filter((e) => !have.has(KEY[kind](e)));
}

const n = (xs: unknown) => (Array.isArray(xs) ? xs.length : 0);
const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

export function summarize(current: Obj, draft: Obj): SectionSummary[] {
  const out: SectionSummary[] = [];
  const push = (key: ImportSection, title: string, found: string, effect: string) => found && out.push({ key, title, found, effect });
  const d = draft as Record<string, unknown>;
  const id = (d.identity ?? {}) as Obj;
  push("identity", "Name", [id.firstName, id.middleName, id.lastName].filter(Boolean).join(" "), `${fillEmpty(current.identity as Obj, id)[1]} empty field(s) filled`);
  const c = (d.contact ?? {}) as Obj;
  const addr = (c.address ?? {}) as Obj;
  push("contact", "Contact", [c.email, c.phone, [addr.city, addr.state].filter(Boolean).join(", ")].filter(Boolean).join(" · "), `${fillEmpty(current.contact as Obj, c)[1]} empty field(s) filled`);
  const l = (d.links ?? {}) as Obj;
  push("links", "Links", ["linkedin", "github", "website"].filter((k) => l[k]).join(", "), `${fillEmpty(current.links as Obj, l)[1]} empty field(s) filled`);
  const about = { headline: d.headline, summary: d.summary };
  push("about", "Headline / summary", String(d.headline ?? d.summary ?? "").slice(0, 80), `${fillEmpty({ headline: current.headline, summary: current.summary }, about)[1]} empty field(s) filled`);
  for (const k of ["education", "experience", "projects"] as const) {
    const fresh = newEntries(k, current[k], d[k]);
    push(k, k[0]!.toUpperCase() + k.slice(1), n(d[k]) ? plural(n(d[k]), "entry", "entries") : "", fresh.length ? `add ${plural(fresh.length, "new entry", "new entries")}` : "already in your profile");
  }
  const s = (d.skills ?? {}) as Obj;
  const skillCount = n(s.languages) + n(s.frameworks) + n(s.tools) + n(s.spokenLanguages);
  push("skills", "Skills", skillCount ? plural(skillCount, "item") : "", "missing items added");
  const cred = n(d.certifications) + n(d.awards);
  push("credentials", "Certifications & awards", cred ? plural(cred, "item") : "", "missing items added");
  return out;
}

const union = (a: unknown, b: unknown, key: (x: unknown) => string = (x) => String(x).toLowerCase()) => {
  const out = [...((a as unknown[]) ?? [])];
  const seen = new Set(out.map(key));
  for (const x of (b as unknown[]) ?? []) if (!seen.has(key(x))) (out.push(x), seen.add(key(x)));
  return out;
};

/** Apply the chosen sections. Existing values are kept; only empty fields and new entries are added. */
export function applyImport(current: Obj, draft: Obj, sections: ImportSection[]): Obj {
  let p: Obj = { ...current };
  const d = draft as Record<string, unknown>;
  for (const s of sections) {
    if (s === "identity" || s === "contact" || s === "links") p[s] = fillEmpty(p[s] as Obj, d[s] as Obj)[0];
    else if (s === "about") p = fillEmpty(p, { headline: d.headline, summary: d.summary })[0];
    else if (s === "education" || s === "experience" || s === "projects") p[s] = [...((p[s] as Obj[]) ?? []), ...newEntries(s, p[s], d[s])];
    else if (s === "skills") {
      const cur = (p.skills ?? {}) as Obj;
      const add = (d.skills ?? {}) as Obj;
      p.skills = {
        languages: union(cur.languages, add.languages),
        frameworks: union(cur.frameworks, add.frameworks),
        tools: union(cur.tools, add.tools),
        spokenLanguages: union(cur.spokenLanguages, add.spokenLanguages, (x) => String((x as Obj).language).toLowerCase()),
      };
    } else if (s === "credentials") {
      const byName = (x: unknown) => String((x as Obj).name).toLowerCase();
      p.certifications = union(p.certifications, d.certifications, byName);
      p.awards = union(p.awards, d.awards, byName);
    }
  }
  return p;
}
