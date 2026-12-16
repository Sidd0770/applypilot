import type { FieldOption } from "./fields";

/** lowercase, strip accents, punctuation → space, collapse whitespace */
export function normText(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9+#]+/g, " ")
    .trim();
}

const STOP = new Set(["a", "an", "the", "of", "to", "in", "for", "and", "or", "your", "you", "do", "are", "is", "please", "what", "with", "on", "at", "this"]);

export function tokens(s: string): string[] {
  return normText(s)
    .split(" ")
    .filter((t) => t && !STOP.has(t));
}

export function jaccard(a: string, b: string): number {
  const A = new Set(tokens(a));
  const B = new Set(tokens(b));
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

export const DECLINE_RE = /\b(decline|prefer not|rather not|do not wish|don t wish|dont wish|choose not|not to (say|answer|disclose|self identify)|i don t want)\b/;

const PLACEHOLDER_RE = /^(select|choose|please select|please choose|select one|select an option|--+|none selected)?$/;

export function isPlaceholderOption(o: FieldOption): boolean {
  return o.value.trim() === "" || PLACEHOLDER_RE.test(normText(o.label)) || /^select\b|^choose\b/.test(normText(o.label));
}

const COUNTRY_ALIASES: Record<string, string[]> = {
  "united states": ["us", "usa", "u s", "u s a", "united states of america", "america"],
  "united kingdom": ["uk", "u k", "great britain", "britain", "england"],
  india: ["in", "bharat"],
  canada: ["ca"],
  germany: ["de", "deutschland"],
  "united arab emirates": ["uae"],
};

/** canonical form used for equality: maps common country aliases to one name */
export function canonical(s: string): string {
  const n = normText(s);
  for (const [canon, aliases] of Object.entries(COUNTRY_ALIASES)) {
    if (n === canon || aliases.includes(n)) return canon;
  }
  return n;
}

const DEGREE_LEVELS: [string, RegExp][] = [
  ["doctorate", /\b(phd|ph d|doctor(ate)?|dphil|edd)\b/],
  ["master", /\b(master s?|masters|ms|m s|msc|ma|m a|mba|meng|mtech|m tech)\b/],
  ["bachelor", /\b(bachelor s?|bachelors|bs|b s|bsc|ba|b a|beng|btech|b tech|be|undergraduate degree)\b/],
  ["associate", /\b(associate s?|associates|aa|as)\b/],
  ["high school", /\b(high school|secondary|ged|diploma)\b/],
];

/** "Bachelor of Science" / "B.S." / "Bachelor's" → "bachelor"; undefined if not a degree phrase */
export function degreeLevel(s: string): string | undefined {
  const n = normText(s);
  for (const [level, re] of DEGREE_LEVELS) if (re.test(n)) return level;
  return undefined;
}

export interface OptionMatch {
  option: FieldOption;
  /** 0..1 how sure we are that this option represents the wanted value */
  score: number;
}

function boolMatch(want: boolean, options: FieldOption[]): OptionMatch | null {
  for (const o of options) {
    const l = normText(o.label);
    if (want && /^(yes|true|y)\b/.test(l)) return { option: o, score: 0.97 };
    if (!want && /^(no|false|n)\b/.test(l)) return { option: o, score: 0.97 };
  }
  // sentences without leading yes/no: "I am authorized…" vs "I am not authorized…"
  const neg = (l: string) => /\b(not|don t|do not|won t|will not|cannot|can t|no)\b/.test(l);
  const cands = options.filter((o) => (want ? !neg(normText(o.label)) : neg(normText(o.label))));
  if (cands.length === 1) return { option: cands[0]!, score: 0.8 };
  return null;
}

/**
 * Find the option that represents `want` (a profile value). Returns null when nothing
 * matches well — callers must then leave the field empty rather than guess.
 */
export function matchOption(want: string | boolean, rawOptions: FieldOption[]): OptionMatch | null {
  const options = rawOptions.filter((o) => !isPlaceholderOption(o));
  if (options.length === 0) return null;
  if (typeof want === "boolean") return boolMatch(want, options);

  const w = canonical(want);
  if (w === "yes" || w === "true") return boolMatch(true, options);
  if (w === "no" || w === "false") return boolMatch(false, options);

  if (DECLINE_RE.test(normText(want))) {
    const d = options.find((o) => DECLINE_RE.test(normText(o.label)));
    return d ? { option: d, score: 0.95 } : null;
  }

  // dialling codes ("+1" vs "United States of America (+1)"): only an unambiguous option counts
  // (US and Canada share +1, so that is left to the user rather than guessed)
  const dial = /^\+?(\d{1,4})$/.exec(want.trim());
  if (dial) {
    const code = new RegExp(`(^|[^\\d])\\+${dial[1]}(?!\\d)`);
    const hits = options.filter((o) => code.test(o.label) || code.test(o.value));
    if (hits.length === 1) return { option: hits[0]!, score: 0.9 };
    if (hits.length > 1) return null;
  }

  let best: OptionMatch | null = null;
  for (const o of options) {
    const l = canonical(o.label);
    const v = canonical(o.value);
    let score = 0;
    if (l === w || v === w) score = 1;
    else if (l.startsWith(w + " ") || w.startsWith(l + " ")) score = 0.85;
    else {
      const j = Math.max(jaccard(l, w), jaccard(v, w));
      if (j >= 0.6) score = 0.6 + 0.3 * j;
    }
    if (score > 0 && (!best || score > best.score)) best = { option: o, score };
  }
  if (best && best.score >= 0.85) return best;
  // degree phrased differently ("Bachelor of Science" vs "Bachelor's")
  const wantLevel = degreeLevel(want);
  if (wantLevel) {
    const same = options.filter((o) => degreeLevel(o.label) === wantLevel);
    if (same.length === 1) return { option: same[0]!, score: 0.85 };
  }
  return best;
}
