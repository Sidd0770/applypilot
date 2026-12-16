import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test, type BrowserContext, type Frame, type Page, type Worker } from "@playwright/test";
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
    // a closed local port as "Ollama": tests are deterministic and cover the model-unreachable paths
    env: { ...process.env, APPLYPILOT_DATA_DIR: dataDir, APPLYPILOT_PORT: String(port), OLLAMA_URL: "http://127.0.0.1:9" },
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
    // ats.test: a third origin the extension has no host permission for (embedded-form tests)
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--host-resolver-rules=MAP ats.test 127.0.0.1"],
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

/** Every opened form gets a unique URL, because fillTab finds the tab by URL. */
let opened = 0;
const formUrl = (name: string) => `${site.base}/forms/${name}.html?tab=${++opened}`;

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
  await page.goto(formUrl("greenhouse-basic"));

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
  await page.goto(formUrl("lever-basic"));
  const first = await fillTab(page.url());
  const second = await fillTab(page.url());
  expect(second.session.fields.map((f: { id: string }) => f.id)).toEqual(first.session.fields.map((f: { id: string }) => f.id));
  expect(await readControl(page, "input[name=name]")).toBe("Jordan Alex Rivera");
});

test("reports a clear error when the backend token is wrong", async () => {
  const page = await context.newPage();
  await page.goto(formUrl("lever-basic"));
  await sw.evaluate((settings) => chrome.storage.local.set({ settings }), { backendUrl, token: "wrong", useLlm: false });
  try {
    await expect(fillTab(page.url())).rejects.toThrow(/401/);
  } finally {
    await sw.evaluate((settings) => chrome.storage.local.set({ settings }), { backendUrl, token, useLlm: false });
  }
});

// ---------------- Phase 4: review side panel + profile editor ----------------

const extId = () => new URL(sw.url()).host;
const authed = () => ({ "x-applypilot-token": token });

test("review panel: fill a missing answer, remember it, skip one, log, and reuse it next time", async () => {
  const page = await context.newPage();
  await installSafetySpy(page);
  await page.goto(formUrl("greenhouse-basic"));
  const { session } = await fillTab(page.url());

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId()}/sidepanel.html?tabId=${session.tabId}`);
  await expect(panel.getByRole("heading", { name: /Not in your profile/ })).toBeVisible();
  await expect(panel.getByRole("heading", { name: /^Filled/ })).toBeVisible();

  const SALARY = "#job_application_answers_attributes_4_text_value";
  const COMPANY = "#job_application_answers_attributes_5_text_value";
  const salaryId = await page.getAttribute(SALARY, "data-applypilot-id");
  const companyId = await page.getAttribute(COMPANY, "data-applypilot-id");

  // type an answer the profile does not have, remember it, fill it on the page
  const salary = panel.locator(`li[data-field="${salaryId}"]`);
  await expect(salary).toHaveAttribute("data-group", "missing");
  await salary.getByRole("textbox").fill("$120,000");
  await salary.getByLabel(/Save to my profile as "Salary expectation"/).check();
  await salary.getByRole("button", { name: "Fill on page" }).click();
  await expect(salary).toHaveAttribute("data-group", "done");
  expect(await readControl(page, SALARY)).toBe("$120,000");
  await expect(page.locator(SALARY)).toHaveAttribute("data-applypilot-status", "fill");

  // skip another
  const company = panel.locator(`li[data-field="${companyId}"]`);
  await company.getByRole("button", { name: "Skip" }).click();
  await expect(company).toHaveAttribute("data-group", "skipped");
  expect(await readControl(page, COMPANY)).toBe("");

  // saved into the structured profile field, not as a loose answer
  const profile = await fetch(`${backendUrl}/profile`, { headers: authed() }).then((r) => r.json());
  expect(profile.preferences.salaryExpectation).toBe("$120,000");

  // log what was kept
  await panel.getByRole("button", { name: /log this application/ }).click();
  await expect(panel.getByText(/Logged \(#\d+\)/)).toBeVisible();
  const [latest] = await fetch(`${backendUrl}/log?limit=1`, { headers: authed() }).then((r) => r.json());
  expect(latest.entry.url).toBe(page.url());
  expect(latest.entry.final).toContainEqual({ fieldId: salaryId, value: "$120,000", action: "edited" });
  expect(latest.entry.final).toContainEqual({ fieldId: companyId, value: null, action: "skipped" });
  expect(latest.entry.final).toContainEqual(expect.objectContaining({ value: "Jordan", action: "accepted" }));

  expect(await safetyCounters(page)).toEqual({ submits: 0, buttonClicks: 0 });

  // next application: the saved answer is filled automatically from the profile
  const next = await context.newPage();
  await next.goto(formUrl("greenhouse-basic"));
  const again = await fillTab(next.url());
  expect(await readControl(next, SALARY)).toBe("$120,000");
  const p = again.session.proposals.find((x: { fieldId: string }) => x.fieldId === salaryId);
  expect(p).toMatchObject({ method: "rule", status: "fill" });
});

test("review panel never offers to fill passwords or consent boxes", async () => {
  const page = await context.newPage();
  await page.goto(formUrl("greenhouse-custom-q"));
  const { session } = await fillTab(page.url());
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId()}/sidepanel.html?tabId=${session.tabId}`);
  for (const sel of ["#consent", "#password_hidden"]) {
    const id = await page.getAttribute(sel, "data-applypilot-id");
    if (!id) continue; // not extracted at all is also fine
    const card = panel.locator(`li[data-field="${id}"]`);
    await card.locator(".head").click();
    await expect(card.getByRole("button", { name: /Fill on page/ })).toHaveCount(0);
  }
  await expect(page.locator("#consent")).not.toBeChecked();
});

