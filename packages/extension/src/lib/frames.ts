import type { EmbeddedFrame, PageInfo } from "@applypilot/core/dom";
import type { ExtractedField } from "@applypilot/shared";

/**
 * Multi-frame plumbing (Phase 6). The content script runs in every frame Chrome lets us inject into
 * (the top page via activeTab, other origins only after the user allowed them). Each frame extracts
 * its own fields; same-origin child frames are covered by their parent's extraction instead.
 */

export const TOP_FRAME = 0;

/** What one frame answered to ap:extract. */
export interface FrameExtract {
  frameId: number;
  /** frame is covered by an ancestor's extraction, or is a CAPTCHA: contributes nothing */
  skip?: boolean;
  fields: ExtractedField[];
  page: PageInfo;
  /** cross-origin iframes this frame embeds */
  embedded: EmbeddedFrame[];
}

/** data-applypilot-id prefix per frame: top keeps the plain "f1" ids, frame 12 gets "f12-1". */
export const idPrefixFor = (frameId: number) => (frameId === TOP_FRAME ? "f" : `f${frameId}-`);

export const frameOf = (f: { frameId?: number | undefined }) => f.frameId ?? TOP_FRAME;

export interface MergedExtract {
  fields: ExtractedField[];
  page: PageInfo;
  /** origins of embedded frames we could not read (no permission yet) */
  blockedOrigins: string[];
}

/** Combine per-frame extractions: fields in frame order, page info from the top with gaps filled from frames that had fields. */
export function mergeFrames(frames: FrameExtract[]): MergedExtract {
  const sorted = [...frames].sort((a, b) => a.frameId - b.frameId);
  const top = sorted.find((f) => f.frameId === TOP_FRAME);
  const live = sorted.filter((f) => !f.skip);
  const fields = live.flatMap((f) => f.fields.map((x) => (f.frameId === TOP_FRAME ? x : { ...x, frameId: f.frameId })));

  const page: PageInfo = top ? { ...top.page } : { url: "", title: "" };
  for (const f of live) {
    if (f.frameId === TOP_FRAME || !f.fields.length) continue;
    if (!page.jobDescription && f.page.jobDescription) page.jobDescription = f.page.jobDescription;
    if (!page.platform && f.page.platform) page.platform = f.page.platform;
  }

  const covered = new Set(sorted.map((f) => originOf(f.page.url)).filter(Boolean));
  const blocked = new Set<string>();
  for (const f of sorted) for (const e of f.embedded) if (!covered.has(e.origin)) blocked.add(e.origin);
  return { fields, page, blockedOrigins: [...blocked].sort() };
}

export function originOf(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : "";
  } catch {
    return "";
  }
}

/** Host permission pattern for one origin (any port is fine: patterns ignore it). */
export function originPattern(origin: string): string {
  const u = new URL(origin);
  return `${u.protocol}//${u.hostname}/*`;
}

/** Group things by the frame they belong to, preserving order. */
export function byFrame<T>(items: T[], frame: (item: T) => number): Map<number, T[]> {
  const out = new Map<number, T[]>();
  for (const it of items) {
    const k = frame(it);
    const list = out.get(k);
    if (list) list.push(it);
    else out.set(k, [it]);
  }
  return out;
}

/** Origins the user granted at runtime (optional permissions), excluding the backend hosts from the manifest. */
export function grantedSites(origins: string[] | undefined): string[] {
  return (origins ?? []).filter((o) => !/^https?:\/\/(127\.0\.0\.1|localhost)\//.test(o) && o !== "<all_urls>").sort();
}
