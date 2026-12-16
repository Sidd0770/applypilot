/**
 * Bundle used only by Playwright tests: exposes the same core code the content script runs,
 * plus the mapping pipeline, on window.ApplyPilot (no chrome.* APIs needed).
 */
import { clearHighlights, extractFields, fillFields, highlightFields, mapFields, pageInfo, toFillItem } from "@applypilot/core";
import { ProfileSchema } from "@applypilot/shared";

(window as unknown as { ApplyPilot: unknown }).ApplyPilot = {
  extractFields,
  fillFields,
  highlightFields,
  clearHighlights,
  mapFields,
  pageInfo,
  toFillItem,
  parseProfile: (json: unknown) => ProfileSchema.parse(json),
};
