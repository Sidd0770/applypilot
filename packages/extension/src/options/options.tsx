import { grantedSites } from "../lib/frames";
import { render, type ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api, apiJson, assertLocalBackend, getSettings } from "../lib/backend";
import { DEFAULT_SETTINGS, type Settings } from "../messages";
import type { ResumeParseResponse } from "@applypilot/shared";
import { applyImport, summarize, type ImportSection } from "./resume-import";
import { BLANK_PROFILE, clean, formatAuthorized, linesToList, parseAuthorized, SECTIONS, setIn, type Spec } from "./profile-spec";

type Obj = Record<string, unknown>;
type Path = (string | number)[];
type Status = { text: string; ok: boolean } | null;

const id = (p: Path) => p.join(".");

// ---------------- generic form engine ----------------

function FieldView(props: { spec: Spec; path: Path; value: unknown; onChange: (path: Path, v: unknown) => void }) {
  const { spec, path, value, onChange } = props;
  const fid = id(path);
  switch (spec.k) {
    case "text": {
      const listId = spec.suggest ? `${fid}-suggest` : undefined;
      return (
        <div class="row">
          <label for={fid}>
            {spec.label}
            {spec.required && <span class="req"> *</span>}
          </label>
          {spec.multiline ? (
            <textarea id={fid} rows={3} value={(value as string) ?? ""} onInput={(e) => onChange(path, (e.currentTarget as HTMLTextAreaElement).value)} />
          ) : (
            <input id={fid} type="text" list={listId} value={(value as string) ?? ""} placeholder={spec.hint} onInput={(e) => onChange(path, (e.currentTarget as HTMLInputElement).value)} />
          )}
          {listId && (
            <datalist id={listId}>
              {spec.suggest!.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          )}
        </div>
      );
    }
    case "bool":
      return (
        <div class="row">
          <label for={fid}>{spec.label}</label>
          <select id={fid} value={value === true ? "yes" : value === false ? "no" : ""} onChange={(e) => {
            const v = (e.currentTarget as HTMLSelectElement).value;
            onChange(path, v === "yes" ? true : v === "no" ? false : undefined);
          }}>
            <option value="">Not set (ask me)</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
          {spec.hint && <div class="hint">{spec.hint}</div>}
        </div>
      );
    case "enum":
      return (
        <div class="row">
          <label for={fid}>{spec.label}</label>
          <select id={fid} value={(value as string) ?? ""} onChange={(e) => onChange(path, (e.currentTarget as HTMLSelectElement).value || undefined)}>
            <option value="">Not set</option>
            {spec.options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </div>
      );
    case "list":
      return <ListField fid={fid} label={spec.label} hint={spec.hint} value={(value as string[]) ?? []} onChange={(v) => onChange(path, v)} />;
    case "authorized":
      return <AuthorizedField fid={fid} label={spec.label} hint={spec.hint} value={value as Record<string, boolean>} onChange={(v) => onChange(path, v)} />;
    case "group":
      return (
        <fieldset>
          <legend>{spec.label}</legend>
          {Object.entries(spec.fields).map(([k, s]) => (
            <FieldView key={k} spec={s} path={[...path, k]} value={(value as Obj | undefined)?.[k]} onChange={onChange} />
          ))}
        </fieldset>
      );
    case "items": {
      const items = (value as Obj[] | undefined) ?? [];
      return (
        <fieldset>
          <legend>{spec.label}</legend>
          {items.map((item, i) => (
            <ItemCard key={i} title={spec.title(item)} startOpen={Object.values(item).every((v) => !v)} first={i === 0} onUp={() => onChange(path, swap(items, i, i - 1))} onRemove={() => onChange(path, items.filter((_, j) => j !== i))}>
              {Object.entries(spec.item).map(([k, s]) => (
                <FieldView key={k} spec={s} path={[...path, i, k]} value={item[k]} onChange={onChange} />
              ))}
            </ItemCard>
          ))}
          <button type="button" class="secondary" onClick={() => onChange(path, [...items, { ...spec.blank }])}>
            + Add
          </button>
        </fieldset>
      );
    }
  }
}

/** A list entry; open/closed is the user's choice after the first render (new blank items start open). */
function ItemCard(props: { title: string; startOpen: boolean; first: boolean; onUp: () => void; onRemove: () => void; children: ComponentChildren }) {
  const [open, setOpen] = useState(props.startOpen);
  return (
    <details class="item" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        {props.title}
        <span class="tools">
          <button type="button" class="link" title="Move up" disabled={props.first} onClick={(e) => (e.preventDefault(), props.onUp())}>↑</button>
          <button type="button" class="link" title="Remove" onClick={(e) => (e.preventDefault(), confirm(`Remove "${props.title}"?`) && props.onRemove())}>✕</button>
        </span>
      </summary>
      {props.children}
    </details>
  );
}

const swap = <T,>(xs: T[], a: number, b: number) => {
  const out = [...xs];
  [out[a], out[b]] = [out[b]!, out[a]!];
  return out;
};

/** Textareas keep their raw text while typing; parsed values are pushed up on every change. */
function ListField(props: { fid: string; label: string; hint?: string | undefined; value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(props.value.join("\n"));
  return (
    <div class="row">
      <label for={props.fid}>{props.label}</label>
      <textarea id={props.fid} rows={Math.min(6, Math.max(2, props.value.length + 1))} value={text} placeholder="one per line" onInput={(e) => {
        const t = (e.currentTarget as HTMLTextAreaElement).value;
        setText(t);
        props.onChange(linesToList(t));
      }} />
      {props.hint && <div class="hint">{props.hint}</div>}
    </div>
  );
}

function AuthorizedField(props: { fid: string; label: string; hint?: string | undefined; value: Record<string, boolean> | undefined; onChange: (v: Record<string, boolean>) => void }) {
  const [text, setText] = useState(formatAuthorized(props.value));
  return (
    <div class="row">
      <label for={props.fid}>{props.label}</label>
      <textarea id={props.fid} rows={2} value={text} placeholder="United States: yes" onInput={(e) => {
        const t = (e.currentTarget as HTMLTextAreaElement).value;
        setText(t);
        props.onChange(parseAuthorized(t));
      }} />
      {props.hint && <div class="hint">{props.hint}</div>}
    </div>
  );
}

// ---------------- pages ----------------

function SettingsForm(props: { onStatus: (s: Status) => void; onSaved: () => void }) {
  const [s, setS] = useState<Settings>(DEFAULT_SETTINGS);
  useEffect(() => void getSettings().then(setS), []);
  const set = (patch: Partial<Settings>) => setS({ ...s, ...patch });

  async function save() {
    const next = { ...s, backendUrl: s.backendUrl.trim() || DEFAULT_SETTINGS.backendUrl, token: s.token.trim() };
    try {
      assertLocalBackend(next.backendUrl);
    } catch (e) {
      return props.onStatus({ text: (e as Error).message, ok: false });
    }
    await chrome.storage.local.set({ settings: next });
    try {
      await api(next, "/health");
      await api(next, "/profile").then(
        () => props.onStatus({ text: "Connected.", ok: true }),
        () => props.onStatus({ text: "Connected, but no profile yet: fill in the profile below or import one.", ok: true }),
      );
      props.onSaved();
    } catch (e) {
      props.onStatus({ text: `Saved, but the backend is not reachable: ${(e as Error).message}`, ok: false });
    }
  }

  return (
    <section>
      <h2>Backend</h2>
      <div class="row">
        <label for="backendUrl">Backend URL</label>
        <input id="backendUrl" type="text" value={s.backendUrl} onInput={(e) => set({ backendUrl: (e.currentTarget as HTMLInputElement).value })} />
      </div>
      <div class="row">
        <label for="token">Token</label>
        <input id="token" type="password" autocomplete="off" value={s.token} onInput={(e) => set({ token: (e.currentTarget as HTMLInputElement).value })} />
        <div class="hint">
          Printed by <code>pnpm dev:backend</code> and stored in <code>.data/token</code>.
        </div>
      </div>
      <label class="check">
        <input id="useLlm" type="checkbox" checked={s.useLlm} onChange={(e) => set({ useLlm: (e.currentTarget as HTMLInputElement).checked })} /> Use the local model for fields the rules cannot map
      </label>
      <label class="check">
        <input id="openPanel" type="checkbox" checked={s.openPanel} onChange={(e) => set({ openPanel: (e.currentTarget as HTMLInputElement).checked })} /> Open the review panel when filling
      </label>
      <button id="save" onClick={save}>
        Save &amp; test connection
      </button>
    </section>
  );
}

/** Sites the user allowed for embedded application forms (optional host permissions); each can be revoked. */
function AllowedSites() {
  const [sites, setSites] = useState<string[]>([]);
  const refresh = () => void chrome.permissions.getAll().then((p) => setSites(grantedSites(p.origins)));
  useEffect(() => {
    refresh();
    chrome.permissions.onAdded.addListener(refresh);
    chrome.permissions.onRemoved.addListener(refresh);
    return () => {
      chrome.permissions.onAdded.removeListener(refresh);
      chrome.permissions.onRemoved.removeListener(refresh);
    };
  }, []);
  return (
    <section>
      <h2>Embedded forms</h2>
      <p class="hint">
        Some companies embed the application form from another site (Greenhouse, Lever…). ApplyPilot asks before reading such a frame, one site at a time.
      </p>
      {sites.length ? (
        <ul id="allowedSites">
          {sites.map((o) => (
            <li key={o}>
              <code>{o}</code>{" "}
              <button class="link" onClick={() => void chrome.permissions.remove({ origins: [o] }).then(refresh)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p class="hint">No sites allowed yet.</p>
      )}
    </section>
  );
}

function ProfileEditor(props: { reloadKey: number; onStatus: (s: Status) => void }) {
  const [profile, setProfile] = useState<Obj | null>(null);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState(SECTIONS[0]!.key);
  const [raw, setRaw] = useState<string | null>(null);
  const [importing, setImporting] = useState<{ file: File; result: ResumeParseResponse } | null>(null);
  const [parsing, setParsing] = useState(false);
  /** resume file to store once the imported profile is saved */
  const [pendingResume, setPendingResume] = useState<File | null>(null);

  async function load() {
    try {
      setProfile(await apiJson<Obj>(await getSettings(), "/profile"));
    } catch (e) {
      setProfile(/404/.test((e as Error).message) ? structuredClone(BLANK_PROFILE) : null);
    }
    setDirty(false);
  }
  useEffect(() => void load(), [props.reloadKey]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => dirty && e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (!profile) return <section><h2>Profile</h2><p class="hint">Connect to the backend above to edit your profile.</p></section>;

  const onChange = (path: Path, v: unknown) => {
    setProfile((p) => setIn(p ?? {}, path, v));
    setDirty(true);
  };

  async function save(body: unknown) {
    try {
      const saved = await apiJson<Obj>(await getSettings(), "/profile", { method: "PUT", body: JSON.stringify(clean(body)) });
      setProfile(saved);
      setDirty(false);
      setRaw(null);
      props.onStatus({ text: "Profile saved.", ok: true });
      if (pendingResume) {
        await uploadResume(pendingResume);
        setPendingResume(null);
      }
    } catch (e) {
      props.onStatus({ text: `Not saved: ${explain((e as Error).message)}`, ok: false });
    }
  }

  async function importFile(file: File) {
    try {
      const json = JSON.parse(await file.text());
      await save(json);
    } catch (e) {
      props.onStatus({ text: `Import failed: ${(e as Error).message}`, ok: false });
    }
  }

  async function uploadResume(file: File) {
    try {
      const q = new URLSearchParams({ kind: "resume", filename: file.name });
      await api(await getSettings(), `/documents?${q}`, { method: "POST", body: file, headers: { "content-type": file.type || "application/octet-stream" } });
      await load();
      props.onStatus({ text: `Resume "${file.name}" stored locally.`, ok: true });
    } catch (e) {
      props.onStatus({ text: `Upload failed: ${(e as Error).message}`, ok: false });
    }
  }

  async function parseResumeFile(file: File) {
    setParsing(true);
    props.onStatus({ text: "Reading your resume locally… (the model step can take up to a minute)", ok: true });
    try {
      const q = new URLSearchParams({ filename: file.name });
      const result = await apiJson<ResumeParseResponse>(await getSettings(), `/resume/parse?${q}`, { method: "POST", body: file, headers: { "content-type": file.type || "application/octet-stream" } });
      setImporting({ file, result });
      props.onStatus(null);
    } catch (e) {
      props.onStatus({ text: `Could not read the resume: ${explain((e as Error).message)}`, ok: false });
    } finally {
      setParsing(false);
    }
  }

  function applyResume(sections: ImportSection[]) {
    if (!importing || !profile) return;
    setProfile(applyImport(profile, importing.result.profile, sections));
    setPendingResume(importing.file);
    setImporting(null);
    setDirty(true);
    setRaw(null);
    setTab(SECTIONS[0]!.key);
    props.onStatus({ text: "Imported into the editor (not saved yet). Check each tab, then click Save profile.", ok: true });
  }

  const docs = (profile.documents ?? {}) as Record<string, { filename: string } | undefined>;
  const section = SECTIONS.find((s) => s.key === tab)!;

  return (
    <section>
      <h2>Profile</h2>
      <p class="hint">Only what you enter here is ever filled in. Anything left blank is flagged on forms for you to answer.</p>
      <label class="check">
        <b>Import from resume</b> (PDF, DOCX or TXT; read on this computer):{" "}
        <input type="file" id="importResume" disabled={parsing} accept=".pdf,.docx,.txt" onChange={(e) => { const f = (e.currentTarget as HTMLInputElement).files?.[0]; if (f) void parseResumeFile(f); (e.currentTarget as HTMLInputElement).value = ""; }} />
      </label>
      {importing && <ImportReview current={profile} result={importing.result} filename={importing.file.name} onApply={applyResume} onCancel={() => setImporting(null)} />}
      <nav>
        {SECTIONS.map((s) => (
          <button key={s.key} class={s.key === tab && raw === null ? "tab on" : "tab"} onClick={() => (setTab(s.key), setRaw(null))}>
            {s.title}
          </button>
        ))}
        <button class={raw !== null ? "tab on" : "tab"} onClick={() => setRaw(JSON.stringify(clean(profile), null, 2))}>
          JSON
        </button>
        <button class="tab" onClick={() => setTab("documents")}>Documents</button>
      </nav>
      {raw !== null ? (
        <div>
          <textarea id="raw" class="raw" rows={24} value={raw} onInput={(e) => setRaw((e.currentTarget as HTMLTextAreaElement).value)} />
          <button onClick={() => {
            try {
              void save(JSON.parse(raw));
            } catch (e) {
              props.onStatus({ text: `Invalid JSON: ${(e as Error).message}`, ok: false });
            }
          }}>Save JSON</button>
          <label class="check">
            Import a file: <input type="file" id="profileFile" accept="application/json,.json" onChange={(e) => { const f = (e.currentTarget as HTMLInputElement).files?.[0]; if (f) void importFile(f); }} />
          </label>
        </div>
      ) : tab === "documents" ? (
        <div>
          {(["resume", "coverLetter", "transcript"] as const).map((k) => (
            <div class="row" key={k}>
              <label>{k === "coverLetter" ? "Cover letter" : k[0]!.toUpperCase() + k.slice(1)}</label>
              <div class="hint">{docs[k]?.filename ?? "none stored"}</div>
            </div>
          ))}
          <label class="check">
            Upload resume (PDF/DOCX): <input type="file" id="resumeFile" accept=".pdf,.doc,.docx,.txt" onChange={(e) => { const f = (e.currentTarget as HTMLInputElement).files?.[0]; if (f) void uploadResume(f); }} />
          </label>
        </div>
      ) : (
        <div>
          {Object.entries(section.spec).map(([k, s]) => (
            <FieldView key={`${tab}.${k}`} spec={s} path={[k]} value={profile[k]} onChange={onChange} />
          ))}
        </div>
      )}
      {raw === null && tab !== "documents" && (
        <div class="savebar">
          <button id="saveProfile" disabled={!dirty} onClick={() => save(profile)}>
            Save profile
          </button>
          <button class="secondary" disabled={!dirty} onClick={load}>
            Discard changes
          </button>
          {dirty && <span class="hint">Unsaved changes</span>}
        </div>
      )}
    </section>
  );
}

function ImportReview(props: { current: Obj; result: ResumeParseResponse; filename: string; onApply: (s: ImportSection[]) => void; onCancel: () => void }) {
  const rows = summarize(props.current, props.result.profile);
  const [chosen, setChosen] = useState<Set<ImportSection>>(new Set(rows.map((r) => r.key)));
  const toggle = (k: ImportSection) => setChosen((c) => (c.has(k) ? (c.delete(k), new Set(c)) : new Set(c.add(k))));
  const { dropped, warnings } = props.result;
  return (
    <div class="import" id="importReview">
      <h3>From {props.filename}</h3>
      <p class="hint">
        Choose what to copy into your profile. Existing values are kept; only empty fields and new entries are added.
        {props.result.model ? ` Entries were split by ${props.result.model} and checked against the resume text.` : ""}
      </p>
      {warnings.map((w) => (
        <div class="warn" key={w}>{w}</div>
      ))}
      {rows.map((r) => (
        <label class="check" key={r.key}>
          <input type="checkbox" checked={chosen.has(r.key)} onChange={() => toggle(r.key)} /> <b>{r.title}</b>: {r.found} <span class="hint">({r.effect})</span>
        </label>
      ))}
      {dropped.length > 0 && (
        <details>
          <summary class="hint">Ignored {dropped.length} value(s) the model produced that are not in your resume</summary>
          <ul>
            {dropped.map((d, i) => (
              <li key={i} class="hint">
                {d.section}.{d.field}: “{d.value}”
              </li>
            ))}
          </ul>
        </details>
      )}
      <p class="hint">Not imported (not on a resume): work authorization, sponsorship, demographics, salary and preferences. Fill those in under "Application questions".</p>
      <button id="applyImport" onClick={() => props.onApply([...chosen])} disabled={chosen.size === 0}>
        Apply to editor
      </button>{" "}
      <button class="secondary" onClick={props.onCancel}>
        Cancel
      </button>
    </div>
  );
}

/** Turn a zod 400 from the backend into "contact.email: ..." lines. */
function explain(msg: string): string {
  const m = /\{.*\}/s.exec(msg);
  if (!m) return msg;
  try {
    const body = JSON.parse(m[0]) as { issues?: { path: (string | number)[]; message: string }[]; error?: string };
    if (body.issues?.length) return body.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    return body.error ?? msg;
  } catch {
    return msg;
  }
}

function App() {
  const [status, setStatus] = useState<Status>(null);
  const [reloadKey, setReloadKey] = useState(0);
  return (
    <>
      <h1>ApplyPilot</h1>
      <p class="hint">Everything stays on this computer: the extension only talks to your local backend.</p>
      <SettingsForm onStatus={setStatus} onSaved={() => setReloadKey((k) => k + 1)} />
      <AllowedSites />
      <ProfileEditor reloadKey={reloadKey} onStatus={setStatus} />
      <div id="status" class={status ? (status.ok ? "ok" : "err") : ""} role="status">
        {status?.text}
      </div>
    </>
  );
}

render(<App />, document.getElementById("app")!);
