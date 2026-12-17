import { useCallback, useEffect, useRef, useState } from "react";
import { Button as KitButton } from "@/components/affect/button";
import { Checkbox } from "@/components/affect/checkbox";
import { Dialog } from "@/components/affect/dialog";
import { TextArea as KitTextArea } from "@/components/affect/text-area";
import { actionsFileText, detectActions, parseActions, runLine, visibleActions, type ActionsFile, type Detected, type ProjectAction } from "../project-actions.js";
import type { ActionsRead } from "../runner/repo-actions.js";
import type { SessionState } from "../session/projection.js";
import { MAIN_LANE } from "../types.js";
import { isLocal } from "./edition.js";
import { Icon } from "./icons.js";
import { hostApi } from "./local.js";
import { MenuButton, type MenuItem } from "./ui.js";
import type { Send } from "./useSession.js";
import type { Identity } from "./storage.js";
import "./project-actions.css";

/**
 * The project's shared actions (project-actions.ts): `.friday/actions.json`, committed with the repo, shown as a small menu in the
 * session's header and run in the session when a person presses one. Read and written on the computer the project is on, through the
 * runner (runner/repo-actions.ts: the session's own repo route keeps every `.friday` folder out of reach); made, when there is none,
 * from the scripts the project already has; read again when the window comes back, a run ends, a save lands, or every fifteen seconds
 * while the window is in view. Nothing runs by itself: a command runs when its button is pressed, and the first time (or after the
 * file changes it) it is shown and asked about.
 */

type Loaded =
  | { kind: "loading" }
  /** No file: `scripts` is what the project has to make one from. */
  | { kind: "none"; scripts: Detected[] }
  | { kind: "error"; error: string }
  | { kind: "file"; text: string; file: ActionsFile };

/** Where the session works, as the actions see it: the folder the lane is in and the project's own. */
function whereOf(state: SessionState, lane: string): { cwd: string; home?: string } | null {
  const e = state.engines[lane];
  if (!e?.cwd) return null;
  const home = e.home || e.copyOf;
  return { cwd: e.cwd, ...(home ? { home } : {}) };
}

/** The lane the actions are read from: the main one, else the first with a folder. */
export function actionLane(state: SessionState): string | null {
  if (state.engines[MAIN_LANE]?.cwd) return MAIN_LANE;
  return Object.keys(state.engines).find((l) => state.engines[l]?.cwd) ?? null;
}

/** The runner takes the person's own account: the one this window is for (no accounts in the local edition). */
const who = (state: SessionState) => ({ id: state.ownerId, name: "" }) as Identity;
const readOf = (state: SessionState, cwd: string) => hostApi<ActionsRead>(who(state), `/api/runner/actions.read?cwd=${encodeURIComponent(cwd)}`);
const writeOf = (state: SessionState, cwd: string, text: string) => hostApi<{ file: string }>(who(state), "/api/runner/actions.write", { method: "POST", body: JSON.stringify({ cwd, text }) });