test("profile editor: loads the profile, saves edits, explains validation errors", async () => {
  const opt = await context.newPage();
  await opt.goto(`chrome-extension://${extId()}/options.html`);
  const first = opt.locator("[id='identity.firstName']");
  await expect(first).toHaveValue("Jordan");

  await opt.locator("[id='identity.preferredName']").fill("Jordy");
  await opt.locator("#saveProfile").click();
  await expect(opt.locator("#status")).toHaveText("Profile saved.");
  let profile = await fetch(`${backendUrl}/profile`, { headers: authed() }).then((r) => r.json());
  expect(profile.identity.preferredName).toBe("Jordy");
  expect(profile.experience).toHaveLength(persona.experience.length); // untouched sections preserved

  // a required field left empty is rejected with a readable message, nothing saved
  await first.fill("");
  await opt.locator("#saveProfile").click();
  await expect(opt.locator("#status")).toContainText("identity.firstName");
  profile = await fetch(`${backendUrl}/profile`, { headers: authed() }).then((r) => r.json());
  expect(profile.identity.firstName).toBe("Jordan");
  await opt.getByRole("button", { name: "Discard changes" }).click();
  await expect(first).toHaveValue("Jordan");

  // list sections: add a project, leave a blank one, save
  await opt.getByRole("button", { name: "Education & experience" }).click();
  const projects = opt.locator("fieldset", { has: opt.locator("legend", { hasText: /^Projects$/ }) });
  await projects.getByRole("button", { name: "+ Add" }).click();
  await projects.getByRole("button", { name: "+ Add" }).click(); // stays blank: dropped on save
  await opt.locator(`[id='projects.${persona.projects.length}.name']`).fill("ApplyPilot");
  await opt.locator(`[id='projects.${persona.projects.length}.techStack']`).fill("TypeScript\nOllama");
  await opt.locator("#saveProfile").click();
  await expect(opt.locator("#status")).toHaveText("Profile saved.");
  profile = await fetch(`${backendUrl}/profile`, { headers: authed() }).then((r) => r.json());
  expect(profile.projects.at(-1)).toMatchObject({ name: "ApplyPilot", techStack: ["TypeScript", "Ollama"] });
  expect(profile.projects).toHaveLength(persona.projects.length + 1);
});

// ---------------- Phase 5: drafting + resume import (model unreachable in E2E; real models in pnpm eval:draft) ----------------

