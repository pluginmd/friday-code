import { ENGINE_MODEL_INFO, ENGINE_NAMES, ENGINE_TOOLS, ungated, type EngineTool } from "./types.js";

/**
 * What a linked thread runs on: its coding tool, model and account (Arun, 2026-12-14: "being able to open up threads with certain
 * models and accounts based on the prompt as well"). The parent's agent names them in start_session when the person did ("Codex for
 * the server", "Opus 5.5 for the UI", "on my work account"); the plan card lets the person change them. Each is checked against this
 * computer when the thread starts: a tool that isn't here, a model the tool doesn't offer or an account it doesn't have falls back to
 * the parent's own and says so in one line on the Started card. A start never fails over it.
 */

/** As a split's thread asks for it: words as the agent or the person wrote them, unchecked. */
export interface RunAsk {
  tool?: string;
  model?: string;
  account?: string;
}

/** A coding tool as this computer's runner lists it (local-api.ts "tools"). */
export interface ToolHere {
  tool: string;
  path: string | null;
  unavailable?: string;
  /** Its look timed out or failed (runner/tool-probe.ts): not known to be there or not, so not said to be missing. */
  unknown?: boolean;
  accounts?: { id: string; label: string }[];
}

/** What it starts on, and, when something asked for couldn't be had, the one line that says what it runs on instead. */
export interface ThreadRun {
  tool: EngineTool;
  model?: string;
  account?: { id: string; label: string };
  note?: string;
}

const words = (s: string) => s.toLowerCase().replace(/^claude[- ]/, "").split(/[^a-z0-9.]+/).filter((w) => w && w !== "gpt" && w !== "claude" && w !== "model");

/** A coding tool by its id or its name ("codex", "Claude Code", "claude code"). */
export function toolNamed(s: string | undefined): EngineTool | null {
  const t = (s ?? "").trim().toLowerCase();
  if (!t) return null;
  if ((ENGINE_TOOLS as readonly string[]).includes(t)) return t as EngineTool;
  return (ENGINE_TOOLS as readonly EngineTool[]).find((x) => ENGINE_NAMES[x].toLowerCase() === t) ?? null;
}

/**
 * One of `tool`'s models by what someone called it: its id, its name, or its words in any order ("astra 6.3" is GPT-6.3 Astra,
 * "opus 5.5" and "Opus" are Opus 5.5). The newest first. A tool whose list depends on the account takes the
 * name as given; null when the tool lists its models and none is called that. A gated one only where `open` says its gate is.
 */
export function modelNamed(tool: EngineTool, s: string | undefined, asGiven = true, open: (gate: string) => boolean = () => false): { id: string; label: string } | null {
  const want = (s ?? "").trim();
  if (!want) return null;
  // A gated model only where this computer's own check opened it (Mythos 5.2: runner/mythos.ts), as the pickers have it: closed,
  // "Mythos 5.2" asked for a linked thread ran on Opus with "Claude Code has no model called …" (session 1d39a7e5, 2026-12-16).
  const list = ungated(ENGINE_MODEL_INFO[tool], open);
  if (!list.length) return { id: want.slice(0, 60), label: want.slice(0, 60) };
  const low = want.toLowerCase();
  const exact = list.find((m) => m.id.toLowerCase() === low || m.label.toLowerCase() === low);
  if (exact) return { id: exact.id, label: exact.label };
  const ask = words(want);
  if (!ask.length) return null;
  const hit = list.find((m) => ((have) => ask.every((w) => have.includes(w)))(words(`${m.label} ${m.id}`)));
  if (hit) return { id: hit.id, label: hit.label };
  // A tool that lists its own models (Cursor, the ACP tools: EngineModelPill asks this computer) has more than the short list here:
  // an exact id from that list, as the linked-thread dialog sends it, is taken as given (Arun, 2026-12-16: "not loading up the models").
  return asGiven && !LISTS_HERE.includes(tool) && /^[\w.\-/:[\]]{2,80}$/.test(want) ? { id: want, label: want } : null;
}

/** The tools whose whole model list is the one here; the others are asked of the tool itself (EngineModelPill's LISTED). */
const LISTS_HERE: readonly EngineTool[] = ["claude", "codex", "amp"];