/** The actions file, read again when it is likely to have changed (see above). */
export function useActionsFile(state: SessionState, lane: string | null, running: boolean): { loaded: Loaded; reload: () => void } {
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const last = useRef<string | null>(null);
  const cwd = lane ? state.engines[lane]?.cwd : undefined;
  const owner = state.ownerId;
  const load = useCallback(async () => {
    if (!cwd) return;
    try {
      const r = await readOf({ ownerId: owner } as SessionState, cwd);
      // The same answer is the same state: no render for a poll that found nothing new.
      const key = r.text === null ? `\0none${JSON.stringify(r.raw ?? "")}` : r.text;
      if (key === last.current) return;
      last.current = key;
      setLoaded(r.text === null ? { kind: "none", scripts: r.raw ? detectActions(r.raw) : [] } : { kind: "file", text: r.text, file: parseActions(r.text) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Couldn't read the actions file.";
      if (last.current !== `\0err${msg}`) ((last.current = `\0err${msg}`), setLoaded({ kind: "error", error: msg }));
    }
  }, [cwd, owner]);
  useEffect(() => {
    last.current = null;
    void load();
  }, [load]);
  // A run ending is when an agent may have changed it.
  useEffect(() => void (!running && load()), [running, load]);
  // With no file yet there is nothing to watch, only one being made: that comes from the file maker (friday:actions-changed), a run
  // ending, or the window coming back, so the timer looks once a minute then, not every fifteen seconds (4 requests a minute on an
  // idle page, local-idle-cost.spec.ts, 2026-12-16).
  const lastLook = useRef(0);
  useEffect(() => {
    lastLook.current = Date.now();
    const again = () => document.visibilityState === "visible" && ((lastLook.current = Date.now()), void load());
    const timer = window.setInterval(() => (last.current?.startsWith("\0none") && Date.now() - lastLook.current < 60_000 ? undefined : again()), 15_000);
    addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    addEventListener("friday:actions-changed", again);
    return () => {
      clearInterval(timer);
      removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
      removeEventListener("friday:actions-changed", again);
    };
  }, [load]);
  return { loaded, reload: () => void load() };
}

/** Commands this person has run from this project's file (by folder, id and the command's words): a changed one asks again. */
const OK_KEY = "friday.actions.ok";
const okKey = (folder: string, a: ProjectAction) => `${folder}|${a.id}`;
function trusted(folder: string, a: ProjectAction): boolean {
  try {
    return (JSON.parse(localStorage.getItem(OK_KEY) ?? "{}") as Record<string, string>)[okKey(folder, a)] === a.command;
  } catch {
    return false;
  }
}
function trust(folder: string, a: ProjectAction): void {
  try {
    const all = JSON.parse(localStorage.getItem(OK_KEY) ?? "{}") as Record<string, string>;
    localStorage.setItem(OK_KEY, JSON.stringify({ ...all, [okKey(folder, a)]: a.command }));
  } catch {
    // This visit only.
  }
}

/**
 * Runs one action: in the session's terminal in the desktop app (typed and entered there, where it can be watched and stopped), and
 * through the session's own command runner elsewhere (its output lands in the thread).
 */
async function run(a: ProjectAction, at: { cwd: string; home?: string }, lane: string, send: Send, notify?: (m: string) => void): Promise<string | null> {
  const windows = /win/i.test(navigator.platform) && !/darwin/i.test(navigator.platform);
  const line = runLine(a, at, windows);
  // Asked of Terminal.tsx when pressed, so the terminal's code isn't loaded with the header.
  if ((await import("./Terminal.js")).hasShells()) {
    // The terminal opens and the line is typed and entered (SessionView's friday:type-command, with `run`).
    window.dispatchEvent(new CustomEvent("friday:type-command", { detail: { command: line, run: true }, cancelable: true }));
    return null;
  }
  window.dispatchEvent(new CustomEvent("friday:type-command", { detail: { command: "" }, cancelable: true }));
  notify?.(`Running ${a.name}`);
  const r = await send({ type: "folder.run", command: line, lane });
  return r.ok ? null : (r.error ?? "It didn't run.");
}

/** The header's menu (SessionView mounts it for every session; it is nothing but a coding session of the local edition's, and not a watcher's). */
export default function ProjectActions({ state, send, notify, viewer }: { state: SessionState; send: Send; notify?: (m: string) => void; viewer?: boolean }) {
  const mine = isLocal() && !state.options.team && !state.options.work && !viewer;
  const lane = mine ? actionLane(state) : null;
  const running = state.run.status === "running" || Object.values(state.laneRuns).some((r) => r.status === "running");
  const { loaded, reload } = useActionsFile(state, lane, running);
  const [ask, setAsk] = useState<ProjectAction | null>(null);
  const [dialog, setDialog] = useState<"create" | "edit" | null>(null);
  const at = lane ? whereOf(state, lane) : null;
  const folder = at ? (at.home ?? at.cwd) : "";
  const go = async (a: ProjectAction) => {
    if (!lane || !at) return;
    const err = await run(a, at, lane, send, notify);
    if (err) notify?.(err);
  };
  const press = (a: ProjectAction) => (trusted(folder, a) ? void go(a) : setAsk(a));
  // A key bound to an action (its `shortcut` id in the file) asks for it by that id: the same press, the same question the first time.
  const shown = loaded.kind === "file" ? visibleActions(loaded.file.actions, running) : [];
  if (!lane || !at) return null;

  let items: () => MenuItem[];
  if (loaded.kind === "file") {
    const problems = loaded.file.problems;
    items = () => [
      ...shown.map((a): MenuItem => ({ label: a.name, icon: a.icon, sub: a.command, title: a.scope === "repo" ? `${a.command} (in the project's own folder)` : a.command, onSelect: () => press(a) })),
      shown.length === 0 && { node: <p className="pa-empty">{loaded.file.actions.length ? "Nothing to run while it is idle." : "No actions in the file yet."}</p>, height: 40 },
      problems.length > 0 && { node: <ul className="pa-problems" aria-label="Problems in the actions file">{problems.map((p, i) => <li key={i} data-level={p.level}><b>{p.where}</b> {p.message}</li>)}</ul>, height: 24 + problems.length * 44 },
      { label: "Open the actions file", icon: "pencil", onSelect: () => setDialog("edit") },
    ];
  } else return null; // No actions file, no button: it only offered to make one (Arun, 2026-12-14: "get rid of this").

  const bad = loaded.kind === "file" && loaded.file.problems.some((p) => p.level === "error");
  const saved = async (text: string) => {
    try {
      await writeOf(state, at.cwd, text);
    } catch (e) {
      return e instanceof Error ? e.message : "Couldn't save the file.";
    }
    setDialog(null);
    reload();
    window.dispatchEvent(new Event("friday:actions-changed"));
    return null;
  };
  return (
    <>
      <MenuButton label="Project actions" className={`panel-tab icon pa-btn${bad ? " has-problem" : ""}`} items={items} width={300} end>
        <Icon name="play" size={16} />
        {bad && <i className="pa-dot" aria-hidden />}
      </MenuButton>
      {ask && (
        <Dialog
          open
          onOpenChange={(o) => !o && setAsk(null)}
          title={`Run ${ask.name}?`}
          description="This command comes from .friday/actions.json in the project, which anyone with access to it can change."
          size="sm"
          footer={
            <>
              <KitButton size="sm" variant="ghost" onClick={() => setAsk(null)}>
                Cancel
              </KitButton>
              <KitButton size="sm" variant="primary" icon={<Icon name="play" size={13} />} onClick={() => (trust(folder, ask), setAsk(null), void go(ask))} data-testid="pa-run">
                Run
              </KitButton>
            </>
          }
        >
          <pre className="pa-cmd">{runLine(ask, at)}</pre>
        </Dialog>
      )}
      {dialog === "edit" && loaded.kind === "file" && <EditActions text={loaded.text} onClose={() => setDialog(null)} onSave={saved} />}
    </>
  );
}

/** The first file: this project's scripts as a checklist, all ticked, made into the file when asked. Nothing runs. */
function CreateActions({ scripts, onClose, onCreate }: { scripts: Detected[]; onClose: () => void; onCreate: (picked: ProjectAction[]) => Promise<string | null> }) {
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(scripts.map((s) => [s.action.id, true])));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const picked = scripts.filter((s) => on[s.action.id]).map((s) => s.action);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Create actions file"
      description="Buttons for this project's own scripts, saved in .friday/actions.json so the team shares them. Nothing runs until someone presses one."
      size="md"
      footer={
        <>
          <KitButton size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </KitButton>
          <KitButton
            size="sm"
            variant="primary"
            disabled={!picked.length && scripts.length > 0}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setErr((await onCreate(picked)) ?? "");
              setBusy(false);
            }}
            data-testid="pa-create"
          >
            {!scripts.length ? "Create an empty file" : picked.length === 1 ? "Create with 1 action" : `Create with ${picked.length} actions`}
          </KitButton>
        </>
      }
    >
      {!scripts.length && <p className="pa-empty">No scripts found here. The file starts empty, ready for your own.</p>}
      <div className="pa-list">
        {scripts.map((s) => (
          <Checkbox key={s.action.id} checked={!!on[s.action.id]} onChange={(e) => setOn((o) => ({ ...o, [s.action.id]: e.target.checked }))} label={s.action.name} description={`${s.action.command}  ·  ${s.from}`} />
        ))}
      </div>
      {err && (
        <p className="pa-err" role="alert">
          {err}
        </p>
      )}
    </Dialog>
  );
}

