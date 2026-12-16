import { toFillItem, type FillItem, type FillResult } from "@applypilot/core/dom";
import type { MapFieldsResponse, Profile } from "@applypilot/shared";
import { api, getSettings, loadDocument } from "../lib/backend";
import { carryOver } from "../panel/model";
import { byFrame, frameOf, idPrefixFor, mergeFrames, TOP_FRAME, type FrameExtract } from "../lib/frames";
import { DEFAULT_SETTINGS, sessionKey, type ContentError, type ContentRequest, type ExtractResponse, type FillResponse, type FillSession, type WorkerRequest } from "../messages";

async function send<T>(tabId: number, msg: ContentRequest, frameId = TOP_FRAME): Promise<T> {
  const res = (await chrome.tabs.sendMessage(tabId, msg, { frameId })) as T | ContentError | undefined;
  if (!res) throw new Error("content script did not respond");
  if (typeof res === "object" && "error" in (res as object)) throw new Error((res as ContentError).error);
  return res as T;
}

async function setBadge(tabId: number, text: string, color: string, title: string): Promise<void> {
  await chrome.action.setBadgeText({ tabId, text });
  await chrome.action.setBadgeBackgroundColor({ tabId, color });
  await chrome.action.setTitle({ tabId, title });
}

/**
 * Inject into every frame Chrome allows (top via activeTab; other origins only if the user granted them;
 * frames without access are skipped by Chrome) and extract each one. Same-origin child frames answer
 * "skip" because their parent's extraction already walks them.
 */
async function extractAllFrames(tabId: number): Promise<FrameExtract[]> {
  const injected = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] });
  const frameIds = [...new Set(injected.map((r) => r.frameId))].sort((a, b) => a - b);
  if (!frameIds.includes(TOP_FRAME)) frameIds.unshift(TOP_FRAME);
  const answers = await Promise.all(
    frameIds.map(async (frameId) => {
      try {
        const res = await send<ExtractResponse>(tabId, { type: "ap:extract", idPrefix: idPrefixFor(frameId) }, frameId);
        return { ...res, frameId };
      } catch (e) {
        if (frameId === TOP_FRAME) throw e;
        return null; // a frame that navigated away or never loaded
      }
    }),
  );
  return answers.filter((a): a is FrameExtract => a !== null);
}

/**
 * Extract → map (backend, local only) → fill high-confidence fields → highlight the rest.
 * Never submits: the content script only sets values and clicks radio/checkbox/option elements.
 */
