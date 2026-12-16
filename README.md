# ApplyPilot

**A local-first job-application autofill agent.** A Chrome extension reads the application form, a backend on
`127.0.0.1` maps every field to your profile, and small local models (≤ 4B parameters, run by Ollama on a 4 GB laptop GPU)
handle what the deterministic rules cannot. You review everything in a side panel and submit the form yourself.

The interesting part is the failure it is designed against. Asked to fill a form from a resume, small local models
**invent answers**: in the [resume-only eval](#3-why-not-just-ask-a-model) below they fabricated 17–93 % of the answers
the resume does not contain (work authorization, salary, EEO, …). ApplyPilot's models never write factual values; they
only **choose** among profile keys and options, values are always read from the profile, and anything not in the profile
is left empty and flagged.

| | |
|---|---|
| **Field-mapping accuracy** (7 forms, 116 labelled fields) | **97.9 %** rules + qwen3:4b (92.6 % rules only), 0 % hallucination, 0 safety violations |
| **Auto-fill precision** | **100 %** of fields filled without review were correct (n = 83) |
| **vs. "just give the model the resume"** | **98 %** vs. 68–77 % for the same and similar models, 0 % vs. 17–48 % fabricated |
| **Resume import** | 90 % of resume facts recovered (qwen3:4b), 98 % precision, every value grounded in the resume text |
| **Privacy** | no cloud APIs, no telemetry; a test scans the built extension for any non-loopback endpoint |
| **Tests** | 177 unit tests (vitest), 26 end-to-end tests (Playwright, real MV3 extension + real backend) |

## Hard rules (enforced in code and tests)

- **Never submits.** No `submit()` / `requestSubmit()`; clicks only on radio buttons, checkboxes and dropdown options,
  never on buttons or links. Every E2E test runs a spy that counts submits and button clicks (must be 0).
- **Never invents facts.** A value comes from the profile or an answer you saved, or the field stays empty (`missing`).
- **Never fills passwords, never ticks consent boxes, never touches CAPTCHAs** (reCAPTCHA / hCaptcha / Turnstile
  elements and frames are excluded from extraction; the content script refuses to run inside a CAPTCHA frame).
- **Your data stays on your machine.** Backend binds to `127.0.0.1` with a token; Ollama must be loopback, and Ollama
  "cloud" models (proxied to ollama.com by the local server) are refused.

## Architecture

```mermaid
flowchart LR
  subgraph Chrome
    SW["Service worker<br/>runFill()"]
    CS["Content script<br/>(every frame it may access)<br/>extract · fill · highlight"]
    SP["Side panel (Preact)<br/>review · edit · draft · log"]
    OP["Options page<br/>settings · profile editor · resume import"]
  end
  subgraph Backend["Backend: Fastify on 127.0.0.1:4317"]
    MAP["/map-fields<br/>rules → answer bank → LLM → gating"]
    PROF[("SQLite<br/>profile · documents · log")]
    DRAFT["/draft<br/>retrieve facts → write → check claims"]
    RES["/resume/parse<br/>parse → model splits entries → ground"]
  end
  OLL["Ollama (local)<br/>qwen3:4b · nomic-embed-text"]
  SW -- inject + messages per frame --> CS
  SW -- fields --> MAP
  SP -- edits, drafts, log --> Backend
  OP -- profile, resume file --> Backend
  MAP --> PROF
  MAP -. unresolved fields .-> OLL
  DRAFT -.-> OLL
  RES -.-> OLL
```

**One fill** (toolbar icon or <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>):

```mermaid
sequenceDiagram
  participant U as You
  participant SW as Service worker
  participant CS as Content script (each frame)
  participant BE as Backend (127.0.0.1)
  participant M as Local model
  U->>SW: click / Alt+Shift+F
  SW->>CS: inject (activeTab; other origins only if you allowed them)
  CS-->>SW: fields (label, widget, options, section, frame)
  SW->>BE: POST /map-fields
  BE->>BE: rules (autocomplete, name/id, label synonyms, repeated blocks)
  BE->>BE: answer bank (questions you answered before)
  BE->>M: leftovers: pick a profile key from an enum (+ NONE), then verify yes/no
  BE-->>SW: proposals {value from profile, confidence, status}
  SW->>CS: fill only status=fill, highlight the rest
  SW-->>U: badge = fields needing review; side panel lists them
```

### Field mapping pipeline (`packages/core`)

1. **Extract** (`dom/extract.ts`): labels from `label[for]`, wrapping labels, `aria-labelledby`, legends, nearby text;
   widgets: text, select, radio / checkbox groups, ARIA comboboxes, listbox buttons, searchable prompts, file inputs,
   dates split into Month / Year boxes. Walks open shadow roots and same-origin iframes; cross-origin frames are
   extracted by their own copy of the content script. Every element gets `data-applypilot-id`.
2. **Rules** (`match/rules.ts`): `autocomplete` → repeated blocks ("Work Experience 2" → `experience.1.title`) → label
   synonyms → `name`/`id`. Labels that look like a profile field but are not ("Phone Device Type") get no rule.
3. **Answer bank**: similarity against questions you answered before; always `review`.
4. **Local model** (`backend/src/llm/`, Phase 2): nomic-embed-text ranks the top-k profile keys per field, the LLM
   picks one from a JSON-schema **enum** (+ `NONE`), and a **verify pass** shows it the actual value and asks yes/no.
   Model confidence is scaled so model picks are always `review`, never auto-filled.
5. **Gating**: confidence ≥ 0.85 → `fill`; lower → `review`; open-ended → `draft`; no value → `missing`.

### Other parts

- **Side panel** (`extension/src/panel`): fields grouped by status; edit and "Fill on page", skip, jump to field.
  Typed answers can be saved to the profile or the answer bank. "Done: log this application" records what you kept.
- **Open-ended drafts** (`backend/src/draft`): the 4 most relevant profile facts (embeddings), the model writes from those
  only, a checker flags numbers, names and first-person claims (taken from the posting) that the facts do not support,
  one automatic rewrite, remaining claims highlighted. Drafts are never filled automatically.
- **Resume import** (`backend/src/resume`): PDF / DOCX / TXT. Contact details, dates and skills are parsed by code; the
  model only splits education / experience / projects into entries; a grounder drops any value not found in the resume.
  You review per section before anything is saved; work authorization, EEO and salary are never imported.
- **Embedded forms** (Phase 6): a Greenhouse or Lever form inside a company's page is filled inside its frame. Other
  sites are *optional* permissions: the side panel asks for exactly the embedded site, only when needed.
- **Workday** (Phase 7): "Select One" buttons are opened with the keyboard (never clicked), searchable prompts,
  Month / Year date boxes, lone Year boxes; when the profile has more jobs than the page has blocks, a warning asks you to
  click "Add Another" yourself; pages of the multi-step wizard are filled one by one and logged as one application.

## Evals

All evals use a fake persona (`fixtures/profiles/test-persona.json`) and run locally. Reports are written to
`packages/evals/reports/`.

### 1. Field mapping

`pnpm eval --systems "rules,ollama:qwen3:4b+noverify,ollama:qwen3:4b,ollama:llama3.2:3b,ollama:phi4-mini"`:
7 fixture forms modelled on Greenhouse, Lever, Workday, Ashby and a deliberately paraphrased form.

| System | Fill accuracy | Auto-fill precision (n) | Hallucination | Coverage | Latency p50 / p95 per form | LLM calls / form |
|---|---|---|---|---|---|---|
| rules only | 92.6 % | 100 % (83) | 0 % | 75.9 % | 18 ms / 49 ms | 0 |
| rules + qwen3:4b, no verify pass | 97.9 % | 100 % (83) | 20.0 % | 84.5 % | 8 ms / 19.2 s | 0.6 |
| **rules + qwen3:4b + verify** (default) | **97.9 %** | **100 % (83)** | **0 %** | 80.2 % | 13 ms / 24.1 s | 1.0 |
| rules + llama3.2:3b + verify | 96.8 % | 100 % (83) | 0 % | 80.2 % | 10 ms / 30.1 s | 1.1 |
| rules + phi4-mini + verify | 97.9 % | 100 % (83) | 6.7 % | 81.0 % | 13 ms / 39.7 s | 1.1 |

Detection is 100 % and safety violations 0 for every system. p50 is fast because most forms are fully handled by rules;
p95 is the paraphrased form where the model runs (RTX 3050, 4 GB).

*Hallucination*: fields whose value is not in the profile but got one anyway. The verify pass is what brings qwen3:4b
from 20 % to 0 %: without it the model picks a plausible but wrong key for questions the profile cannot answer.
phi4-mini's 6.7 % is one field ("I currently work here" mapped to a yes/no key); it is offered for review only, and the
filler never ticks single checkboxes. No system auto-filled a wrong value.

### 2. Resume import

`pnpm eval:import`: 52 facts the fake resume states.

| System | Recall | Precision | Caught by grounding |
|---|---|---|---|
| no model (deterministic only) | 42 % | 100 % | – |
| qwen3:4b | **90 %** | 98 % | 1 |
| llama3.2:3b | 88 % | 98 % | 2 |
| phi4-mini | 87 % | 100 % | 0 |

### 3. Why not just ask a model?

`pnpm eval:resume`: each model gets only the resume text and the page context and fills every field itself, told to
leave unknowns blank. 92 scored fields; 29 of them are not on a resume, so the right answer is a blank.

| System | Score | Fabricated (of 29 unknowns) |
|---|---|---|
| **ApplyPilot rules + qwen3:4b** | **98 %** | **0 %** |
| ApplyPilot rules only | 93 % | 0 % |
| qwen2.5:3b, resume only | 77 % | 17 % |
| llama3.2:3b, resume only | 69 % | 31 % |
| qwen3:4b, resume only | 68 % | 48 % |
| phi4-mini, resume only | 68 % | 38 % |

### 4. Open-ended drafting

`pnpm eval:draft`: 8 questions against two fictional postings, one that fits the persona and one that does not. Three
"trap" questions ask for experience the persona does not have (Kubernetes, leading a team, 5+ years of Go).

| Model | Unsupported claims, final draft | False claims on traps | Cites a real fact |
|---|---|---|---|
| qwen3:4b (default) | 25 % | 1/3 (highlighted) | 88 % |
| llama3.2:3b | 25 % | 0/3 | 88 % |
| phi4-mini | 50 % | 0/3 | 75 % |

The claim checker is a heuristic; that is why drafts are never filled automatically and flagged claims are highlighted.

## Running it

Requirements: Node ≥ 22.12, pnpm 9, Chrome ≥ 116, and optionally [Ollama](https://ollama.com) with
`qwen3:4b` and `nomic-embed-text` pulled (without it, ApplyPilot runs rules-only).

```sh
pnpm install
pnpm dev:backend      # http://127.0.0.1:4317; prints the access token on first start (stored in .data/)
pnpm build            # extension → packages/extension/dist
```

Then in `chrome://extensions` enable developer mode, "Load unpacked" → `packages/extension/dist`, open the extension's
options, paste the token, and create your profile (or import your resume). On an application page press
<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>.

```sh
pnpm test             # unit tests
pnpm typecheck
pnpm test:e2e         # Playwright: real extension + real backend (no model needed)
pnpm eval             # rule-only mapping baseline
```

## Repository

| Package | What it holds |
|---|---|
| `packages/shared` | zod schemas (profile, fields, proposals, API), profile-key registry, text / option normalization |
| `packages/core` | DOM- and Node-agnostic pipeline: extraction, filler, rules, mapping + gating |
| `packages/backend` | Fastify server, SQLite store, Ollama adapter + LLM key mapper, resume import, drafting |
| `packages/extension` | MV3 service worker, content script, side panel, options page (esbuild, Preact) |
| `packages/evals` | the four evals above |
| `fixtures/` | fixture forms with expected answers, the fake persona and its resume, drafting questions |

## Limitations

- Fixture forms are modelled on real ATS markup, not copied from it; Workday's real widgets may need adjustments
  (opening its dropdowns from the keyboard is verified only on a stand-in page).
- A phone code shared by several countries (+1: US and Canada) is left for you to choose.
- Closed shadow roots and canvas-drawn forms cannot be read.
- Eval sets are small (7 forms, 8 drafting questions); model confidence is uncalibrated, so model picks always need review.