/** The file itself, as text, with what is wrong with it said under it as it is typed. Saved as written. */
function EditActions({ text, onClose, onSave }: { text: string; onClose: () => void; onSave: (text: string) => Promise<string | null> }) {
  const [draft, setDraft] = useState(text);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const parsed = parseActions(draft);
  const broken = parsed.problems.some((p) => p.where === "The file" && p.level === "error");
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Project actions"
      description=".friday/actions.json in the project. Commit it and the team has the same buttons."
      size="lg"
      footer={
        <>
          <KitButton size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </KitButton>
          <KitButton
            size="sm"
            variant="primary"
            disabled={broken || draft === text}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setErr((await onSave(draft)) ?? "");
              setBusy(false);
            }}
            data-testid="pa-save"
          >
            Save
          </KitButton>
        </>
      }
    >
      <KitTextArea className="pa-edit" aria-label="The actions file" minRows={10} maxRows={18} spellCheck={false} value={draft} onChange={(e) => setDraft(e.target.value)} />
      {parsed.problems.length > 0 && (
        <ul className="pa-problems flat" aria-label="Problems in the file">
          {parsed.problems.map((p, i) => (
            <li key={i} data-level={p.level}>
              <b>{p.where}</b> {p.message}
            </li>
          ))}
        </ul>
      )}
      {err && (
        <p className="pa-err" role="alert">
          {err}
        </p>
      )}
    </Dialog>
  );
}

