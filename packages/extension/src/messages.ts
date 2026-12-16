import type { FillItem, FillResult, PageInfo } from "@applypilot/core/dom";
import type { ExtractedField, Proposal } from "@applypilot/shared";

/** Messages from the service worker to the content script. */
export type ContentRequest =
  | { type: "ap:extract" }
  | { type: "ap:fill"; items: FillItem[] }
  | { type: "ap:highlight"; entries: { fieldId: string; framePath: number[]; status: string }[] }
  | { type: "ap:clear" };

export interface ExtractResponse {
  fields: ExtractedField[];
  page: PageInfo;
}

export interface FillResponse {
  results: FillResult[];
}

export type ContentError = { error: string };

export interface Settings {
  backendUrl: string;
  token: string;
  useLlm: boolean;
}

export const DEFAULT_SETTINGS: Settings = { backendUrl: "http://127.0.0.1:4317", token: "", useLlm: true };

/** What one "fill this page" run produced; stored per tab for the review panel (Phase 4). */
export interface FillSession {
  tabId: number;
  url: string;
  at: string;
  fields: ExtractedField[];
  proposals: Proposal[];
  results: FillResult[];
  model?: string;
  warnings: string[];
}