/** The one tool whose models include this one, for a thread that named a model and no tool ("astra 6.3" runs on Codex). */
export function toolOfModel(s: string | undefined): EngineTool | null {
  const found = (ENGINE_TOOLS as readonly EngineTool[]).filter((t) => ENGINE_MODEL_INFO[t].length > 0 && ENGINE_MODEL_INFO[t].some((m) => m.id !== "auto") && modelNamed(t, s, false));
  return found.length === 1 ? found[0]! : null;
}

/** One of the tool's accounts here by its id or name ("work" finds "Work", "arun@work.com" finds that one). */
export function accountNamed(accounts: readonly { id: string; label: string }[] | undefined, s: string | undefined): { id: string; label: string } | null {
  const want = (s ?? "").trim().toLowerCase();
  if (!want || !accounts?.length) return null;
  return accounts.find((a) => a.id.toLowerCase() === want || a.label.toLowerCase() === want) ?? (accounts.filter((a) => a.label.toLowerCase().includes(want)).length === 1 ? accounts.find((a) => a.label.toLowerCase().includes(want))! : null);
}

/**
 * What a linked thread starts on. Nothing asked: the parent's tool, and its model and account when the tool is the same. Asked:
 * each part checked here, in turn (tool, then model, then account), and what can't be had is the parent's, said in `note`.
 * `here` null: this computer couldn't say what it has, so a named tool is trusted and an account isn't looked for.
 */
export function resolveRun(ask: RunAsk, parent: { tool?: EngineTool | undefined; model?: string | undefined; account?: { id: string; label: string } | undefined }, here: readonly ToolHere[] | null, open?: (gate: string) => boolean): ThreadRun {
  const home: EngineTool = parent.tool ?? "claude";
  const notes: string[] = [];
  // A tool whose look ran out of time (a busy or just-woken computer: every tool at once, 2026-12-16 06:02) is trusted as named, as
  // when the computer couldn't say at all: read as missing, a linked thread asked for Antigravity started on the parent's tool instead.
  const row = (t: EngineTool) => here?.find((h) => h.tool === t);
  const usable = (t: EngineTool) => !here || ((h) => !!h && !h.unavailable && (!!h.path || h.unknown === true))(row(t));
  let tool = home;
  let fell = false;
  const named = toolNamed(ask.tool) ?? (ask.tool ? null : toolOfModel(ask.model));
  if (ask.tool && !named) (notes.push(`there's no coding tool called “${ask.tool}”`), (fell = true));
  else if (named && !usable(named)) (notes.push(`${ENGINE_NAMES[named]} isn't on this computer`), (fell = true));
  else if (named) tool = named;
  const same = tool === home;
  let model: string | undefined;
  // A model asked for with a tool that couldn't be had was that tool's: the parent's runs instead.
  if (ask.model && !fell) {
    const m = modelNamed(tool, ask.model, true, open);
    if (m) model = m.id;
    else notes.push(`${ENGINE_NAMES[tool]} has no model called “${ask.model}”`);
  }
  if (!model && same && parent.model) model = parent.model;
  let account: { id: string; label: string } | undefined;
  const accounts = row(tool)?.accounts;
  const told = !!here && row(tool)?.unknown !== true;
  if (ask.account) {
    const a = accountNamed(accounts, ask.account);
    if (a) account = a;
    else notes.push(told ? `${ENGINE_NAMES[tool]} has no account called “${ask.account}” here` : `this computer didn't say which ${ENGINE_NAMES[tool]} accounts it has`);
  }
  if (!account && same && parent.account) account = parent.account;
  const label = model ? (ENGINE_MODEL_INFO[tool].find((m) => m.id === model)?.label ?? model) : "";
  const runsOn = `${ENGINE_NAMES[tool]}${label ? ` · ${label}` : ""}${account && account.id !== "default" ? ` · ${account.label}` : ""}`;
  return { tool, ...(model ? { model } : {}), ...(account ? { account } : {}), ...(notes.length ? { note: `${cap(notes.join("; "))}, so it runs on ${runsOn}.` } : {}) };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What a thread runs on, said short for a card: "Codex · GPT-6.3 Astra · Work". */
export function runWords(tool: string | undefined, model: string | undefined, account?: string): string {
  const t = toolNamed(tool);
  const label = t && model ? (ENGINE_MODEL_INFO[t].find((m) => m.id === model)?.label ?? model) : (model ?? "");
  return [t ? ENGINE_NAMES[t] : "", label, account ?? ""].filter(Boolean).join(" · ");
}
