import { announcesAction } from "./agent/announced.js";
import { asksToStop, heldByPerson, saysHolding } from "./held.js";
import { runOf, type SessionState } from "./session/projection.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";

/**
 * Agents keep working until their task is done (Arun, 2026-10-20: "make sure the coding tools keep working until their task and
 * the goal they have is completed, like they need to keep going and working and stuff unless they are fully finished"). A turn
 * that ends with its own plan still open, on "Next I'll…" with nothing after it, or with a board task it never finished, is not
 * the end of the work: Friday tells the agent to carry on, a few times a run at most, and the run goes on. Friday Code does the
 * same in its own loop (runtime.ts); this is the coding tools' side (engine/hub.ts).
 */

/**
 * Times one run of a coding tool is told to carry on with nothing moving before its turn's end is taken as the end. A nudge counts
 * against it only when nothing moved since the one before (spec 25 item 7; Arun, 2026-12-09: "so agentic and advanced in the coding
 * sessions"): a long task that keeps getting somewhere isn't cut off at five.
 */
// Two, down from five (session engine audit, 2026-12-14: "not spam with the Friday told to carry on after a finished task"): a nudge
// that got no work done is not followed by another.
export const MAX_KEEP_GOING = 2;
/** Every nudge of a run, moving or not, past which it stops anyway: a guard against a run that only ever seems to move. */
export const KEEP_GOING_CEILING = 12;

/** Nudges of a run that count against MAX_KEEP_GOING: each one with nothing moved since the nudge before it (or the run's start). */
export function stalledNudges(events: SessionEvent[], lane: string, sinceSeq: number, nudges: readonly SessionEvent[]): number {
  return nudges.filter((n, i) => !progressSince(events.filter((e) => e.seq < n.seq), lane, sinceSeq, i ? nudges[i - 1]!.seq : sinceSeq)).length;
}

/**
 * Steps the agent gave itself and hasn't finished.
 *
 * The newest plan on this lane since the run began — an older run's leftovers
 * are history, and another lane's plan is somebody else's work. Counting from
 * the log rather than from memory means a plan the agent revised three times
 * is read as it last left it.
 */
export function unfinishedPlan(events: SessionEvent[], lane: string, sinceSeq: number, only: { notStarted?: boolean } = {}): number {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.seq <= sinceSeq) break;
    if ((e.lane ?? MAIN_LANE) !== lane || e.body.type !== "agent.message") continue;
    for (const c of [...e.body.toolCalls].reverse()) {
      if (c.name !== "update_plan" && c.name !== "todo") continue;
      let raw: unknown;
      try {
        raw = JSON.parse(c.arguments || "{}");
      } catch {
        continue;
      }
      const o = (raw ?? {}) as { steps?: unknown; todos?: unknown };
      const list = Array.isArray(o.steps) ? o.steps : Array.isArray(o.todos) ? o.todos : [];
      if (!list.length) continue;
      return list.filter((x) => {
        const st = String((x as { status?: unknown })?.status ?? "pending");
        // notStarted: only steps never begun, not one left "in_progress" after its work was done.
        if (only.notStarted && st === "in_progress") return false;
        return st !== "completed" && st !== "done" && st !== "cancelled";
      }).length;
    }
  }
  return 0;
}

/** Calls that are bookkeeping, not work: its plan, a line to the others, a look at its messages. */
export const BOOKKEEPING = new Set(["todo", "update_plan", "TodoWrite", "post_update", "check_messages", "wake_me_when"]);

/**
 * Whether the agent on `lane` got anywhere after Friday's nudge at `nudgeSeq`: it did some work (a tool call that isn't its plan or
 * a line to the others), or it closed a step of its plan. New words alone are not progress: told to carry on, an agent that only
 * says its summary again in other words was counted as moving, and nudged again up to thirty times (session engine audit,
 * 2026-12-14).
 */
export function progressSince(events: SessionEvent[], lane: string, sinceSeq: number, nudgeSeq: number): boolean {
  const worked = events.some((e) => e.seq > nudgeSeq && (e.lane ?? MAIN_LANE) === lane && e.body.type === "agent.message" && e.body.toolCalls.some((c) => !BOOKKEEPING.has(c.name)));
  if (worked) return true;
  const leftThen = unfinishedPlan(events.filter((e) => e.seq < nudgeSeq), lane, sinceSeq);
  const leftNow = unfinishedPlan(events, lane, sinceSeq);
  return leftNow < leftThen;
}

