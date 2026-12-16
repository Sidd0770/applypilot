import { z } from "zod";

/** POST /draft: write an answer to an open-ended question from the user's own profile facts. */
export const DraftRequestSchema = z.object({
  question: z.string().min(3).max(1000),
  helpText: z.string().max(1000).optional(),
  maxLength: z.number().int().positive().max(20000).optional(),
  jobTitle: z.string().max(200).optional(),
  company: z.string().max(200).optional(),
  jobDescription: z.string().max(8000).optional(),
  model: z.string().optional(),
});
export type DraftRequest = z.infer<typeof DraftRequestSchema>;

export interface DraftSource {
  id: string;
  label: string;
  text: string;
}

export interface DraftResponse {
  answer: string;
  /** profile facts the answer may draw on (shown to the user next to the draft) */
  sources: DraftSource[];
  /** claims in the answer that are not in the profile/posting: the user must check these */
  unsupported: string[];
  warnings: string[];
  model: string;
  ms: number;
}

/** POST /resume/parse response: a profile draft for the user to confirm. Never saved automatically. */
export interface ResumeParseResponse {
  profile: Record<string, unknown>;
  dropped: { section: string; field: string; value: string; why: string }[];
  sections: string[];
  warnings: string[];
  usedModel: boolean;
  model?: string;
  textChars: number;
}
