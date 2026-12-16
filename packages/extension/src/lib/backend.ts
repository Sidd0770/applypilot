import type { FileData } from "@applypilot/core/dom";
import type { Profile } from "@applypilot/shared";
import { DEFAULT_SETTINGS, type Settings } from "../messages";

export async function getSettings(): Promise<Settings> {
  const stored = (await chrome.storage.local.get("settings")) as { settings?: Partial<Settings> };
  return { ...DEFAULT_SETTINGS, ...stored.settings };
}

/** The extension only ever talks to the local backend. */
export function assertLocalBackend(url: string): void {
  const host = new URL(url).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error("The backend must run on this machine (127.0.0.1).");
}

export async function api(s: Settings, path: string, init: RequestInit = {}): Promise<Response> {
  assertLocalBackend(s.backendUrl);
  const headers: Record<string, string> = { "x-applypilot-token": s.token };
  if (typeof init.body === "string") headers["content-type"] = "application/json";
  const res = await fetch(new URL(path, s.backendUrl), { ...init, headers: { ...headers, ...((init.headers as Record<string, string>) ?? {}) } });
  if (!res.ok) throw new Error(`backend ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res;
}

export async function apiJson<T>(s: Settings, path: string, init: RequestInit = {}): Promise<T> {
  const res = await api(s, path, init);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** key: "documents.resume" | "documents.coverLetter" | "documents.transcript" */
export async function loadDocument(s: Settings, profile: Profile, key: string): Promise<FileData | undefined> {
  const kind = key.split(".")[1] as keyof Profile["documents"];
  const ref = profile.documents[kind];
  if (!ref) return undefined;
  const res = await api(s, `/documents/${ref.id}`);
  return { name: ref.filename, mime: ref.mime, base64: toBase64(await res.arrayBuffer()) };
}
