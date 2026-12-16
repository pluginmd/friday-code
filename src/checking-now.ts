/**
 * Whether a thread's work is being checked right now, after its turn ended (Arun, 2026-12-14: "add better status checking for when the
 * threads are running tests as well..... like in the side bar and side panel and add a status too like the working status too"):
 * Friday's own check of the turn under way (check-state.ts says "checking"), or the agent's own test run left going in the background
 * when its turn ended ("Now waiting on the suite; I'll be woken when it finishes"), which read Done. One word for both, Checking, with
 * when it began for a live clock; every place that says Working says this too: the sidebar's ring, a tab's, Details' rows, the reply.
 */
import { checkStateOf } from "./check-state.js";
import { subTasksOf, type SubTask } from "./sub-tasks.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";
import type { CheckingNow } from "./checking-words.js";
export { checkingTitle, checkingWord, type CheckingNow } from "./checking-words.js";

/** A background command older than this is no longer taken for a check in progress: its end may never have been heard. */
export const CHECK_CAP_MS = 45 * 60_000;

/** A background command that reads as a check of the work (its suite, types, lint, a build), never a server or a watcher. */
export function checkCommand(what: string): boolean {
  if (/\b(?:dev|serve|server|watch|start|tail|logs?)\b/i.test(what) && !/\btests?\b/i.test(what)) return false;
  return /\b(?:tests?|testing|suite|specs?|e2e|vitest|jest|pytest|mocha|playwright|cargo test|go test|tsc|type ?checks?|typecheck|lint|eslint|build|checks?|ci)\b/i.test(what);
}

/** Where `lane` stands after its last turn: being checked now, or not. Null while it works, before its first turn, or once checked. */
export function checkingNow(events: readonly SessionEvent[], lane: string = MAIN_LANE, now = Date.now(), tasks?: readonly SubTask[]): CheckingNow | null {
  const on = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane;
  const end = events.findLast((e) => on(e) && e.body.type === "run.ended");
  if (!end || end.body.type !== "run.ended") return null;
  const start = events.findLast((e) => on(e) && e.body.type === "run.started");
  if (start && start.seq > end.seq) return null; // At work again: Working says it.
  if (end.body.outcome !== "done") return null;
  // The agent's own suite, still running in the background since its turn.
  const bg = (tasks ?? subTasksOf(events as SessionEvent[])).find((t) => t.lane === lane && t.background && t.agentType === "command" && t.status === "running" && now - t.start < CHECK_CAP_MS && checkCommand(t.description));
  if (bg) return { by: "agent", since: bg.start, what: bg.description };
  const c = checkStateOf(events, lane, end.seq, now);
  if (c.phase === "checking") return { by: "friday", since: end.ts, what: c.command ?? "" };
  return null;
}