test("panel: open-ended questions get a draft button; a missing local model is reported, nothing is filled", async () => {
  const page = await context.newPage();
  await page.goto(formUrl("greenhouse-custom-q"));
  const { session } = await fillTab(page.url());
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId()}/sidepanel.html?tabId=${session.tabId}`);
  const whyId = await page.getAttribute("#q_why", "data-applypilot-id");
  const card = panel.locator(`li[data-field="${whyId}"]`);
  await expect(card).toHaveAttribute("data-group", "draft");
  await card.getByRole("button", { name: "Draft with local model" }).click();
  await expect(panel.getByRole("alert")).toContainText(/local model is not reachable/);
  expect(await readControl(page, "#q_why")).toBe("");
  // only open-ended fields get the button
  await expect(panel.getByRole("button", { name: "Draft with local model" })).toHaveCount(1);
});

test("options: import a PDF resume into an empty profile, review, apply, save (resume stored too)", async () => {
  await fetch(`${backendUrl}/profile`, { method: "DELETE", headers: authed() });
  const opt = await context.newPage();
  await opt.goto(`chrome-extension://${extId()}/options.html`);
  await expect(opt.locator("[id='identity.firstName']")).toHaveValue("");

  await opt.locator("#importResume").setInputFiles(join(REPO_ROOT, "fixtures", "profiles", "test-persona-resume.pdf"));
  const review = opt.locator("#importReview");
  await expect(review).toBeVisible({ timeout: 20_000 });
  await expect(review).toContainText("Jordan Alex Rivera");
  await expect(review).toContainText(/not reachable/); // model down: deterministic parts only
  await expect(review).toContainText("work authorization"); // says what is never imported

  // untick links: they must not be applied
  await review.locator("label", { hasText: "Links" }).getByRole("checkbox").uncheck();
  await opt.locator("#applyImport").click();
  await expect(opt.locator("[id='identity.firstName']")).toHaveValue("Jordan");
  await expect(opt.locator("[id='contact.email']")).toHaveValue("jordan.rivera@example.com");
  expect((await fetch(`${backendUrl}/profile`, { headers: authed() })).status).toBe(404); // nothing saved yet

  await opt.locator("#saveProfile").click();
  await expect(opt.locator("#status")).toContainText(/stored locally|Profile saved/);
  await expect.poll(async () => (await fetch(`${backendUrl}/profile`, { headers: authed() }).then((r) => r.json())).documents?.resume?.filename).toBe("test-persona-resume.pdf");
  const profile = await fetch(`${backendUrl}/profile`, { headers: authed() }).then((r) => r.json());
  expect(profile.identity).toMatchObject({ firstName: "Jordan", middleName: "Alex", lastName: "Rivera" });
  expect(profile.contact).toMatchObject({ phone: "+1 512 555 0142", address: { city: "Austin", state: "Texas" } });
  expect(profile.skills.languages).toEqual(["Python", "TypeScript", "SQL"]);
  expect(profile.links.linkedin).toBeUndefined(); // unticked
  expect(profile.workAuth).toEqual({ authorizedToWork: {} });
  expect(profile.eeo).toEqual({});
});

// ---------------- Phase 6: application forms embedded from another origin ----------------

/** the child frame of `page` loaded from `url` (waits for it to attach) */
async function frameByUrl(page: Page, url: string): Promise<Frame> {
  await expect.poll(() => page.frames().some((f) => f.url() === url)).toBe(true);
  return page.frames().find((f) => f.url() === url)!;
}

/** fixture served from a different origin than the 127.0.0.1 host page */
const otherOrigin = (host: string, path: string) => `http://${host}:${new URL(site.base).port}${path}`;

