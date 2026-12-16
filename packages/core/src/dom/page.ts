export interface PageInfo {
  url: string;
  title: string;
  /** best-effort job description text, used for drafting answers (Phase 5) */
  jobDescription?: string;
  platform?: string;
}

const JD_SELECTORS = [
  "[data-qa=job-description]",
  "#content .job-description",
  ".job-description",
  "[class*=jobDescription]",
  "[data-automation-id=jobPostingDescription]",
  "#content",
  ".posting-page .section-wrapper",
  "main",
];

export function detectPlatform(url: string, doc: Document): string | undefined {
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  })();
  if (/greenhouse\.io$/.test(host) || doc.querySelector("#application_form, #grnhse_app")) return "greenhouse";
  if (/lever\.co$/.test(host) || doc.querySelector(".application-question")) return "lever";
  if (/myworkdayjobs\.com$|workday\.com$/.test(host) || doc.querySelector("[data-automation-id]")) return "workday";
  if (/ashbyhq\.com$/.test(host)) return "ashby";
  return undefined;
}

export function pageInfo(doc: Document, maxChars = 4000): PageInfo {
  const url = doc.location?.href ?? "";
  const info: PageInfo = { url, title: doc.title };
  for (const sel of JD_SELECTORS) {
    const el = doc.querySelector(sel);
    const text = el?.textContent?.replace(/\s+/g, " ").trim();
    if (text && text.length > 80) {
      info.jobDescription = text.slice(0, maxChars);
      break;
    }
  }
  const platform = detectPlatform(url, doc);
  if (platform) info.platform = platform;
  return info;
}
