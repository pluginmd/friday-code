import { reportsDone } from "./keep-going.js";
import { meshOf, runOf, type SessionState } from "./session/projection.js";
import { MAIN_LANE, type EngineTool, type SessionEvent } from "./types.js";

/**
 * Spec 31, phases 1 and 2: one driver per thread (Arun, 2026-12-14: "Start everything and follow orca and paradev as maybe a
 * guidance"). A thread has one driving agent, the only one that writes in its folder and speaks in its chat. Other agents are
 * helpers it (or the person) called for one job, whose result is a card; parallel work goes in linked threads, each with its
 * own copy and driver. What is pure lives here, so every rule is a test (test/orchestration.test.ts):
 *
 * - who drives a thread, and whether it is alone (the slim tool set, F2);
 * - whether two threads are linked, so their agents may write to each other (F5);
 * - what comes back into a driver's context from someone else's work: 1,500 characters, the rest on the card (F6);
 * - where a task stands, read from the record rather than from its words (F7), and whether it is finished (F1).
 *
 * Seams for phases 3 and 4 (linked threads UI, the group strip, the watcher, one path for parallel work) are marked "Phase 3".
 */

// ── What comes back to a driver (F6) ────────────────────────────────────────────────────────────────────────────────────────────

/** The most of a helper's answer, a linked thread's report or another agent's reply that goes into a driver's context. */
export const BACK_CHARS = 1500;

/**
 * Text going back into a driver, cut at `n` with where the rest is: on the card in the chat, never lost (the log keeps it whole).
 * Cut at a line or sentence end near the limit when there is one, so the driver doesn't read half a word.
 */
export function capBack(text: string, n = BACK_CHARS, where = "on its card in the chat"): string {
  const t = text.trim();
  if (t.length <= n) return t;
  const room = n - 80;
  const head = t.slice(0, room);
  const stop = Math.max(head.lastIndexOf("\n"), head.lastIndexOf(". "));
  const kept = (stop > room * 0.6 ? head.slice(0, stop + 1) : head).trimEnd();
  return `${kept}\n[${(t.length - kept.length).toLocaleString("en-US")} more characters ${where}.]`;
}

// ── Who drives (F2, F3, F10) ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A Code thread: a coding session a person works in, where one agent drives. Not a crew's room or a crew mate's chat (a group
 * chat of mates, spec 31 open decision 10), not Work (its agents make pieces together in one folder), not an automation's flow
 * (its steps take turns in one copy by design).
 */
export function codeThread(state: Pick<SessionState, "options">): boolean {
  const o = state.options ?? {};
  return !o.team && !o.work && o.unattended !== "automation";
}

/**
 * The lane driving this thread: the one a swap or the person made it (driver.swapped), else the main lane. Old threads with
 * several writing lanes from before keep them all (migration rule 2): `driverLane` is unset there until a swap names one.
 */
export function driverLane(state: Pick<SessionState, "driverLane">): string {
  return state.driverLane ?? MAIN_LANE;
}

/**
 * The lane to tell about this thread's work: its driver once a swap has named one, else `was`, the lane remembered from when the
 * work began (a split's opener, the agent a linked thread reports to). The person switching the parent's tool (Arun, 2026-12-15:
 * "think about the logic for when a user wants to switch a tool in the parent thread") hands the thread to a new lane, and its
 * linked threads' reports, a bring-together's questions and the split's Start were still sent to the old, read-only one.
 */
export function leadOf(state: Pick<SessionState, "options" | "driverLane" | "lanes">, was: string): string {
  if (!codeThread(state) || state.driverLane === undefined) return was;
  const d = state.driverLane;
  return d === MAIN_LANE || state.lanes.some((l) => l.id === d) ? d : was;
}

/**
 * A Code thread switched the old way (a driver on a lane of its own, before tools switched in place on 2026-12-16): its main lane
 * holds the tool it was switched from, only reading. Not an agent of the thread's any more, so the page doesn't list it, offer it in
 * Send to or give it the box.
 */
export function mainReads(state: Pick<SessionState, "options" | "driverLane" | "lanes">): boolean {
  return leadOf(state, MAIN_LANE) !== MAIN_LANE;
}

