import type { FillItem, FillResult } from "@applypilot/core/dom";
import type { FrameExtract } from "./lib/frames";
import type { ExtractedField, Proposal } from "@applypilot/shared";

/** Messages from the service worker to the content script. */
export type ContentRequest =
  | { type: "ap:extract"; idPrefix?: string }
  | { type: "ap:fill"; items: FillItem[] }
  | { type: "ap:highlight"; entries: { fieldId: string; framePath: number[]; status: string }[] }
  | { type: "ap:clear" }
  | { type: "ap:focus"; fieldId: string; framePath: number[] };

/** Messages from extension pages (side panel) to the service worker. */
export type WorkerRequest = { type: "sw:run-fill"; tabId: number };

/** A frame's answer to ap:extract (the worker adds the frame id). */
export type ExtractResponse = Omit<FrameExtract, "frameId">;

export interface FillResponse {
  results: FillResult[];
}

export type ContentError = { error: string };

export interface Settings {
  backendUrl: string;
  token: string;
  useLlm: boolean;
  /** open the review side panel when filling */
  openPanel: boolean;
}

export const DEFAULT_SETTINGS: Settings = { backendUrl: "http://127.0.0.1:4317", token: "", useLlm: true, openPanel: true };

/** What the user decided for one field in the review panel. */
export interface Decision {
  action: "accepted" | "edited" | "skipped";
  value: string | null;
  values?: string[];
  /** did the page accept the value */
  ok?: boolean;
  error?: string;
  /** saved to the profile answer bank */
  remembered?: boolean;
}

export const sessionKey = (tabId: number) => `session:${tabId}`;

/** One finished page of a multi-step application. */
export interface EarlierStep {
  url: string;
  fields: ExtractedField[];
  proposals: Proposal[];
  final: { fieldId: string; value: string | null; action: "accepted" | "edited" | "skipped" }[];
}

/** What one "fill this page" run produced; stored per tab (chrome.storage.session) for the review panel. */
export interface FillSession {
  tabId: number;
  url: string;
  at: string;
  fields: ExtractedField[];
  proposals: Proposal[];
  results: FillResult[];
  model?: string;
  warnings: string[];
  platform?: string;
  /** page context for drafting open-ended answers */
  page?: { title: string; jobDescription?: string };
  /** user decisions per fieldId, from the side panel */
  decisions: Record<string, Decision>;
  /** earlier pages of the same multi-step application (Workday wizard), kept so the log covers all of it */
  earlierSteps?: EarlierStep[];
  /** origins of embedded (cross-origin) frames ApplyPilot has no permission for yet: the panel offers to allow them */
  blockedOrigins?: string[];
  /** set once the application was logged */
  loggedAt?: string;
}