/**
 * The agent's last words read as the end of its work: it says what it did ("Done", "Fixed", "All 42 tests pass", "Summary of
 * changes"), and nothing in them says some of it is still to do ("still need to", "next I'll", "2 of 5", "partly"). The strongest
 * sign a turn is finished, and it beats bookkeeping: a todo left "in_progress", or a step it did without ticking it off, is not
 * unfinished work (session engine audit, 2026-12-14). A claim that is wrong is for Friday's checks of the work (verdict.ts,
 * brain.ts), which run the tests rather than nudge.
 */
const DONE_WORDS =
  /\b(?:done|finished|complete(?:d)?|all set|implemented|fixed|resolved|in place|is ready|are ready|now works|works now|working now|all (?:\d+ )?(?:tests|checks|specs) pass|tests? (?:all )?pass(?:ed|es|ing)?|(?:build|ci|checks?) (?:is |are )?(?:green|passing|passes)|shipped|landed|merged|committed|pushed|summary|what (?:i )?changed|changes made)\b/i;
const STILL_TO_DO =
  /\b(?:still (?:need|needs|to|have|has|left|pending|working|to do)|remaining (?:work|steps?|items?|tasks?|files?)|left to do|not (?:yet )?(?:done|finished|complete|implemented|working|passing)|(?:haven'?t|have not|didn'?t|did not) (?:yet )?(?:done|finished|started|got(?:ten)? to|get to|implemented)|partly|partially|in progress|moving on to|next,? (?:i'?ll|i will|let me|i'?m going to)|then i'?ll|after that,? i'?ll|\d+ of (?:the )?\d+|(?:step|phase|part|stage) \d+\b|the rest|todo:)/i;
/** Whether a turn's last words still say more is coming: work left, or a question put to whoever reads them. */
export function leavesMore(text: string): boolean {
  const t = text.trim().slice(-1200);
  return STILL_TO_DO.test(t) || /\?\s*$/.test(t);
}

export function reportsDone(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return DONE_WORDS.test(t.slice(-1200)) && !STILL_TO_DO.test(t.slice(-1200));
}

/**
 * In a finished report, a last line that still promises work ("Let me run the tests to confirm.") is the one kind of "next" that
 * counts; a sign-off that only sounds like one ("I'll keep an eye on CI", "I should mention the lint warnings were there before",
 * "I'll leave it for your review") is not.
 */
const SIGN_OFF = /\b(?:keep an eye|monitor|watch|note|mention|flag|leave|wait|stand by|be (?:here|around|available|happy|glad)|hand (?:it|this) (?:back|over)|let you know|follow up)\b/i;
const promisesWork = (text: string): boolean => {
  if (!announcesAction(text)) return false;
  const last = text.trim().split(/\n+/).filter(Boolean).at(-1)!.trim();
  // A heading for what follows ("Next steps you could take:"), in a report, is the report's own.
  if (/:$/.test(last)) return false;
  return !SIGN_OFF.test(last.split(/(?<=[.!])\s+/).at(-1) ?? last);
};

/**
 * A question that only asks whether to go on ("Shall I continue?", "Want me to proceed with the rest?"), which a teammate never
 * needs to ask (after OpenBot's continuation check; Arun, 2026-11-15: "we need ours to be the same"). Never one about something
 * that leaves this computer or can't be undone (deploy, push, send, post, publish, merge, delete, pay): those are the person's.
 */
const GO_ON = /\b(shall i|should i|do you want me to|would you like me to|want me to|can i|may i|ok(ay)? to|good to)\b[^?]{0,80}\b(continue|proceed|go on|go ahead|keep going|carry on|move on|start (on )?the next|do the rest|finish (it|the rest|up))\b[^?]{0,60}\?\s*$/i;
const NOT_MINE = /\b(deploy|push|send|post|publish|merge|delete|remove|drop|pay|purchase|release|email|message)\b/i;
export const asksToGoOn = (text: string): boolean => GO_ON.test(text) && !NOT_MINE.test(text.slice(-200));

/**
 * A report that says the work is only partly done, with nothing it waits on (Arun, 2026-12-01: "fully autonomous and follow through
 * with their tasks"): "Status: partly done" and a list of what's left, its turn over. One that names what holds it (blocked,
 * waiting on someone, a go-ahead) is left: Friday wakes it when that comes.
 */
