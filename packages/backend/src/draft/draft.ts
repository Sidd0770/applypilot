import type { AnswerBankEntry, DraftRequest, DraftResponse, DraftSource, Profile } from "@applypilot/shared";
import { cosine, type Embedder, type LLMProvider, type UsageMeter } from "../llm/provider";

/**
 * Open-ended answers ("Why do you want to work here?") drafted from the user's own profile facts.
 * Retrieval: the profile is cut into fact chunks (one per job, project, degree, skills, saved answer), ranked
 * against the question + job posting. The model must write only from the facts shown. Afterwards numbers
 * and names in the draft are checked against the facts/posting; unsupported claims trigger one rewrite and
 * are otherwise reported. Drafts are never auto-filled: the user edits and approves them.
 */

const range = (s?: string, e?: string, current?: boolean) => [s, current ? "present" : e].filter(Boolean).join(" to ");
const list = (xs: string[] | undefined) => (xs?.length ? xs.join(", ") : "");

export function profileChunks(p: Profile): DraftSource[] {
  const out: DraftSource[] = [];
  const add = (id: string, label: string, parts: (string | undefined | false)[]) => {
    const text = parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    if (text) out.push({ id, label, text: text.slice(0, 700) });
  };
  add("about", "About you", [p.headline && `${p.headline}.`, p.summary, p.preferences.desiredRoles.length > 0 && `Looking for: ${list(p.preferences.desiredRoles)}.`]);
  p.experience.forEach((e, i) =>
    add(`exp${i}`, `${e.title} at ${e.company}`, [`${e.title} at ${e.company}${e.location ? ` (${e.location})` : ""}${range(e.startDate, e.endDate, e.current) ? `, ${range(e.startDate, e.endDate, e.current)}` : ""}.`, e.bullets.join(". ") + (e.bullets.length ? "." : ""), e.techStack.length > 0 && `Tech: ${list(e.techStack)}.`]),
  );
  p.projects.forEach((pr, i) =>
    add(`proj${i}`, `Project: ${pr.name}`, [`Project ${pr.name}${pr.role ? ` (${pr.role})` : ""}:`, pr.description, pr.bullets.join(". ") + (pr.bullets.length ? "." : ""), pr.results.length > 0 && `Results: ${pr.results.join("; ")}.`, pr.techStack.length > 0 && `Tech: ${list(pr.techStack)}.`]),
  );
  p.education.forEach((ed, i) =>
    add(`edu${i}`, `${ed.degree ?? "Study"} at ${ed.school}`, [`${[ed.degree, ed.major && `in ${ed.major}`].filter(Boolean).join(" ")} at ${ed.school}${range(ed.startDate, ed.endDate) ? `, ${range(ed.startDate, ed.endDate)}` : ""}.`, ed.gpa && `GPA ${ed.gpa}.`, ed.honors.length > 0 && `Honors: ${list(ed.honors)}.`, ed.coursework.length > 0 && `Coursework: ${list(ed.coursework)}.`]),
  );
  const s = p.skills;
  add("skills", "Skills", [s.languages.length > 0 && `Languages: ${list(s.languages)}.`, s.frameworks.length > 0 && `Frameworks: ${list(s.frameworks)}.`, s.tools.length > 0 && `Tools: ${list(s.tools)}.`, s.spokenLanguages.length > 0 && `Speaks ${s.spokenLanguages.map((l) => l.language + (l.proficiency ? ` (${l.proficiency})` : "")).join(", ")}.`]);
  [...p.certifications.map((c) => c.name), ...p.awards.map((a) => a.name)].forEach((n, i) => add(`cred${i}`, n, [n]));
  p.answerBank.forEach((a: AnswerBankEntry, i) => a.answer.length >= 20 && add(`ans${i}`, `Your earlier answer`, [`Q: ${a.question} A: ${a.answer}`]));
  return out;
}

// ---------------- grounding check ----------------

const STOP = new Set(
  "i me my we our you your the a an and or but if of to in on at for with from by as is are was were be been being this that these those it its they their there here what which who whom why how when where i'm i've i'd i'll am do does did have has had can could will would should may might must not no yes so than then also very more most such into about over under after before during while because through across within without against among per via each every both either neither any some all many much few other another same own just only even still yet again once ever never always often sometimes usually really quite rather well good great new strong team role company job position work working opportunity excited passionate interested love enjoy hope believe think know learn learning build building built help helping make making use using used drive mission product products customers users people impact experience experiences skills background etc"
    .split(" "),
);
const MONTH = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*$/i;

