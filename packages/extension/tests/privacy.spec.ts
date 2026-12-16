import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { EXT_ROOT } from "./helpers";

const dist = join(EXT_ROOT, "dist");

test("built extension contains no non-local network endpoints", () => {
  const offenders: string[] = [];
  for (const f of readdirSync(dist).filter((f) => /\.(js|html|json)$/.test(f))) {
    const text = readFileSync(join(dist, f), "utf8");
    for (const m of text.matchAll(/\b(?:https?|wss?):\/\/[^\s"'`)<>]+/g)) {
      const url = m[0];
      if (/^(?:https?|wss?):\/\/(127\.0\.0\.1|localhost)(?:[:/]|$)/.test(url)) continue;
      if (/^http:\/\/www\.w3\.org\//.test(url)) continue; // XML namespace constants, not requests
      offenders.push(`${f}: ${url}`);
    }
  }
  expect(offenders).toEqual([]);
});

test("manifest requests no broad host access and no remote code", () => {
  const m = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
  expect(m.manifest_version).toBe(3);
  expect(m.host_permissions).toEqual(["http://127.0.0.1/*", "http://localhost/*"]);
  expect(JSON.stringify(m)).not.toMatch(/<all_urls>|\*:\/\/\*\//);
  expect(m.permissions).toEqual(["activeTab", "scripting", "storage", "sidePanel"]);
  expect(m.content_scripts).toBeUndefined(); // injected only when the user asks
  expect(m.content_security_policy).toBeUndefined(); // default MV3 CSP: no remote/eval code
});