const PARTLY = /\bstatus\W{0,3}\s*(partly|partially|partial|in progress|started|not (yet )?(done|finished))\b/i;
const WAITS = /\b(blocked|waiting (on|for)|waits? (on|for)|on hold|need(s|ed)? (your|you|the person|a person|an? (answer|yes|go-?ahead|decision))|until (you|the person)|wake_me_when|propose_send|go-?ahead|approval|once (you|the person|they|he|she) (say|answer|reply|give|click|approve))\b/i;
export const saysPartly = (text: string): boolean => PARTLY.test(text) && !WAITS.test(text);

/** How the agents stay in touch while they work, said with every nudge to carry on. */
// Not "check messages between steps": messages reach a working agent anyway, and every check is another full read of its
// conversation (Arun, 2026-10-31: "i am burning through my claude code usage pretty fast").
export const CHECK_IN =
  "When you finish, post_update one line on what is done, so the others and the people watching know where you are.";

/**
 * What to tell the coding tool on `lane` to make it carry on, or null when its turn's end is the end: the work looks finished,
 * it is waiting on a person, it is only planning, or it has been told enough times this run.
 */
/**
 * Whether Friday may tell the run on `lane` to carry on at all: it is running, not in Plan mode or waiting on its plan's approval, not
 * held by a person, and not told too often with nothing moving. `asking`: it ended on a question, which the caller answers (an away
 * answer, spec 25 item 5), so a question or decision waiting doesn't stop it; a command to approve always does.
 */