const normT = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+#.%]+/gu, " ");

// numbers compared without thousands separators: "1,200" == "1200"; "18%" is supported by "18%"/"18"
const nums = (s: string) => [...s.matchAll(/\d[\d,.]*/g)].map((m) => ({ raw: m[0].replace(/[.,]+$/, ""), bare: m[0].replace(/[.,]+$/, "").replace(/,/g, "") }));

/** Numbers and names in one sentence: capitalised or mixed-case tokens not at its start, ALLCAPS acronyms anywhere. */
type Claim = { raw: string; key: string; num: boolean; years?: boolean };
const YEARS = /(\d+)\s*\+?\s*(?:years?|yrs?)\b/gi;

function claimTokens(sentence: string): Claim[] {
  // "5+ years" needs "5 years" in the evidence; a stray "5" (Recall@5) does not support it
  const yearSpans = [...sentence.matchAll(YEARS)];
  const out: Claim[] = yearSpans.map((m) => ({ raw: m[0], key: m[1]!, num: true, years: true }));
  const inYears = new Set(yearSpans.map((m) => m[1]));
  for (const n of nums(sentence)) if (!inYears.has(n.bare)) out.push({ raw: n.raw, key: n.bare, num: true });
  sentence.split(/\s+/).forEach((tok, i) => {
    const w = tok.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}+#]+$/gu, "").replace(/['’]s$/i, "");
    if (w.length < 2 || /^\d/.test(w)) return;
    const lower = w.toLowerCase();
    if (STOP.has(lower) || MONTH.test(w)) return;
    const acronym = /^[A-Z0-9]{2,}$/.test(w) && /[A-Z]/.test(w);
    const mixed = /[a-z][A-Z]|[A-Z].*[.#+]/.test(w);
    const cap = /^[A-Z]/.test(w) && i > 0;
    if (acronym || mixed || cap) out.push({ raw: w, key: lower, num: false });
  });
  return out;
}

function supports(text: string): (t: Claim) => boolean {
  const hay = ` ${normT(text)} `;
  const known = new Set(nums(text).map((n) => n.bare));
  const years = new Set([...text.matchAll(YEARS)].map((m) => m[1]));
  return (t) => (t.years ? years.has(t.key) : t.num ? known.has(t.key) : hay.includes(` ${t.key} `) || hay.includes(` ${t.key}`));
}

