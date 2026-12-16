/**
 * The VS Code bridge's routes (/api/vscode/*): asks and keys from Code's VS Code, its palette, tasks, reviews, dev servers and
 * the rest the extension calls. Moved out of app.ts whole (audit 2026-12-13, P2-1): what they use of the app comes in VscodeDeps.
 */
import type http from "node:http";
import type { Redis } from "ioredis";
import { timingSafeEqual } from "node:crypto";
import { vscodeToken } from "../runner/vscode.js";
import { cleanFeed, isPageAction, type PaletteFeed } from "../vscode-palette.js";
import { mergeTasks } from "../vscode-board.js";
import { prRoute as prIdeRoute } from "../runner/pr-ide.js";
import { ciCheckLog, ciFixText, ciOverview } from "../runner/ci-checks.js";
import { stackOp } from "../runner/stack-pr.js";
import { serversOp } from "../runner/dev-servers.js";
import { kindOf } from "../artifacts.js";
import { ENGINE_TOOLS, type EngineTool } from "../types.js";
import { isNightAt, type LaterTask } from "../later.js";
import { diveOf, questionById, startQuestion } from "../ask-code.js";
import { writeCommitMessage } from "../commit-ask.js";
import { askTerminal } from "../term-ask.js";
import { freshAllDirty, readDirty, rememberDirty, type DirtyFiles } from "../vscode-dirty.js";
import { repoOfFolder } from "../code-brain.js";
import { type BrainKind } from "../brain.js";
import { LOCAL_WORKSPACE } from "../local/identity.js";
import { planOf as taskPlan, taskRouting } from "../ide-routing-task.js";
import { autoPick } from "../ide-routing.js";
import { localEdition } from "../local-edition.js";
import { cutOff } from "../ide-restore.js";
import path from "node:path";
import { crossSite, json, readJson, str } from "../http-util.js";
import type { AppOptions } from "../app.js";
import type { SessionStore } from "../session/store.js";
import type { EngineHub } from "../engine/hub.js";
import type { RunLog } from "../run-log.js";
import type { LaterStore } from "../later-store.js";
import type { Account } from "../identity-types.js";
import type { Workspace } from "../workspace-types.js";
import type { AheadDeps } from "../limit-ahead.js";
import type { Learned } from "../route-learning.js";
import type { DeepDives, DiveHost } from "../deep-dive.js";
import type { BrainRegistry } from "../brain.js";
import type { SessionState } from "../session/projection.js";
import type { ToolOption } from "../routing.js";

/** What of a workspace's tenant these routes use. */
type VscodeTenant = { dives: DeepDives; brain: BrainRegistry };
/** What the routes use of the app (createApp's own). */
export interface VscodeDeps {
  o: Pick<AppOptions, "local" | "prefix">;
  store: SessionStore;
  redis: Redis;
  hub: EngineHub;
  later: LaterStore | null;
  runLog: RunLog;
  tenant: (workspaceId: string) => VscodeTenant;
  context: (req: http.IncomingMessage) => Promise<{ me: Account; workspace: Workspace; t: VscodeTenant } | null>;
  identity: (req: http.IncomingMessage) => Promise<Account | null>;
  diveHost: (userId: string) => DiveHost;
  aheadDeps: AheadDeps;
  learnedFor: (ws: string) => Promise<Learned>;
  toolOptionsFor: (ownerId: string) => Promise<ToolOption[]>;
  workspaceOf: (state: SessionState) => string | null;
}

/** What a debug ask keeps of its stack and variables, whatever was sent (15 frames, 60 variables, values to 200 characters). */
function debugBits(body: Record<string, unknown>) {
  const list = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max).filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
  const stack = list(body.stack, 15).map((f) => ({ name: str(f.name, 120), path: str(f.path, 400), line: typeof f.line === "number" && Number.isFinite(f.line) ? Math.max(0, Math.floor(f.line)) : 0 }));
  const vars = list(body.vars, 60).map((v) => ({ name: str(v.name, 120), value: typeof v.value === "string" ? v.value.slice(0, 200) : "", ...(str(v.type, 60) ? { type: str(v.type, 60) } : {}), ...(str(v.scope, 40) ? { scope: str(v.scope, 40) } : {}) }));
  return { reason: str(body.reason, 40), ...(body.reproduce === true ? { reproduce: true } : {}), stack, vars };
}

/** The latest ask from VS Code (⌘L), numbered: see /api/vscode/ask. */
let vscodeAsk: { seq: number; ask: { path: string; from: number; to: number; text: string; root: string; at: number; kind?: "fix" | "explain" | "test" | "refactor" | "edit" | "debug" | "bisect" | "cover" | "restructure" | "restack" | "todo" | "question" | "ci"; problem?: string; source?: string; cwd?: string; line?: number; symbol?: string; symbolKind?: string; instruction?: string; reason?: string; reproduce?: boolean; stack?: { name: string; path: string; line: number }[]; vars?: { name: string; value: string; type?: string; scope?: string }[] } | null } = { seq: 0, ask: null };
/** Pages holding a long poll on /api/vscode/asks, woken by a new ask or key. */
const vscodeWaiters = new Set<() => void>();
const wakeVscode = () => {
  for (const w of [...vscodeWaiters]) w();
};
/** The latest Friday key pressed inside VS Code, numbered: see /api/vscode/key. */
let vscodeKey: { seq: number; key: "mode" | "agent" | "root" | "task" | "new" | "needs" | "action" | null; root?: string; sid?: string; action?: string; invite?: string; inCode?: boolean } = { seq: 0, key: null };
/** What the page says for the IDE's Friday palette (/api/vscode/palette): Agents sessions to open and the chat Code's column shows. */
let palettePage: PaletteFeed = { agents: [], chat: null };
/** Whether the IDE's quiet-while-typing setting is on (null: never said), and the last number a key was typed at: see /api/vscode/key "focus". */
let vscodeFocus: { seq: number; quiet: boolean | null; typedSeq: number } = { seq: 0, quiet: null, typedSeq: 0 };
/** The newest self-review's findings, for the IDE's comment threads (/api/vscode/review). */
let codeReview: { sid: string; at: number; seq: number; folder: string; findings: { title: string; severity: string; status: string; detail: string; file: string; line: number }[] } = { sid: "", at: 0, seq: 0, folder: "", findings: [] };
/** Code's chats as the page last said them, for the IDE's task board (/api/vscode/tasks). */
let codeTasks: { sid: string; title: string; folder: string; tool: string; at: number; linked?: boolean }[] = [];
/** The Agents sessions working in the IDE's folder, as the page last said (/api/vscode/tasks): listed on the Tasks view beside Code's chats. */
let codeAgentTasks: { sid: string; title: string; folder: string; tool: string; at: number; linked?: boolean }[] = [];
/** How many of Agents' Needs you wait on the person, as the page last said: the IDE's status bar shows it beside Code's own. */
let codeAgentsWaiting = 0;
/** What each IDE window has unsaved (vscode-dirty.ts), by its folder, for a rewind's confirm. */
const vscodeDirty = new Map<string, DirtyFiles>();

