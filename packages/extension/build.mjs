import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const dist = `${root}dist`;
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const common = { bundle: true, target: "chrome116", sourcemap: "linked", legalComments: "none", logLevel: "warning" };

await Promise.all([
  build({ ...common, entryPoints: [`${root}src/content/index.ts`], outfile: `${dist}/content.js`, format: "iife" }),
  build({ ...common, entryPoints: [`${root}src/background/service-worker.ts`], outfile: `${dist}/background.js`, format: "esm" }),
  build({ ...common, entryPoints: [`${root}src/options/options.ts`], outfile: `${dist}/options.js`, format: "esm" }),
  build({ ...common, entryPoints: [`${root}src/test-harness.ts`], outfile: `${root}tests/.harness/harness.js`, format: "iife" }),
]);

cpSync(`${root}public`, dist, { recursive: true });
for (const f of ["content.js", "background.js", "options.js"]) {
  console.log(`${f.padEnd(14)} ${(statSync(`${dist}/${f}`).size / 1024).toFixed(1)} KB`);
}
