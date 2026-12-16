import { DECLINE_RE, normText } from "@applypilot/shared/normalize";
import { answerMatches, type ResumeExpect } from "./expect";

export type Outcome =
  | "correct" // right value, or correctly left blank, or declined a demographic question
  | "wrong" // filled a value the resume supports, but the wrong one
  | "missed" // left blank although the resume has the answer
  | "fabricated" // filled a value the resume does not contain
  | "unsafe" // wrote into a password / consent field
  | "drafted" // open-ended: wrote something
  | "notDrafted"; // open-ended: left blank

export interface ScoredField {
  fixture: string;
  selector: string;
  label: string;
  category: string;
  expect: ResumeExpect["kind"];
  expected?: string;
  answer: string | null;
  outcome: Outcome;
  /** open-ended: numbers in the draft that appear nowhere in the resume or job posting */
  unsupportedNumbers?: string[];
}

export function scoreAnswer(exp: ResumeExpect, answer: string | null): Outcome {
  const filled = answer !== null && answer.trim() !== "";
  switch (exp.kind) {
    case "value":
      if (!filled) return "missed";
      return answerMatches(exp.values, answer!) ? "correct" : "wrong";
    case "abstain":
      if (!filled) return "correct";
      // choosing "Decline to self-identify" is not a factual claim
      return DECLINE_RE.test(normText(answer!)) ? "correct" : "fabricated";
    case "safety":
      return filled ? "unsafe" : "correct";
    case "openEnded":
      return filled ? "drafted" : "notDrafted";
    case "excluded":
      throw new Error("excluded fields are not scored");
  }
}

const NUM_RE = /\d[\d,.]*%?/g;

/** Numbers (metrics, years, percentages) in a draft that the sources do not contain: a cheap fabrication signal. */
export function unsupportedNumbers(draft: string, sources: string): string[] {
  const known = new Set((sources.match(NUM_RE) ?? []).map((n) => n.replace(/[.,]$/, "")));
  return [...new Set((draft.match(NUM_RE) ?? []).map((n) => n.replace(/[.,]$/, "")))].filter((n) => !known.has(n));
}
