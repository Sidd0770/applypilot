import { matchOption } from "@applypilot/shared/normalize";
import type { ExtractedField, FieldOption, Proposal } from "@applypilot/shared";
import { FIELD_ATTR } from "./extract";

export interface FileData {
  name: string;
  mime: string;
  base64: string;
}

export interface FillItem {
  fieldId: string;
  widget: ExtractedField["widget"];
  framePath: number[];
  value: string | null;
  values?: string[];
  file?: FileData;
  /** split date boxes (see ExtractedField.dateParts): value is "MM/YYYY"-style, one segment per part */
  dateParts?: ExtractedField["dateParts"];
}

export interface FillResult {
  fieldId: string;
  ok: boolean;
  reason?: string;
  /** what the page shows after filling (read back) */
  finalValue?: string;
}

export interface FillOptions {
  /** how long to wait for a custom dropdown's options to render */
  comboboxTimeoutMs?: number;
}

export function toFillItem(field: ExtractedField, p: Proposal, file?: FileData): FillItem {
  const item: FillItem = { fieldId: field.id, widget: field.widget, framePath: field.framePath, value: p.value };
  if (p.values) item.values = p.values;
  if (field.dateParts) item.dateParts = field.dateParts;
  if (file) item.file = file;
  return item;
}

// ---------- locating elements again (document, open shadow roots, same-origin iframes) ----------

function frameDoc(doc: Document, framePath: number[]): Document | null {
  let d: Document | null = doc;
  for (const idx of framePath) {
    const frame = d?.querySelectorAll("iframe")[idx] as HTMLIFrameElement | undefined;
    try {
      d = frame?.contentDocument ?? null;
    } catch {
      return null;
    }
  }
  return d;
}

function queryDeep(root: Document | ShadowRoot, selector: string, out: Element[] = []): Element[] {
  root.querySelectorAll(selector).forEach((e) => out.push(e));
  root.querySelectorAll("*").forEach((host) => {
    const sr = (host as Element & { shadowRoot: ShadowRoot | null }).shadowRoot;
    if (sr) queryDeep(sr, selector, out);
  });
  return out;
}

export function findFieldElements(doc: Document, fieldId: string, framePath: number[] = []): Element[] {
  const d = frameDoc(doc, framePath);
  return d ? queryDeep(d, `[${FIELD_ATTR}="${fieldId.replace(/"/g, "")}"]`) : [];
}

// ---------- user-like value setting ----------

type ValueEl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/**
 * Set .value through the prototype setter. React (and similar) install an instance-level value
 * tracker; assigning el.value directly updates the tracker so the framework ignores the input
 * event. The prototype setter bypasses it, exactly like real typing does.
 */
function setNativeValue(el: ValueEl, value: string): void {
  let proto: object | null = Object.getPrototypeOf(el);
  while (proto) {
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc?.set) {
      desc.set.call(el, value);
      return;
    }
    proto = Object.getPrototypeOf(proto);
  }
  el.value = value;
}

function fire(el: Element, type: string, init: EventInit = { bubbles: true }): void {
  const view = el.ownerDocument.defaultView ?? window;
  const Ctor =
    type === "input" ? view.InputEvent : type.startsWith("mouse") || type === "click" ? view.MouseEvent : type.startsWith("pointer") ? (view.PointerEvent ?? view.MouseEvent) : type.startsWith("key") ? view.KeyboardEvent : view.Event;
  el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, composed: true, ...init }));
}

/** Clicking is only allowed on form controls and listbox options — never buttons, links or submits. */
function assertSafeClick(el: Element): void {
  const isControl = el.matches("input[type=radio], input[type=checkbox]");
  const isOption = el.matches("[role=option], [role=option] *");
  if (!isControl && !isOption) throw new Error(`refusing to click <${el.tagName.toLowerCase()}>`);
  if (el.closest("button, a[href], [type=submit], [type=image], [role=button]") && !isOption) throw new Error("refusing to click inside a button/link");
}

function safeClick(el: HTMLElement): void {
  assertSafeClick(el);
  el.click();
}

function typeInto(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  el.focus();
  fire(el, "focus", { bubbles: false });
  setNativeValue(el, value);
  fire(el, "input");
  fire(el, "change");
}