/**
 * The files a task's agents have changed and not committed, as full paths on this computer, with the newest report's number, so
 * the IDE can mark them in its Explorer and say when more change (Arun, 2026-11-19: "it made some changes but idk if it is
 * registering properly on the ide").
 */
function taskChanges(st: SessionState | null): { files: { path: string; status: string; add: number; del: number }[]; changeSeq: number; editing: string[]; base: string } {
  if (!st) return { files: [], changeSeq: 0, editing: [], base: "" };
  const files: { path: string; status: string; add: number; del: number }[] = [];
  let changeSeq = 0;
  // `editing`: the files the agents' current runs have named in their edit calls so far (a tool reports its change set only when its
  // turn ends, so this is what says which file it is in now); `base`: the commit the change set is measured from, so the IDE can read
  // a file as it was before the agent (Keep / Undo on each block).
  const editing: string[] = [];
  let base = "";
  for (const [lane, list] of Object.entries(st.runWrote ?? {})) {
    if (st.lanes?.find((l) => l.id === lane)?.name.startsWith("Race · ")) continue;
    const cwd = st.engines?.[lane]?.cwd ?? "";
    for (const p of list) editing.push(cwd && !path.isAbsolute(p) ? path.join(cwd, p) : p);
  }
  // A race's copies are left out: their changes are not in the IDE's folder until one is kept, and the race card in the column says
  // them. Counted here, the IDE said "Claude Code changed 3 files in “Race: …”: README.md, README.md…" (three racers' files, under
  // the first tool's name) with a Review that opened the folder's own, empty diff (2026-12-08 race rework).
  const racer = (lane: string) => !!st.lanes?.find((l) => l.id === lane)?.name.startsWith("Race · ");
  for (const [lane, d] of Object.entries(st.diffs ?? {})) {
    if (racer(lane)) continue;
    const cwd = st.engines?.[lane]?.cwd ?? "";
    changeSeq = Math.max(changeSeq, d.seq);
    if (!base && /^[0-9a-f]{7,64}$/i.test(d.base ?? "")) base = d.base;
    for (const f of d.files.slice(0, 300)) {
      files.push({ path: cwd && !path.isAbsolute(f.path) ? path.join(cwd, f.path) : f.path, status: f.status, add: f.additions, del: f.deletions });
    }
  }
  return { files: files.slice(0, 300), changeSeq, editing: editing.slice(0, 300), base };
}

/**
 * Where a task stands, read from its session: waiting on you (a question, an approval, an agent stopped to ask), running, a pull
 * request open (its number), or done. `since` is when it got there, for "18m"; `detail` is the line under its name.
 */
function taskStanding(st: SessionState | null): { status: "waiting" | "running" | "pr" | "done"; detail: string; since: number; pr?: string } {
  if (!st) return { status: "done", detail: "", since: 0 };
  const runs = [st.run, ...Object.values(st.laneRuns ?? {})];
  const since = Math.max(0, ...runs.map((r) => r.sinceAt ?? 0));
  const q = Object.values(st.openQuestions ?? {})[0] as { question?: string; text?: string } | undefined;
  const ask = Object.values(st.asks ?? {})[0]?.questions?.[0] as { question?: string; text?: string } | undefined;
  const approvals = Object.keys(st.approvals ?? {}).length;
  if (q || ask || approvals || runs.some((r) => r.status === "waiting_for_human")) {
    const words = (q?.question ?? q?.text ?? ask?.question ?? ask?.text ?? "").replace(/\s+/g, " ").trim();
    return { status: "waiting", detail: approvals && !words ? "asks to run something" : words ? `asks: ${words.slice(0, 120)}` : "waiting on you", since };
  }
  if (runs.some((r) => r.status === "running")) return { status: "running", detail: "working", since };
  if (runs.some((r) => r.status === "error")) return { status: "waiting", detail: `stopped: ${(runs.find((r) => r.status === "error")?.error ?? "an error").slice(0, 100)}`, since };
  const pr = st.pr && !st.pr.merged ? st.pr.url : "";
  if (pr) return { status: "pr", detail: `PR #${/\/pull\/(\d+)/.exec(pr)?.[1] ?? ""} open`.replace(" # ", " "), since, pr };
  return { status: "done", detail: st.pr?.merged ? "merged" : "", since };
}

/** Code's chats as the page last said them (surfaceFor in app.ts). */
export const codeTasksNow = () => codeTasks;

