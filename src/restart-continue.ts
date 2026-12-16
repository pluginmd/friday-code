import { subTasksOf } from "./sub-tasks.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";

/**
 * A turn cut short by Friday or its runner restarting (a crash, an update, a quit mid-turn): its instructions go back in the
 * queue (engine/hub.ts reap and leave), and the tool, back, used to be sent the whole task again with a note about a dropped
 * connection. Where its conversation already holds that turn, it is now resumed with one line, as T3 Code and Orca do it, and
 * carries on where it was (Arun, 2026-12-07, after the T3 Code and Orca research). A restart loop doesn't keep it going: at most
 * three of these in five minutes on a lane, and never one the person stopped (a stopped run's turn is never put back).
 *
 * Pure: the engine asks here.
 */

/** What the resumed conversation is told, in place of the task sent again. */
// Its second sentence after T3 Code's own (RestartContinuation.ts) and Orca's Continue (session engine audit, 2026-12-14): a step
// that changes something may have run just before the cut, and doing it again doubles it (a second commit, push or migration).
export const CONTINUE_RESTART = "Continue where you left off. Your last turn was cut short when Friday restarted. Before you redo a step that changes something (a commit, a push, a migration, a message sent), check whether it already ran.";

/** At most this many turns carried on after a restart in RESTART_WINDOW_MS on one lane. */
export const RESTART_LIMIT = 3;
export const RESTART_WINDOW_MS = 5 * 60_000;

const onLane = (lane: string) => (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane;
/** A turn put back because its connection was cut, not a message a running turn couldn't take (a steer). */
const cutTurn = (e: SessionEvent): boolean => e.body.type === "instructions.requeued" && !e.body.steer && !!e.body.turn;

/**
 * Whether the turn about to run is one a restart cut short whose conversation already holds it: every instruction of it was put
 * back with a cut turn, and the tool said or did something after it last took them. One cut before the tool got anywhere is
 * sent again whole, as it never reached the conversation.
 */
export function cutShortTurn(events: readonly SessionEvent[], lane: string, pending: readonly number[]): boolean {
  if (!pending.length) return false;
  const mine = events.filter(onLane(lane));
  const back = mine.findLast((e) => cutTurn(e) && e.body.type === "instructions.requeued" && pending.every((q) => e.body.type === "instructions.requeued" && e.body.seqs.includes(q)));
  if (!back) return false;
  const took = mine.findLast((e) => e.seq < back.seq && e.body.type === "instructions.delivered" && e.body.seqs.some((q) => pending.includes(q)));
  if (!took) return false;
  return mine.some((e) => e.seq > took.seq && e.seq < back.seq && ((e.body.type === "agent.message" && (!!e.body.text.trim() || e.body.toolCalls.length > 0)) || e.body.type === "tool.result"));
}

/** Turns put back after a restart on this lane in the last RESTART_WINDOW_MS: past RESTART_LIMIT, it isn't carried on again by itself. */
export function restartsLately(events: readonly SessionEvent[], lane: string, now = Date.now()): number {
  return events.filter((e) => onLane(lane)(e) && cutTurn(e) && e.ts > now - RESTART_WINDOW_MS).length;
}

/** Said when a lane has been cut off too often to carry on by itself. */
export const RESTART_LOOP = "Friday restarted several times in a few minutes while this was running, so it stopped carrying the turn on by itself. Send a message to carry on.";

/**
 * A thread that ended its turn to wait on its own background jobs (its suite, a watcher: "I'll be woken when it finishes") when
 * Friday restarted (Arun, 2026-12-16: "make sure i dont have to click on a thread for it to continue its work that it was doing
 * before"): the restart ends those jobs with the tool, and their end is what would have woken it, so it sat until opened (the
 * edge fork's suite and Pi monitor's watchers, 2026-12-16 05:22 to 06:05). The jobs it was waiting on, by what they were called,
 * when Friday should tell it they stopped; empty when it isn't waiting (at work, stopped by the person, waiting on an answer), the
 * jobs are a day old, or it was told already since they started.
 */
export const JOBS_CUT_PREFIX = "[Friday] Friday restarted, and the background jobs you were waiting on stopped with it";
export const JOBS_CUT_WINDOW_MS = 24 * 3_600_000;

export function jobsCutByRestart(events: readonly SessionEvent[], lane: string, now = Date.now()): string[] {
  const mine = events.filter(onLane(lane));
  const end = mine.findLast((e) => e.body.type === "run.ended");
  const start = mine.findLast((e) => e.body.type === "run.started");
  if (!end || end.body.type !== "run.ended" || end.body.outcome !== "done" || (start && start.seq > end.seq)) return [];
  const open = subTasksOf(events as SessionEvent[]).filter((t) => t.lane === lane && t.status === "running" && t.seq < end.seq && now - t.start < JOBS_CUT_WINDOW_MS);
  if (!open.length) return [];
  const since = Math.min(...open.map((t) => t.seq));
  if (mine.some((e) => e.seq > since && e.body.type === "instruction" && e.body.text.startsWith(JOBS_CUT_PREFIX))) return [];
  return [...new Set(open.map((t) => t.description.trim()).filter(Boolean))].slice(0, 4);
}

/** What the thread is told: the jobs by name, and to carry on from where they got. */
export function jobsCutWords(jobs: readonly string[]): string {
  const named = jobs.length ? ` (${jobs.map((j) => `“${j.slice(0, 80)}”`).join(", ")})` : "";
  return `${JOBS_CUT_PREFIX}${named}. Check how far they got, start again what still needs to run, and carry on with your task.`;
}
