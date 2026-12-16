# ApplyPilot

Local-first job-application autofill agent: Chrome MV3 extension + localhost backend + local LLMs (Ollama).
Portfolio project for Applied AI / AI Engineer roles — code quality, tests and measurable evals matter.

## Hard constraints (never violate)

- **No paid or cloud AI APIs.** All inference is local via Ollama (or llama.cpp). Target hardware: RTX 3050 laptop, 4 GB VRAM → models ≤ ~4B params, 4-bit quantized, 2–4k context.
- **User data never leaves the machine.** No telemetry, no analytics, no external network calls. Backend binds to `127.0.0.1` only.
- **Never auto-submit a form.** Never call `submit()`/`requestSubmit()`, never click submit buttons.
- **Never fill passwords. Never touch CAPTCHAs** (reCAPTCHA / hCaptcha / Turnstile elements are excluded from extraction).
- **Never invent facts.** Values come only from the profile (or user-approved answer bank). If a value is not in the profile, the field is left empty and flagged `missing`. LLMs *select* profile keys / dropdown options; they never generate factual values. Open-ended answers are always `draft` and require review.
- Legal consent checkboxes are never auto-checked; they are flagged for review.
- Ask before adding heavy dependencies.

## Stack

- TypeScript everywhere, pnpm workspaces (pnpm 9, Node ≥ 22.12), ESM.
- Packages export `src/index.ts` directly (no build step for internal packages); run with `tsx`, test with `vitest`.
- `zod` for schemas, `fastify` for the backend, `better-sqlite3` **v12** (v13 has no Windows prebuilds for Node 22.12 and no MSVC is installed).
- `happy-dom` for DOM tests/evals; Playwright from Phase 3.

## Packages

| Package | Purpose |
|---|---|
| `packages/shared` | zod schemas + types: `Profile`, `ExtractedField`, `Proposal`, API contracts; profile-key registry (`getProfileValue`); text/option normalization |
| `packages/core` | DOM- and Node-agnostic pipeline: `dom/extract` (fields from document, open shadow roots, same-origin iframes), `match/rules` (deterministic matcher), `match/pipeline` (rules → answer bank → [LLM] → gating) |
| `packages/backend` | Fastify on 127.0.0.1: `/profile`, `/map-fields`, `/log`, `/health`; SQLite store; token auth (`x-applypilot-token`) |
| `packages/evals` | Runs pipeline on `fixtures/forms/*.html` vs `*.expected.json`; writes markdown reports to `packages/evals/reports/` |
| `packages/extension` | MV3: on-demand content script (extract/fill/highlight), service worker (`runFill`), options page; esbuild |

## Field-mapping pipeline

1. Extract fields (label, type, options, required, section, name/id/autocomplete, widget kind). Each element gets a `data-applypilot-id`.
2. Deterministic rules (autocomplete → name/id → label synonyms) → profile key. Then answer-bank similarity match.
3. Unresolved fields → LLM in small batches with only a relevant profile slice, JSON-schema constrained with an enum of candidate keys/options + `NONE` (Phase 2).
4. Every `Proposal` carries `value`, `confidence` (0–1), `source`, `method` (`rule | memory | llm | rag | none`), `status` (`fill | review | draft | missing | skipped`).
5. Gating: confidence ≥ 0.85 → `fill`; lower → `review`; open-ended → `draft`; no profile value → `missing` with `value: null`.

## Commands

```sh
pnpm install
pnpm test               # all vitest suites
pnpm typecheck          # tsc in every package
pnpm eval               # rule-only baseline → packages/evals/reports/latest.md
pnpm eval --systems "rules,ollama:qwen3:4b,ollama:qwen3:4b+noverify"   # model benchmark (needs `ollama serve`)
pnpm eval:resume --systems "naive:qwen3:4b,pipeline:rules"   # resume-only benchmark: model writes answers from resume text alone
pnpm eval:import --models "qwen3:4b"    # resume import: facts recovered from the fake resume PDF vs ground truth
pnpm eval:draft --models "qwen3:4b"     # open-ended drafting: unsupported claims, trap questions, specificity
pnpm build              # extension → packages/extension/dist (load unpacked in chrome://extensions)
pnpm test:e2e           # Playwright: fixture fills, live widgets, real-extension E2E, privacy scan
pnpm dev:backend        # backend on http://127.0.0.1:4317 (token printed on first start, stored in .data/)
```