export function mayKeepGoing(state: SessionState, events: SessionEvent[], lane: string, o: { asking?: boolean } = {}): boolean {
  const run = runOf(state, lane);
  if (run.status !== "running") return false;
  // Waiting on a person: a decision it asked for, a question, a command to approve. Theirs to answer, not Friday's.
  if (state.approvals[lane] || (!o.asking && (state.asks[lane] || state.openQuestions[lane]))) return false;
  // Plan mode stops after the plan on purpose, and so does a run whose plan the driver is to approve first.
  if (state.engines[lane]?.mode === "plan") return false;
  if (state.options.planFirst && !((state.planApproved[lane] ?? 0) > run.sinceSeq)) return false;
  // Told to stop, or holding as told: the person's word, not Friday's, sends it on (held.ts).
  if (heldByPerson(events, lane)) return false;
  // It asked to be woken in the turn that just ended (wake_me_when): waiting is its choice, and the wake brings it back. Telling
  // it to keep going got "still running" for an answer, a turn spent on nothing (Arun, 2026-12-10).
  const turnFrom = events.findLast((e) => (e.lane ?? MAIN_LANE) === lane && (e.body.type === "instructions.delivered" || e.body.type === "run.started"))?.seq ?? run.sinceSeq;
  if (Object.values(state.wakes ?? {}).some((w) => w.lane === lane && !w.auto && w.seq > turnFrom)) return false;
  // Told its linked threads started or ended (spec 31 phase 3, group-run.ts): waiting for them is right, and Friday wakes it again.
  // The note that started this turn counts too: it is written before the run it starts, so it sits at or before sinceSeq (the
  // Away walk, 2026-12-14: the parent was told to carry on right after "The person started the linked threads", and answered it).
  const delivered = new Set(events.flatMap((e) => (e.seq > run.sinceSeq && (e.lane ?? MAIN_LANE) === lane && e.body.type === "instructions.delivered" ? e.body.seqs : [])));
  const told = events.findLast((e) => (e.seq > run.sinceSeq || delivered.has(e.seq)) && (e.lane ?? MAIN_LANE) === lane && e.body.type === "instruction" && e.actor.kind !== "human");
  if (told?.body.type === "instruction" && /^\[Friday\] (?:The person started the linked threads|Linked threads? (?:ended|"))/.test(told.body.text)) return false;
  // It put linked threads to the person as a plan card (spec 31 phase 3): their Start is the next move, not more of this turn.
  if (events.some((e) => e.seq > run.sinceSeq && (e.lane ?? MAIN_LANE) === lane && e.body.type === "split.proposed" && !events.some((x) => x.body.type === "split.answered" && x.body.id === (e.body as { id: string }).id))) return false;
  // A pause another mate passed on (the person told it, or its lead did), or its own words that it holds as told: holding, as the
  // person's own stop is. Nudged, it only said "still paused" (crew log audit, 2026-12-16: 15 of 39 nudges answered so).
  const onLane = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane;
  const lastTold = events.findLast((e) => onLane(e) && e.body.type === "instruction" && !e.body.keepGoing && !e.body.approval && (e.actor.kind === "human" || !!e.body.mesh));
  if (lastTold?.body.type === "instruction" && lastTold.body.mesh && asksToStop(lastTold.body.text)) return false;
  const lastSaid = events.findLast((e) => onLane(e) && e.body.type === "agent.message" && !!e.body.text.trim());
  if (lastSaid?.body.type === "agent.message" && lastSaid.seq > run.sinceSeq && saysHolding(lastSaid.body.text)) return false;
  const nudges = events.filter((e) => e.seq > run.sinceSeq && onLane(e) && e.body.type === "instruction" && e.body.keepGoing);
  // One nudge per turn end: one sent since its last words is waiting on its answer, and isn't followed by another.
  const answeredAt = events.findLast((e) => onLane(e) && e.body.type === "agent.message")?.seq ?? run.sinceSeq;
  if (nudges.some((n) => n.seq > answeredAt)) return false;
  return nudges.length < KEEP_GOING_CEILING && stalledNudges(events, lane, run.sinceSeq, nudges) < MAX_KEEP_GOING;
}

export function keepGoingNote(state: SessionState, events: SessionEvent[], lane: string): string | null {
  if (!mayKeepGoing(state, events, lane)) return null;
  const run = runOf(state, lane);
  const inRun = events.filter((e) => e.seq > run.sinceSeq && (e.lane ?? MAIN_LANE) === lane);
  const nudges = inRun.filter((e) => e.body.type === "instruction" && e.body.keepGoing);
  const said = inRun.findLast((e) => e.body.type === "agent.message" && !!e.body.text.trim());
  const text = said?.body.type === "agent.message" ? said.body.text.trim() : "";
  // Told to carry on and nothing came of it: no work done and no step of its plan closed since. Another nudge only gets the same
  // reply again, each one a post in the crew's room (audit CREW-4, 2026-11-04: four or five identical "Done: …" messages), so its
  // turn's end is the end.
  const last = nudges.at(-1);
  if (last && !progressSince(events, lane, run.sinceSeq, last.seq)) return null;
  // Ended on a question: it is asking someone, and the answer is what it needs to go on; unless all it asks is whether to go on
  // with work it says is still to do. After a finished report, "Want me to go ahead and also…?" is an offer of more, the person's.
  const done = reportsDone(text);
  const goOn = asksToGoOn(text) && !done;
  if (text.endsWith("?") && !goOn) return null;
  const why: string[] = [];
  if (goOn) why.push("you asked whether to go on, and you don't need to: the work you were given is yours to finish");
  // Its own words say the work is finished: a step left "in_progress" or a sign-off is no reason to send it round again. A step it
  // never began is, said done or not: that is the explicit plan the person can see unfinished.
  const left = unfinishedPlan(events, lane, run.sinceSeq, { notStarted: done });
  if (left) why.push(`your plan still has ${left} step${left === 1 ? "" : "s"} open`);
  // Not when what it would do next waits on someone (blocked, a go-ahead, an answer): the same check the partly-done reason makes.
  else if ((done ? promisesWork(text) : announcesAction(text)) && !WAITS.test(text)) why.push("you said what you would do next, but the turn ended before you did it");
  else if (!done && saysPartly(text)) why.push("you said the task is only partly done, and nothing is holding the rest");
  const task = state.board?.tasks.find((t) => t.status === "claimed" && t.lane === lane && inRun.some((e) => e.body.type === "board.claimed" && e.body.id === t.id));
  if (task) why.push(`the board task "${task.title}" isn't finished (finish_task says it is done, or blocked)`);
  if (!why.length) return null;
  // How to end it goes with the run's first carry-on only, this one's or the done check's (agentic.ts doneNudge): said again with
  // every one, it was the same two sentences after each turn end (Arun, 2026-12-16: "all of these nudges are just getting in the way").
  if (saidKeepGoing(inRun)) return `Keep going: ${why.join("; ")}. Nobody asked you to stop.`;
  return [
    `Keep going: ${why.join("; ")}. Nobody asked you to stop, so carry on until the task is fully done.`,
    // Only with someone to keep in touch with.
    ...(state.lanes.length ? [CHECK_IN] : []),
    // Not "then end with your summary": an agent that was finished wrote its whole summary again, a second post of the same thing.
    "If a step can't be done, say why and mark it cancelled; if it is all done, mark every step completed (and finish_task any board task) and say so in a line.",
  ].join(" ");
}

/** Whether a carry-on ("Keep going: …", this file's or the done check's) was said already in these events of a run. */
export const saidKeepGoing = (inRun: readonly SessionEvent[]): boolean => inRun.some((e) => e.body.type === "instruction" && !!e.body.keepGoing && e.body.text.startsWith("Keep going:"));
