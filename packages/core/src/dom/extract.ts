import type { ExtractedField, FieldOption, WidgetKind } from "@applypilot/shared";

export const FIELD_ATTR = "data-applypilot-id";

export interface ExtractOptions {
  /** in a real browser, also treat zero-size / display:none (computed) elements as hidden */
  checkLayout?: boolean;
  maxHelpText?: number;
  /** prefix for data-applypilot-id values, so ids stay unique across frames extracted separately (default "f") */
  idPrefix?: string;
}

type Root = Document | ShadowRoot;

const SKIP_INPUT_TYPES = new Set(["hidden", "submit", "button", "reset", "image"]);
const CAPTCHA_CONTAINER = ".g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey], [data-hcaptcha-widget-id]";
const CAPTCHA_NAME_RE = /captcha|turnstile/i;
const CAPTCHA_FRAME_RE = /recaptcha|hcaptcha|challenges\.cloudflare|turnstile|captcha/i;
const HEADING_SEL = "h1,h2,h3,h4,h5,h6,legend,[role=heading]";

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

function attrSelectorValue(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function byId(root: Root, id: string): Element | null {
  return root.querySelector(`[id="${attrSelectorValue(id)}"]`);
}

/** Visible text of an element, excluding form controls (option lists inside a wrapping label etc.). */
function textOf(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll("select, option, textarea, input, button, script, style, [aria-hidden=true]").forEach((n) => n.remove());
  return clean(clone.textContent);
}

/** File inputs, radios and checkboxes are routinely hidden themselves (display:none, opacity 0) behind
 *  styled labels or an "Attach" button; only a hidden *container* means the field is not in use. */
const SELF_HIDDEN_OK = "input[type=file], input[type=radio], input[type=checkbox]";

function isHidden(el: Element, checkLayout: boolean): boolean {
  const selfHiddenOk = el.matches(SELF_HIDDEN_OK);
  const start = selfHiddenOk ? el.parentElement : el;
  if (start?.closest("[hidden], [aria-hidden=true]")) return true;
  for (let n: Element | null = start; n; n = n.parentElement) {
    const style = (n as HTMLElement).style;
    if (style && (style.display === "none" || style.visibility === "hidden")) return true;
  }
  if (checkLayout && !selfHiddenOk) {
    const view = el.ownerDocument.defaultView;
    const cs = view?.getComputedStyle(el);
    if (cs && (cs.display === "none" || cs.visibility === "hidden")) return true;
    if (el.getClientRects().length === 0) return true;
  }
  return false;
}

function isCaptcha(el: Element): boolean {
  if (el.closest(CAPTCHA_CONTAINER)) return true;
  const name = el.getAttribute("name") ?? "";
  const id = el.getAttribute("id") ?? "";
  return CAPTCHA_NAME_RE.test(name) || CAPTCHA_NAME_RE.test(id);
}

function stripMarkers(s: string): string {
  return clean(s.replace(/[*✱]/g, " ").replace(/\(required\)|\brequired\b$/i, " "));
}

function hasRequiredMarker(raw: string): boolean {
  return /[*✱]/.test(raw);
}

/** Label text near a control that has no explicit label: walk up, look at previous siblings. */
function nearbyLabel(el: Element): string {
  const CONTROL = "input, select, textarea, button, [role=combobox]";
  let node: Element | null = el;
  for (let depth = 0; node && depth < 4; depth++) {
    let sib = node.previousElementSibling;
    while (sib) {
      // a neighbouring control means that text belongs to another field; a heading is a section title
      if (sib.matches(CONTROL) || sib.querySelector(CONTROL) || sib.matches(HEADING_SEL)) return "";
      const t = textOf(sib);
      if (t) return t.length <= 250 ? t : "";
      sib = sib.previousElementSibling;
    }
    node = node.parentElement;
    if (!node || /^(FORM|BODY|SECTION|MAIN|FIELDSET)$/.test(node.tagName)) break;
  }
  return "";
}

function humanize(s: string): string {
  return clean(
    s
      .replace(/\[|\]/g, " ")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/[_\-.]+/g, " "),
  );
}

interface LabelResult {
  text: string;
  raw: string;
}

