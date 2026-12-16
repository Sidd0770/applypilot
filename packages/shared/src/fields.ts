import { z } from "zod";

export const WidgetKind = z.enum([
  "text", // input text/email/tel/url/number/date…
  "textarea",
  "select", // native <select>
  "combobox", // custom dropdown (role=combobox / React-select style)
  "radio-group",
  "checkbox", // single checkbox
  "checkbox-group",
  "file",
  "password", // extracted only so it can be explicitly skipped
]);
export type WidgetKind = z.infer<typeof WidgetKind>;

export const FieldOptionSchema = z.object({
  value: z.string(),
  label: z.string(),
});
export type FieldOption = z.infer<typeof FieldOptionSchema>;

export const ExtractedFieldSchema = z.object({
  /** stable within one extraction; also written to the element as data-applypilot-id */
  id: z.string(),
  widget: WidgetKind,
  /** input type attribute for text-like widgets (email, tel, url, date, number…) */
  inputType: z.string().optional(),
  label: z.string(),
  name: z.string().optional(),
  domId: z.string().optional(),
  autocomplete: z.string().optional(),
  placeholder: z.string().optional(),
  required: z.boolean(),
  options: z.array(FieldOptionSchema).default([]),
  /** nearest section heading / legend, e.g. "Work Experience 2" */
  section: z.string().optional(),
  /** helper / description text near the field (truncated) */
  helpText: z.string().optional(),
  maxLength: z.number().int().positive().optional(),
  /** a date split over several inputs (Workday month / year boxes), in page order; all parts share the field id */
  dateParts: z.array(z.enum(["month", "day", "year"])).optional(),
  /** frame path: indices of same-origin iframes from the top document; [] = top */
  framePath: z.array(z.number().int()).default([]),
  /** Chrome frame id of the document the field was extracted from (cross-origin iframes); absent = top frame */
  frameId: z.number().int().nonnegative().optional(),
  inShadowDom: z.boolean().default(false),
  /** non-empty value already present on the page */
  currentValue: z.string().optional(),
});
export type ExtractedField = z.infer<typeof ExtractedFieldSchema>;
