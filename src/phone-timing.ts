import type { Attention } from "./attention.js";

/**
 * What reaches the phone, and when (spec 28 behaviour 9; Arun, 2026-12-12): a waiting question after three minutes, and only if the
 * person hasn't seen it on the computer by then; something that failed right away; a finished task never on its own (it waits in
 * the room and the brief; the batched "done" push stays for those who turned it on). Away is quiet: nothing pushes, the morning
 * brief says it all.
 *
 * Pure: the app reads the session's attention list when a timer fires and sends what this lets through.
 */

/** How long a waiting question is given before it goes to the phone. */
export const QUESTION_WAIT_MS = 3 * 60_000;
/** A failure goes at once: this is only the short gather so a burst of events is one push. */
export const FAILURE_GATHER_MS = 1500;

export type PhoneWhen = "failure" | "question";

/** Which timer an event starts: a run that stopped on its own is a failure; the things that wait on a person are questions. */
export function whenFor(type: string, outcome?: string): PhoneWhen | null {
  if (type === "run.ended") return outcome === "done" ? null : "failure";
  return ["engine.approval", "agent.question", "handover.offered", "control.requested", "role.requested", "peer.held"].includes(type) ? "question" : null;
}

export const delayFor = (when: PhoneWhen, wait = QUESTION_WAIT_MS): number => (when === "failure" ? FAILURE_GATHER_MS : wait);

/**
 * What to push when its timer fires: nothing while Away or when the person is at the computer (they see it there); a failure's
 * items for a failure; for a question, what still waits on them now.
 */
export function phoneItems(items: readonly Attention[], when: PhoneWhen, o: { seen: boolean; away: boolean }): Attention[] {
  if (o.seen || o.away) return [];
  return items.filter((i) => (when === "failure" ? i.kind === "stopped" : i.kind !== "stopped"));
}

/** The pace of a mate's finished-work push when its switch is on and Settings has none of its own, in minutes. */
export const MATE_DONE_EVERY = 15;

/**
 * How often finished work goes to the phone, in minutes (0 never): a crew mate's only when its own switch is on (the pace is the
 * one in Settings, or every 15 minutes if that is off); work in any other session follows Settings alone.
 */
export function doneEveryFor(mate: { phoneDone?: boolean } | undefined, settings: number): number {
  if (!mate) return settings;
  return mate.phoneDone ? (settings > 0 ? settings : MATE_DONE_EVERY) : 0;
}

/** Whether Away quiets a session's pushes: the crew's own places only, never a coding session the person runs themselves. */
export const awayQuiets = (away: unknown, crewSession: boolean): boolean => !!away && crewSession;
