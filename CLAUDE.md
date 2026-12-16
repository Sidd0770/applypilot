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
| `packages/extension` | (Phase 3+) MV3 content script, service worker, side panel |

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
pnpm eval               # run evals (rule-only baseline for now) → packages/evals/reports/
pnpm dev:backend        # backend on http://127.0.0.1:4317 (token printed on first start, stored in .data/)
```

Data dir: `APPLYPILOT_DATA_DIR` (default `<repo>/.data`, gitignored).

## Conventions

- Fixtures use the fake persona in `fixtures/profiles/test-persona.json` — never real personal data in the repo.
- Every new field kind / rule gets a unit test; every new fixture needs an `.expected.json`.
- Work in phases; stop for user review after each phase with test + eval output.