Data dir: `APPLYPILOT_DATA_DIR` (default `<repo>/.data`, gitignored).

## Model layer (Phase 2)

- `packages/backend/src/llm/`: `LLMProvider` / `Embedder` interfaces, Ollama adapter, `createLlmKeyMapper`.
- Mapper: nomic-embed-text ranks the top-k profile keys per field → LLM picks one per field from a per-field
  JSON-schema **enum** (+ `NONE`) → **verify pass** shows the model the actual value/option and asks yes/no.
  Values are always read from the profile afterwards.
- LLM confidence is scaled by 0.84 → model picks are always `review`, never auto-filled (uncalibrated; small eval set).
- Embeddings run on CPU (`num_gpu: 0`) so the 4 GB GPU keeps the LLM loaded (swapping cost ~40 s/form).
- Privacy guards: Ollama URL must be loopback; Ollama **cloud** models (`*-cloud`, or `remote_host` in `/api/tags`)
  are refused, because the local server proxies them to ollama.com.
- Installed models: qwen3:4b (default, `APPLYPILOT_MODEL`), llama3.2:3b, phi4-mini, nomic-embed-text.
  gemma3:4b needs a newer Ollama than 0.17.1.
- GPU inference is not bit-exact even at temperature 0 + fixed seed: expect ±1 field run-to-run.

## Extension (Phase 3)

- Flow: toolbar click / Alt+Shift+F → SW injects `content.js` (activeTab) → extract → backend `/map-fields`
  → fill only `status: fill` → highlight (green fill / amber review / red missing / blue draft) → badge = # needing review.
- Filler (`core/src/dom/fill.ts`): prototype value setter + input/change/blur (works with React value trackers);
  custom dropdowns: type → wait for `[role=option]` → `matchOption` → click option; resume via `DataTransfer`.
  Clicks are only allowed on radio/checkbox/option elements; never buttons, links, submit.
- Import from `@applypilot/core/dom` and `@applypilot/shared/normalize` in browser code (keeps zod out: content.js ≈ 26 KB).
- Review side panel (`src/panel/`, Preact, Phase 4): opens with the fill; groups fields (review / missing / open-ended / filled / skipped);
  per field: edit → "Fill on page", Skip, ↗ scroll to it. Logic lives in `panel/model.ts` (unit-tested).
  Hand-typed answers can be kept: plain profile keys (`WRITABLE` in model.ts: salary, phone, sponsorship yes/no…) are written
  to the profile; questions without a profile field go to the answer bank. Derived keys (current employer, latest degree) are not.
  Passwords and consent boxes are never offered for filling. "Done: log this application" → POST /log with what was kept.
- Options page = settings + profile editor (`options/profile-spec.ts` mirrors ProfileSchema; a test fails if they drift).
  `clean()` strips blanks before PUT /profile; zod 400s are shown per path.

## Embedded forms (Phase 6)

