import { driverLane } from "../orchestration.js";
import type { SessionState } from "../session/projection.js";
import type { SessionEvent } from "../types.js";
import { blockFor, type TurnFor } from "./team-room.js";

/**
 * Agent talk out of a Code thread's chat (spec 31 F4): the chat holds the person's messages and the driver's turns. What the agents
 * said to each other (messages, asks, updates, a linked thread's notes) and another agent's turn spent answering one fold into one
 * quiet line, opened in place ("How they worked it out"). A crew's room keeps its own ways (Teammates.tsx foldTeamTalk's callers).
 * Pure, so the count of chat lines it saves is a test (test/orchestration.test.ts).
 */

/** The agents among themselves, as the crew's chat reads it (Teammates.tsx isAgentTalk), kept here so this stays pure. */
const isAgentTalk = (e: SessionEvent) =>
  (e.body.type === "instruction" && e.actor.kind !== "human" && (!!e.body.mesh || !!e.body.peer)) || e.body.type === "mesh.posted" || e.body.type === "peer.sent" || e.body.type === "peer.held";

type Item = { kind: "run"; lane: string; messages: { seq: number }[] } | { kind: "event"; ev: SessionEvent } | { kind: "notes" | string; [k: string]: unknown };

/** What an item of a Code thread's chat is: the agents among themselves ("talk"), or the thread's own ("show"). */
export function codeTalkKind(state: Pick<SessionState, "driverLane">, it: Item, turns: ReadonlyMap<number, TurnFor>): "show" | "talk" {
  if (it.kind === "event") return isAgentTalk((it as { ev: SessionEvent }).ev) || (it as { ev: SessionEvent }).ev.body.type === "mesh.replied" ? "talk" : "show";
  if (it.kind === "run") {
    const r = it as { lane: string; messages: { seq: number }[] };
    // The driver's turns are the thread's voice, whatever started them; another agent's turn on what an agent asked of it is talk.
    if (r.lane === driverLane(state)) return "show";
    return r.messages.length && blockFor(r as Parameters<typeof blockFor>[0], turns) === "team" ? "talk" : "show";
  }
  return "show";
}

/** Chat lines a log's agent talk takes: one per message and per answering turn before (F4), one per stretch after. */
export function talkLines(kinds: readonly ("show" | "talk")[]): { before: number; after: number } {
  let before = 0;
  let after = 0;
  let open = false;
  for (const k of kinds) {
    if (k === "talk") {
      before++;
      if (!open) after++;
      open = true;
    } else open = false;
  }
  return { before, after };
}

/** Whether a Code thread folds its agent talk: not a crew's room, and while every agent's chat is shown together. */
export const foldsCodeTalk = (state: Pick<SessionState, "options">, all: boolean): boolean => all && !state.options.team;

