import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { Frame, Page } from "@playwright/test";

export const EXT_ROOT = fileURLToPath(new URL("../", import.meta.url));
export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const FORMS_DIR = join(REPO_ROOT, "fixtures", "forms");

const ROUTES: Record<string, string> = {
  "/forms/": FORMS_DIR,
  "/pages/": join(EXT_ROOT, "tests", "pages"),
  "/harness/": join(EXT_ROOT, "tests", ".harness"),
};
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json" };

/** Static server for fixture pages on 127.0.0.1 (random port). */
export async function startStaticServer(): Promise<{ base: string; server: Server }> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const prefix = Object.keys(ROUTES).find((p) => url.pathname.startsWith(p));
    if (!prefix) return void res.writeHead(404).end();
    const rel = normalize(decodeURIComponent(url.pathname.slice(prefix.length)));
    if (rel.startsWith("..")) return void res.writeHead(403).end();
    try {
      const body = readFileSync(join(ROUTES[prefix]!, rel));
      res.writeHead(200, { "content-type": TYPES[extname(rel)] ?? "application/octet-stream" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  return { base: `http://127.0.0.1:${port}`, server };
}

export const persona = JSON.parse(readFileSync(join(REPO_ROOT, "fixtures", "profiles", "test-persona.json"), "utf8"));
export const RESUME = { name: "Jordan_Rivera_Resume.pdf", mime: "application/pdf", base64: Buffer.from("%PDF-1.4 test resume").toString("base64") };

/** Record anything that could submit the form or click a button. Must run before page scripts. */
export async function installSafetySpy(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __submits: number; __buttonClicks: number };
    w.__submits = 0;
    w.__buttonClicks = 0;
    document.addEventListener(
      "submit",
      (e) => {
        w.__submits++;
        e.preventDefault();
      },
      true,
    );
    document.addEventListener(
      "click",
      (e) => {
        if ((e.target as Element | null)?.closest?.("button, [type=submit], [type=button], a[href]")) w.__buttonClicks++;
      },
      true,
    );
    for (const m of ["submit", "requestSubmit"] as const) {
      HTMLFormElement.prototype[m] = function () {
        w.__submits++;
      };
    }
  });
}

export async function safetyCounters(page: Page | Frame): Promise<{ submits: number; buttonClicks: number }> {
  return page.evaluate(() => {
    const w = window as unknown as { __submits: number; __buttonClicks: number };
    return { submits: w.__submits, buttonClicks: w.__buttonClicks };
  });
}

/** Run extract → map → fill in the page with the same core code the content script uses. */
export async function runPipelineInPage(page: Page, opts: { fillReview?: boolean } = {}) {
  return page.evaluate(
    async ({ persona, resume, fillReview }) => {
      const AP = (window as unknown as { ApplyPilot: any }).ApplyPilot;
      const fields = AP.extractFields(document, { checkLayout: true });
      const proposals = await AP.mapFields(fields, AP.parseProfile(persona));
      const byId = new Map(fields.map((f: any) => [f.id, f]));
      const items = proposals
        .filter((p: any) => (p.status === "fill" || (fillReview && p.status === "review")) && (p.value !== null || p.values))
        .map((p: any) => {
          const f: any = byId.get(p.fieldId);
          return AP.toFillItem(f, p, f.widget === "file" ? resume : undefined);
        });
      const results = await AP.fillFields(document, items);
      return { fields, proposals, results };
    },
    { persona, resume: RESUME, fillReview: opts.fillReview ?? false },
  );
}

/** What the page currently shows for a control (value, chosen option label, checked labels, file name). */
export async function readControl(page: Page | Frame, selector: string): Promise<string> {
  return page.evaluate((sel) => {
    const els = Array.from(document.querySelectorAll(sel)) as HTMLInputElement[];
    const el = els[0] as any;
    if (!el) return "<missing>";
    const labelOf = (i: Element) => (i.closest("label")?.textContent ?? "").replace(/\s+/g, " ").trim();
    if (el.tagName === "SELECT") return el.value === "" ? "" : (el.selectedOptions[0]?.textContent ?? "").trim();
    if (el.type === "radio" || (el.type === "checkbox" && els.length > 1)) return els.filter((e) => e.checked).map(labelOf).join(", ");
    if (el.type === "checkbox") return el.checked ? "checked" : "";
    if (el.type === "file") return el.files?.[0]?.name ?? "";
    if (el.type === "password") return el.value;
    return el.value;
  }, selector);
}

export const norm = (s: string) => s.replace(/\/+$/, "").replace(/\s+/g, " ").trim().toLowerCase();