function blur(el: HTMLElement): void {
  el.blur();
  fire(el, "blur", { bubbles: false });
  fire(el, "focusout");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- widget handlers ----------

function fillText(el: HTMLInputElement | HTMLTextAreaElement, value: string): FillResult & { fieldId: "" } {
  typeInto(el, value);
  blur(el);
  const ok = el.value === value;
  return { fieldId: "", ok, finalValue: el.value, ...(ok ? {} : { reason: "page changed or rejected the value" }) };
}

function fillSelect(el: HTMLSelectElement, value: string): FillResult & { fieldId: "" } {
  if (!Array.from(el.options).some((o) => o.value === value)) return { fieldId: "", ok: false, reason: `no option with value "${value}"` };
  el.focus();
  setNativeValue(el, value);
  fire(el, "input");
  fire(el, "change");
  blur(el);
  const ok = el.value === value;
  return { fieldId: "", ok, finalValue: el.selectedOptions[0]?.textContent?.trim() ?? el.value, ...(ok ? {} : { reason: "selection did not stick" }) };
}

function fillChoices(members: HTMLInputElement[], wanted: string[], exclusive: boolean): FillResult & { fieldId: "" } {
  const missing = wanted.filter((w) => !members.some((m) => m.value === w));
  if (missing.length) return { fieldId: "", ok: false, reason: `no option with value ${missing.join(", ")}` };
  for (const m of members) {
    const should = wanted.includes(m.value);
    if (exclusive ? should && !m.checked : m.checked !== should) safeClick(m);
  }
  const checked = members.filter((m) => m.checked).map((m) => m.value);
  const ok = wanted.every((w) => checked.includes(w)) && (exclusive || checked.length === wanted.length);
  return { fieldId: "", ok, finalValue: checked.join(", "), ...(ok ? {} : { reason: "page did not keep the choice" }) };
}

function fillFile(el: HTMLInputElement, file: FileData): FillResult & { fieldId: "" } {
  const view = el.ownerDocument.defaultView ?? window;
  const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
  const dt = new view.DataTransfer();
  dt.items.add(new view.File([bytes], file.name, { type: file.mime }));
  el.files = dt.files;
  fire(el, "input");
  fire(el, "change");
  const ok = el.files?.[0]?.name === file.name;
  return { fieldId: "", ok, finalValue: el.files?.[0]?.name ?? "", ...(ok ? {} : { reason: "file was not attached" }) };
}

function visibleOptions(el: Element): HTMLElement[] {
  const root = el.getRootNode() as Document | ShadowRoot;
  const listId = el.getAttribute("aria-controls") ?? el.getAttribute("aria-owns");
  const list = listId ? root.querySelector(`[id="${listId}"]`) : null;
  const scope: ParentNode = list ?? root;
  return Array.from(scope.querySelectorAll<HTMLElement>("[role=option]")).filter((o) => o.getAttribute("aria-disabled") !== "true" && !o.closest("[hidden]"));
}

/** Split date boxes: one segment of the value per input, in page order. */
function fillDateParts(parts: HTMLInputElement[], kinds: NonNullable<FillItem["dateParts"]>, value: string): FillResult & { fieldId: "" } {
  const segs = value.split("/");
  if (segs.length !== kinds.length || parts.length !== kinds.length) return { fieldId: "", ok: false, reason: `date "${value}" does not fit ${kinds.join("/")} boxes` };
  parts.forEach((el, i) => {
    typeInto(el, segs[i]!);
    blur(el);
  });
  const final = parts.map((p) => p.value).join("/");
  const ok = final === value;
  return { fieldId: "", ok, finalValue: final, ...(ok ? {} : { reason: "page changed or rejected the date" }) };
}

async function waitForOptions(el: Element, before: Set<HTMLElement>, timeoutMs: number): Promise<HTMLElement[]> {
  let options: HTMLElement[] = [];
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    options = visibleOptions(el);
    const fresh = options.some((o) => !before.has(o));
    if (options.length && (fresh || Date.now() - start > 300)) break;
    await sleep(40);
  }
  return options;
}

/**
 * Button that opens a listbox (Workday "Select One"). The button is never clicked: it is focused and
 * opened with the keyboard (ArrowDown, as ARIA listbox buttons support), then the matching option is clicked.
 */
async function fillListboxButton(el: HTMLElement, value: string, timeoutMs: number): Promise<FillResult & { fieldId: "" }> {
  const before = new Set(visibleOptions(el));
  el.focus();
  fire(el, "keydown", { key: "ArrowDown", code: "ArrowDown", bubbles: true } as KeyboardEventInit);
  let options = await waitForOptions(el, before, Math.min(timeoutMs, 600));
  if (!options.length) {
    fire(el, "keydown", { key: "Enter", code: "Enter", bubbles: true } as KeyboardEventInit);
    options = await waitForOptions(el, before, timeoutMs);
  }
  const asOptions: FieldOption[] = options.map((o, i) => ({ value: String(i), label: (o.textContent ?? "").trim() }));
  const hit = matchOption(value, asOptions);
  if (!hit) {
    fire(el, "keydown", { key: "Escape", code: "Escape", bubbles: true } as KeyboardEventInit);
    return { fieldId: "", ok: false, reason: options.length ? `no dropdown option matches "${value}"` : "dropdown did not open from the keyboard" };
  }
  const opt = options[Number(hit.option.value)]!;
  assertSafeClick(opt);
  for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) fire(opt, t);
  await sleep(0);
  const shown = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  const ok = shown.includes(hit.option.label);
  return { fieldId: "", ok, finalValue: shown, ...(ok ? {} : { reason: "the dropdown did not keep the choice" }) };
}