/** The lanes a thread's agents are on, the main one first, but not a main lane that only reads (`mainReads`). */
export function agentsOf(state: Pick<SessionState, "options" | "driverLane" | "lanes">): string[] {
  const all = [MAIN_LANE, ...state.lanes.map((l) => l.id)];
  return mainReads(state) ? all.slice(1) : all;
}

/**
 * Whether `lane` may write in its folder this turn: in a Code thread with a driver named, only the driver; every other lane is a
 * reader (its turns run read-only). Nowhere else is anyone held back here.
 */
export function writesHere(state: Pick<SessionState, "options" | "driverLane"> & Partial<Pick<SessionState, "hub" | "lanes">>, lane: string): boolean {
  if (!codeThread(state) || state.driverLane === undefined) return true;
  if (state.driverLane === lane) return true;
  // The thread's own agent working in parts (a hub's tasks, each in a copy of its own) and a race's racers aren't second writers: held
  // to reading after a swap, every part ran read-only and produced nothing.
  if (state.hub && Object.values(state.hub.runs).some((r) => r.lane === lane)) return true;
  return !!state.lanes?.some((l) => l.id === lane && l.name.startsWith("Race · "));
}

/** The lanes that hold a coding tool or Friday's own agent, the main lane first. */
const agentLanes = (s: Pick<SessionState, "lanes" | "engines">) => [MAIN_LANE, ...s.lanes.map((l) => l.id)].filter((l) => l === MAIN_LANE || !!s.engines[l]);

/**
 * Said to a second agent that would write where the driver writes (spec 31 F3). One line: it is a WebSocket close reason, which
 * holds 123 bytes. The page offers the linked thread on it (client/second-writer.ts).
 */
export const SECOND_WRITER = "One agent per thread. Open it as a linked thread instead.";

/**
 * A thread from before one driver per thread: more than one lane wrote here (migration rule 2). It opens as before, tabs and all,
 * with a note; new agents join as helpers or linked threads.
 */
export function oldMultiLane(state: Pick<SessionState, "options" | "lanes" | "engines" | "driverLane">): boolean {
  if (!codeThread(state) || state.driverLane !== undefined) return false;
  return agentLanes(state).filter((l) => l !== MAIN_LANE && state.engines[l]?.mode !== "plan").length > 0;
}

/**
 * Whether a driver is alone: a Code thread with no other agent in it, no board, no hub and no linked threads. A lone driver gets the
 * slim tool set (F2): nothing to talk to, so no tools or instructions for talking.
 */
export function loneDriver(state: SessionState, events: readonly SessionEvent[]): boolean {
  if (!codeThread(state)) return false;
  if (state.lanes.length) return false;
  if (state.board && state.board.tasks.some((t) => t.status !== "done")) return false;
  if (state.hub && state.hub.status !== "done" && state.hub.status !== "cancelled") return false;
  if (state.lead) return false;
  return !linkedSids(events).size;
}

// ── The slim tool set (F2) ──────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A lone driver's friday tools (spec 31 section 9, F2): show and check its page, hand in its proof, ask a helper, propose linked
 * threads and read where one stands, be woken, and search past sessions. `show` (spec 18: what it made, in the chat) and the
 * capabilities the person turned on (the browser, the computer) come on top. Board, claims, notes and messages are for rooms.
 */
export const SOLO_TOOLS = ["show_preview", "preview_screenshot", "post_proof", "ask_helper", "start_session", "read_session", "wake_me_when", "search_sessions"] as const;
/**
 * What a person turned on, or what the driver makes for the person to see (spec 18: show, cards, artifacts): offered alone too,
 * never talk between agents.
 */
export const SOLO_EXTRAS = ["show", "show_ui", "update_ui", "make_artifact", "edit_artifact", "update_table", "read_artifact", "list_artifacts", "note_artifact", "browser", "computer", "manage_machines"] as const;

