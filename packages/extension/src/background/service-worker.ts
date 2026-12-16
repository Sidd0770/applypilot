import { toFillItem, type FileData, type FillItem } from "@applypilot/core/dom";
import type { MapFieldsResponse, Profile } from "@applypilot/shared";
import { DEFAULT_SETTINGS, type ContentError, type ContentRequest, type ExtractResponse, type FillResponse, type FillSession, type Settings } from "../messages";

export async function getSettings(): Promise<Settings> {
  const stored = (await chrome.storage.local.get("settings")) as { settings?: Partial<Settings> };
  return { ...DEFAULT_SETTINGS, ...stored.settings };
}

async function api(s: Settings, path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(new URL(path, s.backendUrl), {
    ...init,
    headers: { "content-type": "application/json", "x-applypilot-token": s.token, ...(init.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`backend ${path}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res;
}

async function send<T>(tabId: number, msg: ContentRequest): Promise<T> {
  const res = (await chrome.tabs.sendMessage(tabId, msg)) as T | ContentError | undefined;
  if (!res) throw new Error("content script did not respond");
  if (typeof res === "object" && "error" in (res as object)) throw new Error((res as ContentError).error);
  return res as T;
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function loadDocument(s: Settings, profile: Profile, key: string): Promise<FileData | undefined> {
  const kind = key.split(".")[1] as keyof Profile["documents"];
  const ref = profile.documents[kind];
  if (!ref) return undefined;
  const res = await api(s, `/documents/${ref.id}`);
  return { name: ref.filename, mime: ref.mime, base64: toBase64(await res.arrayBuffer()) };
}

async function setBadge(tabId: number, text: string, color: string, title: string): Promise<void> {
  await chrome.action.setBadgeText({ tabId, text });
  await chrome.action.setBadgeBackgroundColor({ tabId, color });
  await chrome.action.setTitle({ tabId, title });
}

/**
 * Extract → map (backend, local only) → fill high-confidence fields → highlight the rest.
 * Never submits: the content script only sets values and clicks radio/checkbox/option elements.
 */
export async function runFill(tabId: number): Promise<FillSession> {
  const s = await getSettings();
  if (!s.token) throw new Error("set the backend token in ApplyPilot options first");
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });

  const { fields, page } = await send<ExtractResponse>(tabId, { type: "ap:extract" });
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
  const { results } = await send<FillResponse>(tabId, { type: "ap:fill", items });

  const ok = new Set(results.filter((r) => r.ok).map((r) => r.fieldId));
  const entries = mapRes.proposals.map((p) => ({
    fieldId: p.fieldId,
    framePath: byId.get(p.fieldId)?.framePath ?? [],
    status: p.status === "fill" ? (ok.has(p.fieldId) ? "fill" : "review") : p.status,
  }));
  await send(tabId, { type: "ap:highlight", entries });

  const attention = entries.filter((e) => e.status !== "fill" && e.status !== "skipped").length;
  await setBadge(tabId, attention ? String(attention) : "✓", attention ? "#d97706" : "#16a34a", `ApplyPilot: filled ${ok.size}, ${attention} need your review`);

  const session: FillSession = {
    tabId,
    url: page.url,
    at: new Date().toISOString(),
    fields,
    proposals: mapRes.proposals,
    results,
    warnings: mapRes.warnings ?? [],
    ...(mapRes.model ? { model: mapRes.model } : {}),
  };
  await chrome.storage.session.set({ [`session:${tabId}`]: session });
  return session;
}

async function runFillSafely(tabId: number | undefined): Promise<void> {
  if (tabId === undefined) return;
  try {
    await runFill(tabId);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await setBadge(tabId, "!", "#dc2626", `ApplyPilot error: ${msg}`);
    console.error("ApplyPilot fill failed:", msg);
  }
}

chrome.action.onClicked.addListener((tab) => void runFillSafely(tab.id));
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "fill-page") void runFillSafely(tab?.id);
});

// exposed for end-to-end tests (Playwright drives the worker directly)
(globalThis as unknown as { __applypilot: unknown }).__applypilot = { runFill, getSettings };