/** Settings' row (a session's gear menu): the file's state in a few words, and the way to open or make it. */
export function ActionsSettingsRow({ state }: { state: SessionState }) {
  const lane = isLocal() && !state.options.team && !state.options.work ? actionLane(state) : null;
  const { loaded, reload } = useActionsFile(state, lane, false);
  const [dialog, setDialog] = useState<"create" | "edit" | null>(null);
  const cwd = lane ? state.engines[lane]?.cwd : undefined;
  if (!lane || !cwd) return null;
  const n = loaded.kind === "file" ? loaded.file.actions.length : 0;
  const words = loaded.kind === "file" ? `${n} action${n === 1 ? "" : "s"}${loaded.file.problems.length ? `, ${loaded.file.problems.length} to fix` : ""}` : loaded.kind === "none" ? "Not made yet" : loaded.kind === "error" ? "Couldn't read it" : "";
  const saved = async (text: string) => {
    try {
      await writeOf(state, cwd, text);
    } catch (e) {
      return e instanceof Error ? e.message : "Couldn't save the file.";
    }
    setDialog(null);
    reload();
    window.dispatchEvent(new Event("friday:actions-changed"));
    return null;
  };
  return (
    <div className="set-row">
      <div>
        <div className="set-label">Project actions</div>
        <div className="muted small">{words}</div>
      </div>
      {loaded.kind === "file" ? (
        <KitButton size="sm" variant="secondary" onClick={() => setDialog("edit")}>
          Open file
        </KitButton>
      ) : loaded.kind === "none" ? (
        <KitButton size="sm" variant="secondary" onClick={() => setDialog("create")}>
          Create file
        </KitButton>
      ) : null}
      {dialog === "create" && loaded.kind === "none" && <CreateActions scripts={loaded.scripts} onClose={() => setDialog(null)} onCreate={(picked) => saved(actionsFileText(picked))} />}
      {dialog === "edit" && loaded.kind === "file" && <EditActions text={loaded.text} onClose={() => setDialog(null)} onSave={saved} />}
    </div>
  );
}