/** Answers a /api/vscode/* request; false when it isn't one of these. */
export async function vscodeRoutes(d: VscodeDeps, req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  const { o, store, redis, hub, later, runLog, tenant, context, identity, diveHost, aheadDeps, learnedFor, toolOptionsFor, workspaceOf } = d;
  const run = async (): Promise<unknown> => {
    // Code's VS Code (runner/vscode.ts, ide/VsCodeView.tsx): ⌘L in the editor asks Friday's agent about the selected code. The
    // Friday extension inside VS Code POSTs the ask with this start's token (it has no cookie and no Origin: a program on this
    // computer); the page reads the latest one by polling. One ask is kept, with a number that grows, so a page that missed one
    // while it was away asks for what is newer than the last it saw.
    if (url.pathname === "/api/vscode/ask" && req.method === "POST" && o.local && localEdition()) {
      const want = Buffer.from(vscodeToken() ?? "");
      const given = Buffer.from(String(req.headers["x-friday-vscode"] ?? ""));
      if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) return json(res, 401, { error: "Not from Friday's VS Code." });
      return void readJson(req).then(
        (body) => {
          const path = str(body.path, 1000);
          const text = typeof body.text === "string" ? body.text.slice(0, 20_000) : "";
          // "fix" or "explain": a problem the IDE shows (a squiggle, a failed command) for Friday's column to take up. A failed
          // command names no file; its problem is its output.
          // "test" and "refactor" come from the actions above a function (extension lens.js), with the symbol's name and kind.
          // "restructure": Friday: Refactor across the codebase… (extension refactor.js); the change asked for is its problem.
          // "question": "Ask the codebase" (ask-code.ts), the person's question in `instruction`, the selection (if any) as the lines.
          const kind = body.kind === "fix" || body.kind === "explain" || body.kind === "test" || body.kind === "refactor" || body.kind === "edit" || body.kind === "debug" || body.kind === "bisect" || body.kind === "cover" || body.kind === "restructure" || body.kind === "restack" || body.kind === "todo" || body.kind === "question" || body.kind === "ci" ? body.kind : "ask";
          const symbol = str(body.symbol, 200);
          const problem = typeof body.problem === "string" ? body.problem.slice(0, kind === "ci" ? 24_000 : 8000) : "";
          // "edit": ⌘K, a change asked for in place on some lines (the instruction), which the agent makes and the IDE shows as Keep / Undo.
          const instruction = typeof body.instruction === "string" ? body.instruction.trim().slice(0, 2000) : "";
          if (kind === "edit" && (!path || !instruction)) return json(res, 400, { error: "Which lines, and what to change?" });
          // "debug" with a stack and no readable file (every frame runtime code) is still something to read.
          const debug = kind === "debug" ? debugBits(body) : null;
          if (kind === "question" && !instruction) return json(res, 400, { error: "What do you want to know?" });
          // "bisect" may have nothing said yet: the agent asks what broke.
          if (!path && kind !== "question" && !(kind !== "ask" && (problem || kind === "bisect")) && !debug?.stack.length) return json(res, 400, { error: "No file." });
          const line = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(1, Math.floor(v)) : 1);
          const from = line(body.from);
          // "debug": a stop in the debugger (extension debug.js), with its stack and variables, or the person's own words about what
          // goes wrong (reproduce). Held to what the IDE says it keeps: 15 frames, 60 variables, 200 characters a value.
          vscodeAsk = {
            seq: vscodeAsk.seq + 1,
            ask: { path, from, to: Math.max(from, line(body.to)), text, root: str(body.root, 1000), at: Date.now(), ...(kind !== "ask" ? { kind, problem, source: str(body.source, 600), ...(str(body.cwd, 1000) ? { cwd: str(body.cwd, 1000) } : {}), ...(symbol ? { symbol, symbolKind: str(body.symbolKind, 20) } : {}), ...(typeof body.line === "number" ? { line: line(body.line) } : {}), ...(instruction ? { instruction } : {}), ...(debug ?? {}) } : {}) },
          };
          wakeVscode();
          return json(res, 200, { ok: true, seq: vscodeAsk.seq });
        },
        () => json(res, 400, { error: "That body is not JSON." }),
      );
    }
    // A Friday key pressed inside VS Code (⌘E the Agents/Code switch, ⌘⌥B the agent column): the cross-origin frame keeps its keys
    // from the page, so the extension forwards them here, by the same token, and the page picks them up beside the asks.
    if (url.pathname === "/api/vscode/key" && req.method === "POST" && o.local && localEdition()) {
      const want = Buffer.from(vscodeToken() ?? "");
      const given = Buffer.from(String(req.headers["x-friday-vscode"] ?? ""));
      if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) return json(res, 401, { error: "Not from Friday's VS Code." });
      return void readJson(req).then(
        (body) => {
          // "needs": the status bar's "waiting in Agents", opening Agents' Needs you.
          if (body.key !== "mode" && body.key !== "agent" && body.key !== "root" && body.key !== "task" && body.key !== "new" && body.key !== "needs" && body.key !== "action" && body.key !== "focus") return json(res, 400, { error: "Not a Friday key." });
          // "action": one of Friday's palette in the IDE (vscode-palette.ts), run by the page; "open-session" carries the session.
          if (body.key === "action") {
            if (!isPageAction(body.action)) return json(res, 400, { error: "Not one of Friday's actions." });
            const sid = str(body.sid, 64);
            const invite = str(body.invite, 2000);
            if (body.action === "open-session" && (!sid || !invite)) return json(res, 400, { error: "Which session?" });
            vscodeKey = { seq: vscodeKey.seq + 1, key: "action", action: body.action, ...(sid ? { sid } : {}), ...(invite ? { invite } : {}) };
            wakeVscode();
            return json(res, 200, { ok: true, seq: vscodeKey.seq });
          }
          // "focus": the editor is being typed in (typing) and/or the quiet-while-typing setting (quiet), which holds Friday's pings
          // (ide/quiet.ts). Kept apart from the one-shot key slot, so it never overwrites a task or root key and the setting is
          // answered on every look, the first included.
          if (body.key === "focus") {
            const typing = typeof body.typing === "boolean" ? body.typing : undefined;
            const quiet = typeof body.quiet === "boolean" ? body.quiet : undefined;
            if (typing === undefined && quiet === undefined) return json(res, 400, { error: "focus takes a boolean typing or quiet." });
            vscodeFocus = { seq: vscodeFocus.seq + 1, quiet: quiet ?? vscodeFocus.quiet, typedSeq: typing ? vscodeFocus.seq + 1 : vscodeFocus.typedSeq };
            wakeVscode();
            return json(res, 200, { ok: true, seq: vscodeFocus.seq });
          }
          // "task": a task picked on the IDE's board, shown in Code's column; "new": its New task.
          if (body.key === "task") {
            const sid = str(body.sid, 64);
            if (!sid) return json(res, 400, { error: "Which task?" });
            // `inCode`: an Agents session picked to open as a linked tab in Code, not in Agents (the board's context menu).
            vscodeKey = { seq: vscodeKey.seq + 1, key: "task", sid, ...(body.inCode === true ? { inCode: true } : {}) };
            wakeVscode();
            return json(res, 200, { ok: true, seq: vscodeKey.seq });
          }
          // "root": the folder VS Code opened (its own Open Folder): Code takes it as its folder.
          const root = body.key === "root" ? str(body.root, 4000) : "";
          if (body.key === "root" && !root) return json(res, 400, { error: "Which folder?" });
          vscodeKey = { seq: vscodeKey.seq + 1, key: body.key, ...(root ? { root } : {}) };
          wakeVscode();
          return json(res, 200, { ok: true, seq: vscodeKey.seq });
        },
        () => json(res, 400, { error: "That body is not JSON." }),
      );
    }
    // "Ask the codebase" (ask-code.ts): the page starts a question the IDE asked (POST) and reads its answer back (GET ?id=). It rides
    // Deep Dive's ask when this folder has a Deep Dive, else the person's coding tool reads the folder.
    if (url.pathname === "/api/vscode/question" && o.local && localEdition()) {
      const ctx = await context(req);
      if (!ctx) return json(res, 401, { error: "Sign in first." });
      if (req.method === "GET") {
        // Whether this folder's repo has a Deep Dive yet, for the offer to build one (never offered over one that is there).
        const asked = str(url.searchParams.get("folder"), 1000);
        if (asked) return json(res, 200, { dive: (await diveOf(ctx.t.dives, diveHost(ctx.me.id), asked)).state });
        const q = questionById(str(url.searchParams.get("id"), 40));
        return q ? json(res, 200, { question: q }) : json(res, 404, { error: "That question is gone." });
      }
      if (req.method !== "POST") return json(res, 405, { error: "GET or POST." });
      return void readJson(req).then(
        async (body) => {
          const folder = str(body.folder, 1000);
          const question = str(body.question, 2000);
          if (!folder || !question) return json(res, 400, { error: "Which folder, and what do you want to know?" });
          const line = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(1, Math.floor(v)) : 1);
          const path = str(body.path, 1000);
          const from = line(body.from);
          const text = typeof body.text === "string" ? body.text.slice(0, 20_000) : "";
          try {
            const q = await startQuestion({ dives: ctx.t.dives, host: diveHost(ctx.me.id), folder, question, by: ctx.me.id, tool: ENGINE_TOOLS.includes(body.tool as EngineTool) ? (body.tool as EngineTool) : null, selection: path && text ? { path, from, to: Math.max(from, line(body.to)), text } : null });
            return json(res, 202, { question: q });
          } catch (e) {
            return json(res, 400, { error: (e as Error).message });
          }
        },
        () => json(res, 400, { error: "That body is not JSON." }),
      );
    }
    // "Write message" in the IDE's Source Control box (commit-ask.ts): the IDE sends the diff it sees and the last commits; the person's own
    // coding tool writes the message in the repo's voice, with the why from the Code chat that made the changes. Text only: the box fills,
    // nothing is committed.
    if (url.pathname === "/api/vscode/commit-message" && req.method === "POST" && o.local && localEdition()) {
      const want = Buffer.from(vscodeToken() ?? "");
      const given = Buffer.from(String(req.headers["x-friday-vscode"] ?? ""));
      if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) return json(res, 401, { error: "Not from Friday's IDE." });
      return void readJson(req).then(
        async (body) => {
          const root = str(body.root, 4000);
          if (!root) return json(res, 400, { error: "Which folder? (Or the request was too big to read.)" });
          const files = (Array.isArray(body.files) ? body.files : []).filter((x: unknown): x is Record<string, unknown> => !!x && typeof x === "object").map((x) => ({ path: str(x.path, 1000), status: str(x.status, 20) })).filter((x) => x.path).slice(0, 500);
          const log = (Array.isArray(body.log) ? body.log : []).filter((x: unknown): x is Record<string, unknown> => !!x && typeof x === "object").map((x) => ({ subject: str(x.subject, 300), body: x.body === true })).filter((x) => x.subject).slice(0, 60);
          try {
            const answer = await writeCommitMessage(diveHost(""), { list: () => codeTasks, state: (sid) => store.state(sid).catch(() => null), events: (sid) => store.events(sid) }, { root, diff: typeof body.diff === "string" ? body.diff.slice(0, 200_000) : "", files, log, staged: body.staged !== false });
            return json(res, 200, answer);
          } catch (e) {
            return json(res, 500, { error: (e as Error).message });
          }
        },
        () => json(res, 400, { error: "That body is not JSON." }),
      );
    }
    // The terminal helper (term-ask.ts): "Friday: Write a command" sends a request in plain words, a command that failed sends itself and
    // its output; the person's own coding tool answers read-only with a command and a line about it. Text only: the IDE puts the command
    // in the terminal without pressing Enter.
    if (url.pathname === "/api/vscode/terminal-help" && req.method === "POST" && o.local && localEdition()) {
      const want = Buffer.from(vscodeToken() ?? "");
      const given = Buffer.from(String(req.headers["x-friday-vscode"] ?? ""));
      if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) return json(res, 401, { error: "Not from Friday's IDE." });
      return void readJson(req).then(
        async (body) => {
          const mode = body.mode === "explain" ? "explain" : "write";
          const f = body.failed && typeof body.failed === "object" ? (body.failed as Record<string, unknown>) : null;
          const recent = (Array.isArray(body.recent) ? body.recent : []).filter((x: unknown): x is Record<string, unknown> => !!x && typeof x === "object").map((x) => ({ cmd: str(x.cmd, 300), exit: typeof x.exit === "number" ? x.exit : undefined })).filter((x) => x.cmd).slice(-8);
          try {
            const answer = await askTerminal(diveHost(""), {
              mode,
              request: str(body.request, 1000),
              failed: f ? { cmd: str(f.cmd, 600), output: typeof f.output === "string" ? f.output.slice(-8000) : "", exit: typeof f.exit === "number" ? f.exit : undefined } : undefined,
              shell: str(body.shell, 40),
              os: str(body.os, 40),
              cwd: str(body.cwd, 1000),
              root: str(body.root, 4000),
              recent,
            });
            return json(res, 200, answer);
          } catch (e) {
            return json(res, 500, { error: (e as Error).message });
          }
        },
        () => json(res, 400, { error: "That body is not JSON." }),
      );
    }
    if (url.pathname === "/api/vscode/asks" && req.method === "GET" && o.local && localEdition()) {
      const since = Number(url.searchParams.get("since"));
      const kSince = Number(url.searchParams.get("kseq"));
      const s0 = Number.isFinite(since) ? since : 0;
      const k0 = Number.isFinite(kSince) ? kSince : 0;
      const fSince = Number(url.searchParams.get("fseq"));
      const f0 = Number.isFinite(fSince) ? fSince : 0;
      const answer = () => ({
        fseq: vscodeFocus.seq,
        ...(vscodeFocus.quiet !== null ? { quiet: vscodeFocus.quiet } : {}),
        ...(vscodeFocus.typedSeq > f0 ? { typing: true } : {}),
        seq: vscodeAsk.seq,
        ask: vscodeAsk.ask && vscodeAsk.seq > s0 ? vscodeAsk.ask : null,
        kseq: vscodeKey.seq,
        key: vscodeKey.key && vscodeKey.seq > k0 ? vscodeKey.key : null,
        ...(vscodeKey.root && vscodeKey.seq > k0 ? { root: vscodeKey.root } : {}),
        ...(vscodeKey.sid && vscodeKey.seq > k0 ? { sid: vscodeKey.sid } : {}),
        ...(vscodeKey.action && vscodeKey.seq > k0 ? { action: vscodeKey.action } : {}),
        ...(vscodeKey.invite && vscodeKey.seq > k0 ? { invite: vscodeKey.invite } : {}),
        ...(vscodeKey.inCode && vscodeKey.seq > k0 ? { inCode: true } : {}),
      });
      // A long poll: with nothing newer than what the page has, hold the reply (up to 25 s) and send it the moment an ask or a key
      // arrives, so ⌘L lands in a few milliseconds and an idle Code window sends one request every 25 s, not one every second. A
      // first look (the page's number is past ours: it has none yet, or this server started over) is answered at once.
      const nothingNew = vscodeAsk.seq <= s0 && vscodeKey.seq <= k0 && vscodeFocus.seq <= f0;
      const firstLook = s0 > vscodeAsk.seq || k0 > vscodeKey.seq || f0 > vscodeFocus.seq;
      if (url.searchParams.get("wait") !== "1" || !nothingNew || firstLook) return json(res, 200, answer());
      let finished = false;
      const finish = (reply: boolean) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        vscodeWaiters.delete(wake);
        if (reply && !res.writableEnded && !res.destroyed) json(res, 200, answer());
      };
      const wake = () => finish(true);
      const timer = setTimeout(wake, 25_000);
      vscodeWaiters.add(wake);
      res.on("close", () => finish(false));
      return;
    }

    // The IDE's Memory view (Arun, 2026-11-20, wave 5: "one shared brain"): the open folder's repo in the project brain, read and put
    // right from the IDE with its token. The same entries, under the same repo key, that Agents' memory page and every briefing use.
    if (url.pathname === "/api/vscode/memory" && o.local && localEdition()) {
      const want = Buffer.from(vscodeToken() ?? "");
      const given = Buffer.from(String(req.headers["x-friday-vscode"] ?? ""));
      if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) return json(res, 401, { error: "Not from Friday's IDE." });
      const brain = tenant(LOCAL_WORKSPACE.id).brain;
      const one = async (folder: string, remote: string, op: string, b: Record<string, unknown>) => {
        const repo = repoOfFolder(folder, remote);
        const enabled = await brain.enabled();
        if (!repo) return { status: 200, body: { enabled, repo: null, entries: [] } };
        const kindOf = (v: unknown) => (["correction", "decision", "pitfall", "convention", "fact"].includes(String(v)) ? (String(v) as BrainKind) : undefined);
        if (op === "add") await brain.add(repo.key, repo.name, { text: String(b.text ?? ""), ...(kindOf(b.kind) ? { kind: kindOf(b.kind)! } : {}) }, o.local!.user, "code");
        else if (op === "edit") await brain.update(repo.key, str(b.id, 20), { ...(typeof b.text === "string" ? { text: b.text } : {}), ...(kindOf(b.kind) ? { kind: kindOf(b.kind)! } : {}), ...(typeof b.pinned === "boolean" ? { pinned: b.pinned } : {}) });
        else if (op === "forget") await brain.remove(repo.key, str(b.id, 20));
        return { status: 200, body: { enabled, repo, entries: await brain.list(repo.key) } };
      };
      if (req.method === "GET") {
        return void one(str(url.searchParams.get("folder"), 1000), str(url.searchParams.get("remote"), 500), "list", {}).then(
          (r) => json(res, r.status, r.body),
          (e) => json(res, 400, { error: (e as Error).message }),
        );
      }
      if (req.method !== "POST") return json(res, 405, { error: "GET or POST." });
      return void readJson(req).then(
        (b) => one(str(b.folder, 1000), str(b.remote, 500), str(b.op, 10), b).then((r) => json(res, r.status, r.body), (e) => json(res, 400, { error: (e as Error).message })),
        () => json(res, 400, { error: "That body is not JSON." }),
      );
    }

    // Auto in Code's tool picker (Arun, 2026-11-20, wave 5): the tool with the most room left on the person's own plans for the task
    // being typed, and why in a line (ide-routing.ts autoPick). The page asks as the words are typed; only the usage numbers the
    // computer's runner already reports are read, never a tool's token, and only tools on this computer's own sign-ins are ranked.
    if (url.pathname === "/api/vscode/auto" && o.local && localEdition()) {
      if (req.method !== "POST") return json(res, 405, { error: "POST." });
      return void readJson(req).then(
        async (body) => {
          const me = await identity(req).catch(() => null);
          const ready = (await toolOptionsFor(me?.id ?? "").catch(() => [] as ToolOption[])).filter((t) => t.ready);
          const usual = (ENGINE_TOOLS as readonly string[]).includes(String(body.usual)) ? (body.usual as EngineTool) : "";
          const learned = await learnedFor(LOCAL_WORKSPACE.id).catch(() => ({}));
          return json(res, 200, { pick: autoPick({ ready, text: str(body.task, 2000), usual, learned }) });
        },
        () => json(res, 400, { error: "That body is not JSON." }),
      );
    }

    // The IDE's task board (Arun, 2026-11-19, the engineer loop: "every task at once, in Code"): the page says which sessions are
    // Code's chats (they are kept in its own storage, code-chats.ts), and the IDE's Friday view and status bar read them back with
    // where each stands, read from the session itself: waiting on you, running, a pull request open, or done.
    if (url.pathname === "/api/vscode/tasks" && o.local && localEdition()) {
      if (req.method === "POST") {
        return void readJson(req).then(
          (body) => {
            const list = Array.isArray(body.tasks) ? body.tasks : [];
            codeTasks = list
              .filter((x: unknown): x is Record<string, unknown> => !!x && typeof x === "object")
              .map((x) => ({ sid: str(x.sid, 64), title: str(x.title, 200), folder: str(x.folder, 1000), tool: str(x.tool, 40), at: typeof x.at === "number" ? x.at : 0, linked: x.linked === true }))
              .filter((x) => x.sid);
            const codeSids = codeTasks.filter((x) => !x.linked).map((x) => x.sid);
            if (codeSids.length) void redis.sadd(`${o.prefix}code-sids`, ...codeSids).catch(() => {});
            codeTasks = codeTasks.slice(0, 100);
            // The Agents sessions working in this IDE folder, so the Tasks view lists them beside Code's own (vscode-board.ts).
            codeAgentTasks = (Array.isArray(body.agents) ? body.agents : [])
              .filter((x: unknown): x is Record<string, unknown> => !!x && typeof x === "object")
              .map((x: Record<string, unknown>) => ({ sid: str(x.sid, 64), title: str(x.title, 200), folder: str(x.folder, 1000), tool: str(x.tool, 40), at: typeof x.at === "number" ? x.at : 0 }))
              .filter((x: { sid: string }) => x.sid)
              .slice(0, 50);
            // What waits on the person in Agents, for the IDE's status bar (the page counts it from its Needs you).
            codeAgentsWaiting = typeof body.agentsWaiting === "number" && Number.isFinite(body.agentsWaiting) ? Math.max(0, Math.min(999, Math.floor(body.agentsWaiting))) : 0;
            return json(res, 200, { ok: true });
          },
          () => json(res, 400, { error: "That body is not JSON." }),
        );
      }
      if (req.method !== "GET") return json(res, 405, { error: "GET or POST." });
      // Read by the IDE (its token) and by Friday's own page (the footer's task line), as the page's other routes are.
      if (req.headers["x-friday-vscode"] !== undefined) {
        const want = Buffer.from(vscodeToken() ?? "");
        const given = Buffer.from(String(req.headers["x-friday-vscode"]));
        if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) return json(res, 401, { error: "Not from Friday's IDE." });
      }
      // Code's chats first, then the Agents sessions working in this folder, each saying where it lives (where: "code" | "agents").
      // An Agents session carries its standing only: its files and cut-off are Agents' to show, not marked in this folder's Explorer.
      // Usage-aware routing (Arun, 2026-11-20, wave 5): each chat's tool and what is left of its window (the IDE's status bar: from the
      // state alone, no log read). The column's bar and hand-on line (`?sid=`, the one chat on screen) read that chat's log, and only
      // when it has a tool at work or a run that ended in error: every Code chat's whole log was kept in memory by the list reading
      // them all (store.ts HOT_MS). The computer is asked who else has room at most once a read, and only when a bar may show.
      const meId = (await identity(req).catch(() => null))?.id ?? "";
      const only = url.searchParams.get("sid");
      let optionsRead: Promise<ToolOption[]> | null = null;
      // The chats Run later started say so (the board marks them "Ran overnight", or "Ran later" when it began in the day): the server
      // knows them, so the page doesn't send it. One look at the list serves both this and the Later group below.
      const laterList = (await later?.list().catch(() => [] as LaterTask[])) ?? [];
      const ranLater = new Map(laterList.flatMap((l) => (l.sid ? [[l.sid, isNightAt(l.startedAt ?? l.at, Intl.DateTimeFormat().resolvedOptions().timeZone) ? "Ran overnight" : "Ran later"] as const] : [])));
      return void Promise.all(
        mergeTasks(codeTasks, codeAgentTasks).map(async (t) => {
          const st = await store.state(t.sid).catch(() => null);
          if (t.where === "agents" && !t.linked) return { ...t, ...taskStanding(st) };
          const cut = cutOff(st);
          const windows = (lane: string) => hub.usage(t.sid, lane);
          const routing = !st
            ? {}
            : only === t.sid
              ? await taskRouting(st, () => store.events(t.sid), {
                  now: Date.now(),
                  windows,
                  burnOf: aheadDeps.burnOf,
                  records: () => runLog.records(workspaceOf(st) ?? ""),
                  options: () => (optionsRead ??= toolOptionsFor(meId)),
                }).catch(() => ({}))
              : taskPlan(st, windows);
          return { ...t, ...(ranLater.has(t.sid) ? { overnight: true, ran: ranLater.get(t.sid) } : {}), ...taskStanding(st), ...taskChanges(st), ...(cut ? { cut } : {}), ...routing };
        }),
      ).then(
        (tasks) => json(res, 200, { tasks, agentsWaiting: codeAgentsWaiting, later: laterList.filter((t) => t.status === "queued").map((t) => ({ id: t.id, title: t.title, folder: t.folder, tool: t.tool, at: t.at })) }),
        () => json(res, 200, { tasks: [], agentsWaiting: codeAgentsWaiting }),
      );
    }

    // Tasks for later (later.ts): queued from Code's box, started at their time while Friday is running.
    // The files the IDE has unsaved edits in (vscode-dirty.ts): the extension posts them (its token), Friday's page reads them before it
    // asks to rewind a chat, so the confirm can say which of the files going back the person is still typing in.
    if (url.pathname === "/api/vscode/dirty" && o.local && localEdition()) {
      if (req.method === "POST") {
        const want = Buffer.from(vscodeToken() ?? "");
        const given = Buffer.from(String(req.headers["x-friday-vscode"] ?? ""));
        if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) return json(res, 401, { error: "Not from Friday's IDE." });
        return void readJson(req).then(
          (body) => (rememberDirty(vscodeDirty, readDirty(body, Date.now()), Date.now()), json(res, 200, { ok: true })),
          () => json(res, 400, { error: "That body is not JSON." }),
        );
      }
      if (req.method !== "GET") return json(res, 405, { error: "GET or POST." });
      return json(res, 200, freshAllDirty(vscodeDirty, Date.now()));
    }

    // The IDE's Friday palette (Arun, 2026-11-19, wave 4: "one key for every Friday action from the IDE"): the page says what it holds
    // that the IDE can't see (POST), and the IDE reads it when the palette opens (GET, by its token). The actions themselves go by
    // /api/vscode/key.
    if (url.pathname === "/api/vscode/palette" && o.local && localEdition()) {
      if (req.method === "POST") {
        // Only Friday's own page may say it: the feed carries session invites that the IDE then offers to open.
        if (crossSite(req)) return json(res, 403, { error: "Not from Friday's page." });
        return void readJson(req).then(
          (body) => {
            palettePage = cleanFeed(body);
            return json(res, 200, { ok: true });
          },
          () => json(res, 400, { error: "That body is not JSON." }),
        );
      }
      if (req.method !== "GET") return json(res, 405, { error: "GET or POST." });
      const want = Buffer.from(vscodeToken() ?? "");
      const given = Buffer.from(String(req.headers["x-friday-vscode"] ?? ""));
      if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) return json(res, 401, { error: "Not from Friday's IDE." });
      return json(res, 200, palettePage);
    }

    // The IDE's Stack view (Arun, 2026-11-19, wave 3: "Stacked PRs… kept rebased for you"): where each part of a folder's stacks stands (GET)
    // and Restack (POST), by the IDE's token. The page's "Make the stack" goes by /api/runner/stack.make; the work is runner/stack-pr.ts.
    if (url.pathname === "/api/vscode/stack" && o.local && localEdition()) {
      const want = Buffer.from(vscodeToken() ?? "");
      const given = Buffer.from(String(req.headers["x-friday-vscode"] ?? ""));
      if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) return json(res, 401, { error: "Not from Friday's IDE." });
      if (req.method === "GET") return void stackOp("stack.status", { root: url.searchParams.get("root") ?? "" }).then((v) => json(res, 200, v as object), (e) => json(res, 200, { stacks: [], error: (e as Error).message }));
      if (req.method !== "POST") return json(res, 405, { error: "GET or POST." });
      return void readJson(req).then(
        (body) => stackOp("stack.restack", { root: str(body.root, 1000), ...(str(body.id, 120) ? { id: str(body.id, 120) } : {}) }).then((v) => json(res, 200, v as object), (e) => json(res, 200, { ok: false, error: (e as Error).message })),
        () => json(res, 400, { error: "That body is not JSON." }),
      );
    }
    // Dev servers managed (Arun, 2026-11-19, wave 4: "Friday starts your app's server, keeps it running across agent runs, shows its port and
    // logs, and restarts it when it crashes."): the folder's servers and what is running, start / stop / restart, and a server's log from a
    // line on, by the IDE's token. The runner owns the processes (runner/dev-servers.ts), so neither a run nor an IDE reload ends them.
    if (url.pathname === "/api/vscode/servers" && o.local && localEdition()) {
      const want = Buffer.from(vscodeToken() ?? "");
      const given = Buffer.from(String(req.headers["x-friday-vscode"] ?? ""));
      if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) return json(res, 401, { error: "Not from Friday's IDE." });
      const fail = (e: unknown) => json(res, 200, { error: (e as Error).message });
      if (req.method === "GET") {
        const log = str(url.searchParams.get("log"), 200);
        const root = url.searchParams.get("root") ?? "";
        return void serversOp(log ? "log" : "list", { root, id: log, since: Number(url.searchParams.get("since")) || 0, external: url.searchParams.get("external") !== "0" }).then((v) => json(res, 200, v as object), (e) => json(res, 200, { servers: [], external: [], error: (e as Error).message }));
      }
      if (req.method !== "POST") return json(res, 405, { error: "GET or POST." });
      return void readJson(req).then(
        (body) => {
          const op = ["start", "stop", "restart", "stop-port"].includes(String(body.op)) ? String(body.op) : "";
          if (!op) return json(res, 400, { error: "Unknown call." });
          return serversOp(op, { root: str(body.root, 4000), id: str(body.id, 200), port: Number(body.port) || 0 }).then((v) => json(res, 200, v as object), fail);
        },
        () => json(res, 400, { error: "That body is not JSON." }),
      );
    }
    // CI in the IDE (Arun, 2026-11-19, wave 3: "the PR's checks in the status bar; a failure opens at the failing line with the log, and
    // Fix with Friday"): the folder's branch, its open pull request and that pull request's checks, through this computer's own gh
    // (runner/ci-checks.ts). ?log=<check name> is one check's failing log, ?fix=1 the words the agent is told for the failed ones.
    // Read by the IDE with its token, as the task board is.
    if (url.pathname === "/api/vscode/ci" && req.method === "GET" && o.local && localEdition()) {
      const want = Buffer.from(vscodeToken() ?? "");
      const given = Buffer.from(String(req.headers["x-friday-vscode"] ?? ""));
      if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) return json(res, 401, { error: "Not from Friday's IDE." });
      const folder = str(url.searchParams.get("folder"), 4000);
      if (!folder) return json(res, 400, { error: "Which folder?" });
      const name = str(url.searchParams.get("log"), 300);
      if (name) return void ciCheckLog(folder, name).then((r) => json(res, 200, { log: r.log, link: r.link, found: !!r.check }), () => json(res, 200, { log: "", link: "", found: false }));
      if (url.searchParams.get("fix") === "1") return void ciFixText(folder).then((r) => json(res, 200, r ?? { text: "", count: 0 }), () => json(res, 200, { text: "", count: 0 }));
      return void ciOverview(folder, url.searchParams.get("fresh") === "1").then((r) => json(res, 200, r));
    }

    // The agent's self-review, to be shown in the IDE as read-only comment threads on the lines it names (Arun, 2026-11-19: "The agent
    // reviews its own diff the way a senior engineer would… and fixes what it finds before you see it"): the page posts the findings
    // of the newest review card, the IDE reads them back with its token.
    if (url.pathname === "/api/vscode/review" && o.local && localEdition()) {
      if (req.method === "POST") {
        return void readJson(req).then(
          (body) => {
            const sev = ["bug", "security", "test", "style", "for-you"];
            const list = Array.isArray(body.findings) ? body.findings : [];
            const sid = str(body.sid, 200);
            const at = typeof body.seq === "number" && Number.isFinite(body.seq) && body.seq > 0 ? Math.floor(body.seq) : 0;
            // An older review of the chat already shown is stale (its lines no longer match the fixed code): kept out.
            if (sid && sid === codeReview.sid && at < codeReview.at) return json(res, 200, { ok: true, seq: codeReview.seq, stale: true });
            const next = {
              sid,
              at,
              seq: codeReview.seq + 1,
              folder: str(body.folder, 4000),
              findings: list
                .filter((x: unknown): x is Record<string, unknown> => !!x && typeof x === "object")
                .map((x) => ({
                  title: str(x.title, 200),
                  severity: sev.includes(String(x.severity)) ? String(x.severity) : "style",
                  status: x.status === "fixed" ? "fixed" : "open",
                  detail: str(x.detail, 1000),
                  file: str(x.file, 1000),
                  line: typeof x.line === "number" && Number.isFinite(x.line) && x.line > 0 ? Math.floor(x.line) : 0,
                }))
                .filter((x) => x.title)
                .slice(0, 50),
            };
            // The same review again changes nothing, so the IDE's open threads aren't folded and redrawn.
            if (next.folder === codeReview.folder && JSON.stringify(next.findings) === JSON.stringify(codeReview.findings)) {
              codeReview.sid = sid;
              codeReview.at = Math.max(at, codeReview.at);
              return json(res, 200, { ok: true, seq: codeReview.seq });
            }
            codeReview = next;
            return json(res, 200, { ok: true, seq: codeReview.seq });
          },
          () => json(res, 400, { error: "That body is not JSON." }),
        );
      }
      if (req.method !== "GET") return json(res, 405, { error: "GET or POST." });
      if (req.headers["x-friday-vscode"] !== undefined) {
        const want = Buffer.from(vscodeToken() ?? "");
        const given = Buffer.from(String(req.headers["x-friday-vscode"]));
        if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) return json(res, 401, { error: "Not from Friday's IDE." });
      }
      return json(res, 200, codeReview);
    }

    // Review a teammate's pull request in the IDE (pr-ide.ts, extension pr-review.js; Arun, 2026-11-19, wave 3). The extension asks
    // by this start's token for what is in the copy it has open, never for a folder it names: the pull request is the one the copy
    // was checked out for (read back from the copy's own git folder), and a folder that is not one of Friday's copies is nobody's.
    // "context": which pull request, "threads": its review threads, "firstpass": the agent's draft comments, "submit": post the review
    // as the person (the extension asks them first; it is the one button that speaks as them).
    if (url.pathname === "/api/vscode/pr" && req.method === "POST" && o.local && localEdition()) {
      const want = Buffer.from(vscodeToken() ?? "");
      const given = Buffer.from(String(req.headers["x-friday-vscode"] ?? ""));
      if (!want.length || given.length !== want.length || !timingSafeEqual(given, want)) return json(res, 401, { error: "Not from Friday's IDE." });
      return void readJson(req).then(
        async (body) => {
          const r = await prIdeRoute(body);
          return json(res, r.status, r.body);
        },
        () => json(res, 400, { error: "That body is not JSON." }),
      );
    }

    // Settings › Let other agents use Friday: the line for each agent, and Add, which runs that agent's own `mcp add` in a
    // Terminal window of the person's own, as Run in Terminal does for a tool's install (local-api.ts install). The line is made
    // here from the agent's name, never taken from the page. Friday's own page only (localOnly, above).
    return false;
  };
  return (await run()) !== false;
}
