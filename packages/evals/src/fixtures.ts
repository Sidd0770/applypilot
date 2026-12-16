import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ProfileSchema, type Profile } from "@applypilot/shared";
import { Window } from "happy-dom";

export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const FIXTURES_DIR = join(REPO_ROOT, "fixtures");

export interface ExpectedField {
  selector: string;
  key?: string;
  value?: string;
  /** other acceptable values */
  accept?: string[];
  /** correct behaviour is to leave the field empty (value not in profile) */
  empty?: boolean;
  /** open-ended question: correct behaviour is a draft */
  openEnded?: boolean;
  /** must be skipped (password, consent) */
  skip?: boolean;
  note?: string;
}

export interface Expected {
  platform: string;
  description?: string;
  fields: ExpectedField[];
  /** selectors that must never be extracted (captcha, hidden, buttons) */
  mustNotExtract?: string[];
}

export interface Fixture {
  name: string;
  html: string;
  expected: Expected;
}

export function loadFixtures(dir = join(FIXTURES_DIR, "forms")): Fixture[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".html"))
    .sort()
    .map((f) => {
      const name = f.replace(/\.html$/, "");
      return {
        name,
        html: readFileSync(join(dir, f), "utf8"),
        expected: JSON.parse(readFileSync(join(dir, `${name}.expected.json`), "utf8")) as Expected,
      };
    });
}

export function loadPersona(): Profile {
  return ProfileSchema.parse(JSON.parse(readFileSync(join(FIXTURES_DIR, "profiles", "test-persona.json"), "utf8")));
}

/** Parse HTML into a happy-dom document with scripts and subresources disabled. */
export function htmlToDocument(html: string): { document: Document; close: () => Promise<void> } {
  const window = new Window({
    url: "http://localhost/",
    settings: {
      disableJavaScriptEvaluation: true,
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      disableIframePageLoading: true,
    },
  });
  window.document.write(html);
  return { document: window.document as unknown as Document, close: () => window.happyDOM.close() };
}