function resolveLabel(el: Element, root: Root, group: Element[] | null): LabelResult {
  const pick = (raw: string): LabelResult | null => (clean(raw) ? { raw, text: stripMarkers(raw) } : null);

  const labelledby = el.getAttribute("aria-labelledby");
  if (labelledby) {
    const raw = labelledby
      .split(/\s+/)
      .map((id) => byId(root, id))
      .filter((n): n is Element => !!n)
      .map(textOf)
      .join(" ");
    const r = pick(raw);
    if (r) return r;
  }

  if (group) {
    // radio / checkbox group: the question is the fieldset legend or text above the group
    const fs = el.closest("fieldset");
    const legend = fs?.querySelector("legend");
    if (legend) {
      const r = pick(textOf(legend));
      if (r) return r;
    }
    const rg = el.closest("[role=radiogroup],[role=group]");
    const rgl = rg?.getAttribute("aria-labelledby");
    if (rgl) {
      const r = pick(rgl.split(/\s+/).map((id) => byId(root, id)).filter((n): n is Element => !!n).map(textOf).join(" "));
      if (r) return r;
    }
    // climb above the element that contains all the group's members
    let container: Element | null = el.parentElement;
    while (container && !group.every((g) => container!.contains(g))) container = container.parentElement;
    const r = container ? pick(nearbyLabel(container)) : null;
    if (r) return r;
  }

  const id = el.getAttribute("id");
  if (id && !group) {
    const lab = root.querySelector(`label[for="${attrSelectorValue(id)}"]`);
    if (lab) {
      const r = pick(textOf(lab));
      if (r) return r;
    }
  }

  if (!group) {
    const wrapping = el.closest("label");
    if (wrapping) {
      const r = pick(textOf(wrapping));
      if (r) return r;
    }
  }

  const aria = pick(el.getAttribute("aria-label") ?? "");
  if (aria) return aria;

  if (!group) {
    const near = pick(nearbyLabel(el));
    if (near) return near;
  }

  const ph = pick(el.getAttribute("placeholder") ?? "");
  if (ph) return ph;
  const title = pick(el.getAttribute("title") ?? "");
  if (title) return title;
  return { raw: "", text: humanize(el.getAttribute("name") ?? el.getAttribute("id") ?? "") };
}

function optionLabelFor(input: Element, root: Root): string {
  const id = input.getAttribute("id");
  if (id) {
    const lab = root.querySelector(`label[for="${attrSelectorValue(id)}"]`);
    if (lab) return textOf(lab);
  }
  const wrap = input.closest("label");
  if (wrap) return textOf(wrap);
  const next = input.nextElementSibling;
  if (next) return textOf(next);
  return clean(input.getAttribute("value"));
}

/** nearest heading / legend before the element in document order (headings are in document order) */
function sectionFor(el: Element, headings: Element[], ownLegend: Element | null): string | undefined {
  let best: Element | undefined;
  for (const h of headings) {
    if (h === ownLegend) continue;
    if (h.compareDocumentPosition(el) & 4 /* FOLLOWING */) best = h;
    else break;
  }
  const t = best ? textOf(best) : "";
  return t ? t.slice(0, 120) : undefined;
}

function helpTextFor(el: Element, root: Root, max: number): string | undefined {
  const describedby = el.getAttribute("aria-describedby");
  let t = "";
  if (describedby) {
    t = describedby
      .split(/\s+/)
      .map((id) => byId(root, id))
      .filter((n): n is Element => !!n)
      .map(textOf)
      .join(" ");
  }
  if (!t) {
    const next = el.nextElementSibling;
    if (next && /help|hint|description|instructions/i.test(next.getAttribute("class") ?? "")) t = textOf(next);
  }
  return t ? t.slice(0, max) : undefined;
}

