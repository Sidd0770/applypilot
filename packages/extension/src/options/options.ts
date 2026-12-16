import { DEFAULT_SETTINGS, type Settings } from "../messages";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = (text: string, ok = true) => {
  const el = $("status");
  el.textContent = text;
  el.className = ok ? "ok" : "err";
};

async function load(): Promise<Settings> {
  const { settings } = (await chrome.storage.local.get("settings")) as { settings?: Partial<Settings> };
  return { ...DEFAULT_SETTINGS, ...settings };
}

async function call(s: Settings, path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(new URL(path, s.backendUrl), { ...init, headers: { "x-applypilot-token": s.token, ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res;
}

async function init(): Promise<void> {
  const s = await load();
  $<HTMLInputElement>("backendUrl").value = s.backendUrl;
  $<HTMLInputElement>("token").value = s.token;
  $<HTMLInputElement>("useLlm").checked = s.useLlm;

  $("save").addEventListener("click", async () => {
    const next: Settings = {
      backendUrl: $<HTMLInputElement>("backendUrl").value.trim() || DEFAULT_SETTINGS.backendUrl,
      token: $<HTMLInputElement>("token").value.trim(),
      useLlm: $<HTMLInputElement>("useLlm").checked,
    };
    const host = new URL(next.backendUrl).hostname;
    if (!["127.0.0.1", "localhost"].includes(host)) return status("The backend must run on this machine (127.0.0.1).", false);
    await chrome.storage.local.set({ settings: next });
    try {
      await call(next, "/health");
      const p = await call(next, "/profile").then((r) => r.json(), () => null);
      status(p ? `Connected. Profile: ${p.identity.firstName} ${p.identity.lastName}` : "Connected, but no profile yet: import one below.");
    } catch (e) {
      status(`Saved, but the backend is not reachable: ${(e as Error).message}`, false);
    }
  });

  $<HTMLInputElement>("profileFile").addEventListener("change", async (ev) => {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const body = await file.text();
      JSON.parse(body);
      await call(await load(), "/profile", { method: "PUT", body, headers: { "content-type": "application/json" } });
      status("Profile imported.");
    } catch (e) {
      status(`Import failed: ${(e as Error).message}`, false);
    }
  });

  $<HTMLInputElement>("resumeFile").addEventListener("change", async (ev) => {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const q = new URLSearchParams({ kind: "resume", filename: file.name });
      await call(await load(), `/documents?${q}`, { method: "POST", body: file, headers: { "content-type": file.type || "application/octet-stream" } });
      status(`Resume "${file.name}" stored locally.`);
    } catch (e) {
      status(`Upload failed: ${(e as Error).message}`, false);
    }
  });
}

void init();
