import { render } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { DraftResponse, Profile } from "@applypilot/shared";
import { api, apiJson, getSettings, loadDocument } from "../lib/backend";
import { frameOf, originPattern } from "../lib/frames";
import { sessionKey, type ContentRequest, type Decision, type FillSession, type WorkerRequest } from "../messages";
import { canDraft, choices, counts, guessRole, decide, display, fillItemFor, GROUP_TITLE, grouped, handsOff, initialValue, logEntry, rowsOf, saveTarget, setPath, type Group, type Row, type SaveTarget } from "./model";

// ---------------- chrome plumbing ----------------

async function currentTabId(): Promise<number | undefined> {
  const forced = new URLSearchParams(location.search).get("tabId"); // used by tests
  if (forced) return Number(forced);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

async function toContent<T>(tabId: number, msg: ContentRequest, frameId = 0): Promise<T> {
  let res: unknown;
  try {
    res = await chrome.tabs.sendMessage(tabId, msg, { frameId });
  } catch {
    throw new Error("Lost contact with the page (reloaded?). Press Alt+Shift+F on the page to fill it again.");
  }
  if (res && typeof res === "object" && "error" in res) throw new Error(String((res as { error: unknown }).error));
  return res as T;
}

async function saveDecision(tabId: number, fieldId: string, d: Decision): Promise<void> {
  const key = sessionKey(tabId);
  const cur = (await chrome.storage.session.get(key))[key] as FillSession | undefined;
  if (!cur) return;
  await chrome.storage.session.set({ [key]: { ...cur, decisions: { ...cur.decisions, [fieldId]: d } } });
}

const hosts = (origins: string[]) => origins.map((o) => new URL(o).host).join(", ");

const STATUS_COLOR: Record<string, string> = { fill: "#16a34a", review: "#d97706", missing: "#dc2626", draft: "#2563eb", skipped: "#9ca3af" };

// ---------------- field editor ----------------

function Editor(props: { row: Row; value: string; values: string[]; onValue: (v: string) => void; onValues: (v: string[]) => void }) {
  const { row, value, values } = props;
  const f = row.field;
  const opts = choices(f);
  if (f.widget === "checkbox-group")
    return (
      <div class="checks">
        {opts.map((o) => (
          <label key={o.value}>
            <input type="checkbox" checked={values.includes(o.value)} onChange={(e) => props.onValues((e.currentTarget as HTMLInputElement).checked ? [...values, o.value] : values.filter((v) => v !== o.value))} /> {o.label}
          </label>
        ))}
      </div>
    );
  if ((f.widget === "select" || f.widget === "radio-group") && opts.length)
    return (
      <select value={value} onChange={(e) => props.onValue((e.currentTarget as HTMLSelectElement).value)} aria-label={f.label}>
        <option value="">— leave empty —</option>
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  if (f.widget === "textarea" || row.proposal.status === "draft")
    return <textarea rows={5} value={value} maxLength={f.maxLength} onInput={(e) => props.onValue((e.currentTarget as HTMLTextAreaElement).value)} aria-label={f.label} placeholder="Write your answer…" />;
  return <input type="text" value={value} onInput={(e) => props.onValue((e.currentTarget as HTMLInputElement).value)} aria-label={f.label} placeholder={f.placeholder ?? "Type a value…"} />;
}

/** Save a hand-entered answer for next time (profile field or answer bank). Values come only from the user. */
async function keep(t: SaveTarget): Promise<void> {
  const s = await getSettings();
  if (t.kind === "answerBank") {
    await api(s, "/profile/answers", { method: "POST", body: JSON.stringify({ question: t.question, answer: t.answer, savedAt: new Date().toISOString() }) });
    return;
  }
  const profile = await apiJson<Record<string, unknown>>(s, "/profile");
  await api(s, "/profile", { method: "PUT", body: JSON.stringify(setPath(profile, t.key, t.value)) });
}

function FieldCard(props: { row: Row; tabId: number; profile: Profile | null; page: FillSession["page"]; onError: (m: string) => void }) {
  const { row, tabId } = props;
  const f = row.field;
  const p = row.proposal;
  const init = initialValue(row);
  const [value, setValue] = useState(init.value);
  const [values, setValues] = useState(init.values);
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(row.group !== "done" && row.group !== "skipped");
  const [drafted, setDrafted] = useState<DraftResponse | null>(null);
  const [drafting, setDrafting] = useState(false);

  async function draftIt() {
    setDrafting(true);
    try {
      const body = {
        question: f.label,
        ...(f.helpText ? { helpText: f.helpText } : {}),
        ...(f.maxLength ? { maxLength: f.maxLength } : {}),
        ...(props.page?.jobDescription ? { jobDescription: props.page.jobDescription } : {}),
        ...guessRole(props.page?.title),
      };
      const res = await apiJson<DraftResponse>(await getSettings(), "/draft", { method: "POST", body: JSON.stringify(body) });
      setDrafted(res);
      if (res.answer) setValue(res.answer);
      else props.onError(res.warnings[0] ?? "The model returned no draft.");
    } catch (e) {
      props.onError((e as Error).message);
    } finally {
      setDrafting(false);
    }
  }
  const blocked = handsOff(f);
  const shown = row.decision ? display(f, row.decision.value, row.decision.values) : (p.display ?? display(f, p.value, p.values));

  const focus = () => void toContent(tabId, { type: "ap:focus", fieldId: f.id, framePath: f.framePath }, frameOf(f)).catch((e: Error) => props.onError(e.message));

  async function fill() {
    setBusy(true);
    try {
      const d = decide(row, value, values);
      if (!d.value && !d.values?.length) throw new Error("Enter a value first, or choose Skip.");
      const [res] = await toContent<{ results: { ok: boolean; reason?: string }[] }>(tabId, { type: "ap:fill", items: [fillItemFor(row, d)] }, frameOf(f)).then((r) => r.results);
      d.ok = !!res?.ok;
      if (!res?.ok) d.error = res?.reason ?? "the page did not accept the value";
      const target = saveTarget(row, d);
      if (d.ok && remember && target) {
        await keep(target);
        d.remembered = true;
      }
      await toContent(tabId, { type: "ap:highlight", entries: [{ fieldId: f.id, framePath: f.framePath, status: d.ok ? "fill" : "review" }] }, frameOf(f));
      await saveDecision(tabId, f.id, d);
    } catch (e) {
      props.onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function attach() {
    setBusy(true);
    try {
      const key = p.source?.kind === "profile" ? p.source.key : "documents.resume";
      const s = await getSettings();
      const file = props.profile ? await loadDocument(s, props.profile, key) : undefined;
      if (!file) throw new Error("No stored document for this field: upload one in ApplyPilot options.");
      const [res] = await toContent<{ results: { ok: boolean; reason?: string }[] }>(
        tabId,
        { type: "ap:fill", items: [{ fieldId: f.id, widget: "file", framePath: f.framePath, value: file.name, file }] },
        frameOf(f),
      ).then((r) => r.results);
      const d: Decision = { action: "accepted", value: file.name, ok: !!res?.ok };
      if (!res?.ok) d.error = res?.reason ?? "upload was rejected";
      await toContent(tabId, { type: "ap:highlight", entries: [{ fieldId: f.id, framePath: f.framePath, status: d.ok ? "fill" : "review" }] }, frameOf(f));
      await saveDecision(tabId, f.id, d);
    } catch (e) {
      props.onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function skip() {
    await saveDecision(tabId, f.id, { action: "skipped", value: null, ok: false });
    await toContent(tabId, { type: "ap:highlight", entries: [{ fieldId: f.id, framePath: f.framePath, status: "skipped" }] }, frameOf(f)).catch(() => {});
  }

  const status = row.group === "done" ? "fill" : row.group === "skipped" ? "skipped" : p.status === "fill" ? "review" : p.status;
  const target = saveTarget(row, decide(row, value, values));

  return (
    <li class="card" data-field={f.id} data-group={row.group}>
      <div class="head" onClick={() => setOpen(!open)}>
        <span class="dot" style={{ background: STATUS_COLOR[status] }} />
        <span class="label">
          {f.label || "(no label)"}
          {f.required && <span class="req"> *</span>}
        </span>
        {!open && shown && <span class="value">{shown}</span>}
        <button class="link" title="Show on page" onClick={(e) => (e.stopPropagation(), focus())}>
          ↗
        </button>
      </div>
      {open && (
        <div class="body">
          {(p.reason || row.fillError || row.decision?.error) && (
            <div class="why">
              {row.decision?.error ?? row.fillError ?? p.reason}
              {p.method !== "none" && p.confidence > 0 && ` · ${p.method}, ${Math.round(p.confidence * 100)}%`}
            </div>
          )}
          {blocked ? (
            <div class="note">{blocked}</div>
          ) : f.widget === "file" ? (
            <div class="actions">
              <button disabled={busy} onClick={attach}>
                Attach {props.profile?.documents.resume?.filename ?? "resume"}
              </button>
              <button class="secondary" onClick={skip}>
                Skip
              </button>
            </div>
          ) : (
            <>
              <Editor row={row} value={value} values={values} onValue={setValue} onValues={setValues} />
              {canDraft(row) && (
                <div class="actions">
                  <button class="secondary" disabled={drafting} onClick={draftIt}>
                    {drafting ? "Drafting locally…" : drafted ? "Draft again" : "Draft with local model"}
                  </button>
                </div>
              )}
              {drafted && drafted.unsupported.length > 0 && (
                <div class="warn" role="alert">
                  Not in your profile or the posting: <b>{drafted.unsupported.join(", ")}</b>. Edit or remove before filling.
                </div>
              )}
              {drafted && drafted.sources.length > 0 && (
                <div class="muted">
                  Draft by {drafted.model} from: {drafted.sources.map((x) => x.label).join("; ")}. Read it and make it yours.
                </div>
              )}
              {target && (
                <label class="remember">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember((e.currentTarget as HTMLInputElement).checked)} />{" "}
                  {target.kind === "profile" ? `Save to my profile as "${target.label}"${typeof target.value === "boolean" ? `: ${target.value ? "yes" : "no"}` : ""}` : "Remember this answer for similar questions"}
                </label>
              )}
              <div class="actions">
                <button disabled={busy} onClick={fill}>
                  {row.group === "done" ? "Update on page" : "Fill on page"}
                </button>
                <button class="secondary" disabled={busy} onClick={skip}>
                  Skip
                </button>
              </div>
            </>
          )}
          {row.decision?.remembered && <div class="ok">Saved for next time.</div>}
        </div>
      )}
    </li>
  );
}

// ---------------- app ----------------

function App() {
  const [tabId, setTabId] = useState<number>();
  const [session, setSession] = useState<FillSession | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [logged, setLogged] = useState("");

  useEffect(() => {
    void (async () => {
      const id = await currentTabId();
      setTabId(id);
      if (id === undefined) return;
      const key = sessionKey(id);
      setSession(((await chrome.storage.session.get(key))[key] as FillSession | undefined) ?? null);
      chrome.storage.session.onChanged.addListener((changes) => {
        if (key in changes) setSession((changes[key]!.newValue as FillSession | undefined) ?? null);
      });
      try {
        setProfile(await apiJson<Profile>(await getSettings(), "/profile"));
      } catch {
        /* no profile / backend down: shown when acting */
      }
    })();
    // follow the user to other tabs
    const onActivated = (info: chrome.tabs.OnActivatedInfo) => {
      if (!new URLSearchParams(location.search).get("tabId")) location.reload();
      void info;
    };
    chrome.tabs.onActivated.addListener(onActivated);
    return () => chrome.tabs.onActivated.removeListener(onActivated);
  }, []);

  const rows = useMemo(() => (session ? rowsOf(session) : []), [session]);
  const c = counts(rows);

  async function runFill() {
    if (tabId === undefined) return;
    setBusy(true);
    setError("");
    const res = (await chrome.runtime.sendMessage({ type: "sw:run-fill", tabId } satisfies WorkerRequest)) as { error?: string } | undefined;
    if (res?.error) setError(/activeTab|Cannot access|permission/i.test(res.error) ? "Chrome needs you to start on the page: click the ApplyPilot toolbar icon or press Alt+Shift+F." : res.error);
    setBusy(false);
  }

  /** The form lives in a frame from another site: ask Chrome for that one site, then fill again. */
  async function allowEmbedded(origins: string[]) {
    setError("");
    let granted = false;
    try {
      granted = await chrome.permissions.request({ origins: origins.map(originPattern) });
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    if (granted) await runFill();
    else setError("Access was not granted, so the embedded form was not filled.");
  }

  async function logApplication() {
    if (!session || tabId === undefined) return;
    try {
      const { id } = await apiJson<{ id: number }>(await getSettings(), "/log", { method: "POST", body: JSON.stringify(logEntry(session)) });
      const key = sessionKey(tabId);
      await chrome.storage.session.set({ [key]: { ...session, loggedAt: new Date().toISOString() } });
      setLogged(`Logged (#${id}). Review the page and submit it yourself when ready.`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <main>
      <header>
        <h1>ApplyPilot</h1>
        <button onClick={runFill} disabled={busy || tabId === undefined}>
          {busy ? "Filling…" : session ? "Fill again" : "Fill this page"}
        </button>
      </header>
      {error && (
        <div class="error" role="alert">
          {error}
          <button class="link" onClick={() => setError("")}>
            ×
          </button>
        </div>
      )}
      {!session ? (
        <p class="empty">Open a job application and press <kbd>Alt+Shift+F</kbd> (or click the toolbar icon). Fields are filled from your profile and listed here for review. Nothing is ever submitted.</p>
      ) : (
        <>
          {!!session.blockedOrigins?.length && (
            <div class="embedded" role="status">
              <p>
                {session.fields.length ? "Part of this form" : "This form"} is embedded from <b>{hosts(session.blockedOrigins)}</b>. ApplyPilot can read and fill it there
                only if you allow that site. Nothing leaves your computer either way.
              </p>
              <button onClick={() => void allowEmbedded(session.blockedOrigins!)} disabled={busy}>
                Allow {hosts(session.blockedOrigins)} and fill
              </button>
            </div>
          )}
          <div class="summary">
            <span>{new URL(session.url).hostname}</span>
            <span class="chips">
              <b style={{ color: STATUS_COLOR.fill }}>{c.done} filled</b> · <b style={{ color: STATUS_COLOR.review }}>{c.review} review</b> · <b style={{ color: STATUS_COLOR.missing }}>{c.missing} missing</b> · <b style={{ color: STATUS_COLOR.draft }}>{c.draft} open-ended</b>
            </span>
            {session.model && <span class="muted">model: {session.model}</span>}
            {!!session.earlierSteps?.length && (
              <span class="muted">
                Page {session.earlierSteps.length + 1} of this application: the {session.earlierSteps.length} earlier page{session.earlierSteps.length > 1 ? "s are" : " is"} logged too.
              </span>
            )}
            {session.warnings.map((w) => (
              <div class="warn" key={w}>
                {w}
              </div>
            ))}
          </div>
          {grouped(rows).map(([g, rs]: [Group, Row[]]) => (
            <section key={g}>
              <h2>
                {GROUP_TITLE[g]} <span class="muted">({rs.length})</span>
              </h2>
              <ul>
                {rs.map((r) => (
                  <FieldCard key={`${r.field.id}:${r.decision?.action ?? ""}:${r.decision?.value ?? ""}`} row={r} tabId={tabId!} profile={profile} page={session.page} onError={setError} />
                ))}
              </ul>
            </section>
          ))}
          <footer>
            <button onClick={logApplication} disabled={!!session.loggedAt}>
              {session.loggedAt ? "Logged" : "Done: log this application"}
            </button>
            <div class="muted">{logged || "ApplyPilot never submits. Check the page, then submit it yourself."}</div>
          </footer>
        </>
      )}
    </main>
  );
}

render(<App />, document.getElementById("app")!);