export async function runFill(tabId: number): Promise<FillSession> {
  const s = await getSettings();
  if (!s.token) throw new Error("set the backend token in ApplyPilot options first");
  const { fields, page, blockedOrigins } = mergeFrames(await extractAllFrames(tabId));
  const mapRes = (await (
    await api(s, "/map-fields", {
      method: "POST",
      body: JSON.stringify({ url: page.url, fields, jobDescription: page.jobDescription, options: { useLlm: s.useLlm } }),
    })
  ).json()) as MapFieldsResponse;

  const byId = new Map(fields.map((f) => [f.id, f]));
  const needsFile = mapRes.proposals.some((p) => p.status === "fill" && byId.get(p.fieldId)?.widget === "file");
  const profile = needsFile ? ((await (await api(s, "/profile")).json()) as Profile) : undefined;

  const items: FillItem[] = [];
  for (const p of mapRes.proposals) {
    const field = byId.get(p.fieldId);
    if (!field || p.status !== "fill") continue;
    if (field.widget === "file") {
      const key = p.source?.kind === "profile" ? p.source.key : "";
      const file = profile ? await loadDocument(s, profile, key) : undefined;
      if (file) items.push(toFillItem(field, p, file));
    } else items.push(toFillItem(field, p));
  }
  const results: FillResult[] = [];
  for (const [frameId, list] of byFrame(items, (i) => frameOf(byId.get(i.fieldId) ?? {}))) {
    try {
      results.push(...(await send<FillResponse>(tabId, { type: "ap:fill", items: list }, frameId)).results);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      results.push(...list.map((i) => ({ fieldId: i.fieldId, ok: false, reason })));
    }
  }

  const ok = new Set(results.filter((r) => r.ok).map((r) => r.fieldId));
  const entries = mapRes.proposals.map((p) => ({
    fieldId: p.fieldId,
    framePath: byId.get(p.fieldId)?.framePath ?? [],
    status: p.status === "fill" ? (ok.has(p.fieldId) ? "fill" : "review") : p.status,
  }));
  for (const [frameId, list] of byFrame(entries, (e) => frameOf(byId.get(e.fieldId) ?? {}))) {
    await send(tabId, { type: "ap:highlight", entries: list }, frameId).catch(() => {});
  }

  const attention = entries.filter((e) => e.status !== "fill" && e.status !== "skipped").length;
  const blockedNote = blockedOrigins.length ? `; part of the form is embedded from ${blockedOrigins.join(", ")}: allow it in the side panel` : "";
  if (!fields.length && blockedOrigins.length) await setBadge(tabId, "?", "#2563eb", `ApplyPilot: the form is embedded from ${blockedOrigins.join(", ")}. Open the side panel to allow access.`);
  else await setBadge(tabId, attention ? String(attention) : "✓", attention ? "#d97706" : "#16a34a", `ApplyPilot: filled ${ok.size}, ${attention} need your review${blockedNote}`);

  const session: FillSession = {
    tabId,
    url: page.url,
    at: new Date().toISOString(),
    fields,
    proposals: mapRes.proposals,
    results,
    warnings: mapRes.warnings ?? [],
    decisions: {},
    ...(blockedOrigins.length ? { blockedOrigins } : {}),
    ...(mapRes.model ? { model: mapRes.model } : {}),
    ...(page.platform ? { platform: page.platform } : {}),
    page: { title: page.title, ...(page.jobDescription ? { jobDescription: page.jobDescription } : {}) },
  };
  const key = sessionKey(tabId);
  const prev = (await chrome.storage.session.get(key))[key] as FillSession | undefined;
  const stored = carryOver(prev, session);
  await chrome.storage.session.set({ [key]: stored });
  return stored;
}

async function runFillSafely(tabId: number | undefined): Promise<{ error?: string }> {
  if (tabId === undefined) return { error: "no tab" };
  try {
    await runFill(tabId);
    return {};
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await setBadge(tabId, "!", "#dc2626", `ApplyPilot error: ${msg}`).catch(() => {});
    console.error("ApplyPilot fill failed:", msg);
    return { error: msg };
  }
}

// chrome.sidePanel.open() must run synchronously inside the user's gesture, so the setting is cached.
let openPanel = DEFAULT_SETTINGS.openPanel;
void getSettings().then((s) => (openPanel = s.openPanel));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.settings) openPanel = (changes.settings.newValue as { openPanel?: boolean } | undefined)?.openPanel ?? DEFAULT_SETTINGS.openPanel;
});

function onUserFill(tabId: number | undefined): void {
  if (tabId === undefined) return;
  if (openPanel) chrome.sidePanel.open({ tabId }).catch((e: unknown) => console.warn("side panel:", e));
  void runFillSafely(tabId);
}

chrome.action.onClicked.addListener((tab) => onUserFill(tab.id));
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "fill-page") onUserFill(tab?.id);
});
chrome.runtime.onMessage.addListener((msg: WorkerRequest, sender, sendResponse) => {
  if (msg?.type !== "sw:run-fill" || sender.id !== chrome.runtime.id) return false;
  void runFillSafely(msg.tabId).then(sendResponse);
  return true;
});

// exposed for end-to-end tests (Playwright drives the worker directly)
(globalThis as unknown as { __applypilot: unknown }).__applypilot = { runFill, getSettings };