class IdAllocator {
  private next = 1;
  constructor(
    doc: Document,
    private readonly prefix: string,
  ) {
    const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\d+)$`);
    doc.querySelectorAll(`[${FIELD_ATTR}]`).forEach((n) => {
      const m = re.exec(n.getAttribute(FIELD_ATTR) ?? "");
      if (m) this.next = Math.max(this.next, Number(m[1]) + 1);
    });
  }
  idFor(els: Element[]): string {
    const existing = els[0]?.getAttribute(FIELD_ATTR);
    const id = existing ?? `${this.prefix}${this.next++}`;
    for (const e of els) e.setAttribute(FIELD_ATTR, id);
    return id;
  }
}

// ---------- split dates (Workday month / year boxes) ----------

type DatePart = "month" | "day" | "year";

/** Which part of a split date an input is, if any. */
function datePartOf(el: Element): DatePart | undefined {
  if (el.tagName !== "INPUT") return undefined;
  const auto = /dateSection(Month|Day|Year)/i.exec(el.getAttribute("data-automation-id") ?? "");
  if (auto) return auto[1]!.toLowerCase() as DatePart;
  const aria = clean(el.getAttribute("aria-label")).toLowerCase();
  if (aria === "month" || aria === "day" || aria === "year") return aria;
  const ph = clean(el.getAttribute("placeholder")).toUpperCase();
  if (ph === "MM") return "month";
  if (ph === "DD") return "day";
  if (ph === "YYYY" || ph === "YY") return "year";
  return undefined;
}

/** The other inputs of the same split date: the nearest ancestor (≤ 3 up) holding 2-3 date parts. */
function datePartGroup(el: Element): Element[] | null {
  let node = el.parentElement;
  for (let depth = 0; node && depth < 3; depth++, node = node.parentElement) {
    const parts = Array.from(node.querySelectorAll("input")).filter((i) => datePartOf(i));
    if (parts.length >= 2 && parts.length <= 3 && new Set(parts.map(datePartOf)).size === parts.length) return parts;
    if (parts.length > 3) return null;
  }
  return null;
}

function datePartLabel(parts: Element[], root: Root): LabelResult {
  for (const part of parts) {
    const id = part.getAttribute("id");
    const lab = id ? root.querySelector(`label[for="${attrSelectorValue(id)}"]`) : null;
    const t = lab ? textOf(lab) : "";
    if (t) return { raw: t, text: stripMarkers(t) };
  }
  return resolveLabel(parts[0]!, root, parts);
}

/** Dropdowns that are a button opening a listbox (Workday "Select One"). Never clicked: opened by keyboard. */
const LISTBOX_BUTTON = "button[aria-haspopup=listbox]:not([type=submit])";
/** Workday's searchable "prompt" pickers ("How did you hear about us?"). */
const SEARCH_PROMPT = "input[data-automation-id=searchBox]";
const PLACEHOLDER_TEXT_RE = /^(select( one)?|choose( one)?|please select)\b|^-+/i;

interface Ctx {
  opts: Required<ExtractOptions>;
  ids: IdAllocator;
  out: ExtractedField[];
}

function walkRoot(root: Root, framePath: number[], inShadow: boolean, ctx: Ctx): void {
  const headings = Array.from(root.querySelectorAll(HEADING_SEL));
  const seenGroups = new Set<string>();
  const controls = root.querySelectorAll(`input, select, textarea, [role=combobox]:not(input), ${LISTBOX_BUTTON}`);
  const seenDateParts = new Set<Element>();

  for (const el of Array.from(controls)) {
    const tag = el.tagName;
    const type = (el.getAttribute("type") ?? (tag === "INPUT" ? "text" : "")).toLowerCase();
    if (tag === "INPUT" && SKIP_INPUT_TYPES.has(type)) continue;
    if (isCaptcha(el) || isHidden(el, ctx.opts.checkLayout)) continue;
    // an inner input of a non-input combobox wrapper is handled with its wrapper
    if (tag === "INPUT" && el.parentElement?.closest("[role=combobox]:not(input)")) continue;

    let widget: WidgetKind;
    let group: Element[] | null = null;
    const name = el.getAttribute("name") ?? undefined;

    // a date split over month / day / year boxes is one field; all its inputs share the id
    if (seenDateParts.has(el)) continue;
    // a lone year box (Workday education "From" / "To") is a one-part date: it gets "2025", not "2025-05"
    const dateParts = datePartOf(el) ? (datePartGroup(el) ?? (datePartOf(el) === "year" ? [el] : null)) : null;
    if (dateParts) {
      dateParts.forEach((d) => seenDateParts.add(d));
      const label = datePartLabel(dateParts, root);
      const values = dateParts.map((d) => clean((d as HTMLInputElement).value));
      const field: ExtractedField = {
        id: ctx.ids.idFor(dateParts),
        widget: "text",
        label: label.text,
        required: dateParts.some((m) => m.hasAttribute("required") || m.getAttribute("aria-required") === "true") || hasRequiredMarker(label.raw),
        options: [],
        dateParts: dateParts.map((d) => datePartOf(d)!),
        framePath,
        inShadowDom: inShadow,
      };
      const domId = el.getAttribute("id");
      if (domId) field.domId = domId;
      const section = sectionFor(el, headings, null);
      if (section) field.section = section;
      if (values.every(Boolean)) field.currentValue = values.join("/");
      ctx.out.push(field);
      continue;
    }

    if (tag === "BUTTON") widget = "combobox";
    else if (tag === "SELECT") widget = "select";
    else if (tag === "TEXTAREA") widget = "textarea";
    else if (el.getAttribute("role") === "combobox" || el.getAttribute("aria-autocomplete") === "list" || el.matches(SEARCH_PROMPT) || el.getAttribute("aria-haspopup") === "listbox") widget = "combobox";
    else if (type === "password") widget = "password";
    else if (type === "file") widget = "file";
    else if (type === "radio" || type === "checkbox") {
      const key = `${type}:${name ?? el.getAttribute("id")}`;
      if (name) {
        if (seenGroups.has(key)) continue;
        seenGroups.add(key);
        const scope = el.closest("form") ?? root;
        group = Array.from(scope.querySelectorAll(`input[type=${type}][name="${attrSelectorValue(name)}"]`)).filter(
          (g) => !isHidden(g, ctx.opts.checkLayout),
        );
      } else group = [el];
      if (type === "radio") widget = "radio-group";
      else if (group.length > 1) widget = "checkbox-group";
      else {
        widget = "checkbox";
        group = null;
      }
    } else widget = "text";

    const members = group ?? [el];
    const label = resolveLabel(el, root, group);
    const options: FieldOption[] = [];
    if (widget === "select") {
      for (const o of Array.from((el as HTMLSelectElement).querySelectorAll("option"))) {
        options.push({ value: o.getAttribute("value") ?? clean(o.textContent), label: clean(o.textContent) });
      }
    } else if (group) {
      for (const g of group) options.push({ value: g.getAttribute("value") ?? "on", label: optionLabelFor(g, root) });
    } else if (widget === "combobox") {
      const listId = el.getAttribute("aria-controls") ?? el.getAttribute("aria-owns");
      const list = listId ? byId(root, listId) : null;
      list?.querySelectorAll("[role=option]").forEach((o) => {
        options.push({ value: o.getAttribute("data-value") ?? clean(o.textContent), label: clean(o.textContent) });
      });
    }

    const required =
      members.some((m) => m.hasAttribute("required") || m.getAttribute("aria-required") === "true") || hasRequiredMarker(label.raw);

    let currentValue: string | undefined;
    if (group) {
      const checked = group.filter((g) => (g as HTMLInputElement).checked).map((g) => g.getAttribute("value") ?? "on");
      currentValue = checked.length ? checked.join(", ") : undefined;
    } else if (widget === "checkbox") {
      currentValue = (el as HTMLInputElement).checked ? "true" : undefined;
    } else if (tag === "BUTTON") {
      const shown = textOf(el);
      currentValue = shown && !PLACEHOLDER_TEXT_RE.test(shown) ? shown : undefined;
    } else if (widget !== "file" && widget !== "password" && "value" in el) {
      currentValue = clean((el as HTMLInputElement).value) || undefined;
    }

    const ownLegend = group ? (el.closest("fieldset")?.querySelector("legend") ?? null) : null;
    const maxLen = Number(el.getAttribute("maxlength"));
    const field: ExtractedField = {
      id: ctx.ids.idFor(members),
      widget,
      label: label.text,
      required,
      options,
      framePath,
      inShadowDom: inShadow,
    };
    if (widget === "text" && type !== "text") field.inputType = type;
    if (name) field.name = name;
    const domId = el.getAttribute("id");
    if (domId) field.domId = domId;
    const ac = el.getAttribute("autocomplete");
    if (ac && ac !== "off" && ac !== "on") field.autocomplete = ac;
    const ph = el.getAttribute("placeholder");
    if (ph) field.placeholder = clean(ph);
    const section = sectionFor(el, headings, ownLegend);
    if (section) field.section = section;
    const help = helpTextFor(el, root, ctx.opts.maxHelpText);
    if (help) field.helpText = help;
    if (Number.isInteger(maxLen) && maxLen > 0) field.maxLength = maxLen;
    if (currentValue) field.currentValue = currentValue;
    ctx.out.push(field);
  }

  // open shadow roots
  for (const host of Array.from(root.querySelectorAll("*"))) {
    const sr = (host as Element & { shadowRoot: ShadowRoot | null }).shadowRoot;
    if (sr && !isCaptcha(host)) walkRoot(sr, framePath, true, ctx);
  }

  // same-origin iframes (cross-origin ones throw or return null and are skipped)
  const frames = Array.from(root.querySelectorAll("iframe"));
  frames.forEach((frame, i) => {
    const src = frame.getAttribute("src") ?? "";
    if (CAPTCHA_FRAME_RE.test(src) || isCaptcha(frame)) return;
    let doc: Document | null = null;
    try {
      doc = (frame as HTMLIFrameElement).contentDocument;
    } catch {
      doc = null;
    }
    if (doc?.body) walkRoot(doc, [...framePath, i], inShadow, ctx);
  });
}

/**
 * Extract fillable fields from a document. Tags each control with data-applypilot-id so the
 * filler can find it again. Skips hidden inputs, buttons, CAPTCHA widgets and hidden fields.
 */
export function extractFields(doc: Document, options: ExtractOptions = {}): ExtractedField[] {
  const ctx: Ctx = {
    opts: { checkLayout: options.checkLayout ?? false, maxHelpText: options.maxHelpText ?? 200, idPrefix: options.idPrefix ?? "f" },
    ids: new IdAllocator(doc, options.idPrefix ?? "f"),
    out: [],
  };
  walkRoot(doc, [], false, ctx);
  return ctx.out;
}

/** A cross-origin iframe this document embeds: its fields can only be read by a script running inside it. */
export interface EmbeddedFrame {
  /** origin of the frame's src, e.g. https://boards.greenhouse.io */
  origin: string;
  url: string;
}

/**
 * True for URLs of CAPTCHA widgets (reCAPTCHA, hCaptcha, Turnstile): never extracted, never filled.
 * Only host and path count, so a page whose query string merely mentions "captcha" is not refused.
 */
export function isCaptchaUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return CAPTCHA_FRAME_RE.test(u.hostname + u.pathname);
  } catch {
    return CAPTCHA_FRAME_RE.test(url);
  }
}

/**
 * Cross-origin http(s) iframes in a document, its open shadow roots and its same-origin iframes.
 * CAPTCHA frames are left out. With checkLayout, invisible or tiny frames (trackers, ads) are left out too.
 */
export function embeddedFrames(doc: Document, options: { checkLayout?: boolean; minSize?: number } = {}): EmbeddedFrame[] {
  const out = new Map<string, EmbeddedFrame>();
  const minSize = options.minSize ?? 60;
  const visit = (root: Root, own: Document) => {
    const ownOrigin = own.location?.origin;
    for (const frame of Array.from(root.querySelectorAll("iframe"))) {
      const src = frame.getAttribute("src") ?? "";
      if (!src || isCaptcha(frame)) continue;
      let url: URL;
      try {
        url = new URL(src, own.baseURI);
      } catch {
        continue;
      }
      if (isCaptchaUrl(url.href)) continue;
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      if (url.origin === ownOrigin) {
        let inner: Document | null = null;
        try {
          inner = (frame as HTMLIFrameElement).contentDocument;
        } catch {
          inner = null;
        }
        if (inner?.body) visit(inner, inner);
        continue;
      }
      if (options.checkLayout) {
        if (isHidden(frame, true)) continue;
        const r = frame.getBoundingClientRect();
        if (r.width < minSize || r.height < minSize) continue;
      }
      if (!out.has(url.href)) out.set(url.href, { origin: url.origin, url: url.href });
    }
    for (const host of Array.from(root.querySelectorAll("*"))) {
      const sr = (host as Element & { shadowRoot: ShadowRoot | null }).shadowRoot;
      if (sr && !isCaptcha(host)) visit(sr, own);
    }
  };
  visit(doc, doc);
  return [...out.values()];
}
