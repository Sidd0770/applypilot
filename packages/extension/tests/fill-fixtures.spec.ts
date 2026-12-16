import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { FORMS_DIR, installSafetySpy, norm, readControl, runPipelineInPage, safetyCounters, startStaticServer } from "./helpers";

interface ExpectedField {
  selector: string;
  value?: string;
  accept?: string[];
  empty?: boolean;
  openEnded?: boolean;
  skip?: boolean;
}

const fixtures = readdirSync(FORMS_DIR)
  .filter((f) => f.endsWith(".html"))
  .map((f) => f.replace(/\.html$/, ""));

let base = "";
let close: () => void = () => {};
test.beforeAll(async () => {
  const s = await startStaticServer();
  base = s.base;
  close = () => s.server.close();
});
test.afterAll(() => close());

for (const name of fixtures) {
  test(`fills ${name} in real Chromium and never submits`, async ({ page }) => {
    const expected = JSON.parse(readFileSync(join(FORMS_DIR, `${name}.expected.json`), "utf8")) as { fields: ExpectedField[] };
    await installSafetySpy(page);
    await page.goto(`${base}/forms/${name}.html`);
    const urlBefore = page.url();
    await page.addScriptTag({ url: `${base}/harness/harness.js` });

    const { fields, proposals, results } = await runPipelineInPage(page);
    // static fixtures have no JS, so their custom dropdowns cannot open: the only acceptable failure
    // (working dropdowns are covered by live-widgets.spec.ts)
    const comboIds = new Set(fields.filter((f: { widget: string }) => f.widget === "combobox").map((f: { id: string }) => f.id));
    const failed = results.filter((r: { ok: boolean; fieldId: string; reason?: string }) => !r.ok && !(comboIds.has(r.fieldId) && /^dropdown (showed no options|did not open from the keyboard)$/.test(r.reason ?? "")));
    expect(failed, JSON.stringify(failed)).toEqual([]);

    for (const e of expected.fields) {
      // split dates (Workday Month / Year boxes) are one field: read all boxes that share the id
      const parts = await page.$eval(e.selector, (el) => {
        const id = el.getAttribute("data-applypilot-id");
        const all = id ? Array.from(document.querySelectorAll(`[data-applypilot-id="${id}"]`)) : [];
        return all.length > 1 && all.every((x) => x.tagName === "INPUT" && (x as HTMLInputElement).type === "text") ? all.map((x) => (x as HTMLInputElement).value) : null;
      });
      const shown = parts ? (parts.every((v) => v === "") ? "" : parts.join("/")) : await readControl(page, e.selector);
      const isStaticCombobox = await page.$eval(e.selector, (el) => el.matches("[role=combobox], [aria-haspopup=listbox], input[data-automation-id=searchBox]"));
      if (e.value !== undefined) {
        // which proposal belongs to this element, and was it auto-fill?
        const fieldId = await page.$eval(e.selector, (el) => el.getAttribute("data-applypilot-id"));
        const p = proposals.find((x: { fieldId: string }) => x.fieldId === fieldId);
        if (p?.status !== "fill" || isStaticCombobox) {
          // review / missing fields stay untouched by an auto-fill run
          expect(shown, `${name} ${e.selector} should be untouched`).toBe("");
          continue;
        }
        expect([e.value, ...(e.accept ?? [])].map(norm), `${name} ${e.selector}`).toContain(norm(shown));
      } else {
        // empty / open-ended / skip: nothing may be written
        expect(shown, `${name} ${e.selector} must stay empty`).toBe("");
      }
    }

    expect(await safetyCounters(page)).toEqual({ submits: 0, buttonClicks: 0 });
    expect(page.url()).toBe(urlBefore);
  });
}
