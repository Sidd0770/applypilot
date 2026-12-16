import { describe, expect, it } from "vitest";
import type { ExtractedField } from "@applypilot/shared";
import { byFrame, frameOf, grantedSites, idPrefixFor, mergeFrames, originOf, originPattern, type FrameExtract } from "./frames";

const field = (id: string, label: string): ExtractedField => ({ id, widget: "text", label, required: false, options: [], framePath: [], inShadowDom: false });

const top: FrameExtract = {
  frameId: 0,
  fields: [field("f1", "Email")],
  page: { url: "https://careers.acme.example/jobs/42", title: "Engineer at Acme" },
  embedded: [{ origin: "https://boards.greenhouse.io", url: "https://boards.greenhouse.io/embed/job_app?for=acme" }],
};

describe("mergeFrames", () => {
  it("tags fields from child frames with their frame id and keeps top fields untagged", () => {
    const gh: FrameExtract = {
      frameId: 7,
      fields: [field("f7-1", "First name")],
      page: { url: "https://boards.greenhouse.io/embed/job_app?for=acme", title: "", jobDescription: "Build things".repeat(10), platform: "greenhouse" },
      embedded: [],
    };
    const m = mergeFrames([gh, top]);
    expect(m.fields.map((f) => [f.id, f.frameId])).toEqual([
      ["f1", undefined],
      ["f7-1", 7],
    ]);
    // the page is the top page; job description / platform come from the frame that holds the form
    expect(m.page).toMatchObject({ url: top.page.url, title: "Engineer at Acme", platform: "greenhouse" });
    expect(m.page.jobDescription).toContain("Build things");
    expect(m.blockedOrigins).toEqual([]);
  });

  it("reports embedded origins that no injected frame covers", () => {
    expect(mergeFrames([top]).blockedOrigins).toEqual(["https://boards.greenhouse.io"]);
  });

  it("ignores frames that answered skip (same-origin children, CAPTCHA) but counts them as reachable", () => {
    const covered: FrameExtract = { frameId: 3, skip: true, fields: [field("f3-1", "x")], page: { url: "https://boards.greenhouse.io/x", title: "" }, embedded: [] };
    const m = mergeFrames([top, covered]);
    expect(m.fields.map((f) => f.id)).toEqual(["f1"]);
    expect(m.blockedOrigins).toEqual([]);
  });

  it("keeps the top page's job description over a frame's", () => {
    const t = { ...top, page: { ...top.page, jobDescription: "top jd" } };
    const f: FrameExtract = { frameId: 2, fields: [field("f2-1", "a")], page: { url: "https://x.example/", title: "", jobDescription: "frame jd" }, embedded: [] };
    expect(mergeFrames([t, f]).page.jobDescription).toBe("top jd");
  });
});

describe("helpers", () => {
  it("prefixes ids per frame so they never collide", () => {
    expect(idPrefixFor(0)).toBe("f");
    expect(idPrefixFor(12)).toBe("f12-");
  });

  it("builds a host permission pattern for one origin (port dropped, scheme kept)", () => {
    expect(originPattern("https://boards.greenhouse.io")).toBe("https://boards.greenhouse.io/*");
    expect(originPattern("http://ats.test:8123")).toBe("http://ats.test/*");
  });

  it("only treats http(s) URLs as origins", () => {
    expect(originOf("https://a.example/x?y")).toBe("https://a.example");
    expect(originOf("about:blank")).toBe("");
    expect(originOf("chrome-extension://abc/x.html")).toBe("");
  });

  it("groups items by frame in order", () => {
    const g = byFrame([{ id: "a" }, { id: "b", frameId: 4 }, { id: "c" }], frameOf);
    expect([...g.entries()].map(([k, v]) => [k, v.map((x) => x.id)])).toEqual([
      [0, ["a", "c"]],
      [4, ["b"]],
    ]);
  });

  it("lists user-granted sites without the backend hosts from the manifest", () => {
    expect(grantedSites(["http://127.0.0.1/*", "http://localhost/*", "https://jobs.lever.co/*", "https://boards.greenhouse.io/*"])).toEqual([
      "https://boards.greenhouse.io/*",
      "https://jobs.lever.co/*",
    ]);
  });
});