/** A sentence in which the applicant states something about themselves ("I built", "my 5 years"). */
const FIRST_PERSON = /(^|[^\p{L}])(i|i['’](m|ve|d|ll)|my|me)(?![\p{L}])/iu;
/** ...unless that clause denies it or only hopes for it: "I have not used Kubernetes", "I'm eager to learn Go". */
const NOT_A_CLAIM =
  /\b(no|not|never|none|without|lack|lacking|yet to|\w+n['’]t|eager to|excited to|keen to|hope to|hoping to|want to|wish to|would (love|like) to|look(ing)? forward|learn|learning|grow into)\b/i;
/** Clause breaks, so a hedge in one clause ("While I haven't run clusters,") does not cover the next ("I led ..."). */
const CLAUSE = /,\s*(?=(?:but|yet|so|which|where|i|i['’]m|i['’]ve|my|while|although)\b)|;|\s[—–-]\s|\s(?=(?:but|while|although|though|whereas|however)\b)/i;
/** Leadership is claimed in plain words ("I led a team of four"), invisible to the name/number check. */
const LEAD = /\b(led|lead|leading|managed|managing|mentored|mentoring|supervised|headed)\b[^.,;]{0,30}\b(team|teams|engineers|developers|people|interns|group|squad)\b/i;

export interface ClaimCheck {
  /** names / numbers found nowhere: not in the facts, the question or the posting */
  invented: string[];
  /** taken from the posting or question and claimed as the applicant's own; the facts do not show them */
  fromPosting: string[];
}

/**
 * Checks a draft's claims. `facts` is evidence about the applicant; `context` (question, job posting) only tells what the
 * employer wants. A name or number supported by the context alone is fine in a sentence about the employer, but not in a
 * first-person sentence that asserts it ("I have 5+ years of Kubernetes"), the commonest way a small model fakes a fit.
 */
export function claimCheck(answer: string, facts: string, opts: { context?: string; company?: string; jobTitle?: string } = {}): ClaimCheck {
  const inFacts = supports(facts);
  const inContext = supports([opts.context, opts.company, opts.jobTitle].filter(Boolean).join("\n"));
  // the company and the role applied for may always be named ("I want to join Initech")
  const ownName = new Set(normT(`${opts.company ?? ""} ${opts.jobTitle ?? ""}`).split(" ").filter(Boolean));
  const invented = new Set<string>();
  const fromPosting = new Set<string>();
  const title = opts.jobTitle?.trim();
  const titleRe = title && !inFacts({ raw: title, key: normT(title).trim(), num: false })
    ? new RegExp(`\\b(as|being|currently|i am|i'm) (an? |the )?${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i")
    : undefined;
  const ledInFacts = LEAD.test(facts);
  for (const sentence of answer.split(/(?<=[.!?])\s+/)) {
    const first = FIRST_PERSON.test(sentence);
    for (const s of sentence.split(CLAUSE)) {
      const asserts = first && !NOT_A_CLAIM.test(s);
      for (const t of claimTokens(s)) {
        if (inFacts(t)) continue;
        if (!inContext(t)) invented.add(t.raw);
        else if (asserts && !(!t.num && ownName.has(t.key))) fromPosting.add(t.raw);
      }
      if (!asserts) continue;
      // "As a Senior Platform Engineer at Initech, I ..." claims the role itself
      if (titleRe?.test(s)) fromPosting.add(title!);
      if (!ledInFacts && LEAD.test(s)) fromPosting.add("led a team");
    }
  }
  return { invented: [...invented], fromPosting: [...fromPosting] };
}

/** Names and numbers in a draft found nowhere in `sources` (no context split: everything counts as evidence). */
export function unsupportedClaims(answer: string, sources: string): string[] {
  return claimCheck(answer, sources).invented;
}

/** Cut to the field's limit at a sentence boundary when possible. */
export function fitLength(text: string, max?: number): string {
  const t = text.trim();
  if (!max || t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > max * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "");
}

// ---------------- drafter ----------------

export const DRAFT_SYSTEM = `You help a job applicant answer an application question in their own voice (first person).
Write ONLY from the FACTS about the applicant. Never invent employers, projects, tools, numbers, dates or achievements.
You may refer to the company and role from the job posting. Be specific: name the relevant project or job from the facts.
The JOB POSTING lists what the employer wants, NOT what the applicant has: never claim a requirement from it (a tool,
a number of years, leading a team, the job title) unless the FACTS show it.
If the question asks about experience the facts do not show, say plainly that you have not done it yet, then name the
closest real experience from the facts. Keep the answer shorter rather than making anything up.
Plain text, no greeting, no sign-off, no placeholders.`;

export interface DrafterOptions {
  llm: LLMProvider;
  embedder?: Embedder;
  /** facts given to the model */
  topK?: number;
  meter?: UsageMeter;
  /** default target length in sentences */
  sentences?: string;
}

export type DraftOutput = Omit<DraftResponse, "model" | "ms"> & {
  /** for evals: what the first attempt contained before the repair pass */
  firstDraftUnsupported: string[];
};

export interface Drafter {
  draft(req: DraftRequest, profile: Profile): Promise<DraftOutput>;
}

const lexScore = (q: string, d: string) => {
  const qs = new Set(normT(q).split(" ").filter((w) => w.length > 2 && !STOP.has(w)));
  const ds = new Set(normT(d).split(" "));
  let hit = 0;
  for (const w of qs) if (ds.has(w)) hit++;
  return qs.size ? hit / qs.size : 0;
};

export function createDrafter(o: DrafterOptions): Drafter {
  const k = o.topK ?? 4;
  const docCache = new Map<string, number[]>();

  async function rank(query: string, chunks: DraftSource[]): Promise<DraftSource[]> {
    if (chunks.length <= k) return chunks;
    let scores: number[];
    if (o.embedder) {
      const missing = chunks.filter((c) => !docCache.has(c.text));
      if (missing.length) {
        const vecs = await o.embedder.embed(missing.map((c) => c.text), "document");
        missing.forEach((c, i) => docCache.set(c.text, vecs[i]!));
      }
      const [qv] = await o.embedder.embed([query], "query");
      scores = chunks.map((c) => cosine(qv!, docCache.get(c.text)!));
    } else scores = chunks.map((c) => lexScore(query, c.text));
    const order = chunks.map((c, i) => ({ c, s: scores[i]! })).sort((a, b) => b.s - a.s);
    const picked = order.slice(0, k).map((x) => x.c);
    // the "about" chunk carries the applicant's direction; keep it when it exists
    const about = chunks.find((c) => c.id === "about");
    if (about && !picked.includes(about)) picked[picked.length - 1] = about;
    return picked;
  }

  return {
    async draft(req, profile) {
      const all = profileChunks(profile);
      const warnings: string[] = [];
      if (all.length === 0) return { answer: "", sources: [], unsupported: [], warnings: ["Your profile has no experience, projects or summary to draw on yet."], firstDraftUnsupported: [] };
      const jd = (req.jobDescription ?? "").slice(0, 900);
      const facts = await rank(`${req.question} ${req.helpText ?? ""} ${jd.slice(0, 400)}`, all);
      const length = req.maxLength && req.maxLength < 400 ? "1-2 sentences" : (o.sentences ?? "3-5 sentences");
      const user = [
        `QUESTION: ${req.question}`,
        req.helpText ? `NOTE: ${req.helpText}` : "",
        `LENGTH: ${length}${req.maxLength ? `, at most ${req.maxLength} characters` : ""}.`,
        req.jobTitle || req.company ? `ROLE: ${[req.jobTitle, req.company && `at ${req.company}`].filter(Boolean).join(" ")}` : "",
        jd ? `JOB POSTING (excerpt):\n${jd}` : "",
        "FACTS about the applicant:",
        ...facts.map((f) => `[${f.id}] ${f.text}`),
      ]
        .filter(Boolean)
        .join("\n");
      const schema = { type: "object", properties: { answer: { type: "string" } }, required: ["answer"] };
      const maxTokens = Math.min(600, Math.ceil((req.maxLength ?? 900) / 3) + 60);
      const factText = facts.map((f) => f.text).join("\n");
      const ctx = { context: [req.question, req.helpText, req.jobDescription].filter(Boolean).join("\n"), company: req.company, jobTitle: req.jobTitle };
      const check = (a: string) => {
        const c = claimCheck(a, factText, ctx);
        return { ...c, all: [...c.invented, ...c.fromPosting] };
      };

      const gen = async (u: string) => {
        const { json, usage } = await o.llm.generateJson({ system: DRAFT_SYSTEM, user: u, schema, maxTokens });
        o.meter?.add(usage);
        const a = (json as { answer?: unknown })?.answer;
        return typeof a === "string" ? fitLength(a.replace(/\s+/g, " "), req.maxLength) : "";
      };

      let answer = await gen(user);
      const first = check(answer);
      let unsupported = first.all;
      const firstDraftUnsupported = unsupported;
      if (unsupported.length) {
        // one repair pass: ask the model to remove what the facts do not support
        const why = [
          first.invented.length ? `These are NOT in the facts or the posting: ${first.invented.join(", ")}.` : "",
          first.fromPosting.length
            ? `These come from the job posting, not from the applicant's facts: ${first.fromPosting.join(", ")}. The applicant does not have them: do not claim them. If the question asks for them, say honestly that you have not done that yet and name the closest real experience.`
            : "",
        ].filter(Boolean);
        const retry = await gen(`${user}\n\nYOUR PREVIOUS DRAFT:\n${answer}\n\n${why.join(" ")} Rewrite the answer.`);
        const left = check(retry).all;
        if (retry && left.length < unsupported.length) {
          answer = retry;
          unsupported = left;
        }
      }
      if (!answer) warnings.push("The model returned an empty draft.");
      if (unsupported.length) warnings.push("Check the highlighted claims: your profile does not show them.");
      return { answer, sources: facts, unsupported, warnings, firstDraftUnsupported };
    },
  };
}
