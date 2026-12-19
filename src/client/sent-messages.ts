import { MAIN_LANE, type SessionEvent } from "../types.js";
import { fridayNote, type FeedItem } from "./activity/fold.js";

/**
 * The messages the person sent in a thread, as the chat shows them now (Details' Messages list, issue #59): picked from the feed's
 * drawn items (Activity's `visible`, after edits, take-backs, filters and folds), so the list never names a message the chat
 * doesn't draw. Only what a person typed to an agent: no agent replies, Friday's notes, answers to a permission card, another
 * thread's or agent's messages, or a press on a card. In send order, numbered from 1.
 */
export type SentMessage = {
  seq: number;
  /** Its place in the list, from 1. */
  n: number;
  lane: string;
  /** What was sent, as written (previewOf makes the list's one line of it). */
  text: string;
  attachments: number;
  /** Still waiting for its agent (the queue over the box), not read yet. */
  queued: boolean;
};

/** Whether the chat draws this event as a message the person typed (event-item.tsx draws HumanMessage for these). */
export function isSent(ev: SessionEvent): boolean {
  const b = ev.body;
  if (b.type !== "instruction" || ev.actor.kind !== "human") return false;
  if (b.approval || b.peer || b.mesh || b.card || b.handoff || b.thread || b.keepGoing) return false;
  if (b.text.startsWith("[session] ")) return false;
  return !fridayNote(ev);
}

/** The sent messages among the feed's drawn items, by seq. `queued`: whether a message still waits for its agent. */
export function sentMessages(items: readonly FeedItem[], queued: (lane: string, seq: number) => boolean): SentMessage[] {
  const out: Omit<SentMessage, "n">[] = [];
  for (const it of items) {
    if (it.kind !== "event" || !isSent(it.ev)) continue;
    const b = it.ev.body as Extract<SessionEvent["body"], { type: "instruction" }>;
    const lane = it.ev.lane ?? MAIN_LANE;
    const attachments = b.attachments?.length ?? 0;
    out.push({ seq: it.ev.seq, lane, text: b.text, attachments, queued: queued(lane, it.ev.seq) });
  }
  return out.sort((a, b) => a.seq - b.seq).map((m, i) => ({ ...m, n: i + 1 }));
}

/** Two lists the same, for publishing only when the list itself changed (the feed draws on every live event). */
export const sameSent = (a: readonly SentMessage[], b: readonly SentMessage[]): boolean =>
  a.length === b.length && a.every((m, i) => m.seq === b[i]!.seq && m.text === b[i]!.text && m.queued === b[i]!.queued && m.lane === b[i]!.lane && m.attachments === b[i]!.attachments);
