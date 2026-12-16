import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test, type BrowserContext, type Worker } from "@playwright/test";
import { EXT_ROOT, installSafetySpy, persona, readControl, REPO_ROOT, safetyCounters, startStaticServer } from "./helpers";

/**
 * End-to-end: the built MV3 extension in Chromium + the real backend (rules only, no Ollama needed).
 * Drives the same runFill() the toolbar button and Alt+Shift+F call.
 */

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

let backend: ChildProcess;
let backendUrl = "";
let token = "";
let dataDir = "";
let site: { base: string; close: () => void };
let context: BrowserContext;
let sw: Worker;

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "applypilot-e2e-"));
  const port = await freePort();
  backendUrl = `http://127.0.0.1:${port}`;
  backend = spawn(process.execPath, ["--import", "tsx", join(REPO_ROOT, "packages", "backend", "src", "main.ts")], {
    cwd: REPO_ROOT,
    env: { ...process.env, APPLYPILOT_DATA_DIR: dataDir, APPLYPILOT_PORT: String(port) },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${backendUrl}/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  token = readFileSync(join(dataDir, "token"), "utf8").trim();
  const h = { "x-applypilot-token": token };
  await fetch(`${backendUrl}/profile`, { method: "PUT", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify(persona) });
  const up = await fetch(`${backendUrl}/documents?kind=resume&filename=Jordan_Rivera_Resume.pdf`, {
    method: "POST",
    headers: { ...h, "content-type": "application/pdf" },
    body: Buffer.from("%PDF-1.4 e2e resume"),
  });
  expect(up.status).toBe(201);

  const s = await startStaticServer();
  site = { base: s.base, close: () => s.server.close() };

  const ext = join(EXT_ROOT, "dist");
  context = await chromium.launchPersistentContext("", {
    channel: "chromium", // new headless mode supports extensions
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await sw.evaluate((settings) => chrome.storage.local.set({ settings }), { backendUrl, token, useLlm: false });
});

test.afterAll(async () => {
  await context?.close();
  site?.close();
  if (backend && backend.exitCode === null) {
    const exited = new Promise((r) => backend.once("exit", r));
    backend.kill();
    await exited;
  }
  // Windows releases the SQLite file handle slightly after exit
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

async function fillTab(url: string) {
  return sw.evaluate(async (u) => {
    const [tab] = await chrome.tabs.query({ url: u });
    const session = await (globalThis as any).__applypilot.runFill(tab!.id);
    const badge = await chrome.action.getBadgeText({ tabId: tab!.id });
    return { session, badge };
  }, url);
}

test("toolbar fill: extracts, maps via the local backend, fills, highlights, never submits", async () => {
  const page = await context.newPage();
  await installSafetySpy(page);
  await page.goto(`${site.base}/forms/greenhouse-basic.html`);

  const { session, badge } = await fillTab(page.url());

  expect(await readControl(page, "#first_name")).toBe("Jordan");
  expect(await readControl(page, "#email")).toBe("jordan.rivera@example.com");
  expect(await readControl(page, "#job_application_answers_attributes_0_text_value")).toBe("https://www.linkedin.com/in/jordan-rivera-example");
  expect(await readControl(page, "#resume_file")).toBe("Jordan_Rivera_Resume.pdf"); // fetched from the backend, attached via DataTransfer
  // not in profile → left empty and highlighted red
  expect(await readControl(page, "#job_application_answers_attributes_4_text_value")).toBe("");
  await expect(page.locator("#job_application_answers_attributes_4_text_value")).toHaveAttribute("data-applypilot-status", "missing");
  await expect(page.locator("#first_name")).toHaveAttribute("data-applypilot-status", "fill");

  expect(session.results.every((r: { ok: boolean }) => r.ok)).toBe(true);
  const attention = session.proposals.filter((p: { status: string }) => !["fill", "skipped"].includes(p.status)).length;
  expect(badge).toBe(String(attention));
  expect(await safetyCounters(page)).toEqual({ submits: 0, buttonClicks: 0 });

  // stored for the review panel
  const stored = await sw.evaluate((id) => chrome.storage.session.get(`session:${id}`), session.tabId);
  expect(Object.values(stored)[0]).toMatchObject({ url: page.url() });
});

test("re-running on the same page is idempotent", async () => {
  const page = await context.newPage();
  await page.goto(`${site.base}/forms/lever-basic.html`);
  const first = await fillTab(page.url());
  const second = await fillTab(page.url());
  expect(second.session.fields.map((f: { id: string }) => f.id)).toEqual(first.session.fields.map((f: { id: string }) => f.id));
  expect(await readControl(page, "input[name=name]")).toBe("Jordan Alex Rivera");
});

test("reports a clear error when the backend token is wrong", async () => {
  const page = await context.newPage();
  await page.goto(`${site.base}/forms/lever-basic.html`);
  await sw.evaluate((settings) => chrome.storage.local.set({ settings }), { backendUrl, token: "wrong", useLlm: false });
  try {
    await expect(fillTab(page.url())).rejects.toThrow(/401/);
  } finally {
    await sw.evaluate((settings) => chrome.storage.local.set({ settings }), { backendUrl, token, useLlm: false });
  }
});
