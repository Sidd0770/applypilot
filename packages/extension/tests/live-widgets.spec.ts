import { expect, test } from "@playwright/test";
import { installSafetySpy, runPipelineInPage, safetyCounters, startStaticServer } from "./helpers";

let base = "";
let close: () => void = () => {};
test.beforeAll(async () => {
  const s = await startStaticServer();
  base = s.base;
  close = () => s.server.close();
});
test.afterAll(() => close());

async function open(page: import("@playwright/test").Page) {
  await installSafetySpy(page);
  await page.goto(`${base}/pages/live-widgets.html`);
  await page.waitForFunction(() => (document.getElementById("links-frame") as HTMLIFrameElement).contentDocument?.getElementById("li"));
  await page.addScriptTag({ url: `${base}/harness/harness.js` });
}

const appState = (page: import("@playwright/test").Page) => page.evaluate(() => JSON.parse(document.getElementById("state")!.textContent || "{}"));

test("sanity: plain el.value assignment is ignored by the React-like store", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const el = document.getElementById("fname") as HTMLInputElement;
    el.value = "Naive";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("blur"));
  });
  expect((await appState(page)).first_name).toBeUndefined();
});

test("fills React-like inputs, custom dropdowns, shadow DOM, iframe, hidden radios and file input", async ({ page }) => {
  await open(page);
  const { fields, results } = await runPipelineInPage(page, { fillReview: true });

  expect(fields.map((f: { label: string; widget: string }) => `${f.widget}:${f.label}`)).toEqual([
    "text:First name",
    "text:Last name",
    "combobox:Country",
    "combobox:School",
    "radio-group:Are you authorized to work in the US?",
    "file:Resume/CV",
    "text:Email address",
    "text:LinkedIn profile",
  ]);
  expect(results.filter((r: { ok: boolean }) => !r.ok)).toEqual([]);

  // values reached the app's state (not just the DOM)
  expect(await appState(page)).toMatchObject({
    first_name: "Jordan",
    last_name: "Rivera",
    email: "jordan.rivera@example.com",
    country: "United States of America", // alias match, not "…Minor Outlying Islands"
    school: "University of Texas at Austin", // options arrived asynchronously
    auth: "yes",
    resume: "Jordan_Rivera_Resume.pdf",
    linkedin: "https://www.linkedin.com/in/jordan-rivera-example",
  });
  // and survive blur re-renders
  await expect(page.locator("#fname")).toHaveValue("Jordan");

  // "Attach resume" button was NOT clicked; nothing submitted
  expect(await safetyCounters(page)).toEqual({ submits: 0, buttonClicks: 0 });
  expect(await page.evaluate(() => (window as unknown as { __appSubmits?: number }).__appSubmits ?? 0)).toBe(0);
});

test("a dropdown with no matching option is left empty, not half-typed", async ({ page }) => {
  await open(page);
  const res = await page.evaluate(async () => {
    const AP = (window as unknown as { ApplyPilot: any }).ApplyPilot;
    const fields = AP.extractFields(document);
    const country = fields.find((f: any) => f.label === "Country");
    return AP.fillFields(document, [{ fieldId: country.id, widget: "combobox", framePath: [], value: "Atlantis" }], { comboboxTimeoutMs: 600 });
  });
  expect(res[0]).toMatchObject({ ok: false });
  await expect(page.locator("#country-input")).toHaveValue("");
  expect((await appState(page)).country).toBeUndefined();
});

test("refuses passwords and consent checkboxes even if asked", async ({ page }) => {
  await page.setContent(`<label for=p>Password</label><input type=password id=p><label><input type=checkbox id=c> I agree</label>`);
  await page.addScriptTag({ url: `${base}/harness/harness.js` });
  const res = await page.evaluate(async () => {
    const AP = (window as unknown as { ApplyPilot: any }).ApplyPilot;
    const [pw, cb] = AP.extractFields(document);
    return AP.fillFields(document, [
      { fieldId: pw.id, widget: "password", framePath: [], value: "hunter2" },
      { fieldId: cb.id, widget: "checkbox", framePath: [], value: "true" },
    ]);
  });
  expect(res.map((r: { ok: boolean }) => r.ok)).toEqual([false, false]);
  await expect(page.locator("#p")).toHaveValue("");
  await expect(page.locator("#c")).not.toBeChecked();
});

// ---------------- Phase 7: Workday-style widgets ----------------

test("Workday-style page: listbox buttons opened by keyboard, search prompts, split dates, lone year boxes", async ({ page }) => {
  await installSafetySpy(page);
  await page.goto(`${base}/pages/workday-live.html`);
  await page.addScriptTag({ url: `${base}/harness/harness.js` });
  const { fields, proposals, results } = await runPipelineInPage(page, { fillReview: true });

  const failed = results.filter((r: { ok: boolean }) => !r.ok);
  expect(failed).toEqual([]);
  expect(await appState(page)).toEqual({
    country: "United States of America",
    state: "Texas",
    phoneCode: "United States of America (+1)",
    source: "LinkedIn", // saved answer, offered for review (filled here because the test fills review items)
    we1Title: "Machine Learning Intern",
    we1Company: "Lumen Analytics",
    we1FromMonth: "05",
    we1FromYear: "2024",
    we1ToMonth: "08",
    we1ToYear: "2024",
    school: "University of Texas at Austin",
    degree: "Bachelor's",
    edFrom: "2021",
    edTo: "2025",
  }); // no "device": Phone Device Type is not in the profile and never gets the phone number

  const device = fields.find((f: { label: string }) => f.label === "Phone Device Type");
  expect(proposals.find((p: { fieldId: string }) => p.fieldId === device.id)).toMatchObject({ value: null, status: "missing" });

  // buttons were opened with the keyboard, never clicked; page buttons untouched
  expect(await safetyCounters(page)).toEqual({ submits: 0, buttonClicks: 0 });
  expect(await page.evaluate(() => (window as unknown as { __appButtonClicks: number }).__appButtonClicks)).toBe(0);
});
