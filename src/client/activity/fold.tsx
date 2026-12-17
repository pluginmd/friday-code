import { type AgentView } from "../../agents.js";
import { type DiffFile, type EngineTool, type EventBody, type EventType, MAIN_LANE, type Member, type PresenceMember, type SessionEvent } from "../../types.js";
import { type HuddleInfo } from "../Huddle.js";
import { type Identity } from "../storage.js";
import { type McpPublic } from "../../mcp-types.js";
import { type Plan } from "../../plan-types.js";
import { type Rewind } from "../../rewind.js";
import { type Send } from "../useSession.js";
import { type SessionState } from "../../session/projection.js";
import { Suspense, lazy } from "react";
import { type TeamInfo } from "../team-thread.js";
import { cutShort } from "../../limit-reset.js";
import { isLocal } from "../edition.js";
import { originOf } from "../../session/patches.js";
import { rootFlagRef } from "../root-flags.js";
import { NotesBarLazy, ThreadViewLazy } from "./shared.js";
import { QuoteBox } from "./messages.js";

export const NotesBar = (p: Parameters<typeof import("../diff-notes.js").NotesBar>[0]) => (
  <Suspense fallback={null}>
    <NotesBarLazy {...p} />
  </Suspense>
);

export const NoteDraftLazy = lazy(() => import("../diff-notes.js").then((m) => ({ default: m.NoteDraft })));

// The notes on the diff (diff-notes.tsx) come with the first note, not with the session screen (its budget, client-bundle.test.ts).
export const ThreadView = (p: Parameters<typeof import("../diff-notes.js").ThreadView>[0]) => (
  <Suspense fallback={null}>
    <ThreadViewLazy {...p} />
  </Suspense>
);

export const NoteDraft = (p: Parameters<typeof import("../diff-notes.js").NoteDraft>[0]) => (
  <Suspense fallback={null}>
    <NoteDraftLazy {...p} />
  </Suspense>
);

// Only a chat where an agent added to memory draws it: out of the first load (test/client-bundle.test.ts).
export const RememberedLine = lazy(() => import("../remembered-line.js").then((m) => ({ default: m.RememberedLine })));

// A crew mate's sources and what it learned, under its reply (mate-knowledge-chat.tsx): loaded only where a reply has them.
export const SourceChips = lazy(() => import("../mate-knowledge-chat.js").then((m) => ({ default: m.SourceChips })));

export const LearnedLine = lazy(() => import("../mate-knowledge-chat.js").then((m) => ({ default: m.LearnedLine })));
/** A crew mate's suggestion card (types.ts mate.suggestion): drawn under its reply like "Saved to memory". */
export const MateNote = lazy(() => import("../MateNote.js").then((m) => ({ default: m.MateNote })));
export const SuggestionCard = lazy(() => import("../MateSuggestion.js").then((m) => ({ default: m.SuggestionCard })));

// Back from parked (Parked.tsx BackLine), loaded with its own line: the session screen keeps its budget (test/client-bundle.test.ts).
export const BackLine = lazy(() => import("../Parked.js").then((m) => ({ default: m.BackLine })));

/** A session's box on the page: the corner's toasts step up over it (session-polish.css). */
export const sessionDock = rootFlagRef("session-dock", (el) => !!el.closest(".session-view"));

/** A file input that picks a folder, as every browser understands it (not in every version of the DOM types). */
export const FOLDER_PICK = { webkitdirectory: "", directory: "" } as Record<string, string>;

// The activity section, built from AI Elements: the team's messages are chat
// bubbles, each agent run is a chain of thought whose steps hold the tool
// calls, and control changes are checkpoints between them.

export type FeedFilter = "all" | "team" | "agent";

export type Ev<T extends EventType> = SessionEvent & { body: Extract<EventBody, { type: T }> };

export type Stream = { text: string; reasoning: string; tool?: string };

/** How far a working run's agent has got with its words: nothing yet, thinking aloud, or writing the answer. */
export type Typing = "waiting" | "thinking" | "answering";

/**
 * The chosen agent's tab brought into view, once, as it is chosen: one function for good, so React calls it only when the tab
 * it is on changes. A new one each render was called on every live event, each a scroll that laid the whole page out again
 * (Arun, 2026-10-30: "the app feel laggy when running a lot of tasks and agents").
 */
/** Up to this window width the agents' switch scrolls sideways with every agent in it, rather than folding some behind "N more". */
export const PHONE_SWITCH = 640;

export const ROW_ALL = 1000;

/** The "N more" segment's width, kept for while any agent is behind it. */
export const MORE_W = 96;

export const tabIntoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest", inline: "nearest" });

export const typingOf = (s: Stream | undefined): Typing => (s?.text ? "answering" : s?.reasoning ? "thinking" : "waiting");

/**
 * How wide a line of text is in the app's font: what an agent tab's card is measured by before it is drawn. Every tab asks on
 * every live event, so the font is read from the page once and each width kept: reading the body's style each time made the
 * browser work out the whole page's styles again first (Arun, 2026-10-30: "the app feel laggy when running a lot of tasks and agents").
 */
export let measurer: CanvasRenderingContext2D | null | undefined;

export let family = "";

export const widths = new Map<string, number>();

