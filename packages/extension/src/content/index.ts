import { clearHighlights, extractFields, fillFields, findFieldElements, highlightFields, pageInfo } from "@applypilot/core/dom";
import type { ContentRequest } from "../messages";

declare global {
  interface Window {
    __applypilotContent?: boolean;
  }
}

async function handle(msg: ContentRequest): Promise<unknown> {
  switch (msg.type) {
    case "ap:extract":
      return { fields: extractFields(document, { checkLayout: true }), page: pageInfo(document) };
    case "ap:fill":
      return { results: await fillFields(document, msg.items) };
    case "ap:highlight":
      highlightFields(document, msg.entries);
      return { ok: true };
    case "ap:focus": {
      const el = findFieldElements(document, msg.fieldId, msg.framePath)[0] as HTMLElement | undefined;
      if (!el) throw new Error("that field is no longer on the page");
      // file inputs and styled radios are often invisible: scroll to their visible container
      const target = (el.offsetParent ? el : (el.closest("label, fieldset, div") as HTMLElement | null)) ?? el;
      target.scrollIntoView({ block: "center", behavior: "smooth" });
      el.focus({ preventScroll: true });
      return { ok: true };
    }
    case "ap:clear":
      clearHighlights(document);
      return { ok: true };
  }
}

// The script is injected on demand (activeTab) and may be injected more than once per page.
if (!window.__applypilotContent) {
  window.__applypilotContent = true;
  chrome.runtime.onMessage.addListener((msg: ContentRequest, _sender, sendResponse) => {
    if (typeof msg?.type !== "string" || !msg.type.startsWith("ap:")) return false;
    handle(msg).then(sendResponse, (e: unknown) => sendResponse({ error: e instanceof Error ? e.message : String(e) }));
    return true; // respond asynchronously
  });
}