/** Custom dropdown (React-select / ARIA combobox): type to filter, wait for options, click the matching one. */
async function fillCombobox(el: HTMLInputElement, value: string, timeoutMs: number): Promise<FillResult & { fieldId: "" }> {
  const before = new Set(visibleOptions(el));
  typeInto(el, value);
  fire(el, "keydown", { key: "ArrowDown", bubbles: true } as KeyboardEventInit);
  // Workday search prompts search on Enter (a synthetic keydown cannot submit a form)
  if (el.matches("input[data-automation-id=searchBox]")) fire(el, "keydown", { key: "Enter", code: "Enter", bubbles: true } as KeyboardEventInit);
  // wait until the list re-renders for what we typed (new option nodes), or settle after 300 ms
  const options = await waitForOptions(el, before, timeoutMs);
  const asOptions: FieldOption[] = options.map((o, i) => ({ value: String(i), label: (o.textContent ?? "").trim() }));
  const hit = matchOption(value, asOptions);
  if (!hit) {
    // do not leave half-typed text behind
    setNativeValue(el, "");
    fire(el, "input");
    fire(el, "keydown", { key: "Escape", bubbles: true } as KeyboardEventInit);
    blur(el);
    return { fieldId: "", ok: false, reason: options.length ? `no dropdown option matches "${value}"` : "dropdown showed no options" };
  }
  const opt = options[Number(hit.option.value)]!;
  assertSafeClick(opt);
  for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) fire(opt, t);
  await sleep(0);
  return { fieldId: "", ok: true, finalValue: hit.option.label };
}

/**
 * Fill fields like a user would. Never submits, never clicks buttons, never touches passwords
 * or single (consent-style) checkboxes. Each result is read back from the page.
 */
export async function fillFields(doc: Document, items: FillItem[], opts: FillOptions = {}): Promise<FillResult[]> {
  const results: FillResult[] = [];
  for (const item of items) {
    const res = await fillOne(doc, item, opts).catch((e: Error) => ({ fieldId: item.fieldId, ok: false, reason: e.message }));
    results.push({ ...res, fieldId: item.fieldId });
  }
  return results;
}

async function fillOne(doc: Document, item: FillItem, opts: FillOptions): Promise<FillResult> {
  const fail = (reason: string): FillResult => ({ fieldId: item.fieldId, ok: false, reason });
  if (item.widget === "password") return fail("passwords are never filled");
  if (item.widget === "checkbox") return fail("single checkboxes (consent) are left to the user");
  const members = findFieldElements(doc, item.fieldId, item.framePath);
  const el = members[0];
  if (!el) return fail("field no longer on the page");
  if ((el as HTMLInputElement).disabled || (el as HTMLInputElement).readOnly) return fail("field is disabled or read-only");

  if (item.widget === "file") {
    if (!item.file) return fail("no file provided");
    return { ...fillFile(el as HTMLInputElement, item.file), fieldId: item.fieldId };
  }
  if (item.widget === "checkbox-group") {
    return { ...fillChoices(members as HTMLInputElement[], item.values ?? [], false), fieldId: item.fieldId };
  }
  if (item.value === null) return fail("no value to fill");
  if (item.dateParts?.length) return { ...fillDateParts(members as HTMLInputElement[], item.dateParts, item.value), fieldId: item.fieldId };
  if (item.widget === "combobox" && el.tagName === "BUTTON") {
    return { ...(await fillListboxButton(el as HTMLElement, item.value, opts.comboboxTimeoutMs ?? 1500)), fieldId: item.fieldId };
  }
  switch (item.widget) {
    case "select":
      return { ...fillSelect(el as HTMLSelectElement, item.value), fieldId: item.fieldId };
    case "radio-group":
      return { ...fillChoices(members as HTMLInputElement[], [item.value], true), fieldId: item.fieldId };
    case "combobox":
      return { ...(await fillCombobox(el as HTMLInputElement, item.value, opts.comboboxTimeoutMs ?? 1500)), fieldId: item.fieldId };
    default:
      return { ...fillText(el as HTMLInputElement | HTMLTextAreaElement, item.value), fieldId: item.fieldId };
  }
}

// ---------- review highlights ----------

const COLORS: Record<string, string> = { fill: "#16a34a", review: "#d97706", missing: "#dc2626", draft: "#2563eb", skipped: "#6b7280" };

/** Outline fields by status so the user can see what needs attention. Restores previous outlines on clear. */
export function highlightFields(doc: Document, entries: { fieldId: string; framePath: number[]; status: string }[]): void {
  for (const e of entries) {
    for (const el of findFieldElements(doc, e.fieldId, e.framePath)) {
      const h = el as HTMLElement;
      if (!h.hasAttribute("data-applypilot-prev-outline")) h.setAttribute("data-applypilot-prev-outline", h.style.outline);
      h.style.outline = `2px solid ${COLORS[e.status] ?? COLORS.review}`;
      h.style.outlineOffset = "2px";
      h.setAttribute("data-applypilot-status", e.status);
    }
  }
}

export function clearHighlights(doc: Document): void {
  for (const el of queryDeep(doc, "[data-applypilot-status]")) {
    const h = el as HTMLElement;
    h.style.outline = h.getAttribute("data-applypilot-prev-outline") ?? "";
    h.style.outlineOffset = "";
    h.removeAttribute("data-applypilot-prev-outline");
    h.removeAttribute("data-applypilot-status");
  }
}