test("embedded cross-origin form: filled inside the frame, CAPTCHA frame untouched, panel edits reach the frame", async () => {
  const page = await context.newPage();
  await installSafetySpy(page);
  const frameSrc = otherOrigin("localhost", "/forms/greenhouse-basic.html"); // localhost is in host_permissions
  const captchaSrc = otherOrigin("localhost", "/pages/recaptcha/anchor.html");
  await page.goto(`${site.base}/pages/embed-host.html?tab=${++opened}&frame=${encodeURIComponent(frameSrc)}&captcha=${encodeURIComponent(captchaSrc)}`);
  const form = await frameByUrl(page, frameSrc);
  await form.waitForSelector("#first_name");
  const captcha = await frameByUrl(page, captchaSrc);
  await captcha.waitForSelector("#captcha_email");

  const { session } = await fillTab(page.url());

  expect(await readControl(form, "#first_name")).toBe("Jordan");
  expect(await readControl(form, "#email")).toBe("jordan.rivera@example.com");
  expect(await readControl(form, "#resume_file")).toMatch(/\.pdf$/); // stored resume attached (name depends on earlier tests)
  await expect(form.locator("#first_name")).toHaveAttribute("data-applypilot-status", "fill");
  // the host page's own field is extracted too (top frame); ids from different frames never collide
  const hostId = await page.getAttribute("#newsletter_email", "data-applypilot-id");
  expect(session.fields.find((f: { id: string }) => f.id === hostId)).toMatchObject({ label: "Get job alerts by email" });
  const ids = session.fields.map((f: { id: string }) => f.id);
  expect(new Set(ids).size).toBe(ids.length);
  const frameIds = new Set(session.fields.map((f: { frameId?: number }) => f.frameId ?? 0));
  expect(frameIds.size).toBe(2);
  expect(session.blockedOrigins).toBeUndefined();
  expect(session.page.jobDescription).toContain("warehouse robots");

  // CAPTCHA frame: not extracted, not filled, not tagged
  expect(await readControl(captcha, "#captcha_email")).toBe("");
  expect(await captcha.getAttribute("#captcha_email", "data-applypilot-id")).toBeNull();

  // panel: an answer typed for a field inside the frame is filled in that frame
  const SALARY = "#job_application_answers_attributes_4_text_value";
  const salaryId = await form.getAttribute(SALARY, "data-applypilot-id");
  expect(salaryId).toMatch(/^f\d+-\d+$/);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId()}/sidepanel.html?tabId=${session.tabId}`);
  const card = panel.locator(`li[data-field="${salaryId}"]`);
  await card.getByRole("textbox").fill("$130,000");
  await card.getByRole("button", { name: "Fill on page" }).click();
  await expect(card).toHaveAttribute("data-group", "done");
  expect(await readControl(form, SALARY)).toBe("$130,000");
  await expect(form.locator(SALARY)).toHaveAttribute("data-applypilot-status", "fill");

  for (const f of [page.mainFrame(), form]) expect(await safetyCounters(f)).toEqual({ submits: 0, buttonClicks: 0 });
});

test("embedded form from a site not allowed yet: nothing read there, panel asks for that one site", async () => {
  const page = await context.newPage();
  const frameSrc = otherOrigin("ats.test", "/forms/lever-basic.html");
  await page.goto(`${site.base}/pages/embed-host.html?tab=${++opened}&frame=${encodeURIComponent(frameSrc)}`);
  const form = await frameByUrl(page, frameSrc);
  await form.waitForSelector("input[name=name]");

  const { session, badge } = await fillTab(page.url());
  expect(session.blockedOrigins).toEqual([`http://ats.test:${new URL(site.base).port}`]);
  expect(session.fields.every((f: { frameId?: number }) => (f.frameId ?? 0) === 0)).toBe(true); // only the host page
  expect(await readControl(form, "input[name=name]")).toBe("");
  expect(await form.getAttribute("input[name=name]", "data-applypilot-id")).toBeNull();
  expect(badge).toMatch(/^\d+$|^✓$/); // host page had a field, so the usual count

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId()}/sidepanel.html?tabId=${session.tabId}`);
  await expect(panel.getByRole("status")).toContainText("embedded from ats.test");
  await expect(panel.getByRole("button", { name: /^Allow ats\.test:\d+ and fill$/ })).toBeVisible();
});

// ---------------- Phase 7: Workday ----------------

/** earlier tests replace the profile (resume import): start these from the full persona again */
async function resetPersona() {
  const r = await fetch(`${backendUrl}/profile`, { method: "PUT", headers: { ...authed(), "content-type": "application/json" }, body: JSON.stringify(persona) });
  expect(r.ok).toBe(true);
}

test("Workday: warns when the profile has more jobs than the page has blocks (never clicks Add Another)", async () => {
  await resetPersona();
  const page = await context.newPage();
  await installSafetySpy(page);
  await page.goto(formUrl("workday-hard"));
  const { session } = await fillTab(page.url());
  expect(session.warnings.join(" ")).toMatch(/2 jobs but this page has room for 1.*Add Another/);
  expect(await readControl(page, "#workExperience-1--startDate-month")).toBe("05");
  expect(await readControl(page, "#workExperience-1--startDate-year")).toBe("2024");
  expect(await readControl(page, "#education-1--lastYearAttended")).toBe("2025");
  expect(await safetyCounters(page)).toEqual({ submits: 0, buttonClicks: 0 });

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId()}/sidepanel.html?tabId=${session.tabId}`);
  await expect(panel.getByText(/room for 1/)).toBeVisible();
});

test("multi-page application: each page is filled on its own, the log covers all pages", async () => {
  await resetPersona();
  const page = await context.newPage();
  const url = (step: number) => `${site.base}/pages/wizard.html?tab=w${opened}&step=${step}`;
  ++opened;
  await page.goto(url(1));
  await fillTab(page.url());
  expect(await readControl(page, "#fn")).toBe("Jordan");

  await page.goto(url(2)); // the user clicked "Save and Continue" themselves
  const { session } = await fillTab(page.url());
  expect(await readControl(page, "#jt")).toBe("Machine Learning Intern");
  expect(session.earlierSteps).toHaveLength(1);

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId()}/sidepanel.html?tabId=${session.tabId}`);
  await expect(panel.getByText(/Page 2 of this application/)).toBeVisible();
  await panel.getByRole("button", { name: /log this application/ }).click();
  await expect(panel.getByText(/Logged \(#\d+\)/)).toBeVisible();
  const [latest] = await fetch(`${backendUrl}/log?limit=1`, { headers: authed() }).then((r) => r.json());
  expect(latest.entry.final).toContainEqual(expect.objectContaining({ fieldId: expect.stringMatching(/^s1:/), value: "Jordan" }));
  expect(latest.entry.final).toContainEqual(expect.objectContaining({ fieldId: expect.stringMatching(/^s2:/), value: "Machine Learning Intern" }));
});