export function textWidth(text: string, font: string): number {
  if (measurer === undefined) {
    measurer = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    // Measured before the app's font arrived is measured in another: measured again once it has.
    if (measurer) document.fonts?.addEventListener?.("loadingdone", () => widths.clear());
  }
  if (!measurer) return text.length * 7;
  family ||= getComputedStyle(document.body).fontFamily;
  const key = `${font}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    measurer.font = `${font} ${family}`;
    w = measurer.measureText(text).width;
    if (widths.size > 2000) widths.clear();
    widths.set(key, w);
  }
  return w;
}

/** An item's key in the feed, the same across renders, so a turn that moves keeps its element. */
/** What a row is drawing now, so its guard tries again as it changes: a run's newest step, diff, drawing or end. */
export const rowStamp = (it: FeedItem): string =>
  it.kind === "run" ? `${it.key}:${it.messages.at(-1)?.seq ?? 0}:${it.diffs.at(-1)?.seq ?? 0}:${it.drawn?.at(-1)?.seq ?? 0}:${it.ended?.seq ?? 0}` : it.kind === "notes" ? `${it.evs[0]!.seq}:${it.evs.length}` : String(it.ev.seq);

export const feedKey = (it: FeedItem) => (it.kind === "run" ? `run-${it.key}` : it.kind === "notes" ? `notes-${it.evs[0]!.seq}` : String(it.ev.seq));

export interface RunItem {
  kind: "run";
  /** The agent that did this work. A feed with two agents has two kinds of block and must not mix them. */
  lane: string;
  key: number;
  messages: Ev<"agent.message">[];
  /** What the agent drew in the chat as it worked, in its reply under its words. */
  drawn?: SessionEvent[];
  /** What a coding agent changed during this run, shown under its steps. */
  diffs: Ev<"agent.diff">[];
  ended: Ev<"run.ended"> | null;
  streaming: boolean;
  /** The folder before this run touched it, when there was one under git. */
  checkpoint?: { sha: string; lane: string; /** The first step of the run it was taken for, when that is an earlier block. */ at?: number };
  /** When the run started, so the first thought can say how long it took. */
  startedTs?: number;
  /**
   * The coding tool on the lane when this run was written ("" for Friday Code), from the lane's last engine.attached before it: a
   * thread's tool can change in place (AgentSwitch), and Claude Code's earlier replies kept showing as Codex's after a switch.
   */
  tool?: string;
  /**
   * The same turn carrying on after a message cut its block short (a wake, a hold, another agent's word), with nothing new said
   * yet: its live line says the step under way and its clock runs from the turn's start, not "Getting started · usually ~1 min".
   */
  carryOn?: true;
  /** When something else in the lane (a request for permission, a message, a handover) closed this block before the run ended, and what. */
  closedTs?: number;
  closedBy?: string;
  /** Where in the log it was closed, so what came after (a subagent of a later turn) isn't counted as its own. */
  closedSeq?: number;
  /** The instruction that set this run going, for saying why the diff exists. */
  ask?: { who: string; text: string };
  /** What the agent wrote down as decided during this run. */
  decided: string[];
  /** Commands that stopped to ask a person, and the answer: what Auto would have run without asking. */
  asked: { id: string; command: string; answer: "yes" | "no" | "pending" }[];
  /**
   * Its change set is the one the run before it on this lane already showed: a coding tool reports everything uncommitted
   * after every turn. The card still shows here, on the newest run where it can be acted on, but credited to the request
   * that made the changes: it said this run's request was why, for changes this run never made.
   */
  unchanged?: boolean;
  /** Files in its change set exactly as the card before it showed them: still waiting from earlier, not this run's doing. */
  earlier?: string[];
  /** Drawn just above the note at this seq, which came before it in the log: the Stop of the turn whose cut-short draft it is. */
  placeBefore?: number;
  /** Friday's notes to the agent in this turn, and its tool compacting mid-turn: folded with its steps once it settles (Arun, 2026-12-16). */
  notes?: SessionEvent[];
  /** Started by Friday or another thread, not the person (a wake, a keep-going, a check sent back, a peer's message). */
  nudged?: true;
  /** One of its steps failed: never left out as a quiet turn. */
  failedStep?: true;
}

export type Item = { kind: "event"; ev: SessionEvent } | RunItem;

/** Housekeeping that arrived together, folded into one line until somebody wants it. */
export type NotesItem = { kind: "notes"; evs: SessionEvent[]; /** A crew mate's trusted go-aheads in a row (foldAllowed), not housekeeping. */ allowed?: true };

export type FeedItem = Item | NotesItem;

/** Who joined, who has the wheel, which machine attached: true, but not the conversation. */
export const QUIET = new Set<string>(["lane.added", "session.created", "session.updated", "member.joined", "member.role_changed", "member.removed", "link.updated", "control.requested", "role.requested", "role.declined", "control.granted", "control.denied", "control.released", "engine.expected", "engine.attached", "engine.detached"]);

/**
 * Two or more of them in a row become one line; a lone one is already small.
 *
 * One agent's to a line: the line is shown under its first note's agent, so Claude Code connecting straight after Codex
 * was listed under Codex.
 */
export function foldNotes(items: Item[]): FeedItem[] {
  const out: FeedItem[] = [];
  let pending: SessionEvent[] = [];
  const flush = () => {
    if (pending.length > 1) out.push({ kind: "notes", evs: pending });
    else for (const ev of pending) out.push({ kind: "event", ev });
    pending = [];
  };
  for (const it of items) {
    // An attach that dropped a lane's effort pin says so on its own line: folded away, nobody would see their pick undone.
    if (it.kind === "event" && QUIET.has(it.ev.body.type) && !("effortReset" in it.ev.body && it.ev.body.effortReset)) {
      if (pending.length && (pending[0]!.lane ?? MAIN_LANE) !== (it.ev.lane ?? MAIN_LANE)) flush();
      pending.push(it.ev);
    } else {
      flush();
      out.push(it);
    }
  }
  flush();
  return out;
}

/**
 * Friday's own word to a coding agent (a wake, keep going, a check sent back, a steer), or the reviewer's: from Friday, or in an
 * older log sent in the person's name with Friday's "[Friday] " mark (team-room.ts isFridayNote). Not the person speaking.
 */
export function fridayNote(e: SessionEvent): boolean {
  const b = e.body;
  return b.type === "instruction" && !b.approval && !b.peer && !b.mesh && !b.handoff && !b.card && (e.actor.kind === "system" ? e.actor.id === "friday" || e.actor.id === "reviewer" : b.text.startsWith("[Friday] ") || !!b.keepGoing);
}

/**
 * A turn nobody needs to see (Orca's rule, Arun 2026-12-16: "the coding session chat should feel really focused"): one Friday or
 * another thread started, that ended cleanly having changed nothing and said next to nothing ("NO_REPLY", "Nothing to do.").
 * Its note goes with it. One that changed files, failed (or had a step fail), asked or drew something always shows.
 */
export const quietTurn = (it: RunItem): boolean =>
  !!it.nudged && !it.failedStep && it.ended?.body.outcome === "done" && (!it.diffs.length || !!it.unchanged) && !it.asked.length && !it.drawn?.length && ((t) => !t || t === "NO_REPLY" || (t.length < 60 && !t.includes("\n")))(it.messages.map((m) => m.body.text).join("").trim());

/** A trusted go-ahead (goahead.trusted) as a feed item: an approval event whose id the person's trust let through. */
export const trustedAsk = (it: FeedItem, ids: Set<string>): it is { kind: "event"; ev: Ev<"engine.approval"> } => it.kind === "event" && it.ev.body.type === "engine.approval" && ids.has(it.ev.body.id);

/** Runs of two or more trusted go-aheads from one lane, each folded to one item (AllowedLine); a lone one stays its own line. */
export function foldAllowed(items: FeedItem[], ids: Set<string>): FeedItem[] {
  if (!ids.size) return items;
  const out: FeedItem[] = [];
  let run: SessionEvent[] = [];
  const flush = () => {
    if (run.length > 1) out.push({ kind: "notes", evs: run, allowed: true });
    else for (const ev of run) out.push({ kind: "event", ev });
    run = [];
  };
  for (const it of items) {
    if (trustedAsk(it, ids)) {
      if (run.length && (run[0]!.lane ?? MAIN_LANE) !== (it.ev.lane ?? MAIN_LANE)) flush();
      run.push(it.ev);
    } else {
      flush();
      out.push(it);
    }
  }
  flush();
  return out;
}

export interface Ctx {
  me: Member;
  /** Which models this workspace may run. */
  plan: Plan;
  /** This session's workspace is Solo: only its owner steers, and Friday's own agent isn't there. */
  solo?: boolean;
  /** Solo as the session's own workspace said it, not guessed from the one the app has open: what acts on it waits for this. */
  soloSure?: boolean;
  /** Connected MCPs, for the composer's slash commands. */
  connections: McpPublic[];
  state: SessionState;
  results: Map<string, Ev<"tool.result">>;
  questions: Map<string, Ev<"agent.question">>;
  delivered: Set<number>;
  /** Agents' talk folded into huddles (Huddle.tsx), by each message's seq, for what is on screen. Absent in a crew's room. */
  huddles?: Map<number, HuddleInfo>;
  /** The lead's handouts to two or more agents (TeamCard.tsx), by each folded message's seq. Everything only. */
  teams?: Map<number, TeamInfo>;
  send: Send;
  sid: string;
  invite: string;
  notify: (m: string) => void;
  /** Who you are to your own machine, for asking it to change what it allows. */
  identity: Identity;
  /**
   * Show a message of your own before the server has echoed it back, and, when it starts the lane's agent (`starts`), that agent's
   * reply already thinking under it. Returns how to take both back, if it never arrives.
   */
  echo: (text: string, lane: string, starts?: boolean) => () => void;
  /** Words from the chat into this column's message box as a quote, the box turned to `from`, the agent that wrote them. */
  quote: (text: string, from: string | null) => void;
  /** This column's box, while it is there: what quote() puts a quote in, and "Edit and send again" puts a sent one's back in. */
  quoteBox: { current: QuoteBox | null };
  /** Open the panel that holds what a run produced. */
  onOpen?: (what: "files" | "tree" | "preview", picked?: boolean) => void;
  /** Where the newest commit sits in the log. */
  lastCommitSeq: number;
  /** The last time a separate copy's work was brought into its folder. */
  lastApplySeq: number;
  lastRestoreSeq: number;
  /** The runs that stand undone, by the checkpoint each started from (rewind.ts undoneRuns): a card says "Undone" for its own run. */
  undone: Set<string>;
  /** Rewinds so far, so what they set aside can be drawn as set aside. */
  rewinds: Rewind[];
  /** For each message, the checkpoint a rewind to before it would use, when there is one. */
  checkpoints: Map<number, string>;
  /** Every event, for working out what a rewind would undo. */
  events: SessionEvent[];
  /** Open the connect dialog, on an agent if one was chosen, and starting from the folder of the lane handing work over. */
  onConnect?: (lane: string, tool?: EngineTool | "", from?: string) => void;
  /** The workspace's saved agents, for bringing one in to take work. */
  agents?: AgentView[];
  /** Who is in the room right now, from the session's presence. */
  presence?: PresenceMember[];
  /** The recording's link, while the viewer link is on: offered under any finished run that changed something. */
  replayLink?: string;
  /** A recording or watch page: nobody is signed in, so nothing here asks the server about anyone's tools or workspace. */
  replaying?: boolean;
  /** A crew's room (all its mates at once), whose replies carry their mate's chat and a side thread among their actions. */
  room?: boolean;
}


/**
 * Whether a settings change is worth a line in the feed.
 *
 * Kept beside the renderer that writes those lines: the two have to agree, or
 * the feed shows a row the renderer draws nothing into.
 */
export function describesAChange(b: Extract<EventBody, { type: "session.updated" }>): boolean {
  const o = b.options;
  return Boolean(
    b.title ||
      o.agent !== undefined ||
      o.controlMode ||
      o.webSearch !== undefined ||
      o.thinking !== undefined ||
      o.mcp !== undefined ||
      o.policy,
  );
}

/**
 * Events the feed does not draw.
 *
 * The first six are folded into something else — a run block, a tool result, a
 * question card. The rest have no line in the feed at all and belong to a
 * panel instead: commands and edits to the Terminal and Files, lanes to the
 * Lanes card, a saved memory to its own list. They were not listed here, so
 * each one still produced an empty row: no text, no icon, and a gap where the
 * eye expects something.
 */
/**
 * Set-up lines the open-source build keeps out of the chat (Arun, 2026-11-16: "get rid of this random stuff too"): a coding tool
 * connecting ("You connected your Claude Code on … · auto mode") and its effort changed ("You set Claude Code effort to High, from
 * the next message"). The thread card says where it runs and the box shows the effort. A connection that carries on an earlier
 * chat, or that put the effort back, still says so.
 */
export function setupLine(ev: SessionEvent): boolean {
  if (!isLocal()) return false;
  const b = ev.body;
  if (b.type === "lane.effort") return true;
  return b.type === "engine.attached" && !b.engine.resumedFrom && !b.effortReset;
}

// The Ship card (ShipCard.tsx), loaded once a session has a ship: it and the kit buttons it draws stay out of the first load.
export const ShipCard = lazy(() => import("../ShipCard.js"));

export const HIDDEN = new Set<string>([
  "workspace.state", // spec 32: the thread's workspace line and sheet say it, never the feed
  // A group of linked threads (spec 31 phase 3, groups.ts): its budget, pause, what the watcher saw, what it asked the person and
  // their answer, Friday's own checks. What it put to the person (group.escalated), an update (group.update) and the end check are drawn.
  "group.budget",
  "thread.unlinked",
  "thread.renamed",
  // A fork was made of this thread (app.ts fork route): only what lets their agents write to each other, never a line in the chat.
  "session.forked",
  "group.paused",
  "group.resumed",
  // What the watcher saw, but a crossover: that is a quiet line of its own, never a wake of the parent's agent (event-item.tsx).
  "group.watch",
  "group.answered",
  "group.checked",
  // A ship's every move: the Ship card at the chat's foot draws it (ShipCard.tsx).
  "ship",
  // A run's verdict (verdict.ts): said by its evidence card under the reply it is about, never a row of its own.
  "proof.verdict",
  // A person counting a check's tests as its proof: the Check panel and its audit log say it, not the chat.
  "proof.accepted",
  // A compaction undone: its Compacted line says so itself ("Undone"), so the undo is no row of its own (2026-11-28, the feed test).
  "context.restored",
  // Friday ending a crew mate's turn that went on with nothing to show: the run's error end that follows says why (app.ts watchQuiet).
  "run.stuck",
  // What an agent saved to the project's memory ("Remembered: … · Undo"): kept in Memory, not a row in the chat each time (Arun,
  // 2026-11-20: "get rid of this").
  "brain.remembered",
  // The terminal view switched on and off: how an agent is looked at, not something that happened (Arun, 2026-10-30).
  "lane.terminal",
  // A model picked mid-run: the model chip says "next step" until it takes over (the model menu, 2026-12-06).
  "lane.model",
  // A helper's end fills in its card (helper-card.tsx), drawn from its start.
  "helper.done",
  // A second opinion on a turn is drawn under that turn (Asides), question and answer together.
  "aside.asked",
  "aside.answered",
  // A coding tool's subagents are listed in the Tasks panel; the step that started one is already in its run.
  "agent.task",
  // Files an agent holds while it changes them (claim_files): said in the agents' talk and list_agents, not as a row each.
  "files.held",
  "files.released",
  // A wake set or gone off (wake_me_when): the wake's own message to the agent says it, as Friday's line.
  "wake.set",
  "wake.fired",
  "wake.cancelled",
  // Counts, for the Usage panel and page: what a turn used, and what a hand-off carried.
  "agent.usage",
  "context.carried",
  // Said on the run it came before, under its reply (RunMeta): a row of its own would cut the run's block in two.
  "context.compacted",
  // What the router would have picked in a session not on Auto: for checking its rules, not for the room.
  "model.routed",
  "run.started",
  "run.checkpoint",
  "instructions.delivered",
  "tool.result",
  "agent.question",
  "doc.updated",
  "run.interrupt",
  "instruction.withdrawn",
  // A held message's card says itself whether it was let through.
  "peer.settled",
  // An answer to an ask_session is said on the question's own card (PeerCard), and the asker stopping waiting changes only that.
  "peer.answer",
  "peer.unwaited",
  // An agent's answer to another's question is drawn under the question; the asker stopping waiting is in that card's note.
  "mesh.replied",
  "mesh.unwaited",
  // Who has read an update is said on the update's card.
  "mesh.read",
  // A board task moving is shown on the board's card, live.
  "board.claimed",
  "board.finished",
  "board.review",
  "board.reviewed",
  // A task's proof is shown on its card, the results shelf and the brief (ProofCard.tsx).
  "proof.posted",
  "proof.shot",
  "suggestion.dismissed",
  "decision.dismissed",
  "lane.removed",
  "lane.renamed",
  "lane.cleared",
  "folder.switched",
  "folder.dirs",
  "folder.ran",
  "folder.edited",
  "folder.uploaded",
  "plan.approved",
  "memory.saved",
  // Drawn nowhere in the feed (2026-10-27 audit): a row of nothing all the same, and each one cut the run it fell in into two
  // blocks, folding the answer above it away (a thumb on an answer split its run). A reaction is drawn on its message; a pin,
  // a review thread and a handover on their own cards; a board task's moves on the board; a requeue and a crew on the lanes.
  "message.reacted",
  "pin.added",
  "pin.removed",
  "thread.sent",
  "thread.replied",
  "thread.edited",
  "thread.resolved",
  "thread.reopened",
  "handover.offered",
  "handover.cancelled",
  // A hand-off's moves, its taking back and a room's work brought in are said on its own line (crew-carry.tsx), kept up in place.
  "crew.handed.moved",
  "crew.handed.back",
  "crew.handed.room.brought",
  "crew.handed.room.back",
  // Said by the brought-in message itself.
  "crew.brought",
  "board.released",
  "board.cancelled",
  // A person's own steering of the board (TaskBoard.tsx): seen on its rows in the Tasks tab; an agent it touches is told in its chat.
  "board.added",
  "board.edited",
  "board.moved",
  "board.held",
  "board.done",
  // Said on the task's own row on the board (TeamBoard.tsx): why it waits for a copy of the board's project.
  "board.waiting",
  // A proposed team started: its board card turns into the ordinary one, which says so (TeamCard.tsx ProposedTeam).
  "board.started",
  "board.checking",
  "board.checked",
  // Said on its run's card instead (RunReview failedWords).
  "tests.base",
  // Said on its run's card ("Friday ran npm test after this run: passed").
  "repo.checked",
  // Said under its answer ("Unverified: it said the tests pass…"), claims.ts.
  "claim.checked",
  // Said where its card was ("Allowed on its own…"), PermissionCard.
  "goahead.trusted",
  // Said on the overnight line it undoes ("undo asked").
  "overnight.undo",
  // Said on the go-ahead's own card (Expired, Ask again).
  "goahead.expired",
  "goahead.reasked",
  "instructions.requeued",
  "crew.applied",
]);

/**
 * What a change set says, for telling whether a run changed anything since the last one: each diff's files array is the
 * logged event's own and never changes, so its text is made once rather than again for every run on every event.
 */
/**
 * Whether two logged files are the same patch: kept in the same change set (patches.ts), which holds whether either came whole
 * (a lane's latest) or by name only (an older one, its text on the server), or else the same text.
 */
export function samePatch(a: DiffFile, aSeq: number, b: DiffFile, bSeq: number): boolean {
  if ((a.later ?? originOf(a, aSeq)) === (b.later ?? originOf(b, bSeq))) return true;
  return !!a.patch && a.patch === b.patch;
}

/** Two change sets with the same files, each the same patch. */
export function sameSet(a: Ev<"agent.diff">, b: Ev<"agent.diff">): boolean {
  if (a.body.files.length !== b.body.files.length) return false;
  const was = new Map(a.body.files.map((f) => [f.path, f]));
  return b.body.files.every((f) => {
    const p = was.get(f.path);
    return !!p && samePatch(p, a.seq, f, b.seq);
  });
}

/**
 * `keep` carries the fold from one draw to the next: a new event is folded on to the blocks so far rather than the whole log
 * grouped again, so it changes only its own run's block (spec 13, Arun 2026-11-24: "Go all out and fix these problems"; at
 * 20,000 events grouping was a millisecond of every event). Folded again from the start when the log isn't the last one grown.
 */
export function group(events: SessionEvent[], streaming: boolean | ReadonlySet<string>, keep?: { fold?: GroupFold }, skip?: { key: unknown; skip: (e: SessionEvent) => boolean; /** A coding session: Friday's notes fold into their turn, and quiet turns go (Arun, 2026-12-16). */ notes?: boolean }): Item[] {
  const notes = !!skip?.notes;
  const live = typeof streaming === "boolean" ? (streaming ? new Set([MAIN_LANE]) : new Set<string>()) : streaming;
  // `skip`: what the feed leaves out of the log (notes nobody needs, a cleared chat), told apart by its `key`.
  const f = keep?.fold && keep.fold.skipKey === skip?.key && foldGoesOn(keep.fold, events) ? keep.fold : undefined;
  const items: Item[] = f?.items ?? [];
  /** Each lane's open run, and the one that just finished (for anything still arriving from it). */
  const runs = f?.runs ?? new Map<string, RunItem>();
  const lasts = f?.lasts ?? new Map<string, RunItem>();
  /** Each run's block by the seq of the end that closed it, for an end that later corrects that one (run.ended `replaces`). */
  const endedBy = f?.endedBy ?? new Map<number, RunItem>();
  /** A run's end shown on its own (its run had no block), by seq, for the same. */
  const endNotes = f?.endNotes ?? new Map<number, Extract<Item, { kind: "event" }>>();
  /** Notices taken out of the feed once it is built (their run's real end was no failure). */
  const gone = f?.gone ?? new Set<Item>();
  /** Taken as a lane's run started; belongs to the block its first step opens. */
  const checkpoints = f?.checkpoints ?? new Map<string, RunItem["checkpoint"]>();
  const startedAt = f?.startedAt ?? new Map<string, number>();
  /** Each lane's coding tool as the log goes ("" for Friday Code): the tool a run was written by. */
  const tools = f?.tools ?? new Map<string, string>();
  /** Every instruction by seq, so a run can say who asked for it and what they said. */
  const instructions = f?.instructions ?? new Map<number, { who: string; text: string } | undefined>();
  /** The instruction a lane's next run was started by. */
  const asks = f?.asks ?? new Map<string, { who: string; text: string } | undefined>();
  /** The last real ask in each lane, which an approval answer stands in for. */
  const lastAsk = f?.lastAsk ?? new Map<string, { who: string; text: string }>();
  /** A block the team closed mid-run (a message queued, a pause): the turn carries on in the next block, still about its ask. */
  const cutShort = f?.cutShort ?? new Map<string, RunItem>();
  /** The asks of a run that stopped for an answer, handed to the run the answer starts. */
  const carryAsked = f?.carryAsked ?? new Map<string, RunItem["asked"]>();
  /** Commands that stopped to ask, by approval id, so the answer can find them. */
  const askedById = f?.askedById ?? new Map<string, { id: string; command: string; answer: "yes" | "no" | "pending" }>();
  /** Each lane's last change set, attached to a run or not: one said again is left out. */
  const lastDiff = f?.lastDiff ?? new Map<string, Ev<"agent.diff">>();
  /** The last event the feed shows, so a diff can tell what it follows. */
  let prevType = f?.prevType ?? "";
  /** Where each lane's loose change set stands in the feed, while nothing of that lane's has come after it. */
  const looseAt = f?.looseAt ?? new Map<string, number>();
  /**
   * A lane's block the team closed while its turn was under way, until that agent's next turn is handed to it: what that turn
   * had written when it was stopped (an interrupted message, which the hub logs just after the stop) is its own, in its block.
   */
  const stoppedTurn = f?.stoppedTurn ?? new Map<string, RunItem>();
  /** A lane's Stop note, until its agent next says anything: a turn stopped before its first message is drawn above it. */
  const stopNote = f?.stopNote ?? new Map<string, Item>();
  /** Blocks drawn just above a note that came before them in the log (stopNote). */
  const above = f?.above ?? new Map<RunItem, Item>();
  // A queued message changed is one message: the one it replaced, or the one taken back to be changed, isn't drawn beside it as
  // "Taken back before the agent read it" (2026-10-28 QA; Arun: "TEST EVERYTHING… EVERY INTERACTION, EVERY VISUAL").
  const edited = f?.edited ?? new Set<number>();
  /** Friday's notes with no turn open, each a row until its lane's next turn opens and takes them in. */
  const pend = f?.pend ?? new Map<string, Item[]>();
  /** The instructions that weren't the person's (Friday's, another thread's), and the lanes whose next turn one of them started. */
  const nudges = f?.nudges ?? new Set<number>();
  const nudged = f?.nudged ?? new Set<string>();
  /**
   * A coding session's messages from the person sent while their agent's turn was under way, by seq, until it reads them: at the
   * chat's end, its newest message, never in the middle of the turn they wait on; read, where the agent read them (Arun,
   * 2026-12-16: "have the queued stuff in the chat instead ... be the more recent chat message").
   */
  const held = f?.held ?? new Map<number, { lane: string; item: Item; steered?: boolean }>();
  /**
   * A held message read (or dropped with a cancelled turn): here, closing its lane's block as a message sent there does, so what the
   * agent says next is under it. `close` false: after its turn's block, which ends as it would have (a turn that ended unspoken).
   */
  const place = (s: number, ts: number, at: number, close = true) => {
    const h = held.get(s);
    if (!h) return;
    held.delete(s);
    if (!close) return void items.push(h.item);
    const open = runs.get(h.lane);
    if (open) (open.closedTs = ts), (open.closedSeq = at), (open.closedBy = "instruction"), cutShort.set(h.lane, open), stoppedTurn.set(h.lane, open);
    runs.delete(h.lane);
    lasts.delete(h.lane);
    looseAt.delete(h.lane);
    pend.delete(h.lane);
    items.push(h.item);
  };
  const added =((x) => (skip ? x.filter((e) => !skip.skip(e)) : x))(f ? events.slice(f.log.length) : events);
  for (const ev of added) {
    const b = ev.body;
    if (b.type === "instruction" && b.replaces !== undefined) edited.add(b.replaces);
    else if (b.type === "instruction.withdrawn" && b.toEdit) edited.add(b.seq);
  }
  for (const ev of added) {
    const t = ev.body.type;
    if (t === "instruction" && edited.has(ev.seq)) continue;
    const lane = ev.lane ?? MAIN_LANE;
    if (held.size) {
      const b = ev.body;
      // Read: where it was read, before the turn it starts. Taken back: gone (its words are back in the box). A cancelled turn drops them.
      // Handed to the turn under way (a steer, steer-wait.ts): still waiting until the agent comes to it at its next step, which
      // its next words say; a turn that ends first has it read after its block.
      const steered = (l: string) => [...held].filter(([, h]) => h.lane === l && h.steered).map(([s]) => s);
      if (b.type === "instructions.delivered" && b.steer) for (const s of b.seqs) ((h) => h && (h.steered = true))(held.get(s));
      else if (b.type === "instructions.delivered") for (const s of b.seqs) place(s, ev.ts, ev.seq);
      else if (b.type === "instructions.requeued") for (const s of b.seqs) ((h) => h && delete h.steered)(held.get(s));
      else if (b.type === "agent.message") for (const s of steered(lane)) place(s, ev.ts, ev.seq);
      else if (b.type === "run.ended") for (const s of steered(lane)) place(s, ev.ts, ev.seq, false);
      else if (b.type === "run.started") place(b.causedBy, ev.ts, ev.seq);
      else if (b.type === "instruction.withdrawn" || b.type === "instruction.refused") held.delete(b.seq);
      else if (b.type === "run.cancel") for (const [s, h] of [...held]) h.lane === lane && place(s, ev.ts, ev.seq);
    }
    // Auto's own picks are lines in the feed; what it would have picked elsewhere (`shadow`) is not (see HIDDEN).
    // An own model's compaction, with its summary, is a line of its own (the mock's 1A); a coding tool's is said under its run (RunMeta).
    const shown = (t === "model.routed" ? !(ev.body as Extract<EventBody, { type: "model.routed" }>).shadow : t === "context.compacted" ? ((b) => !!b.summary || !!b.tool)(ev.body as Extract<EventBody, { type: "context.compacted" }>) : t === "proof.posted" ? ((b) => !!b.kind && b.kind !== "code")(ev.body as Extract<EventBody, { type: "proof.posted" }>) : t === "group.watch" ? (ev.body as Extract<EventBody, { type: "group.watch" }>).kind === "crossover" : !HIDDEN.has(t)) && !setupLine(ev);
    if (t !== "agent.diff" && shown) prevType = t;
    if (t === "engine.attached") tools.set(lane, (ev.body as Extract<EventBody, { type: "engine.attached" }>).engine?.tool ?? "");
    // Handed back to Friday Code: its replies are Friday's from here.
    else if (t === "engine.detached" && ((r) => r === "released" || r === "removed")((ev.body as Extract<EventBody, { type: "engine.detached" }>).reason)) tools.set(lane, "");
    if (t === "run.started") {
      const sha = (ev.body as Extract<EventBody, { type: "run.started" }>).checkpoint;
      if (sha) checkpoints.set(lane, { sha, lane });
      else checkpoints.delete(lane);
      cutShort.delete(lane);
      stoppedTurn.delete(lane);
      stopNote.delete(lane);
      startedAt.set(lane, ev.ts);
      asks.set(lane, instructions.get((ev.body as Extract<EventBody, { type: "run.started" }>).causedBy));
      if (nudges.has((ev.body as Extract<EventBody, { type: "run.started" }>).causedBy)) nudged.add(lane);
      else nudged.delete(lane);
    }
    // A step that failed keeps a turn Friday started in sight, even one that ended "done" with a word (quietTurn).
    if (t === "tool.result" && (ev.body as Extract<EventBody, { type: "tool.result" }>).isError) ((r) => r && (r.failedStep = true))(runs.get(lane) ?? lasts.get(lane));
    // Taken by the runner itself, just before its tool heard the turn: said after the start, ahead of anything the tool did.
    // The agent's next turn is handed to it: nothing after this is the stopped turn's.
    if (t === "instructions.delivered") stoppedTurn.delete(lane);
    if (t === "run.checkpoint") checkpoints.set(lane, { sha: (ev.body as Extract<EventBody, { type: "run.checkpoint" }>).checkpoint, lane });
    if (t === "instruction") {
      const b = ev.body as Extract<EventBody, { type: "instruction" }>;
      // A yes to a command is not what the run is for: the run that follows it is still about the ask before it, and
      // the commands that stopped to ask belong to it too, since that is the run that does what was asked about. Friday's
      // own "[session] Carry on" isn't either: what it carries on is the ask before it.
      // In a coding session Friday's notes are stand-ins too: a turn they start is still about the person's ask.
      const note = notes && fridayNote(ev);
      if (note || (notes && b.peer)) nudges.add(ev.seq);
      const standIn = !!b.approval || b.text.startsWith("[session]") || note;
      if (!standIn) lastAsk.set(lane, { who: ev.actor.name, text: b.text });
      // Only what this answer is about: carrying the whole list from the lane's last run listed every earlier turn's answers
      // again under each new one (Arun, 2026-10-28: "iron everything and ensure we are good… any logic errors and fixes"). An
      // answer given while its block is still open carries nothing: the run goes on in that block, with its asks.
      if (b.approval) {
        if (runs.get(lane)) carryAsked.delete(lane);
        else carryAsked.set(lane, (lasts.get(lane) ?? cutShort.get(lane))?.asked.filter((a) => a.id === b.approval!.id) ?? []);
      }
      instructions.set(ev.seq, standIn ? lastAsk.get(lane) : { who: ev.actor.name, text: b.text });
      // The driver's answer to a command that stopped to ask.
      const a = b.approval && askedById.get(b.approval.id);
      if (a) a.answer = b.approval!.approve ? "yes" : "no";
    }
    if (t === "memory.saved" && runs.get(lane) && (ev.body as Extract<EventBody, { type: "memory.saved" }>).text) runs.get(lane)!.decided.push((ev.body as Extract<EventBody, { type: "memory.saved" }>).text);
    if (!shown) continue;
    // Friday setting an agent out of usage to carry on by itself is said once, in that turn's own line (LimitNote), not again as
    // a row of its own (audit CODE-5 A, Arun 2026-11-04). Somebody setting it by hand is still a row.
    if (t === "resume.scheduled" && (ev.body as Extract<EventBody, { type: "resume.scheduled" }>).auto) continue;
    // A settings change with nothing to say is not a row. Switching model is
    // the case: it changes what the next step costs, not what the room is
    // looking at, and it left a line reading "You" with nothing after it.
    if (t === "session.updated" && !describesAChange(ev.body as Extract<EventBody, { type: "session.updated" }>)) continue;
    if (t === "agent.message") {
      let run = runs.get(lane);
      // What a stopped turn had written, logged just after the stop: in that turn's block, above the stop's note.
      const kept = !run && (ev.body as Extract<EventBody, { type: "agent.message" }>).interrupted ? stoppedTurn.get(lane) : undefined;
      if (kept) {
        kept.messages.push(ev as Ev<"agent.message">);
        stopNote.delete(lane);
        continue;
      }
      if (!run) {
        // No start of its own: the same turn carrying on after the team cut its block short (a message queued mid-run, a
        // permission answer, a pause and Resume). It keeps that run's ask and the folder from before it, so its card still says
        // why and can still undo; without a block to carry on from, the lane's last ask.
        const from = asks.has(lane) ? undefined : cutShort.get(lane);
        const ask = asks.has(lane) ? asks.get(lane) : from ? from.ask : lastAsk.get(lane);
        const checkpoint = checkpoints.get(lane) ?? (from?.checkpoint ? { ...from.checkpoint, at: from.checkpoint.at ?? from.key } : undefined);
        cutShort.delete(lane);
        run = { kind: "run", lane, key: ev.seq, messages: [], diffs: [], ended: null, streaming: false, startedTs: startedAt.get(lane), ...(tools.has(lane) ? { tool: tools.get(lane)! } : {}), decided: [], asked: [...(carryAsked.get(lane) ?? [])], ...(ask ? { ask } : {}), ...(checkpoint ? { checkpoint } : {}), ...(nudged.has(lane) ? { nudged: true as const } : {}) };
        // Friday's notes since the lane's last turn are this one's: they leave the feed for its block.
        const p = pend.get(lane);
        if (p) (run.notes = p.map((x) => (gone.add(x), (x as { ev: SessionEvent }).ev))), pend.delete(lane);
        nudged.delete(lane);
        checkpoints.delete(lane);
        startedAt.delete(lane);
        asks.delete(lane);
        carryAsked.delete(lane);
        items.push(run);
        runs.set(lane, run);
        lasts.delete(lane);
        looseAt.delete(lane);
        const note = (ev.body as Extract<EventBody, { type: "agent.message" }>).interrupted ? stopNote.get(lane) : undefined;
        if (note) {
          above.set(run, note);
          // The stopped turn's draft, and the stop closed it: shut here, so the next message to the agent doesn't close it again
          // as merely cut short, which took its "stopped" away (Arun, 2026-10-28: "iron everything and ensure we are good"). What
          // else that turn still logs (its last change set, more of its draft) is still its own.
          if (note.kind === "event") (run.closedBy = note.ev.body.type), (run.closedSeq = note.ev.seq), (run.closedTs = note.ev.ts);
          run.messages.push(ev as Ev<"agent.message">);
          stopNote.delete(lane);
          runs.delete(lane);
          lasts.set(lane, run);
          stoppedTurn.set(lane, run);
          continue;
        }
      }
      stopNote.delete(lane);
      run.messages.push(ev as Ev<"agent.message">);
      continue;
    }
    // A diff belongs to the run that made it; it doesn't interrupt the run
    // block. It can also arrive a moment after the run ended — the machine
    // reports changes on a short debounce — and that is still that run's
    // diff, not a loose card floating under it.
    // The folder's state after an undo is news for the Diff tab, not a
    // second card in the feed: the undo notice already says what happened.
    if (t === "agent.diff" && !runs.get(lane) && (prevType === "folder.restored" || prevType === "folder.committed" || prevType === "folder.applied")) continue;
    // The same change set said again is not news: a coding tool reports its folder each time it reconnects (a deploy, a drop),
    // and each report stood as one more "Changed 34 files" card in a row (Arun, 2026-10-24).
    if (t === "agent.diff") {
      const d = ev as Ev<"agent.diff">;
      const before = lastDiff.get(lane);
      lastDiff.set(lane, d);
      if (before && !runs.get(lane) && !lasts.get(lane) && sameSet(before, d)) continue;
    }
    if (t === "agent.diff" && (runs.get(lane) || lasts.get(lane))) {
      (runs.get(lane) ?? lasts.get(lane))!.diffs.push(ev as Ev<"agent.diff">);
      continue;
    }
    if (t === "run.ended") {
      // How the run really ended, learned after its end was written as a dropped connection: said in that run's block instead.
      const corrects = (ev as Ev<"run.ended">).body.replaces;
      const was = corrects ? endedBy.get(corrects) : undefined;
      if (was) {
        was.ended = ev as Ev<"run.ended">;
        endedBy.set(ev.seq, was);
        continue;
      }
      // One whose run had no block (nothing it said arrived): its notice says the real end, or goes when that was no failure.
      const note = corrects ? endNotes.get(corrects) : undefined;
      if (note) {
        if ((ev as Ev<"run.ended">).body.outcome === "error") (note.ev = ev), endNotes.set(ev.seq, note);
        else gone.add(note);
        continue;
      }
      const run = runs.get(lane);
      if (run) {
        run.ended = ev as Ev<"run.ended">;
        endedBy.set(ev.seq, run);
        lasts.set(lane, run);
        runs.delete(lane);
        continue;
      }
      if ((ev as Ev<"run.ended">).body.outcome !== "error") continue;
    }
    // A request for permission is the run's own last word, not something the team did: it is shown under the block and the
    // block stays open for the run's end. Closing it there dropped that end, and with it the run's review card, so a Manual
    // run that asked to run a command left no way to accept or undo what it had changed.
    if (t === "engine.approval" && runs.get(lane)) {
      const b = ev.body as Extract<EventBody, { type: "engine.approval" }>;
      if (b.scope === "commands") {
        for (const command of b.items) {
          const a = { id: b.id, command, answer: "pending" as const };
          runs.get(lane)!.asked.push(a);
          askedById.set(b.id, a);
        }
      }
      items.push({ kind: "event", ev });
      continue;
    }
    // A yes or no to what the run is waiting on, answered while it runs (Claude Code asks mid-turn): the run carries on, in
    // the same block. It is drawn as nothing, and the card it answers leaves the feed.
    if (t === "instruction" && (ev.body as Extract<EventBody, { type: "instruction" }>).approval && runs.get(lane)) continue;
    // A card the agent draws as it works, or its update, closes nothing: its turn goes on in the same block, steps and all, and the
    // card is drawn in that reply, under its words (Arun, 2026-11-17: "make sure everything is lined up properly"). One drawn with no
    // turn open is a row of its own.
    // A proof clip Friday recorded after the run (ProofClipCard.tsx): a row of its own, under the work it shows.
    if (t === "proof.clip" || t === "proof.status" || t === "proof.tests") {
      items.push({ kind: "event", ev });
      continue;
    }
    // "Ivy learned: …" (mate.learned) is said under the reply whose turn it came from, just ended: drawn in that block, as a card
    // is. Its undo is said on the line itself.
    if (t === "mate.learned") {
      if ((ev.body as Extract<EventBody, { type: "mate.learned" }>).undone) continue;
      const open = runs.get(lane) ?? lasts.get(lane);
      if (open) (open.drawn ??= []).push(ev);
      else items.push({ kind: "event", ev });
      continue;
    }
    // A suggestion (mate.suggestion) is drawn the same way; its answer is said on the card itself.
    if (t === "mate.suggestion.answered") continue;
    // A crew mate speaking first (mate.note): a message of its own, nothing in a turn's block; one written away is the brief's.
    if (t === "mate.note") {
      if (!(ev.body as Extract<EventBody, { type: "mate.note" }>).held) items.push({ kind: "event", ev });
      continue;
    }
    // An offer of work is a card of its own under its message, not under the reply before it.
    if (t === "mate.suggestion" && (ev.body as Extract<EventBody, { type: "mate.suggestion" }>).kind === "offer") {
      items.push({ kind: "event", ev });
      continue;
    }
    if (t === "mate.suggestion") {
      const open = runs.get(lane) ?? lasts.get(lane);
      if (open) (open.drawn ??= []).push(ev);
      else items.push({ kind: "event", ev });
      continue;
    }
    // A helper the driver called mid-turn (spec 31): its card in that turn's reply, as a drawn card is; one the person started is a row.
    if (t === "helper.started" || t === "ui.card") {
      const open = runs.get(lane);
      if (open) (open.drawn ??= []).push(ev);
      else items.push({ kind: "event", ev });
      continue;
    }
    // An agent brought in is a note beside the work, not something done to this lane: it closes nothing.
    if (t === "lane.added") {
      items.push({ kind: "event", ev });
      continue;
    }
    // "Remembered: ..." is the brain's note on what the agent just learned (always mid-run when it called save_lesson, and it
    // can land inside the next run when the lesson is read after a run ends): it closes nothing (Arun, 2026-11-20: project memory).
    if (t === "brain.remembered") {
      items.push({ kind: "event", ev });
      continue;
    }
    // In a coding session Friday's note to the agent, and its tool compacting mid-turn, close nothing: they are the turn's, folded
    // with its steps once it settles (Arun, 2026-12-16: "feels so cluttered and noisy with all of these notes"). One between turns
    // is a row until the next turn opens and takes it in.
    const open = runs.get(lane);
    if (notes && (t === "context.compacted" ? open : fridayNote(ev))) {
      if (open) (open.notes ??= []).push(ev);
      else {
        const item: Item = { kind: "event", ev };
        items.push(item);
        pend.set(lane, [...(pend.get(lane) ?? []), item]);
      }
      continue;
    }
    // The person's message to an agent at work waits its turn (held, above): the turn goes on in its block, the message at the end.
    if (notes && open && t === "instruction" && ev.actor.kind === "human" && ((b) => !b.interrupt && !b.approval && !b.peer && !b.mesh && !b.handoff && !b.card && !b.text.startsWith("[session]"))(ev.body as Extract<EventBody, { type: "instruction" }>) && !fridayNote(ev)) {
      held.set(ev.seq, { lane, item: { kind: "event", ev } });
      continue;
    }
    // Something the team did in this lane closes its block. Another lane's work carries on around it.
    if (open) (open.closedTs = ev.ts), (open.closedSeq = ev.seq), (open.closedBy = t), cutShort.set(lane, open), stoppedTurn.set(lane, open);
    // A stop after something else closed the turn's block (the runaway guard's note, a message sent mid-run): that block was the
    // turn stopped, and says so, rather than reading as still at work (Arun, 2026-10-28: "iron everything and ensure we are good").
    const stopped = t === "run.pause" || t === "run.cancel";
    const was = !open && stopped ? stoppedTurn.get(lane) : undefined;
    if (was && !was.ended) (was.closedBy = t), (was.closedTs = ev.ts);
    runs.delete(lane);
    lasts.delete(lane);
    // A loose change set with nothing of its lane's since the one before: the folder as it stands now, in that card's place.
    // A coding tool reports its folder each time it comes back, and each runner measures it from where it stands, so two
    // reports could differ and never dedupe; a session that had been through a few deploys read as a column of "Changed 80
    // files" cards with nothing between them (Arun, 2026-10-25).
    // A change set outside any run is a tool reporting its folder (it came back, it was attached): not news in the chat, and a
    // column of "Changed 80 files" cards read as noise (Arun, 2026-11-13: "stop showing these random change XXXX files"). The
    // Changes panel has the folder as it stands.
    if (t === "agent.diff") continue;
    looseAt.delete(lane);
    pend.delete(lane);
    const item: Item = { kind: "event", ev };
    if (stopped) stopNote.set(lane, item);
    if (t === "run.ended") endNotes.set(ev.seq, item);
    items.push(item);
  }
  const fold: GroupFold = { log: events, skipKey: skip?.key, prevType, items, runs, lasts, endedBy, endNotes, gone, checkpoints, startedAt, tools, instructions, asks, lastAsk, cutShort, carryAsked, askedById, lastDiff, looseAt, stoppedTurn, stopNote, above, edited, pend, nudges, nudged, held };
  if (keep) keep.fold = fold;
  // From here, what is drawn: the blocks as folded are left as they are, for the next event to be folded on to (drawnCopy).
  const order = items.slice();
  /** What drawing sets on a block, beside what the fold made of it. */
  const post = new Map<Item, Partial<RunItem>>();
  const put = (it: RunItem, x: Partial<RunItem>) => ((q) => (q ? Object.assign(q, x) : post.set(it, { ...x })))(post.get(it));
  // A turn stopped before its first message said anything: what it had written goes above the stop's note, where it was cut.
  for (const [run, note] of above) {
    const from = order.indexOf(run);
    const to = order.indexOf(note);
    if (from <= to || to === -1) continue;
    order.splice(to, 0, ...order.splice(from, 1));
    if (note.kind === "event") put(run, { placeBefore: note.ev.seq });
  }
  let n = 0;
  for (const lane of live) {
    const run = runs.get(lane);
    if (run) put(run, { streaming: true });
    // When it started, so its live line can time it before it has said anything ("Thinking · 3s").
    else {
      // Cut short mid-turn and not heard from since: the turn under way, said as such (Arun, 2026-11-24, agents twenty minutes in
      // read "Getting started · usually ~1 min" after a wake or another agent's message reached them).
      const was = cutShort.get(lane);
      const startedTs = startedAt.get(lane) ?? was?.startedTs;
      order.push({ kind: "run", lane, key: -1 - n++, messages: [], diffs: [], ended: null, streaming: true, ...(startedTs !== undefined ? { startedTs } : {}), decided: [], asked: [], ...(was ? { carryOn: true as const } : {}) });
    }
  }
  // What waits for an agent, last: under the turn it waits on.
  for (const h of held.values()) order.push(h.item);
  // A run whose change set is the same as the last one shown on its lane changed nothing itself: credited to the run that did.
  const shownSet = new Map<string, { by: RunItem; ev: Ev<"agent.diff"> }>();
  for (const it of order) {
    if (it.kind !== "run" || !it.diffs.length) continue;
    const last = it.diffs.at(-1)!;
    const before = shownSet.get(it.lane);
    const c = setAgainst(before?.ev, last);
    if (c.same) {
      // Never its own ask: it didn't make these changes.
      put(it, { unchanged: true, ask: before!.by.ask });
    } else {
      if (c.earlier.length) put(it, { earlier: c.earlier });
      shownSet.set(it.lane, { by: it, ev: last });
    }
  }
  const out = (gone.size ? order.filter((it) => !gone.has(it)) : order).map((it) => drawnCopy(it, post.get(it)));
  return notes ? out.filter((it) => !(it.kind === "run" && quietTurn(it))) : out;
}

/** Each change set against the one shown before it on its lane, worked out once: asked of every run on every event (spec 13). */
export const setsAgainst = new WeakMap<Ev<"agent.diff">, { to: Ev<"agent.diff"> | undefined; same: boolean; earlier: string[] }>();

export function setAgainst(before: Ev<"agent.diff"> | undefined, last: Ev<"agent.diff">): { same: boolean; earlier: string[] } {
  const was = setsAgainst.get(last);
  if (was && was.to === before) return was;
  const same = !!before && sameSet(before, last);
  // Some of it changed: what is untouched since the last card isn't this run's (a patch to compare, or it can't be told).
  const had = new Map(before?.body.files.map((f) => [f.path, f]));
  const earlier = same
    ? []
    : last.body.files
        .filter((f) => {
          const p = had.get(f.path);
          return !!p && !!(f.patch || f.later || f.at) && samePatch(p, before!.seq, f, last.seq);
        })
        .map((f) => f.path);
  const out = { to: before, same, earlier };
  setsAgainst.set(last, out);
  return out;
}

/** group's fold so far: the blocks and what it keeps to go on with (see group). */
export interface GroupFold {
  /** The events folded, to tell this log grown from another one, and what was left out of them. */
  log: SessionEvent[];
  skipKey: unknown;
  prevType: string;
  items: Item[];
  runs: Map<string, RunItem>;
  lasts: Map<string, RunItem>;
  endedBy: Map<number, RunItem>;
  endNotes: Map<number, Extract<Item, { kind: "event" }>>;
  gone: Set<Item>;
  checkpoints: Map<string, RunItem["checkpoint"]>;
  startedAt: Map<string, number>;
  tools: Map<string, string>;
  instructions: Map<number, { who: string; text: string } | undefined>;
  asks: Map<string, { who: string; text: string } | undefined>;
  lastAsk: Map<string, { who: string; text: string }>;
  cutShort: Map<string, RunItem>;
  carryAsked: Map<string, RunItem["asked"]>;
  askedById: Map<string, RunItem["asked"][number]>;
  lastDiff: Map<string, Ev<"agent.diff">>;
  looseAt: Map<string, number>;
  stoppedTurn: Map<string, RunItem>;
  stopNote: Map<string, Item>;
  above: Map<RunItem, Item>;
  edited: Set<number>;
  pend: Map<string, Item[]>;
  nudges: Set<number>;
  nudged: Set<string>;
  held: Map<number, { lane: string; item: Item; steered?: boolean }>;
}

/** On a block as folded: its copy as last drawn, and what it was drawn from (a property, not a map: asked of every block per event). */
export const DRAWN = Symbol("drawn");

export type Drawn = { [DRAWN]?: { sig: unknown[]; copy: Item } };

/**
 * Whether the fold goes on over `events`: the same events it folded, in place, with more after them, none of them a change to a
 * message already folded (an edit: the message it replaces is left out, from wherever it was).
 */
export function foldGoesOn(f: GroupFold, events: SessionEvent[]): boolean {
  if (events.length < f.log.length) return false;
  for (let i = 0; i < f.log.length; i++) if (events[i] !== f.log[i]) return false;
  for (let i = f.log.length; i < events.length; i++) {
    const b = events[i]!.body;
    if ((b.type === "instruction" && b.replaces !== undefined) || (b.type === "instruction.withdrawn" && b.toEdit)) return false;
  }
  return true;
}

/**
 * A block as it is drawn: a copy, so the fold can go on changing its own, with what drawing sets on it. The same copy as last
 * time while nothing in it has changed, so a run no event touched is the same item, and only the run an event changed is new.
 */
export function drawnCopy(it: Item, p: Partial<RunItem> | undefined): Item {
  const was = (it as Drawn)[DRAWN];
  // Read without making anything: this is asked of every block in the feed on every event.
  if (was) {
    const s = was.sig;
    if (it.kind === "event" ? s[0] === it.ev : sigOf(it, p, s)) return was.copy;
  }
  const sig = it.kind === "event" ? [it.ev] : (sigOf(it, p) as unknown[]);
  let copy: Item;
  if (it.kind === "event") copy = { kind: "event", ev: it.ev };
  else {
    copy = { ...it, messages: [...it.messages], diffs: [...it.diffs], decided: [...it.decided], asked: it.asked.map((a) => ({ ...a })), ...(it.drawn ? { drawn: [...it.drawn] } : {}), ...p };
    if (p && "ask" in p && !p.ask) delete copy.ask;
  }
  // Not enumerable: a copy made by spreading the block mustn't carry it.
  Object.defineProperty(it, DRAWN, { value: { sig, copy }, writable: true, configurable: true });
  return copy;
}

/** What a block's copy was drawn from (drawnCopy): with `was`, whether it is still that; without, the list of it. */
export function sigOf(it: RunItem, p: Partial<RunItem> | undefined, was?: unknown[]): unknown[] | boolean {
  const ask = p && "ask" in p ? p.ask : it.ask;
  // The same list while its change sets are the same ones (setAgainst keeps it): told apart by itself, not by its text.
  const earlier = p?.earlier;
  if (!was) return [it.messages.length, it.diffs.length, it.ended, it.closedTs, it.closedSeq, it.closedBy, it.decided.length, it.drawn?.length, p?.streaming, p?.placeBefore, p?.unchanged, ask, earlier, it.notes?.length, ...it.asked.map((a) => a.answer)];
  return (
    was.length === 14 + it.asked.length && was[13] === it.notes?.length &&
    was[0] === it.messages.length && was[1] === it.diffs.length && was[2] === it.ended && was[3] === it.closedTs && was[4] === it.closedSeq && was[5] === it.closedBy &&
    was[6] === it.decided.length && was[7] === it.drawn?.length && was[8] === p?.streaming && was[9] === p?.placeBefore && was[10] === p?.unchanged && was[11] === ask && was[12] === earlier &&
    it.asked.every((a, k) => was[14 + k] === a.answer)
  );
}

/** No Jump menu under the box, in any edition (2026-11-04: "get rid of this for my local and open source builds", then the hosted service to follow the local build). Its keys (g d, g q…) stay. */
export const JUMP_MENU = false;

/** How many of the feed's newest items are drawn; the rest wait behind "Show earlier" (see `start` in Activity). */
export const FEED_WINDOW = 100;

/** How many a session's first draw takes, the rest of the window following at once (see `warm` in Activity). */
export const FIRST_WINDOW = 4;

/** Scroll the feed to the item that holds this point in the log, and let it flash once. */
export function jumpTo(seq: number, again = true): void {
  let best: { el: HTMLElement; seq: number } | null = null;
  let first = Infinity;
  for (const el of document.querySelectorAll<HTMLElement>("[data-seq]")) {
    const n = Number(el.dataset.seq);
    first = Math.min(first, n);
    if (n <= seq && (!best || n > best.seq)) best = { el, seq: n };
  }
  // Older than the feed shows (FEED_WINDOW): the feed opens back to it, then the jump is made once it is drawn.
  if (again && seq < first && document.querySelector(".feed-earlier")) {
    dispatchEvent(new CustomEvent("friday:feed-from", { detail: seq }));
    requestAnimationFrame(() => requestAnimationFrame(() => jumpTo(seq, false)));
    return;
  }
  if (!best) return;
  best.el.scrollIntoView({ block: "center", behavior: "smooth" });
  best.el.classList.add("jump-flash");
  setTimeout(() => best!.el.classList.remove("jump-flash"), 1400);
}