- Application forms embedded from another origin (Greenhouse embed, Lever, Ashby iframes on a company site) are handled
  per Chrome frame: `executeScript({ allFrames: true })` injects into every frame Chrome allows (frames without access
  are skipped silently, verified in E2E). Each frame extracts its own fields with an id prefix (`f12-3`; top keeps `f3`)
  and the field carries `frameId`; fill / highlight / focus go to that frame (`sendMessage(..., { frameId })`).
  Same-origin child frames answer `skip` (their parent's walk covers them). Logic in `extension/src/lib/frames.ts`.
- Permissions: other sites are `optional_host_permissions` only. `embeddedFrames()` reports cross-origin iframes;
  origins no injected frame covers become `session.blockedOrigins` → side panel asks for exactly those origins
  (`chrome.permissions.request` in the click), then fills again. Options page lists allowed sites with Remove.
- CAPTCHA frames: `isCaptchaUrl` (host + path only, never the query) → the content script refuses every message in
  such a child frame; they are never reported as blocked either.
- E2E uses `--host-resolver-rules=MAP ats.test 127.0.0.1` as an origin without permission; `localhost` (in
  host_permissions for the backend) stands in for an allowed embed origin. The permission prompt itself is not automatable.

## Workday (Phase 7)

- Listbox buttons (`button[aria-haspopup=listbox]`, "Select One") are `combobox` fields. The filler never clicks them:
  focus + keydown ArrowDown (then Enter) → wait for `[role=option]` → `matchOption` → click the option. Searchable
  prompts (`input[data-automation-id=searchBox]`) are comboboxes that also get a synthetic Enter (cannot submit).
- Split dates: Month / Day / Year boxes (`dateSection*-input`, aria-label Month/Year, placeholder MM/YYYY) are one field
  with `dateParts`; all boxes share the id; value is "MM/YYYY" in part order; a lone Year box is `dateParts: ["year"]`.
  A day box with a month-only profile date → `review` (no invented precision).
- `NOT_A_VALUE_RE` in rules: labels like "Phone Device Type" get no rule (they used to receive the phone number).
- `matchOption`: dialling codes match only when exactly one option has the code (+1 US/Canada → left to the user).
- `repeatBlockWarnings` (core): profile has more jobs / schools than the page has blocks → warning asking the user to
  click "Add Another" (we never click page buttons).
- Wizard: `carryOver` (panel/model.ts) keeps the previous page as `earlierSteps` when the same tab, origin and path
  get a new set of fields and the application was not logged yet; `logEntry` prefixes ids per page (`s1:f3`).
- Live stand-in page: `extension/tests/pages/workday-live.html`; eval fixture: `fixtures/forms/workday-hard.html`.

## Resume import + drafting (Phase 5)

- `backend/src/resume/`: `resumeText` (unpdf / mammoth / txt, detected by magic bytes) → `splitSections` →
  `parseContact` / `parseRange` / `parseSkills` are deterministic. The model only splits education / experience /
  projects into entries (`EXTRACT_SYSTEM`, per-section JSON schema, long sections chunked). `Grounder`: every scalar must
  appear in the resume text; bullets are snapped back to the original line (token F1 ≥ 0.75) or dropped. Dropped values are
  returned to the UI. Work auth / EEO / salary / preferences are never produced.
- `POST /resume/parse` (raw body) returns a draft only; the options page shows per-section checkboxes, merges with
  `applyImport` (fills empty fields, adds new entries, never overwrites) into the unsaved editor; the file is stored on Save.
- `backend/src/draft/`: `profileChunks` (one chunk per job/project/degree/skills/saved answer) → top-4 by nomic embeddings
  (lexical fallback) → model writes from those facts → `unsupportedClaims` (numbers + names not in facts/question/posting)
  → one rewrite pass → remaining claims returned as `unsupported` and highlighted in the panel. Drafts are never auto-filled.
- Server: `getLlm()` (4k context) for both; model unreachable → resume parse falls back to deterministic parts, /draft → 503.
- E2E runs the backend with `OLLAMA_URL=http://127.0.0.1:9` (closed port) so tests never depend on a running model.
- Test resume files: `node packages/extension/scripts/make-resume-fixtures.mjs` regenerates the PDF/DOCX from the .txt.

## Conventions

- Fixtures use the fake persona in `fixtures/profiles/test-persona.json` — never real personal data in the repo.
- Every new field kind / rule gets a unit test; every new fixture needs an `.expected.json`.
- Work in phases; stop for user review after each phase with test + eval output.