/** The instructions a lone driver's `friday` server gives, in place of the long block about other agents (MESH_INSTRUCTIONS). */
export const SOLO_INSTRUCTIONS =
  "You drive this Friday thread: you are the one agent working in its folder, and people watch your turns live. show_preview opens a page you started (a dev server on localhost) in the thread's Preview panel; preview_screenshot shows it to you (never launch Chrome or install a browser to look). post_proof hands in what you did and checked before you call it done. ask_helper gets a second opinion, a review of your diff or some read-only research from another agent, as one card in the chat; it never changes files. start_session proposes linked threads for separate work that can run alongside yours (the person presses Start); read_session reads where one stands. wake_me_when wakes you for a job you left running instead of ending on 'waiting'. search_sessions finds what an earlier session already worked out. Keep going until your task is done. When you finish, open your last message with one line: what changed, how many files, and whether the tests pass.";

/**
 * wake_me_when as a lone driver has it: with no other agent or board to wait on, only a time (the same tool, its other fields left
 * out, so its description isn't spent on what can't happen here).
 */
const SOLO_WAKE = {
  name: "wake_me_when",
  description: "Have Friday wake you after some minutes, for something nothing will report (a command you left running, a deploy settling, tomorrow morning), instead of ending your turn on \"waiting\". With your task done, set nothing. Set it, then end your turn.",
  inputSchema: {
    type: "object",
    properties: {
      minutes: { type: "number", description: "Wake you after this many minutes (1 to 1440)." },
      then: { type: "string", description: "What you'll do when woken, in a sentence: it comes back to you with the wake." },
    },
    required: ["minutes", "then"],
    additionalProperties: false,
  },
  annotations: { destructiveHint: false, openWorldHint: false },
};

/** The listing for a lone driver: only SOLO_TOOLS and SOLO_EXTRAS of what `all` holds, in that order. */
export function slimTools<T extends { name: string }>(all: readonly T[]): T[] {
  const keep = new Set<string>([...SOLO_TOOLS, ...SOLO_EXTRAS]);
  return all.filter((t) => keep.has(t.name)).map((t) => (t.name === "wake_me_when" ? ({ ...t, ...SOLO_WAKE } as T) : t));
}

// ── Linked threads (F5) ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The threads this one is linked to, from its own log: the ones it started (thread.started), and the one that started it or handed
 * it work (its first message from another thread's agent). Phase 3's group strip reads its group from here.
 */
export function linkedSids(events: readonly SessionEvent[]): Set<string> {
  const out = new Set<string>();
  for (const e of events) {
    if (e.body.type === "thread.started") out.add(e.body.sid);
    else if (e.body.type === "thread.unlinked") out.delete(e.body.sid);
    // A fork and the thread it came from: the same work carried on (often on another computer), so each can write to the other.
    else if (e.body.type === "session.forked") out.add(e.body.sid);
    else if (e.body.type === "session.imported" && e.body.fork && e.body.sourceId) out.add(e.body.sourceId);
    // A linked thread names its parent from the start (spec 31 phase 3, options.parent).
    else if (e.body.type === "session.created" && e.body.options?.parent) out.add(e.body.options.parent);
    // Started or handed work by another thread: its parent. Only a task given to it (no ask id), not any message that reached it.
    else if (e.body.type === "instruction" && e.body.peer && !e.body.peer.ask && e.actor.kind === "agent" && /\((?:Started|Handed over) by /.test(e.body.text)) out.add(e.body.peer.fromSid);
  }
  return out;
}

/**
 * Whether the agents of two threads may write to each other (message_session, ask_session): only inside a group, a parent and its
 * linked threads, or two linked threads of one parent. A crew's room keeps its own ways (spec 31 open decision 10). Reading
 * another thread (read_session, search_sessions) is never held back.
 */
export function mayWrite(from: { sid: string; state: Pick<SessionState, "options">; events: readonly SessionEvent[] }, to: { sid: string; state: Pick<SessionState, "options">; events: readonly SessionEvent[] }): boolean {
  if (from.state.options.team || to.state.options.team) return true;
  const mine = linkedSids(from.events);
  const theirs = linkedSids(to.events);
  if (mine.has(to.sid) || theirs.has(from.sid)) return true;
  // Two linked threads of one parent: each names the parent.
  return [...mine].some((p) => theirs.has(p));
}

/** Said when a message to another thread is held back because the two aren't linked. */
export const NOT_LINKED =
  "That thread isn't linked to this one, so Friday doesn't send it messages: threads only write to their own group (the thread that started them, and the threads it started). read_session shows where it is; if it needs to know something, say so in your reply for the person.";

// ── Where a task stands (F7) and whether it is finished (F1) ────────────────────────────────────────────────────────────────────

export type TaskState = "running" | "done" | "done-unchecked" | "failed-check" | "blocked" | "cut" | "idle";

/**
 * Where the task on `lane` stands, read from Friday's record (spec 31 section 5), not from what the agent said:
 * - running: a turn is going;
 * - blocked: it waits on the person (a question, a decision, a command to approve);
 * - cut: its last run stopped short (a limit, an error, a stop);
 * - failed-check: checks ran on its last run and failed (Friday's verdict, a repo check, a claim contradicted);
 * - done: it said it was done and the record backs it (a check passed, or the verdict proved it);
 * - done-unchecked: it said it was done and nothing ran to back it, or it changed nothing and said so;
 * - idle: none of those (nothing asked yet, or it ended without saying it was done).
 * Its words are only a hint: "done" is read as said, never as proven.
 */
export function taskState(state: SessionState, events: readonly SessionEvent[], lane: string): { state: TaskState; endSeq?: number } {
  const run = runOf(state, lane);
  if (run.status === "running") return { state: "running" };
  if (run.status === "waiting_for_human" || state.approvals[lane] || state.asks[lane] || state.openQuestions[lane]) return { state: "blocked" };
  const onLane = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane;
  const end = events.findLast((e) => onLane(e) && e.body.type === "run.ended");
  if (end?.body.type !== "run.ended") return { state: "idle" };
  // Cut by Friday or its runner restarting, its turn put back to carry on when the tool reconnects (engine/hub.ts reap): still at work,
  // not stopped short. Read as stopped, the parent was told its linked threads "stopped short" a second before they resumed (2026-12-16,
  // "Alert reporting gaps (run 2)" across the 00:50 restart).
  if (end.body.outcome !== "done" && resumes(events, end.seq, onLane)) return { state: "running" };
  if (end.body.outcome !== "done") return { state: "cut", endSeq: end.seq };
  const after = events.filter((e) => e.seq >= end.seq && onLane(e));
  const verdict = after.findLast((e) => e.body.type === "proof.verdict" && e.body.run === end.seq);
  const failedRepo = after.some((e) => e.body.type === "repo.checked" && e.body.run === end.seq && !e.body.ok && !e.body.timedOut);
  const claim = after.findLast((e) => e.body.type === "claim.checked" && e.body.run === end.seq);
  if (failedRepo || (claim?.body.type === "claim.checked" && claim.body.verdict === "contradicted") || (verdict?.body.type === "proof.verdict" && verdict.body.phase === "failed")) return { state: "failed-check", endSeq: end.seq };
  if (verdict?.body.type === "proof.verdict" && verdict.body.phase === "needs") return { state: "blocked", endSeq: end.seq };
  const start = events.findLast((e) => e.seq < end.seq && onLane(e) && e.body.type === "run.started")?.seq ?? 0;
  const said = events.findLast((e) => e.seq > start && e.seq < end.seq && onLane(e) && e.body.type === "agent.message" && !!e.body.text.trim());
  const text = said?.body.type === "agent.message" ? said.body.text : "";
  const backed =
    (verdict?.body.type === "proof.verdict" && verdict.body.phase === "verified") ||
    after.some((e) => e.body.type === "repo.checked" && e.body.run === end.seq && e.body.ok) ||
    (claim?.body.type === "claim.checked" && (claim.body.verdict === "backed" || claim.body.verdict === "checked"));
  if (backed) return { state: "done", endSeq: end.seq };
  if (reportsDone(text)) return { state: "done-unchecked", endSeq: end.seq };
  return { state: "idle", endSeq: end.seq };
}

/**
 * A run end that is a restart's cut, its turn put back to run again: marked `cut` (a lost connection, not a failure of the work), with
 * its turn's instructions requeued since that run began. Once they run again the lane is running, or has a newer end.
 */
function resumes(events: readonly SessionEvent[], endSeq: number, onLane: (e: SessionEvent) => boolean): boolean {
  const end = events.find((e) => e.seq === endSeq);
  if (end?.body.type !== "run.ended" || !end.body.cut) return false;
  const start = events.findLast((e) => e.seq < endSeq && onLane(e) && e.body.type === "run.started")?.seq ?? 0;
  return events.some((e) => e.seq > start && e.seq <= endSeq && onLane(e) && e.body.type === "instructions.requeued" && !e.body.steer && !!e.body.turn);
}

/**
 * Whether the task on `lane` is finished, so nothing but the person (or a failed check, once) may send it on (spec 31 F1: "Done is
 * terminal. No carry-on, no keep-going, no check-in."): it ended done, said or proven, and nobody has spoken to it since.
 */
export function finishedTask(state: SessionState, events: readonly SessionEvent[], lane: string): boolean {
  const t = taskState(state, events, lane);
  if (t.state !== "done" && t.state !== "done-unchecked") return false;
  return !events.some((e) => e.seq > (t.endSeq ?? 0) && (e.lane ?? MAIN_LANE) === lane && e.body.type === "instruction" && e.actor.kind === "human" && !e.body.approval);
}

/**
 * Friday's own messages to `lane` since the person last spoke to it, of the kinds that reopen work on evidence (a failed check, a
 * claim contradicted): a finished task's driver gets one such retry, then it is the person's (spec 31 section 5, escalation step 1).
 */
export function checkRetriesSince(events: readonly SessionEvent[], lane: string): number {
  const onLane = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane;
  const since = events.findLast((e) => onLane(e) && e.body.type === "instruction" && e.actor.kind === "human" && !e.body.approval)?.seq ?? 0;
  return events.filter((e) => e.seq > since && onLane(e) && e.body.type === "instruction" && e.actor.kind !== "human" && (!!e.body.check || e.body.verify !== undefined)).length;
}

/** Open asks another agent is waiting on this lane to answer: a finished task still owes those (agent-mesh ask). */
export const owesAnswers = (state: SessionState, lane: string): number => Object.values(meshOf(state).asks).filter((a) => a.toLane === lane && !a.reply).length;

// ── Helpers (spec 31 section 3; F12) ────────────────────────────────────────────────────────────────────────────────────────────

export type HelperKind = "ask" | "review" | "research";

/** Who makes each tool's models, so a helper is another provider's where one is here: a second look from the same model is less of one. */
const PROVIDER: Partial<Record<EngineTool, string>> = { claude: "anthropic", codex: "openai", copilot: "github", gemini: "google", antigravity: "google", grok: "xai", qwen: "alibaba", amp: "sourcegraph", devin: "cognition" };
export const providerOf = (t: EngineTool): string => PROVIDER[t] ?? t;

/** Each tool's cheapest model that does the job, as Deep Dive picks it (deep-dive.ts DIVE_MODELS); the tool's default when not listed. */
export const CHEAP_MODELS: Partial<Record<EngineTool, string>> = { claude: "haiku", codex: "gpt-6-luna" };

/** The order helpers are picked in when several are here, after another provider's: the ones that review best first (verdict.ts REVIEW_ORDER). */
const HELPER_ORDER: EngineTool[] = ["codex", "claude", "cursor", "antigravity", "opencode", "copilot", "gemini", "amp", "devin", "kiro", "droid", "grok", "cline", "kilo", "junie", "qwen", "goose", "pi"];

/**
 * Which tool a helper runs on: the one asked for when it is here; else another provider's than the driver's, then any other tool,
 * then the driver's own tool (a fresh conversation still sees only the brief). Never one signed out, missing, or out of usage.
 */
export function pickHelper<T extends { tool: EngineTool; path: string | null; loggedIn: boolean | null; unavailable?: string }>(tools: readonly T[], driver: EngineTool | undefined, asked?: string, out: (t: EngineTool) => boolean = () => false): T | null {
  const usable = tools.filter((t) => t.tool !== "acp" && t.tool !== "aider" && t.path && t.loggedIn !== false && !t.unavailable && !out(t.tool));
  if (asked) return usable.find((t) => t.tool === asked) ?? null;
  const rank = (t: T) => (driver && providerOf(t.tool) !== providerOf(driver) ? 0 : t.tool !== driver ? 100 : 200) + ((i) => (i < 0 ? 99 : i))(HELPER_ORDER.indexOf(t.tool));
  return [...usable].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/** What each kind of helper is told: one job, read only, an answer short enough to come back whole. */
export function helperSystem(kind: HelperKind): string {
  const common = "You are a helper another coding agent called for one job, read only: never edit files, never run anything that changes them, and never ask questions back. Answer in under 1,200 characters: the answer first, then only what backs it (file:line, a command's output).";
  if (kind === "review")
    return `${common}\n\nYou review a change against the task it was for. You see the task and the diff, nothing of how it was made. Report real problems only: bugs, broken behaviour, security holes, lost data, edge cases it should handle, anything that doesn't do what was asked. Leave style and taste alone. Start with one line: "No issues", or "N issues", then one line each: file:line, what is wrong, how bad.`;
  if (kind === "research") return `${common}\n\nYou research a question in this folder (and the web, when you can and it needs it) and report what you found, with where you found it.`;
  return `${common}\n\nYou give a second opinion: answer the question as an expert would, from the code in this folder. Say plainly when you'd do it differently, and why.`;
}

/**
 * What a helper is given. Review: the task and the diff only, never the driver's conversation (a clean-context reviewer is the one
 * second agent that reliably pays: spec 31 section 1). Ask and research: the question, and the earlier answer when this is a
 * follow-up (rule 2: a helper isn't messaged; "Ask a follow-up" starts a new one with the old one's result in its brief).
 */
export function helperBrief(o: { kind: HelperKind; question: string; task?: string; diff?: readonly { path: string; patch?: string }[]; earlier?: { question: string; answer: string } }, maxDiff = 30_000): string {
  const parts: string[] = [];
  if (o.earlier) parts.push(`Earlier, another helper was asked:\n${o.earlier.question.trim().slice(0, 2000)}\n\nIt answered:\n${o.earlier.answer.trim().slice(0, 4000)}`);
  if (o.kind === "review") {
    if (o.task?.trim()) parts.push(`The task the change was for:\n${o.task.trim().slice(0, 4000)}`);
    let diff = "";
    const files = o.diff ?? [];
    for (const [i, f] of files.entries()) {
      const part = `--- ${f.path}\n${(f.patch ?? "").trim()}\n`;
      if (diff.length + part.length > maxDiff) {
        diff += `(${files.length - i} more file${files.length - i === 1 ? "" : "s"} not shown)\n`;
        break;
      }
      diff += part;
    }
    parts.push(diff ? `The change, as a diff:\n${diff}` : "There is no change to review yet: say so.");
    if (o.question.trim()) parts.push(`Look especially at: ${o.question.trim().slice(0, 1000)}`);
  } else parts.push(`${o.earlier ? "The follow-up" : "The question"}:\n${o.question.trim().slice(0, 6000)}`);
  return parts.join("\n\n");
}

/** A helper's answer in a few words for its card's first line: "No issues", "2 issues", else its first sentence, short. */
export function helperVerdict(kind: HelperKind, answer: string): string {
  const t = answer.trim();
  if (!t) return "No answer";
  if (kind === "review") {
    const m = /^\s*(no issues?|(\d+) issues?)\b/i.exec(t);
    if (m) return m[2] ? `${m[2]} issue${m[2] === "1" ? "" : "s"}` : "No issues";
  }
  // An answer's words are its card's second line; its first line says only that it came.
  return kind === "research" ? "Found" : "Answered";
}

/** Helpers running at once in one thread, and called in one driver turn (spec 31 section 8). */
export const HELPERS_AT_ONCE = 2;
export const HELPERS_PER_TURN = 3;
