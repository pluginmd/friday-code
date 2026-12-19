import { agentsOf } from "../../orchestration.js";
import { linksInstead } from "../group-data.js";
import { switchInPlace } from "../switch-in-place.js";
import { Avatar, Icon, type IconName } from "../icons.js";
import { CheckBadge, SuiteChecking, checkStateOf, fixItText } from "../check-badge.js";
import { ClockIcon, InfoIcon, RotateCwIcon, UnplugIcon, XIcon } from "lucide-react";
import { type DiffFile, ENGINE_MODEL_INFO, ENGINE_NAMES, type EngineTool, type EventBody, MAIN_LANE, type Member, type SessionEvent } from "../../types.js";
import { StatusMark } from "../status-mark.js";
import { type DiffMode } from "../DiffView.js";
import { EngineMark } from "../AgentSwitch.js";
import { type FileChange, HandoffBar, HandoffComposer, type HandoffMore, type HandoffTarget, RunMeta, type Step, Working, stepFor } from "../Response.js";
import { FridayFace, type Signals, agentLook, reasonFor, suggestTarget, tintOfColor, tintOfEngine, wakesOnItsOwn } from "../handoff-ui.js";
import { IdeChatContext, ideHint } from "../ide/mode.js";
import { type JumpPlace } from "../../session-line.js";
import { KeepGoingAction, openKeepGoing } from "../crew-at.js";
import { LIVE_WORDS } from "../../step-words.js";
import { type LineComment } from "../review.js";
import { MadeFiles, madeFilesOf, namedPaths, useNamedFiles, withNamed } from "../made-files.js";
import { MenuButton, type MenuItem, useConfirm } from "../ui.js";
import { MessageResponse } from "@/components/ai-elements/message";
import { OpenFence, openFenceOf, streamSplitter } from "../AnswerParts.js";
import { PictureStrip } from "../ChatPictures.js";
import { PinnedLine, useDocked } from "../decision-dock-store.js";
import { type ReactNode, Suspense, cloneElement, lazy, memo, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ReviewCard, type TestRun, failedWords, prefillComposer, secondReviewOf, testsIn } from "../RunReview.js";
import { RoomReplyActions, isTeamSid, mateOn, refreshTeam, teamNow, teamReply, teammateMark, useLiveHere } from "../Teammates.js";
import { RunFacts } from "../run-facts.js";
import { FoundSteps, RunLine, doingKind, keepOpen, plainStep } from "../run-line.js";
import { SIGN_IN_MARK, isBrowserTool } from "../../browser-mark.js";
import { SUBAGENT_CALL, type SubagentRow, Subagents, subagentRowOf, subagentState } from "../Subagents.js";
import { type SessionState, can, canDriveLane, driverOf, openedPr, pendingFor, questionsTo, runOf } from "../../session/projection.js";
import { StateRing, useNow } from "../presence.js";
import { StreamingResponse } from "@/components/agents/streaming-response";
import { Tip } from "@/components/dass/page-bits";
import { WakeMark } from "../wake-mark.js";
import { WorkLine } from "../work-line.js";
import { agentNameFor } from "../agent-name.js";
import { agentState, lowerWord, plainError, steersLane } from "../../agent-state.js";
import { api } from "../api.js";
import { argsOf } from "../args.js";
import { artifactsOfReply } from "../../artifact-presence.js";
import { askProse } from "../ask-choices.js";
import { carried } from "../carried.js";
import { checkNeed } from "../../check-need.js";
import { clockUntil, cutShort, limitHit, planLimitHit, signedOut } from "../../limit-reset.js";
import { cn } from "@/lib/utils";
import { collisionsFor } from "../../collisions.js";
import { commandFailed, receiptOf } from "../../receipt.js";
import { keyOf as commandKey } from "../../test-proof.js";
import { doingNow } from "../../activity-line.js";
import { doneVerdict, explainRun } from "../../explain.js";
import { editPreview, failingTests, foldLine } from "../../step-extras.js";
import { eventsAfter, ofType, ofTypes } from "../log-memo.js";
import { glanceOf } from "../gauge.js";
import { hasUiChange } from "../../preview-check.js";
import { hostApi, installedOn } from "../local.js";
import { isLocal } from "../edition.js";
import { limitLine } from "../../limit-words.js";
import { loadRecents } from "../storage.js";
import { nextFreeAccount } from "../Accounts.js";
import { openBring } from "../crew-carry-open.js";
import { openInPreview } from "../previewBus.js";
import { openOutside } from "../openOutside.js";
import { openSettings } from "../openSettings.js";
import { openedAt } from "../agentFocus.js";
import { ownPlan } from "../../own-plan.js";
import { plainLine } from "../team-room.js";
import { quickConnect, useStarting } from "../quickConnect.js";
import { rankTools, taskTier } from "../../routing.js";
import { recordProofClip, testWork, useClipMode, useProofClips } from "../proof-clips.js";
import { runMood } from "../Mascot.js";
import { saysNoUpdate } from "../../teammate-checkins.js";
import { shortTokens } from "../../tool-usage.js";
import { showDiffSoon } from "../focusDiff.js";
import { sourcesOf } from "../../sources-line.js";
import { splitTools } from "../engines.js";
import { startOf, whyRun } from "../../run-why.js";
import { stepKind } from "../../run-strip.js";
import { stepsOfReply } from "../../teammate-goals.js";
import { subModelWords } from "../../sub-model.js";
import { subTasksIn } from "../Tasks.js";
import { summarySections } from "../../agent/compact.js";
import { tokensUsed } from "../../run-budget.js";
import { useLaneStream, useLaneThought } from "../useSession.js";
import { useLearned } from "../RouteWhy.js";
import { useToolLimits } from "../toolLimits.js";
import { verdictIndex, verdictWords } from "../../verdict-read.js";
import { visitOn } from "../crew-add-local.js";
import { webSourcesIn, webUrl } from "../../web-sources.js";
import { workflowsOfReply } from "../workflow-reply.js";
import { AdeTurn, AppAskCards, ArtifactCards, EvidenceCard, FinishBar, GenCard, GoalSteps, LIVE, McpAppCards, SignInCard, TriesLine, TurnFall, WorkflowCards } from "./shared.js";
import { Ctx, Ev, LearnedLine, RunItem, SourceChips, SuggestionCard, Typing } from "./fold.js";
import { CHECK, didChange, hostOf, rangeText, reasoningText, turnFilesOf, waitsOnPerson } from "./messages.js";
import { StepRaise } from "./diff-card.js";
import { compactedBefore } from "./flow.js";
import { Notice, Stamp, SystemAsk, askLabel, reconnectLane } from "./notices.js";
import { AskCard, ChatQuestion } from "./plan-queue.js";
import { moveLaneAccount, useLaneAccounts } from "./lane-pills.js";
import { clock, clockOnDay } from "./feed.js";
// A helper's card draws its answer as Markdown: loaded when one is shown.
const HelperCard = lazy(() => import("../helper-card.js").then((m) => ({ default: m.HelperCard })));
// A pull request a reply opened: loaded when one is.
const PrOpenedCard = lazy(() => import("../PrOpenedCard.js").then((m) => ({ default: m.PrOpenedCard })));

/**
 * What one lane's agent is writing right now. The only part of the feed that redraws for each word: it listens to its own
 * lane's stream, so neither the run block around it, nor any other row or lane, redraws while the words arrive.
 */
export function LiveStream({ sid, lane }: { sid: string; lane: string; /** When the turn started, for the thinking line to time; absent when the line under the reply already times it. */ since?: number }) {
  // Every frame a word arrives in: drawn ten times a second, the words came out in bursts of three or four, a tenth of a second late
  // (Arun, 2026-12-06: "we need to improve the streaming of the responses in the coding session chat it needs to be more smoother
  // and faster"). Only the answer's last piece is read again (LiveAnswer); its finished pieces and code lines are drawn once.
  const s = useLaneStream(sid, lane);
  // Its thinking doesn't stream as a second "Thinking" line under the working one (Arun, 2026-11-28: "sometimes there is another
  // like thinking streaming thing apart from the main thinking/working thing"): the working line says it, the answer streams here.
  if (!s?.text) return null;
  return <LiveAnswer text={s.text} />;
}

/**
 * When each lane's last instruction was sent from this page, by session: its reply is timed from the press, so the clock in the
 * reply drawn as it is sent (PendingRun) and the one in the reply the server's start draws carry on as one.
 */
export const sentAt = new Map<string, number>();

/** When a working turn's clock starts: the press that sent it, when that is what started it, else the run's own start. */
export function liveSince(sid: string, lane: string, started: number | undefined): number | undefined {
  const sent = sentAt.get(`${sid}|${lane}`);
  if (sent === undefined) return started;
  if (started === undefined) return Date.now() - sent < 120_000 ? sent : undefined;
  return sent <= started + 1500 && started - sent < 120_000 ? sent : started;
}

/** Finished pieces of a streaming answer: drawn once each, and not looked at again while the rest arrives. */
export const Finished = memo(function Finished({ done }: { done: string[] }) {
  return done.map((piece, i) => (
    // The gap Streamdown puts between its blocks, between one piece and the next.
    <MessageResponse key={i} {...LIVE} className={i ? "mt-4" : undefined}>
      {piece}
    </MessageResponse>
  ));
});

/**
 * A streaming answer, drawn as its finished pieces and the part still being written: each frame reads only that last part.
 * The pieces are cut where Streamdown's own blocks end, so it draws as the whole text would, and the logged message that
 * replaces it draws the same.
 */
export function LiveAnswer({ text }: { text: string }) {
  const [split] = useState(streamSplitter);
  const { done, tail } = split(text);
  return (
    <StreamingResponse status="streaming" contentClassName="rsp-answer">
      <Finished done={done} />
      {tail && (
        // The fence it is still writing, so a page or drawing is drawn as it arrives (LiveBlock DraftFrame) rather than whole each word.
        <OpenFence.Provider value={openFenceOf(tail)}>
          <MessageResponse {...LIVE} className={done.length ? "mt-4" : undefined}>
            {tail}
          </MessageResponse>
        </OpenFence.Provider>
      )}
    </StreamingResponse>
  );
}

/** Friday's note to the agent, or its tool compacting, as one row among a settled turn's steps (run-line.tsx asides). */
function asideOf(e: SessionEvent): { key: number; name: string; what: string; text: string } {
  const b = e.body;
  if (b.type === "instruction") return { key: e.seq, name: "friday", what: askLabel(e as Ev<"instruction">), text: b.text };
  const what = `Compacted its context${b.type === "context.compacted" && b.before ? ` from ${kTokens(b.before)} tokens` : ""}`;
  return { key: e.seq, name: "context", what, text: what };
}

export const RunBlock = memo(function RunBlock({ item, ctx, active, latest, typing, drafting, folded = false, handed = false }: { item: RunItem; ctx: Ctx; active: boolean; latest: boolean; /** The step its agent is writing out now, in words (step-words.ts draftingWords): said in place of "Thinking about what to do next". */ drafting?: string; /** A crew mate has this lane's work now (handedOn): given, so the run's row redraws the moment it is handed or taken back. */ handed?: boolean; /** Null when the run isn't streaming. The words themselves are drawn by LiveStream, so this block doesn't redraw for each one. */ typing: Typing | null; /** An older finished run: one line until it is opened. */ folded?: boolean }) {
  const [unfolded, setUnfolded] = useState(false);
  // Pinned over the box (DecisionDock.tsx): what this reply asked shows as one thin line here.
  const pinned = useDocked(ctx.sid);
  /** The reason box under the answer, open after a thumb down. */
  /** Who this run's work is being handed to, once one of the agents in the bar is picked. */
  const [handTo, setHandTo] = useState<string | null>(null);
  /** Retry was pressed on a turn that stopped with no reply (audit CODE-19 B). */
  /** Somebody being brought in to take the work: it is offered the work the moment its lane appears. */
  const [adding, setAdding] = useState<{ agentId: string } | { tool: EngineTool } | null>(null);
  // A coding agent being brought in with nothing to fill in, until its lane shows up.
  const [bringing, setBringing] = useState<EngineTool | null>(null);
  /** What the bring-in is doing, when it is something slow enough to say (a clone). */
  const [bringLine, setBringLine] = useState<string | null>(null);
  // The coding tools' limits and what runs here have shown: who to suggest when this tool is out of usage (see `onward`).
  // Not on a recording: the viewer has no computer and no workspace, and both asks were 401s (Testing PERFORMANCE.md finding 6).
  const toolLimits = useToolLimits(ctx.identity, ctx.replaying);
  const learned = useLearned(ctx.identity, ctx.replaying);
  const [ask, confirmUI] = useConfirm();
  const inColumn = useContext(IdeChatContext) !== null;
  // The run just ended in front of this person: its verdict, answer and review arrive in order rather than all at once.
  // Only on the transition, so history and reloads draw instantly.
  const wasActive = useRef(active);
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    const was = wasActive.current;
    wasActive.current = active;
    if (!was || active || !item.ended) return;
    setLanded(true);
    const t = setTimeout(() => setLanded(false), 2200);
    return () => clearTimeout(t);
  }, [active, item.ended]);
  const before = useRef<Set<string>>(new Set());
  // Coding agents on their way in from this page, whose lanes are there before their runners are.
  const startingNow = useStarting(ctx.sid);
  // Once the agent that was being brought in has a lane, the work is offered to it: a coding agent's from the moment its lane
  // is made, since what it is given waits there for its runner.
  useEffect(() => {
    if (!adding) return;
    const fresh = ctx.state.lanes.find(
      (l) => !before.current.has(l.id) && ("agentId" in adding ? l.agent?.id === adding.agentId : ctx.state.engines[l.id]?.tool === adding.tool || startingNow.some((s) => s.tool === adding.tool && s.lane === l.id)),
    );
    if (fresh) {
      setHandTo(fresh.id);
      setAdding(null);
      setBringing(null);
    }
    // On every event: the state is changed in place, so an engine attaching after its lane changes nothing a dependency would see.
  }, [adding, ctx.events, startingNow]);
  const msgs = item.messages;
  // The block's own lane, not its first message's: a run that has said nothing yet (Codex thinking) has none, and fell back
  // to the main lane, so Codex's column said "Claude Code · Thinking" and offered Claude Code's review and hand-off.
  const lane = item.lane;
  const last = msgs.at(-1);
  const finalMsg = last && !last.body.toolCalls.length && last.body.text && !typing ? last : null;
  // Its "Sources: …" line (sources-line.ts), drawn as chips under its words rather than as a line of them.
  const said = sourcesOf(finalMsg?.body.text ?? "");
  // The tool's own "Not logged in · Please run /login" on a run that ended signed out: SignedOutNote says it once, plainly.
  const signInLine = item.ended?.body.outcome === "error" && signedOut(item.ended.body.error) && finalMsg && /not logged in|please run \/login/i.test(finalMsg.body.text) ? finalMsg : null;
  // The tool's own "5-hour limit reached · resets 5am" over the out-of-usage card (LimitNote), which says until when and which limit:
  // said once, by the card (the polish audit, 2026-11-27). Only the latest run's, where the card shows.
  const limitLine = latest && !signInLine && item.ended?.body.outcome === "error" && limitHit(item.ended.body.error) && finalMsg && finalMsg.body.text.length < 300 && /limit|usage|resets/i.test(finalMsg.body.text) ? finalMsg : null;
  // A server error or a killed tool's own "API Error: 500 {…}" as its last words: the error line under it says what it means, once,
  // with Retry now, rather than the raw text as the agent's reply (crew audit J-003).
  const apiLine = !signInLine && !limitLine && item.ended?.body.outcome === "error" && finalMsg && /^\s*API Error:?\s*\d{3}\b/i.test(finalMsg.body.text) ? finalMsg : null;
  const loginLine = signInLine ?? limitLine ?? apiLine;
  // Second opinion (Asides): another model asked about this turn, from the answer's strip; the form opens under the answer.
  const [opinion, setOpinion] = useState(false);
  // The turn's Cost Waterfall, under the reply, from its token count.
  const [fall, setFall] = useState(false);
  // A crew mate's steps fold under its one work line, closed until that line is pressed (Arun, 2026-11-18: "actually have the steps
  // closed by default"; before, 2026-11-17, they opened while it worked). They still fold away once it is done.
  const [stepsOpen, setStepsOpen] = useState(false);
  // Asked of one of Friday's own models: the hosted Friday's, so none in the open-source edition.
  let opinionBtn: React.ReactNode = null;
  // What the run left that has a home of its own.
  // The file chips are the same fact as the diff card, so they wait for the same moment.
  const changed: FileChange[] = item.ended ? (item.diffs.at(-1)?.body.files ?? []).map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions })) : [];
  // This turn's own files: the lane's diff as the run ended, less a file whose patch was already that before it began (turnFiles).
  const turnFiles = item.ended ? turnFilesOf(item.diffs.at(-1)?.body.files, ctx.events, lane, item.key) : [];
  // Commands still failing when the run stopped; one that failed and then passed is not one.
  const stillFailing = item.ended ? failingCommands(msgs, ctx.results) : [];
  const via = reviewVia(ctx.state, ctx.me, lane);
  const ran = item.ended ? testsIn(msgs.flatMap((m) => m.body.toolCalls), (id) => (ctx.results.has(id) ? commandFailed(ctx.results.get(id)!.body) : null)) : null;
  // Its failures against the commit its copy started from, once Friday has worked that out (baseline.ts, app.ts testsAfterRun).
  const based = ran?.status === "fail" && item.ended ? ofType(ctx.events, "tests.base", ctx.sid).findLast((e) => e.body.run === item.ended!.seq && (e.lane ?? MAIN_LANE) === lane) : undefined;
  const tests = ran && based?.body.type === "tests.base" ? { ...ran, base: { pre: based.body.pre, fresh: based.body.fresh, ...(based.body.whole !== undefined ? { whole: based.body.whole } : {}) } } : ran;

  // A teammate speaks as its face (Teammates.tsx), not its tool's mark.
  let mate: React.ReactNode = null;
  let look = null as { className: string; style: React.CSSProperties } | null;
  if (ctx.state.options.team) mate = teammateMark(lane, 18)?.mark ?? null;
  // In a team a reply reads as a group chat (Teammates.tsx): its mascot, moving while it works, its name in its colour, bubbles.
  if (ctx.state.options.team) [mate, look] = teamReply(lane, active, mate);
  // A crew mate's reply, in the open-source edition, is a chat message: what it says, the files it made as attachments, and its work
  // behind one icon, not the coding session's run line, verdict and review card (Arun, 2026-11-15: "make the agent responses in
  // crew and crew rooms feel like responses like short ... NOT FULL WORK FLOW THINGS ... THE CHAT NEEDS TO FEEL CLEAN AND SIMPLE").
  const chatty = isLocal() && !!mate;
  // Live here, it says so itself: the typing rows at the foot of the chat leave it out (Teammates.tsx CrewTyping).
  useLiveHere(ctx.sid, lane, chatty && active);
  // Why it is working (run-why.ts): said in its head unless it is the person reading who asked (Arun, 2026-11-15).
  const why = useMemo(() => {
    if (!chatty) return null;
    const start = startOf(ctx.events, lane, item.key);
    const w = start ? whyRun(ctx.events, start, ctx.me.id) : null;
    return w && w.label !== "You asked" ? w : null;
  }, [chatty, ctx.events.length, lane, item.key, ctx.me.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // The files its message names that it made this turn, however it wrote them (made-files.tsx useNamedFiles).
  const named = useNamedFiles(ctx.sid, ctx.invite, lane, chatty && item.ended ? namedPaths(msgs.map((m) => m.body.text)) : [], item.startedTs ?? msgs[0]?.ts, chatty && !!item.ended && !ctx.replaying);
  const [reviewOpen, setReviewOpen] = useState<boolean | null>(null);
  // About how long is left while it works (runForecast.ts): asked before the folded return, so the hooks run in the same order.
  // When its live clock starts: the press that sent it, when this page sent it.
  const since = active ? liveSince(ctx.sid, lane, item.startedTs ?? msgs[0]?.ts) : undefined;
  // An older run: the facts that decide whether to open it, on one line. Before the steps, the receipt and the hand-off are
  // worked out, since none of them are shown: a long session is mostly folded runs.
  // The proof clip's hooks, here above the folded run's early return: below it, a run folding as a newer one arrived drew fewer hooks
  // than before and took the whole app down (React #300, Arun's video harness session, 2026-11-22).
  const laneDiff = ctx.state.diffs?.[lane];
  // The tool that wrote this run, not the lane's tool now: a thread's tool switches in place (AgentSwitch).
  const madeBy = (item.tool !== undefined ? item.tool : ctx.state.engines[lane]?.tool) as EngineTool | "" | undefined;
  const clipMode = useClipMode(ctx.sid, ctx.invite);
  // Done means proven (verdict.ts): whether Friday checks finished runs by itself, the person's setting (on unless turned off).
  const verifies = useProofClips(ctx.identity)?.verify !== false;
  // "Checking…" waits 12 seconds for the verdict's first event (checkSoon below); drawn again once they are up, so it never stays
  // after them in a session where nothing else happens (no verdict came: the run had nothing to check).
  const [, wake] = useState(0);
  // Only a turn the server will check (check-need.ts, spec 22): a docs, comment or config turn never shows "Checking…" at all.
  const soonNeeded = useMemo(() => checkNeed({ files: turnFiles, claims: [], hasTests: true }).need !== "none", [turnFiles]);
  const soonUntil = latest && item.ended && soonNeeded ? item.ended.ts + 12_000 : 0;
  useEffect(() => {
    const left = soonUntil - Date.now();
    if (!soonUntil || left <= 0) return;
    const t = setTimeout(() => wake((n) => n + 1), left + 50);
    return () => clearTimeout(t);
  }, [soonUntil]);
  const [recording, setRecording] = useState(false);
  // What it is thinking about, in a line, for its working line: only a coding session's live reply listens (a sentence at a time).
  const thought = useLaneThought(ctx.sid, active && !chatty && !folded ? lane : "");
  // What the agent drew as it worked, in its reply under its words (and still there when the reply is folded).
  let drawn: ReactNode = null;
  drawn = item.drawn?.length ? <div className={cn("rsp-drawn", folded && !unfolded && "folded")}>{item.drawn.map((ev) => <Suspense key={ev.seq} fallback={null}>{ev.body.type === "mate.learned" ? <LearnedLine identity={ctx.identity} ev={ev} events={ctx.events} sid={ctx.sid} replaying={!!ctx.replaying} /> : ev.body.type === "mate.suggestion" ? <SuggestionCard identity={ctx.identity} ev={ev} events={ctx.events} sid={ctx.sid} replaying={!!ctx.replaying} /> : ev.body.type === "helper.started" ? <HelperCard ev={ev as Ev<"helper.started">} ctx={ctx} /> : <GenCard ev={ev} state={ctx.state} events={ctx.events} send={ctx.send} sid={ctx.sid} invite={ctx.invite} />}</Suspense>)}</div> : null;
  if (folded && !unfolded) {
    const line = foldLine({ changed: changed.length, tests: tests?.status ?? null, failed: stillFailing.length, ms: item.ended && item.startedTs ? item.ended.ts - item.startedTs : 0, answer: finalMsg?.body.text });
    return (
      <div className="rsp">
        {confirmUI}
        <button type="button" className="rsp-folded" title="Show this run" onClick={() => setUnfolded(true)}>
          <span className="rsp-avatar" aria-hidden>
            {mate ?? (madeBy ? <EngineMark tool={madeBy} size={15} /> : <FridayFace state={ctx.state} lane={lane} mood={runMood({ active, outcome: item.ended?.body.outcome, failing: stillFailing.length })} size={26} />)}
          </span>
          <span className="rsp-who">{agentNameFor(ctx.state, lane)}</span>
          <span className="rsp-folded-line">{line}</span>
          <Icon name="chevronRight" size={12} />
        </button>
        {drawn}
      </div>
    );
  }
  // The evidence under the run: the receipt, the diff explained in three sentences, and one word on "done".
  const lastFiles = item.ended ? item.diffs.at(-1)?.body.files : undefined;
  const receipt =
    lastFiles && didChange(lastFiles)
      ? receiptOf({ calls: msgs.flatMap((m) => m.body.toolCalls), failed: (id) => (ctx.results.has(id) ? commandFailed(ctx.results.get(id)!.body) : null), files: lastFiles, answer: finalMsg?.body.text })
      : null;
  const explained = receipt && lastFiles ? explainRun({ files: lastFiles, ...(item.ask ? { ask: item.ask } : {}), ...(item.earlier ? { earlier: item.earlier } : {}), decided: item.decided, flags: receipt.flags, tests: receipt.tests }) : [];
  // A run that changed nothing shows the change set still waiting from before, and says so first.
  const explain = item.unchanged && explained.length ? ["This run changed nothing; these are the changes still waiting from earlier.", ...explained] : explained;
  const verdict =
    item.ended &&
    !ctx.state.options.work && // A Work session has no tests to have run: "Done · unverified" said nothing (Arun, 2026-10-26).
    !active
      ? doneVerdict(changed.length, tests?.status ?? null)
      : null;
  // The pages the run looked at, with their titles where the search gave them: the reply's Sources (citations).
  const sources = new Map<string, string | undefined>();

  /**
   * The run in reading order.
   *
   * What the agent thought and said stays in the open, because that is what
   * people are reading. The tool calls are evidence, so they fold into one
   * timeline — a line per step, a verb and what it touched.
   */
  const steps: Step[] = [];
  /** What it wrote by name, done: a file it made outside its folder's diff (its own folder while it works in a project). */
  const wrote: { path: string; lines: number }[] = [];
  /** Every file this turn's own steps edited or wrote (a patch's files too): a crew mate's reply credits only these (made below). */
  const touched = new Set<string>();
  /** Pictures its steps gave back (a screenshot, an image it read), on the computer its tool runs on (runner/tool-pictures.ts). */
  const pictures: { path: string; name: string }[] = [];
  type Work = { kind: "work"; id: string; steps: Step[] };
  /** A stretch of thinking, as its own line in the reply: "Thought for 12s", which opens to what it thought. */
  type Think = { kind: "think"; key: string; thought: string; secs: number };
  type Say = { kind: "say"; key: string; note: string };
  /** Subagents it sent off, as one card where it sent them (Subagents.tsx), not as steps among its reads and commands. */
  type Subs = { kind: "subs"; key: string; rows: SubagentRow[] };
  const blocks: (Work | Think | Say | Subs)[] = [];
  // The tool's own record of each subagent this run started: where it stands, what kind it is, what it came back with.
  // Up to its end, or to what closed it: a block cut short without an end (a restart) claimed every later subagent as its own.
  const runEnd = item.ended?.seq ?? item.closedSeq ?? Infinity;
  // Only what this run was seen sending off: a report on something already over when it first appears is left over from the
  // tool's last session (SubTask.opened), not this run's.
  // A block still waiting for its first message ("Thinking") has a stand-in key below zero, which every subagent in the session
  // is past: it showed the session's one old subagent under every new prompt (Arun, 2026-10-24: "still appearing from before").
  // A subagent is sent off by a message, so before one there is none.
  // Background ones too: a subagent sent off to run in the background answers its call at once ("started"), and without its
  // own record to go by its row read that as done while it was still working (Arun, 2026-10-24: "make sure their status
  // updates real time based on the task status").
  const tasks = item.key < 0 ? [] : subTasksIn(ctx.events).filter((t) => t.opened && t.lane === lane && t.agentType !== "command" && t.seq >= item.key && t.seq <= runEnd);
  const claimed = new Set<string>();
  const rowFor = (id: string, args: Record<string, unknown>): SubagentRow => {
    const said = typeof args.description === "string" ? args.description : typeof args.prompt === "string" ? args.prompt.split("\n")[0]! : "";
    // Cursor's subagent has the call's id; Claude Code's has a task id of its own, so it is the one sent off with the same words.
    const t = tasks.find((x) => !claimed.has(x.key) && x.id === id) ?? tasks.find((x) => !claimed.has(x.key) && x.description === said);
    if (t) claimed.add(t.key);
    const result = ctx.results.get(id);
    let type = t?.agentType ?? (typeof args.subagent_type === "string" ? args.subagent_type : undefined);
    // Work says what a subagent was sent to do, not its tool's name for its kind ("Explore", "code-reviewer").
    if (ctx.state.options.work) type = undefined;
    return {
      key: t?.key ?? id,
      description: t?.description || said || "Subagent",
      ...(type && type !== "general-purpose" ? { agentType: type } : {}),
      // Sent to the background, its call's answer only says it started: working until its own record says otherwise.
      state: t ? subagentState(t) : result && args.run_in_background !== true ? (result.body.isError ? "blocked" : "done") : active ? "working" : "open",
      ...(t ? { start: t.start, ...(t.end ? { end: t.end } : {}) } : {}),
      ...(t?.summary ? { summary: t.summary } : {}),
      ...(t?.doing ? { doing: t.doing } : {}),
      ...(t?.steps ? { steps: t.steps } : {}),
      // The model it runs on: as its tool said, else as it was sent off ("haiku"), else the lead's own.
      ...(((m) => (m ? { model: m } : {}))(subModelWords(t?.model) || subModelWords(typeof args.model === "string" ? args.model : undefined) || subModelWords(ctx.state.engines[lane]?.model))),
    };
  };
  // The thinking and the tool calls are the working-out, not the answer, so each folds to a line: a stretch of thinking to
  // "Thought for 12s", the steps it led to to "Read README.md, ran a command", in the order they happened, the way Claude
  // shows them (Arun, 2026-11-04: "show the thinking process"). What the model actually says stays outside and plain, because
  // that is what people came to read. A "say" closes whatever work was open, so the next tool call starts a fresh fold rather
  // than joining one that already ended; a thought does too.
  let work: Work | null = null;
  /** What it thought since it last said something: what a step's "why" is asked against. */
  let thinking = "";
  msgs.forEach((m, i) => {
    const b = m.body;
    const thought = reasoningText(b.reasoning);
    const note = b.text && m !== finalMsg && m !== loginLine ? b.text : "";
    if (thought) {
      // Timed from what came before it: the run's start, the last message, or the last of its steps coming back, so a
      // command's own time isn't counted as thinking.
      const prev = i > 0 ? msgs[i - 1]! : null;
      const since = prev ? Math.max(prev.ts, ...prev.body.toolCalls.map((c) => ctx.results.get(c.id)?.ts ?? 0)) : item.startedTs;
      const secs = since ? Math.max(0, Math.round((m.ts - since) / 1000)) : 0;
      const open = blocks.at(-1);
      // Thinking logged in pieces with nothing between them is one stretch of it.
      if (open?.kind === "think") (open.thought = `${open.thought}\n\n${thought}`), (open.secs += secs);
      else blocks.push({ kind: "think", key: `${m.seq}-think`, thought, secs });
      thinking = thinking ? `${thinking}\n\n${thought}` : thought;
      work = null;
    }
    for (const call of b.toolCalls) {
      const args = argsOf(call);
      if (SUBAGENT_CALL.test(call.name)) {
        const prev = blocks.at(-1);
        const row = rowFor(call.id, args);
        if (prev?.kind === "subs") prev.rows.push(row);
        else blocks.push({ kind: "subs", key: `${call.id}-subs`, rows: [row] });
        work = null;
        continue;
      }
      const result = ctx.results.get(call.id);
      const verdict = result ? commandFailed(result.body) : undefined;
      const failed = !!result && (verdict === true || !!result.body.interrupted);
      if (call.name === "web_search" && result && !failed) for (const w of webSourcesIn(result.body.output)) if (!sources.get(w.url)) sources.set(w.url, w.title);
      // A page it opened and read is a source as well.
      const read = (call.name === "web_fetch" || call.name === "fetch_url") && result && !failed && typeof args.url === "string" ? webUrl(args.url) : null;
      if (read && !sources.has(read)) sources.set(read, undefined);
      const d = stepFor(call, args, ctx.questions.get(call.id)?.body.toName);
      const output = result?.body.output ?? "";
      const step: Step = {
        id: call.id,
        ...d,
        state: !result ? (active ? "running" : "waiting") : verdict === null ? "waiting" : failed ? "failed" : "done",
        detail: result ? (
          <>
            {(output || !result.body.pictures?.length) && <pre className="rsp-output">{output.length > 6000 ? `${output.slice(0, 6000)}\n…` : output || "(no output)"}</pre>}
            {result.body.pictures?.length ? <PictureStrip pictures={result.body.pictures.map((path) => ({ path, name: `${d.verb}${d.target ? ` ${d.target}` : ""}` }))} /> : null}
          </>
        ) : undefined,
        raise: <StepRaise ctx={ctx} lane={lane} call={call.id} step={`${d.verb}${d.target ? ` ${d.target}` : ""}`} via={via} />,
      };
      if (result && stepKind(d) === "test") step.fails = failingTests(output);
      for (const path of result?.body.pictures ?? []) pictures.push({ path, name: `${d.verb}${d.target ? ` ${d.target}` : ""}` });
      // Its card in the turn's tool group: the call, what it printed, and the time between asking and the answer.
      step.call = { name: call.name, args, output, startedAt: m.ts, ...(result ? { ms: Math.max(0, result.ts - m.ts) } : {}) };
      if (/^(edit|edit_file|write|write_file)$/.test(call.name)) step.preview = editPreview(args) ?? undefined;
      if (/^(read|read_file|edit|edit_file|write|write_file)$/.test(call.name)) step.file = (typeof args.file_path === "string" ? args.file_path : typeof args.path === "string" ? args.path : "") || undefined;
      if (/^(edit|edit_file|multiedit|write|write_file|create_file|str_replace|str_replace_based_edit_tool|notebookedit|apply_patch)$/i.test(call.name) && !failed) {
        const one = typeof args.file_path === "string" ? args.file_path : typeof args.path === "string" ? args.path : typeof args.notebook_path === "string" ? args.notebook_path : "";
        if (one) touched.add(one);
        // A patch names its files in its own lines ("*** Update File: src/a.ts", "+++ b/src/a.ts").
        const patch = typeof args.patch === "string" ? args.patch : typeof args.input === "string" ? args.input : "";
        for (const m of patch.matchAll(/^\*\*\* (?:Update|Add) File: (.+)$|^\+\+\+ b\/(.+)$/gm)) touched.add((m[1] ?? m[2] ?? "").trim());
      }
      if (/^(write|write_file|create_file)$/i.test(call.name) && result && !failed) {
        const at = typeof args.file_path === "string" ? args.file_path : typeof args.path === "string" ? args.path : "";
        if (at) wrote.push({ path: at, lines: typeof args.content === "string" ? args.content.split("\n").length : 0 });
      }
      step.onAsk = () => prefillComposer(`Explain why you ${d.verb.toLowerCase()}${d.target ? ` ${d.target}` : ""} in your last run, in two or three sentences. Don't change anything.`);
      steps.push(step);
      if (!work) {
        work = { kind: "work", id: `${m.seq}-work`, steps: [] };
        blocks.push(work);
      }
      work.steps.push(step);
      if (thinking) step.thought = thinking;
    }
    if (note) {
      work = null;
      thinking = "";
      blocks.push({ kind: "say", key: `${m.seq}-say`, note });
    }
  });

  // Subagents with no call in the feed (Codex's, which come only as their own records): a card of their own after the work.
  // Not a background one of Claude Code's whose call isn't in this block: that is the Tasks panel's, as before.
  const unclaimed = tasks.filter((t) => !claimed.has(t.key) && !t.background);
  if (unclaimed.length)
    blocks.push({
      kind: "subs",
      key: `${item.key}-subs-rest`,
      rows: unclaimed.map((t) => subagentRowOf(t)).map((r) => {
        if (ctx.state.options.work) return { ...r, agentType: undefined };
        return r;
      }),
    });

  const ended = item.ended?.body;
  const name = agentNameFor(ctx.state, lane);
  // Closed by something other than a pause (control handed over, a message queued, a permission card), the run went on in the
  // next block: calling this one "paused" said the agent had stopped while it was still working.
  // A turn that ended on a usage limit ran out of usage, said as the sidebar says it, not "stopped" (2026-10-27 audit).
  // Nor one that wasn't signed in: that is the computer's to fix, not the work stopping on an error (Arun, 2026-10-28: "iron
  // everything and ensure we are good"); both are amber, as out of usage is everywhere else, never red.
  // A turn that stopped to ask says whom it waits on in the selector's words (agent-state.ts), and nothing once it was answered:
  // "waiting on a person" stayed on a question long since answered.
  const waitWord = ((n) => (latest && n.held ? lowerWord(n.word) : ""))(agentState(ctx.state, lane, ctx.me.id));
  // The error's own line under it says who and what (ErrorLine): the head doesn't say it a second time. A turn with no end of its
  // own reads "stopped" only when somebody stopped it, as its tab says (agent-state.ts): never "stopped" here and "Ready" there.
  const status = active ? "" : ended?.outcome === "error" ? (planLimitHit(ended.error) ? "ran out of usage" : signedOut(ended.error) ? "not signed in" : "") : ended?.outcome === "waiting" ? waitWord : item.ended ? "" : last?.body.interrupted && item.closedBy !== "run.pause" && item.closedBy !== "run.cancel" && item.placeBefore === undefined ? "interrupted" : item.closedBy === "run.pause" || (!item.closedBy && latest && agentState(ctx.state, lane, ctx.me.id).phase === "stopped") ? "stopped" : "";
  // Anyone who could write to another agent can hand this one's work to it.
  // Not a main lane that only reads (a thread switched the old way): handed work there, it ran read-only.
  const others = agentsOf(ctx.state).filter((id) => id !== lane && reviewVia(ctx.state, ctx.me, id) === "instruct");
  const carried = [
    ...(finalMsg ? [truncate(finalMsg.body.text.split("\n").find((l) => l.trim()) ?? "", 200)] : []),
    ...(changed.length ? [`Changed ${changed.map((f) => f.path).join(", ")}`] : []),
    // Only checks: a test, a build, a linter. A look around that didn't work ("rg" missing on this shell) read as a failing
    // test to the agent taking over; every command and how it went is in its brief anyway (handoffBrief).
    ...stillFailing.filter((f) => CHECK.test(f.command)).map((f) => `Still failing: ${f.command}`),
  ].filter(Boolean);

  // Out of usage: when it can carry on here, and who else could take it meanwhile (limit-reset.ts). Only the latest run's: an
  // older one's limit has long since been dealt with.
  const hit = ended?.outcome === "error" ? limitHit(ended.error) : null;
  // Not signed in on its computer: one plain line and a way to sign in (SignedOutNote), not the tool's own words and then the runner's.
  const out = ended?.outcome === "error" && !hit && signedOut(ended.error);
  // On another tool already, carried on (a teammate on its backup): no choice of what to do about the limit is left to make.
  let onBackup = false;
  onBackup = !!ctx.state.options.team && !!mateOn(lane)?.switched;
  const limit = latest ? hit : null;
  // What the run left, and so who the work is for.
  const signals: Signals = { changed: changed.map((f) => f.path), tests: tests ? tests.status : null, failing: stillFailing.length, ...(limit ? { limited: true } : {}) };
  const pick = others.length ? suggestTarget(ctx.state, lane, others, signals) : null;
  // A coding agent whose runner is gone (a restart, a dropped connection) takes nothing until it is back.
  const offline = (id: string) => !!ctx.state.engines[id]?.tool && !ctx.state.engines[id]!.online;
  // Mine, and one that has run somewhere: started again on the folder it had, as it is picked, if that folder is on this
  // computer (see onPick below).
  const mayRestart = (id: string) => offline(id) && ctx.state.engines[id]!.hostId === ctx.me.id && !!ctx.state.engines[id]!.cwd;
  const targets: HandoffTarget[] = others
    .map((id) => {
      const run = runOf(ctx.state, id);
      const driver = driverOf(ctx.state, id);
      const working = run.status === "running";
      const auto = wakesOnItsOwn(ctx.state, id, lane);
      const look = agentLook(ctx.state, id);
      return {
        id,
        name: agentNameFor(ctx.state, id),
        mark: look.mark,
        tint: look.tint,
        // Not promised to come back: "mine" is the account, and mine from my other computer can't be started from this one.
        meta: offline(id) ? "offline" : auto ? "wakes on its own" : working ? "working" : driver ? driver.name.split(/\s+/)[0] : "free",
        busy: working,
        auto,
        ...(pick?.id === id ? { suggested: true, why: pick.why } : {}),
      } satisfies HandoffTarget;
    })
    // the suggested one first, the busy and the self-starting after, and the offline last
    .sort((x, y) => Number(!!y.suggested) - Number(!!x.suggested) || Number(offline(x.id)) - Number(offline(y.id)) || Number(!!x.auto) - Number(!!y.auto) || Number(!!x.busy) - Number(!!y.busy));
  // Bringing somebody in: a saved agent (the owner adds lanes), or a coding agent of your own that is not here yet.
  const taken = new Set(ctx.state.lanes.map((l) => l.agent?.id));
  // A saved agent joins as a Friday agent of its own, which Solo doesn't run: offered there, it was refused once pressed.
  const savedAgents = ctx.me.role === "owner" && !ctx.solo ? (ctx.agents ?? []).filter((a) => !taken.has(a.id) && ctx.state.options.agent?.id !== a.id).slice(0, 12) : [];
  // A teammate's agent that went offline doesn't stand in for mine; my own offline one is reconnected from its own row instead.
  const hereTools = new Set(Object.values(ctx.state.engines).filter((e) => e.online || e.hostId === ctx.me.id).map((e) => e.tool));
  // None offered while one is on its way: one comes at a time from here (onTool), and a row that did nothing when pressed
  // was worse than no row.
  // The ones on this computer: a tool that isn't installed has nothing to join with.
  const newTools = ctx.onConnect && ctx.me.role !== "viewer" && !bringing ? splitTools(installedOn(ctx.identity)).here.filter((t) => !hereTools.has(t) && !startingNow.some((s) => s.tool === t)) : [];
  // Out of usage, or nearly (Phase 4): which of those would take the work best, on which model, from how hard it reads, their
  // limits and how runs here have gone (routing.ts). A suggestion: pressing it is still the person's choice.
  const glance = glanceOf(toolLimits);
  const fullest = (t: EngineTool) => {
    const used = glance[t].rows.map((r) => r.used).filter((u): u is number => u !== null);
    return used.length ? Math.max(...used) : null;
  };
  // What tells one tool from the next in the hand-off menu: how much of its limits it has left (2026-10-27 design review: every
  // row said "Joins on this code and takes it from here").
  const roomOf = (t: EngineTool) => {
    const f = fullest(t);
    // Not known: nothing, rather than "Limits not reported" under every row alike (QA, 2026-10-28).
    return f === null ? "" : f >= 100 ? "Out of usage for now" : `${Math.round(100 - f)}% of its limits left`;
  };
  const laneTool = ctx.state.engines[lane]?.tool;
  const nearly = !!laneTool && latest && (fullest(laneTool) ?? 0) >= 90;
  const onward =
    (limit || nearly) && newTools.length
      ? (() => {
          const { tier, why } = taskTier(item.ask?.text ?? "");
          const top = rankTools(tier, newTools.map((t) => ({ tool: t, ready: true, fullest: fullest(t), windows: glance[t].rows.map((r) => ({ kind: r.label, label: r.label, usedPercent: r.used })) })), why, learned)[0];
          if (!top || top.out) return null;
          const model = top.model ? (ENGINE_MODEL_INFO[top.tool].find((m) => m.id === top.model)?.label ?? top.model) : null;
          const odds = top.success !== null ? `${Math.round(top.success * 100)}% likely` : "";
          const left = top.room !== null ? `${Math.round(top.room * 100)}% of its limits left` : "";
          const out = laneTool ? `${ENGINE_NAMES[laneTool]} is ${limit ? "out of usage" : "nearly out"}` : "Out of usage";
          return { tool: top.tool, model: top.model, why: [out, [model, odds].filter(Boolean).join(" · "), left].filter(Boolean).join(" · ") };
        })()
      : null;
  const more: HandoffMore | undefined =
    savedAgents.length || newTools.length
      ? {
          agents: savedAgents.map((a) => ({ id: a.id, name: a.name, icon: ((a.icon as IconName | undefined) ?? "agent"), blurb: a.description.slice(0, 80) || "A saved agent", tint: tintOfColor(a.color) })),
          tools: newTools.map((tool) => ({ tool, here: false, hint: roomOf(tool), out: (fullest(tool) ?? 0) >= 100, mark: <EngineMark tool={tool} size={14} />, tint: tintOfEngine(tool), ...(onward?.tool === tool ? { suggested: true, why: onward.why } : {}) })),
          onAgent: async (agentId) => {
            const def = savedAgents.find((a) => a.id === agentId);
            if (!def) return;
            before.current = new Set(ctx.state.lanes.map((l) => l.id));
            setAdding({ agentId });
            const r = await ctx.send({ type: "lane.add", name: def.name.slice(0, 40), agentId, control: { kind: "open" }, trigger: { kind: "manual" } });
            if (!r.ok) {
              ctx.notify(r.error ?? "Couldn't add that agent. Try again, or pick a different one.");
              setAdding(null);
            }
          },
          // Straight in, from what the session already knows; the setup opens only for what it has to ask.
          onTool: (tool) => {
            // One at a time from here; a press in another run's menu joins the same one (quickConnect).
            if (bringing) return;
            // A one-agent thread changes its agent's tool in place, and the turn's task goes on there (switch-in-place.ts).
            if (linksInstead(ctx.state)) {
              setBringing(tool);
              const from = laneTool ? ENGINE_NAMES[laneTool] : "The agent";
              const task = `Carry on with this task from where ${from} stopped${limit ? " (it ran out of usage)" : ""}. Don't start over.${item.ask?.text ? `\n\nThe task:\n${item.ask.text}` : ""}`;
              void switchInPlace({ identity: ctx.identity, state: ctx.state, invite: ctx.invite, lane, tool, send: ctx.send, task, ...(onward?.tool === tool && onward.model ? { model: onward.model } : {}) }).then((why) => {
                setBringing(null);
                if (why) ctx.notify(why);
              });
              return;
            }
            before.current = new Set(ctx.state.lanes.map((l) => l.id));
            setAdding({ tool });
            setBringing(tool);
            setBringLine(null);
            void quickConnect({ identity: ctx.identity, state: ctx.state, events: ctx.events, sid: ctx.sid, invite: ctx.invite, tool, from: lane, onProgress: setBringLine, send: ctx.send, swap: true, ...(onward?.tool === tool && onward.model ? { model: onward.model } : {}) }).then((r) => {
              if (r.ok) {
                if (r.note) ctx.notify(r.note);
                // Started: the lane is on its way and the effect below hands it the work. One that never shows isn't waited on for ever.
                setTimeout(() => setBringing((b) => (b === tool ? null : b)), 45_000);
                return;
              }
              setBringing(null);
              setAdding(null);
              // Told it failed though it joined after all: offer it the work, and set nothing up a second time. Only one that is
              // still there: a start that failed after attaching leaves its lane behind with nobody in it, and the reason matters more.
              const joined = ctx.state.lanes.find((l) => {
                const e = ctx.state.engines[l.id];
                return !before.current.has(l.id) && e?.online && e.tool === tool && e.hostId === ctx.me.id;
              });
              if (joined) return setHandTo(joined.id);
              // Its lane was taken away again (quickConnect): the work isn't offered to an agent that isn't coming.
              setHandTo((h) => (h && before.current.has(h) ? h : null));
              if (r.error && !r.offered) ctx.notify(`${ENGINE_NAMES[tool]} didn't start: ${r.error}`);
              // Set up from the handing lane's folder first, as quickConnect would have been.
              ctx.onConnect?.("", tool, lane);
            });
          },
        }
      : undefined;
  // Out of usage, with an agent to take it now: one press on the turn's own line (LimitNote), "Pass to Codex", in place of the
  // Pass on menu and its unexplained dot (audit CODE-5 A, Arun 2026-11-04). One already here is handed the work; a tool not yet
  // here is brought in and handed it, as the menu's own row would.
  const passHere = pick && !offline(pick.id) ? targets.find((t) => t.id === pick.id) : undefined;
  const passTo: LimitPass | null =
    !limit || onBackup || via !== "instruct"
      ? null
      : passHere
        ? { name: passHere.name, mark: passHere.mark, go: () => setHandTo(passHere.id) }
        : onward && more
          ? { name: ENGINE_NAMES[onward.tool], mark: <EngineMark tool={onward.tool} size={14} />, go: () => more.onTool(onward.tool) }
          : null;
  const passOffered = !!passTo && !active;
  // The coding tool ended this answer asking something, answered in the card under it (AskCard).
  const asking = !!finalMsg && !active && via === "instruct" && ctx.state.asks[lane]?.seq === finalMsg.seq && runOf(ctx.state, lane).status !== "running";
  let onChanged = ctx.onOpen ? () => ctx.onOpen!("files") : undefined;
  // In Work, what changed is a piece, read in the reader: the one it changed opens there; several are only said. "1 file changed"
  // opened the Browser on nothing (Arun, 2026-10-28: "iron everything and ensure we are good").
  if (ctx.state.options.work) onChanged = changed.length === 1 ? () => void dispatchEvent(new CustomEvent("friday:open-file", { detail: { path: changed[0]!.path }, cancelable: true })) : undefined;
  // Its permission card asks, with how long it has waited in its heading: nothing over the card says it again (audit CODE-21 A).
  const approving = active && !!ctx.state.approvals?.[lane];
  // What the turn used, on the reply's icon row at its far end, never on a line of its own (audit CODE-11 B, Arun 2026-11-04).
  const used = tokensUsed(ctx.events, lane, item.key, item.ended?.seq ?? (active ? Infinity : (msgs.at(-1)?.seq ?? item.key)));
  // Not in a crew's chat: a token count under a mate's message read as a meter, not a message (Arun, 2026-12-08).
  const usedApart = !active && !!finalMsg && finalMsg !== loginLine && used > 0 && !ctx.state.options.team;
  // A turn with its change card says what it changed there only: "1 file changed" in this line as well was a third telling
  // (audit CODE-12 A, Arun 2026-11-04). The status bar keeps the session's total.
  const carded = !!item.ended && turnFiles.length > 0 && !ctx.state.options.work;
  // Live, timed from the press as the line before it was; done, from the run's own start.
  const metaStart = since ?? item.startedTs ?? msgs[0]?.ts;
  const runLog = blocks.some((x) => x.kind === "work" || x.kind === "think") ? (
    <RunMeta
      noTime
      files={carded ? [] : changed}
      tokensApart={usedApart}
      live={active}
      doing={typing === "answering" ? "Writing" : "Working"}
      onFile={onChanged}
      {...(metaStart ? { startedAt: metaStart } : {})}
      {...(item.ended ? { endedAt: item.ended.ts } : item.closedTs ? { endedAt: item.closedTs } : {})}
      tokens={used}
      {...compactedBefore(ctx.events, lane, item)}
      waiting={waitsOnPerson(ctx.state, lane)}
      quietWait={approving}
    />
  ) : null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(finalMsg?.body.text ?? "");
      ctx.notify("Copied");
    } catch {
      ctx.notify("Couldn't access the clipboard");
    }
  };

  // What to do next, as words: the last line of the response, not decoration on it.
  // The run can be taken back from its own answer: the files go back to before it started, and the agent forgets it.
  const rewindable = !!item.checkpoint && !!item.ended && !active && canUndo(ctx, item.checkpoint.lane);
  const runTool = item.checkpoint ? ctx.state.engines[item.checkpoint.lane]?.tool : undefined;
  const rewindHere = () => {
    // In Code's column a rewind is the column's (ide/rewind-column.tsx): the same confirm as on the message, with unsaved files named.
    if (inColumn) {
      const asked = { sid: ctx.sid, seq: item.checkpoint!.at ?? msgs[0]?.seq ?? item.key, handled: false };
      window.dispatchEvent(new CustomEvent("friday:rewind-to", { detail: asked }));
      if (asked.handled) return;
    }
    ask({
      title: runTool ? "Put the files back to before this run?" : "Rewind to before this run?",
      body: runTool
        ? `The files go back to how they were before this run started. ${ENGINE_NAMES[runTool]} keeps its own conversation, so it still remembers the run; the log keeps all of it too.`
        : "The files go back to how they were before this run started, and the agent forgets what it did in it. The log keeps all of it, and you can redo it from the feed.",
      action: "Rewind to here",
      danger: true,
      onConfirm: async () => {
        const r = await ctx.send({ type: "folder.restore", sha: item.checkpoint!.sha, lane: item.checkpoint!.lane, rewindTo: item.checkpoint!.at ?? msgs[0]?.seq ?? item.key });
        if (!r.ok) ctx.notify(r.error ?? "Couldn't rewind. The folder may have moved on since; check the Changes panel, then try again.");
      },
    });
  };
  // A finished run that changed something is worth showing someone: its recording, a press away, while the viewer link is on.
  const replayable = !!ctx.replayLink && !!item.ended && !active && changed.length > 0;
  // A turn that stopped on an error with no reply: "Retry" in words beside Pass on, sending its ask again, in place of a lone rewind
  // icon on a row of its own that read as either (audit CODE-19 B, Arun 2026-11-04).
  // Not only on the newest turn: a turn that stopped before another was sent (a crash, then something else asked) is offered it too,
  // unless its ask was sent again since, when that turn is its retry (Arun's e2e pass, 2026-11-04: RISKY after a crash still had the
  // lone icon, being no longer the newest).
  const retryText = item.ask?.text?.trim() ?? "";
  // Looked for last, only on the card that could offer it: every card asked it of the whole log on every event (spec 13).
  const askedAgain = () => !!item.ended && eventsAfter(ofType(ctx.events, "instruction", ctx.sid), item.ended.seq).some((e) => (e.lane ?? MAIN_LANE) === lane && e.body.text.trim() === retryText);
  // Who may send it again is the one rule (agent-state.ts retry): whoever is in control and the owner; anyone else asks them.
  const retryable = !active && (!finalMsg || finalMsg === apiLine) && !!item.ended && ended?.outcome === "error" && !planLimitHit(ended.error) && !out && latest && !!retryText && runOf(ctx.state, lane).status !== "running" && !askedAgain();
  const retryBtn = retryable ? <RetryAction ctx={ctx} lane={lane} text={retryText} className="rsp-text-btn rsp-retry" {...(apiLine ? { label: "Retry now" } : {})} /> : null;
  // The rewind icon only in a reply's own action row, beside copy and the thumbs: a turn that stopped with no reply drew it alone on a
  // line of its own (audit CODE-19). Its files go back from its change card's Undo, or from the message's own rewind.
  const rewindIcon = rewindable && !retryable && !!finalMsg;
  // The rest handed on from the end of a run (Code and Crew, connected, 2026-11-13): on the lane's newest finished run, for whoever
  // may steer it, while no crew mate has it. Only while one has it: a hand-off made after this run that has since finished, been
  // taken back or gone hid it for good (Arun, 2026-11-16: "keep this going isnt appearing on mine"). In the run's Hand off menu when that shows (one control, not two beside each other),
  // else an action on its own row, not a card of its own.
  const keepGoing = isLocal() && !!item.ended && ended?.outcome === "done" && !active && latest && !ctx.state.options.team && ctx.me.role !== "viewer" && !visitOn(teamNow(), ctx.sid, lane) && !handed;
  const handBar = !active && !!item.ended && !mate && (others.length > 0 || !!more) && !passOffered;
  const roomActs = ctx.room && !!mateOn(lane) && !!finalMsg;
  // What it changed, reviewed as a coding session's is: under a crew mate's chat message, only for work on a project's branch, a
  // press away (its own documents are files to open, not changes to review).
  const review =
    item.ended && turnFiles.length > 0 ? (
      <ReviewCard
        files={turnFiles}
        tests={tests}
        receipt={receipt ?? undefined}
        explain={explain}
        state={ctx.state}
        me={ctx.me}
        lane={lane}
        sid={ctx.sid}
        invite={ctx.invite}
        send={ctx.send}
        endSeq={item.ended.seq}
        second={secondReviewOf(ctx.events, item.ended.seq)}
        via={via}
        notify={ctx.notify}
        lastCommitSeq={ctx.lastCommitSeq}
        lastApplySeq={ctx.lastApplySeq}
        lastRestoreSeq={ctx.lastRestoreSeq}
        {...(item.checkpoint ? { undone: ctx.undone.has(item.checkpoint.sha) } : {})}
        undo={item.checkpoint && canUndo(ctx, item.checkpoint.lane) ? () => ctx.send({ type: "folder.restore", sha: item.checkpoint!.sha, lane: item.checkpoint!.lane }) : undefined}
        contended={contendedPaths(ctx.state, lane)}
        latest={latest}
        {...(ctx.onOpen ? { onReview: (path?: string) => (ctx.onOpen!("files"), path && showDiffSoon(path, [0, 350, 900, 1700])) } : {})}
      />
    ) : null;
  // Only where it is shown: every card read back through the log for it on every event (spec 13).
  const branchNow = () => branchAt(ofTypes(ctx.events, BRANCH_EVENTS, ctx.sid), lane, item.ended?.seq ?? Infinity) ?? ctx.state.engines[lane]?.branch;
  const reviewable = chatty && !!review && !ctx.state.options.work && !!branchNow();
  // The coding session's Review and Commit card, open under the newest such reply (fix 8); a press folds it, or opens an older one's.
  const reviewShown = reviewable && (reviewOpen ?? latest);
  // A finished run of a crew mate's, asked by a person: offered again as a routine (AGAIN).
  const againMate = chatty && !!item.ended && ended?.outcome === "done" && !active && !!item.ask?.text?.trim() && !/^\[(Check-in|Friday)\]/.test(item.ask.text) ? mateOn(lane) : undefined;
  const againable = !!againMate && ctx.me.role !== "viewer" && (againMate.checkins?.length ?? 0) < 12;
  const doAgain = async (a: (typeof AGAIN)[number]) => {
    const m = againMate!;
    const ask = item.ask!.text.trim();
    const did = (finalMsg?.body.text ?? "").split("\n").find((l) => l.trim())?.trim().slice(0, 240) ?? "";
    const on = new Date(item.ended!.ts).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
    const routine = {
      id: Math.random().toString(36).slice(2, 10),
      name: ask.split("\n")[0]!.slice(0, 48),
      text: `${ask}\n\nDo it the way you did on ${on}${did ? `, when you reported: ${did}` : ""}`,
      every: a.every,
      at: "09:00",
      days: a.days,
      ...(a.hours ? { hours: a.hours } : {}),
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
    try {
      await api(ctx.identity, `/api/teammates/${m.id}`, { method: "PATCH", body: JSON.stringify({ checkins: [...(m.checkins ?? []), routine] }), headers: { "Content-Type": "application/json" } });
      await refreshTeam(ctx.identity);
      ctx.notify(`${m.name} will do this again ${a.label.toLowerCase()}. Change it in its Routines.`);
    } catch (e) {
      ctx.notify((e as Error).message || "Couldn't make the routine.");
    }
  };
  // Sent on (sendItems): a crew mate's finished answer, to a coding session or another room.
  const sendable = chatty && !!item.ended && !active && !!finalMsg && ctx.me.role !== "viewer";
  const sendItems = (): MenuItem[] => {
    const team = teamNow();
    const room = team?.rooms?.find((r) => r.sid === ctx.sid && !r.thread);
    const m = mateOn(lane);
    const from = room ? `room:${room.id}` : m ? `mate:${m.id}` : "all";
    const fromName = room ? room.name : (m?.name ?? "your crew");
    const where = room ? room.name : ctx.sid === team?.sid ? "the Crew room" : `${m?.name ?? "its"}'s chat`;
    const coding = loadRecents()
      .filter((r) => r.sid !== ctx.sid && !isTeamSid(r.sid))
      .sort((a, b) => b.openedAt - a.openedAt)
      .slice(0, 6);
    const rooms = [...(team && team.sid !== ctx.sid ? [{ sid: team.sid, invite: team.invite, name: "Crew room", lead: null as string | null }] : []), ...(team?.rooms ?? []).filter((r) => !r.thread && r.sid !== ctx.sid).map((r) => ({ sid: r.sid, invite: r.invite, name: r.name, lead: r.lead ?? null }))];
    const toRoom = async (r: (typeof rooms)[number]) => {
      const files = made.map((f) => `- \`${f.path}\``).join("\n");
      const text = `From ${where}, ${name}'s work:\n\n${finalMsg!.body.text.trim()}${files ? `\n\nIts files:\n${files}` : ""}\n\nTake this in here.`;
      try {
        await api(ctx.identity, `/api/sessions/${encodeURIComponent(r.sid)}/instruct?invite=${encodeURIComponent(r.invite)}`, { method: "POST", body: JSON.stringify({ text: text.slice(0, 7900), ...(r.lead ? { lane: r.lead } : {}) }), headers: { "Content-Type": "application/json" } });
        ctx.notify(`Sent to ${r.name}.`);
      } catch (e) {
        ctx.notify((e as Error).message || `Couldn't send it to ${r.name}.`);
      }
    };
    return [
      { heading: "Into a coding session" },
      ...(coding.length ? coding.map((r): MenuItem => ({ label: r.alias || r.title || "Untitled", icon: "code", sub: "Bring it in: look first, then it comes in", onSelect: () => openBring({ sid: r.sid, invite: r.invite, from, name: fromName }) })) : [{ label: "No coding sessions yet", onSelect: () => {}, disabled: true } as MenuItem]),
      ...(rooms.length ? [{ heading: "To a crew room" } as MenuItem, ...rooms.map((r): MenuItem => ({ label: r.name, icon: "users", sub: "As a message to its lead", onSelect: () => void toRoom(r) }))] : []),
    ];
  };
  // Test it, offered under finished work as Devin does (Arun, 2026-11-22: "Devin's way, in chat"): the tests it ran, or the project's
  // own, and a proof clip when it changed a page. Shown on the latest run that changed something, until proof of it is in the chat.
  const endSeq = item.ended?.seq ?? 0;
  // Looked for only on the card that could offer it, not on every card the feed draws (spec 13).
  const proven = () => eventsAfter(ctx.events, endSeq).some((e) => e.seq > endSeq && (e.lane ?? MAIN_LANE) === lane && (e.body.type === "proof.tests" || e.body.type === "proof.clip" || e.body.type === "proof.status" || e.body.type === "proof.verdict"));
  // Its verdict (verdict.ts), when Friday checked it: the evidence card under the reply says it, in place of the badge and test card.
  const checkedV = item.ended ? (verdictIndex(ctx.events).get(`${lane}:${endSeq}`) ?? null) : null;
  // Needs you: ask the same agent once more to fix the first failure, for someone who can steer it. Said at the foot of the reply's
  // one card (ReviewCard), or on the check itself when nothing changed.
  // Offered only when there is something to send (fixItText): a run held back by its review alone had the button and sent nothing.
  const fixIt = checkedV && latest && !ctx.replaying && (checkedV.phase === "needs" || (checkedV.phase === "unproven" && (!!checkedV.noTests || !!checkedV.weakened?.length))) ? ((via, text) => (via && text ? () => void ctx.send({ type: via, text, ...(lane !== MAIN_LANE ? { lane } : {}) }) : undefined))(reviewVia(ctx.state, ctx.me, lane), fixItText(checkStateOf(ctx.events, lane, endSeq))) : undefined;
  // Just ended with changes, in a coding session that checks its runs: "Checking…" until the verdict's first event lands (a moment).
  const checkSoon = !checkedV && verifies && latest && !active && !chatty && !ctx.state.options.team && !ctx.state.options.work && ended?.outcome === "done" && changed.length > 0 && !!item.ended && Date.now() - item.ended.ts < 12_000 && soonNeeded;
  // One way to check a run: its badge, when it changed files and ran no test ("Done · unverified", CheckBadge), else Test it here.
  // Check it is proof's offer; a Captain's own check still shows its result here.
  // Proof is in every coding session (spec 22), offered only for a turn with something to check: never for docs, comments or config.
  const checkable = isLocal() && latest && !active && !!item.ended && ctx.me.role !== "viewer" && !ctx.replaying && !!clipMode && clipMode !== "off" && soonNeeded;
  // (In this edition a crew mate's reply is chatty, so a reply here that isn't chatty is never a teammate's result card.)
  const badgeChecks = verdict?.tone === "none" && !!finalMsg && !chatty && checkable;
  // Not beside a finished turn's own word (Checked, Not checked · Check it, Checking…): one status per turn (the 2026-12-09 audit's fix 9).
  const chipShown = !!verdict && !!finalMsg && !chatty && !checkedV;
  const clipable = isLocal() && latest && !active && !!item.ended && ended?.outcome === "done" && clipMode !== "off" && !!laneDiff?.files.length && !badgeChecks && !chipShown && !checkSoon && !proven();
  // The chip's own action, "Not checked · Check it": Check it where proof is set up, else Test it's way (the tests it ran, or the
  // project's), for a change that wants checking; a docs-only change reads Done.
  const chipChecks = checkable || (isLocal() && latest && !active && !!item.ended && ended?.outcome === "done" && clipMode !== "off" && !!laneDiff?.files.length && ctx.me.role !== "viewer" && !ctx.replaying && soonNeeded && !proven());
  const nextActions =
    changed.length > 0 || stillFailing.length > 0 || rewindIcon || (keepGoing && !handBar) || roomActs || againable || sendable || clipable ? (
      <>
        {clipable && (
          <button
            type="button"
            className="test-it"
            data-tip={hasUiChange(laneDiff!.files) ? "Friday shows the tests this ran (or runs the project's), then records the page it changed" : "Friday shows the tests this ran, or runs the project's"}
            disabled={recording}
            onClick={() => {
              setRecording(true);
              void testWork(ctx.sid, ctx.invite, lane).catch((e: Error) => (setRecording(false), ctx.notify(e.message)));
            }}
          >
            <Icon name="check" size={13} />
            {recording ? "Testing…" : "Test it"}
          </button>
        )}
        {roomActs && <RoomReplyActions sid={ctx.sid} lane={lane} root={finalMsg!.seq} events={ctx.events} done={!!item.ended && ended?.outcome === "done"} text={finalMsg!.body.text} />}
        {/* Its work taken on elsewhere (Arun, 2026-11-15: "add easy bring it in to other coding sessions or crew rooms too from
            crews/crew rooms"): into a coding session, looked at first there (Bring it in), or to another room as a message to its lead. */}
        {sendable && (
          <MenuButton
            className="-ml-0.5 grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            label="Send to…"
            icon="send"
            items={() => sendItems()}
          />
        )}
        {/* "Do it like you did Monday" (Arun, 2026-11-15): this run as a routine of its crew mate's, its schedule picked here. */}
        {againable && (
          <MenuButton
            className="-ml-0.5 grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            label="Do this again"
            icon="refresh"
            compact
            items={() => [
              { heading: "Do this again" },
              // Once more now, the same ask (Arun, 2026-11-30, the crew powers: "Do this again" on any good reply).
              { label: "Now", icon: "refresh", onSelect: () => void ctx.send({ type: "instruct", lane, text: item.ask!.text.trim() }).then((r) => (r.ok ? ctx.notify(`${againMate!.name} is on it again.`) : ctx.notify(r.error ?? "Couldn't send that."))) },
              ...AGAIN.map((a): MenuItem => ({ label: a.label, onSelect: () => void doAgain(a) })),
            ]}
          />
        )}
        {reviewable && (
          <button type="button" className="rsp-text-btn" aria-expanded={reviewShown} onClick={() => setReviewOpen(!reviewShown)}>
            {reviewShown ? "Hide the changes" : "Review changes"}
          </button>
        )}
        {rewindIcon && (
          <button
            type="button"
            className="-ml-0.5 grid size-7 place-items-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Rewind to here"
            title="Rewind to before this run"
            onClick={rewindHere}
          >
            <Icon name="rewindTo" size={14} />
          </button>
        )}
        {/* Not when the review card below already lists them: the same count three times in one answer is noise. */}
        {changed.length > 0 && ctx.onOpen && !chatty && !(item.ended && didChange(item.diffs.at(-1)?.body.files)) && (
          <button type="button" className="rsp-text-btn" data-tip="Open the changes" onClick={() => ctx.onOpen!("files")}>
            {changed.length} file{changed.length === 1 ? "" : "s"} changed
          </button>
        )}
        {keepGoing && !handBar && <KeepGoingAction sid={ctx.sid} invite={ctx.invite} lane={lane} className="rsp-text-btn" />}
        {stillFailing.length > 0 && via && (
          <button
            type="button"
            className="rsp-text-btn danger"
            title={stillFailing.map((f) => f.command).join(String.fromCharCode(10))}
            onClick={() => void ctx.send({ type: via, text: fixFailuresText(stillFailing), ...(lane !== MAIN_LANE ? { lane } : {}) })}
          >
            {stillFailing.length === 1 ? `${truncate(stillFailing[0]!.command, 32)} failed` : `${stillFailing.length} commands failed`} · {via === "instruct" ? "Fix it" : "Suggest a fix"}
          </button>
        )}
      </>
    ) : null;

  // A teammate's finished turn reads as its outcome (Arun, 2026-11-11, option 3A of the Crew overhaul, after Oh My Hermes): its
  // steps and what it said along the way fold into one line, "Worked for 6m · 14 steps", and what it changed is a result card.
  // Done, or closed by what came next in its lane (a permission card it stopped on): a run split by a yes folds before it.
  const teamDone = !!mate && !!(item.ended || item.closedTs) && !active;
  const endTs = item.ended?.ts ?? item.closedTs;
  const took = endTs && metaStart ? endTs - metaStart : 0;
  const resulted = teamDone && !!item.ended && turnFiles.length > 0 && !ctx.state.options.work;
  // Every reply's work as one line (Friday Teams 566e73d9; Arun, 2026-11-14, direction A): the step under way while it works, one
  // summary once it's done.
  const hasWork = blocks.some((x) => x.kind === "work" || x.kind === "think");
  // Only what this reply's own steps changed (Arun, 2026-11-22: "fix the crew mates always sending files when i didnt even ask for it"):
  // its folder's diff holds whatever else changed there too (another session's work in a shared folder showed 55 files under a reply
  // about download numbers). A file it named that changed in its turn still shows (useNamedFiles), however it wrote it.
  const mine = (path: string) => [...touched].some((t) => t === path || t.endsWith(`/${path}`) || path.endsWith(`/${t}`));
  const made = chatty ? withNamed(madeFilesOf(turnFiles.filter((f) => mine(f.path)), wrote), named) : [];
  // Where a crew mate's changes went, in words under its reply (Arun, 2026-12-09: "I need this product to be so easy to use and
  // navigate"; the audit's fix 8: Kit edited a README in its own folder, said Done, and the project was never touched): "Edited
  // README.md in Kit's folder", or in the project it works in.
  const whereWords = (() => {
    if (!chatty || !teamDone || !item.ended || ctx.state.options.work) return "";
    const own = turnFiles.filter((f) => mine(f.path));
    if (!own.length) return "";
    const cwd = ctx.state.engines[lane]?.copyOf || ctx.state.engines[lane]?.cwd || "";
    const leaf = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? p;
    const m = mateOn(lane);
    const inOwn = !!m && !!cwd && leaf(cwd) === leaf(m.folder) && /[\\/]Friday[\\/]teammates[\\/]/.test(cwd);
    const where = inOwn ? `${m!.name}'s folder` : cwd ? leaf(cwd).replace(/-[0-9a-f]{8}$/, "") : "";
    const what = own.length === 1 ? leaf(own[0]!.path) : `${own.length} files`;
    return where ? `Changed ${what} in ${where}` : "";
  })();
  // A mate's finished work in a room, said as the v4 group chat mock has it (Arun, 2026-12-12): one check line with what shows it
  // (its tests passing, the pull request it opened) and, for long work, how long it took and whether it moved tool on a limit.
  // Only what the run's own record holds; a plain answer stays plain.
  const result = (() => {
    if (!chatty || !ctx.state.options.team || ctx.state.options.work || !item.ended || ended?.outcome !== "done" || active || !finalMsg) return null;
    const pr = finalMsg.body.text.match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/);
    const passed = tests?.status === "pass";
    if (!pr && !passed) return null;
    const mins = took >= 5 * 60_000 ? Math.round(took / 60_000) : 0;
    const sw = mateOn(lane)?.switched;
    const moved = sw && metaStart !== undefined && sw.at >= metaStart && (!endTs || sw.at <= endTs) ? ctx.state.engines[lane]?.tool : undefined;
    const meta = [mins ? `Worked ${mins} min` : "", moved ? `hit a limit, carried on with ${ENGINE_NAMES[moved]}` : ""].filter(Boolean).join(" · ");
    return { text: [passed ? "Tests pass" : "", pr ? `Pull request #${pr[1]}` : ""].filter(Boolean).join(" · "), href: pr?.[0], meta };
  })();
  // The pull requests this reply's own tool calls opened (`gh pr create`, a GitHub tool's create_pull_request): a card each under
  // it, to show it beside the chat or on its host (Arun, 2026-12-15). A room's mate says its pull request in its result line above.
  const prsOpened = chatty || ctx.state.options.work
    ? []
    : msgs.flatMap((m) => m.body.toolCalls).flatMap((c) => {
        const r = ctx.results.get(c.id)?.body;
        const url = r ? openedPr(c.name, r.output, r.isError) : null;
        return url ? [{ url, args: argsOf(c) }] : [];
      }).filter((p, i, all) => all.findIndex((x) => x.url === p.url) === i);
  // Not hooks: past the folded return above.
  // Its Work cards as each make, edit or note lands, not only once the whole turn is over: a question asked mid-turn is answered
  // on its card while the mate goes on (a call without its result yet is left out by artifactsOfReply).
  // A coding session's own artifacts too (spec 18): what a coding tool made in Work shows here and opens in the Canvas.
  const ownArts = isLocal() && !ctx.state.options.team && !ctx.state.options.work;
  const artCalls = chatty || ownArts ? msgs.flatMap((m) => m.body.toolCalls) : [];
  const artFailed = (id: string) => !ctx.results.has(id) || !!(ctx.results.get(id)!.body as { isError?: boolean }).isError;
  // The sign-in this reply's browsing reached, the latest: the mate waits on it (browser-screen.ts SIGN_IN_MARK).
  const signIn = chatty ? signInOf(msgs.flatMap((m) => m.body.toolCalls), ctx.results) : null;
  const doing = doingKind(blocks, active && !waitsOnPerson(ctx.state, lane));
  const sayBlock = (x: { key: string; note: string }) => (
    <div key={x.key} className="rsp-say">
      <MessageResponse {...LIVE}>{x.note.trim()}</MessageResponse>
    </div>
  );

  // What it changed, the foot of the reply's one card (below): only a run that did something here.
  const changeSet =
    (item.ended &&
      turnFiles.length > 0 &&
      !chatty &&
      // Only a run that did something here: one with no words and no steps was a tool's folder report, its whole change set
      // measured from wherever it stands, not this run's work (Arun, 2026-11-13).
      msgs.some((m) => m.body.text.trim() || m.body.toolCalls.length) &&
      !ctx.state.options.work && ( // A Work session's changes are its outputs, in the rail: no diff to review (Arun, 2026-10-26: "get rid of this for work").
        <MateResult on={resulted} lane={lane} title={plainLine(item.ask?.text ?? "")} files={turnFiles} tests={tests} failing={stillFailing.length} branch={branchNow()} sid={ctx.sid} page={finalMsg?.body.text.match(/https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?[^\s)>\]`'"]*/)?.[0]}>
          {review ? cloneElement(review, { listed: true, ...(fixIt ? { onFix: fixIt, fixLabel: checkedV?.noTests ? "Write tests" : checkedV?.weakened?.length ? "Put them back" : undefined } : {}) }) : review}
        </MateResult>
      )) ||
    null;
  const ade = (part: "plan" | "cards") => !chatty && !ctx.state.options.work && (
    <Suspense fallback={null}>
      <AdeTurn part={part} sid={ctx.sid} invite={ctx.invite} lane={lane} steps={steps} says={msgs.filter((m, i) => m !== finalMsg && (m.body.toolCalls.length > 0 || i < msgs.length - 1)).map((m) => m.body.text).filter(Boolean)} active={active} latest={latest} from={item.key} to={item.ended?.seq ?? msgs.at(-1)?.seq ?? item.key} ended={!!item.ended} state={ctx.state} events={ctx.events} results={ctx.results} send={ctx.send} notify={ctx.notify} onOpen={ctx.onOpen} viewer={ctx.me.role === "viewer"} meId={ctx.me.id} />
    </Suspense>
  );
  return (
    <RunFacts.Provider value={item.ended ? { files: changed.length, tests: tests?.status ?? null } : { files: null, tests: null, pending: true }}>
    <div className={`rsp ${landed ? "landed" : ""}${look ? ` ${look.className}` : ""}${chatty ? " rsp-chat" : ""}`} style={look?.style}>
      {confirmUI}
      {/* The tool's mark beside a reply is identity only, with no ring: the header's agent tab, the status bar and the reply's own
          live line already say how it stands, and a reply waiting on you says "Needs you" in its head (Arun, 2026-10-29: "i dont
          like the ring/circle thing around the claude icon in the chat... since it is already shown in the header"). */}
      <span className="rsp-avatar" aria-hidden data-doing={(chatty && active && typing === "answering" ? "type" : doing) || undefined}>
        {mate ?? (madeBy ? (
          <EngineMark tool={madeBy} size={15} />
        ) : <FridayFace state={ctx.state} lane={lane} mood={runMood({ active, outcome: item.ended?.body.outcome, failing: stillFailing.length })} size={26} still={!active} />)}
      </span>
      <div className="rsp-main">
      {/* data-keep: a head that says something by itself (at work, or how it failed) stays when nothing is under it (crew-talk.css). */}
      <div className="rsp-head" data-keep={active || ended?.outcome === "error" || undefined}>
        <span className="rsp-who">{name}</span>
        {why && (
          // A wake says "Woke itself", what woke it on hover: "Woke: It's been 50 minutes: time to check…" cut off in a pill beside the
          // name was the noisiest thing in its head (Arun, 2026-12-08).
          <span className="rsp-why" data-kind={why.kind} title={why.kind === "wake" ? why.label : undefined}>
            {why.mark && (
              <span className="rsp-why-mark" aria-hidden="true">
                <WakeMark mark={why.mark} />
              </span>
            )}
            {why.kind === "wake" ? "Woke itself" : why.label}
          </span>
        )}
        {/* Stopped to ask: it is waiting on a person, not thinking, and saying "Thinking" sent people looking for nothing. While it
            works the ring on its mark and the one live line under the reply say so; the head says only what needs you. A teammate's
            reply keeps its own words (its face is not a tool's mark). */}
        {/* No "Working" chip by the name (Arun, 2026-11-27: "get rid of the pill thing blue for in the sessions"): the live line
            under the reply says what it is doing and keeps the clock. */}
        {/* Asking before a command, "Waiting on you" in the head as a chip, and the card under it asks (it used to be nothing here
            and an amber box over the steps). */}
        {active && (!typing || typing === "waiting") && (waitsOnPerson(ctx.state, lane) ? ((n) => <span className={cn("rsp-needs", !n.needsYou && "is-theirs")} role="status">{approving ? (n.needsYou ? "Waiting on you" : "Waiting on a person") : n.held ? n.word : "Waiting on a person"}</span>)(agentState(ctx.state, lane, ctx.me.id)) : chatty ? <WorkLine {...((p) => ({ step: drafting || p.words, title: drafting || p.full }))(plainStep(blocks))} {...(metaStart !== undefined ? { since: metaStart } : {})} {...(hasWork ? { open: stepsOpen, onOpen: () => setStepsOpen((o) => !o) } : {})} /> : mate && !hasWork ? <Working label="Thinking" /> : null)}
        {status && <span className={cn("rsp-status", ended?.outcome === "error" && (limitHit(ended.error) || signedOut(ended.error) ? "limit" : "err"))}>{status}</span>}
        {msgs[0] && (
          <span className="rsp-time">
            <Stamp ev={msgs[0]} />
          </span>
        )}
      </div>

      {/* The reply in reading order, the way Claude shows it (Arun, 2026-10-17): what the agent said, and between it a line per
          stretch of work ("Ran 2 commands, read 3 files ›") that opens to its steps. The live answer still streams in its own
          leaf below (LiveStream), so a delta never redraws these. */}
      {/* What it said along the way stays in reading order, then and after (Friday Teams 6028ee8c): folding it away at the end shrank
          the feed under whoever was following it. Only the steps fold, into the line under it. */}
      {ade("plan")}
      {blocks.map((x) => (x.kind === "say" ? sayBlock(x) : null))}
      {/* A crew mate's work is its one line under its name, closed until pressed (Arun, 2026-11-15: "like this should be shown by
          default not fully opened"). */}
      {/* A crew mate at work says what it is doing after its name (work-line.tsx WorkLine), and its steps unfold here when that is
          pressed; its answer streams below. */}
      {chatty && active && stepsOpen && hasWork && <RunLine plain bare blocks={blocks} live {...(metaStart !== undefined ? { since: metaStart } : {})} took={took} waiting={waitsOnPerson(ctx.state, lane)} writing={typing === "answering"} />}
      {/* Done, a crew mate's reply is its words alone: no "Worked 26s · ran 2 commands" under them (Arun, 2026-11-17: "get rid of
          this tooo"). A coding session keeps its line, its record of the steps. */}
      {/* A reply that is only writing, with no step yet, has the same line from its first word: "Writing its answer · 6s", where it
          showed its words and nothing live (spec 13, "Where it sits still" 2). The same line, in the same place, lists its steps once
          it takes one. */}
      {/* Any live turn of a coding tool, steps or none yet, is this one line (Arun, 2026-12-02: a message mid-turn cut its block and
          the new one drew the old "Working" spinner line instead of this one). A carried-on turn says the step under way. */}
      {/* Friday's notes in this turn: their own lines while it works, then one more row each in its settled steps, counted on its line
          (Arun, 2026-12-16: "The coding session chat should feel really focused and refined"). */}
      {active && item.notes?.map((e) => (e.body.type === "instruction" ? <SystemAsk key={e.seq} ev={e as Ev<"instruction">} /> : null))}
      {(hasWork || (!active && !!item.notes?.length) || (active && !mate && !waitsOnPerson(ctx.state, lane))) && !chatty && (
        <RunLine
          {...(!active && item.notes ? { asides: item.notes.map(asideOf) } : {})}
          openKey={`${ctx.sid}:${lane}:${item.key}`}
          blocks={blocks}
          live={active}
          {...(metaStart !== undefined ? { since: metaStart } : {})}
          took={took}
          waiting={waitsOnPerson(ctx.state, lane)}
          writing={typing === "answering"}
          thought={thought}
          waitingOn={subModelWords(ctx.state.engines[lane]?.model)}
          {...((d) => (active && d ? { drafting: d } : {}))(drafting || (item.carryOn && !hasWork ? (doingNow(ctx.events, lane)?.text ?? LIVE_WORDS.thinking) : ""))}
        />
      )}
      {active && !chatty && !mate && typing !== "answering" && typing !== "thinking" && !waitsOnPerson(ctx.state, lane) && !blocks.some((b) => b.kind === "work" && "steps" in b && b.steps.some((x) => x.state === "running")) && <ToolQuiet ctx={ctx} lane={lane} />}
      {ade("cards")}
      {/* While any of them works they are pinned at the chat's foot (SubagentsDock); here once they are back, as the record. */}
      {/* Not in a crew's chat: what a mate's own helpers did is its business, not a card in the room (Arun, 2026-12-08: "get rid of the
          subagents card in the crew chat"). */}
      {!ctx.state.options.team && blocks.map((x) => (x.kind === "subs" && !x.rows.some((r) => r.state === "working") ? <Subagents key={x.key} rows={x.rows} lead={{ name: agentNameFor(ctx.state, lane), tool: ctx.state.engines[lane]?.tool, ...(subModelWords(ctx.state.engines[lane]?.model) ? { model: subModelWords(ctx.state.engines[lane]?.model) } : {}) }} /> : null))}

      {/* What its steps showed it (a screenshot it took, a picture it read), in the chat as well as in the step (Arun, 2026-11-18). */}
      {pictures.length > 0 && <PictureStrip pictures={pictures} max={5} />}
      {whereWords && <p className="rsp-where">{whereWords}</p>}
      {made.length > 0 && <MadeFiles files={made} lane={lane} {...(ctx.onOpen ? { onMore: () => ctx.onOpen!("tree") } : {})} />}
      {/* What it made or changed in the room's Work (Work.tsx): a card each, opening there. */}
      {/* A server's own screen for what its tool did (MCP Apps), on this computer, where its connections are. */}
      {isLocal() && ((all) => all.some((c) => /^mcp__(?!friday__)/.test(c.name) && ctx.results.has(c.id)) && (
        <Suspense fallback={null}>
          <McpAppCards identity={ctx.identity} calls={all} output={(id) => ctx.results.get(id)?.body.output} lane={lane} send={(c) => ctx.send(c as never)} />
        </Suspense>
      ))(msgs.flatMap((m) => m.body.toolCalls))}
      {(chatty || ownArts) && artifactsOfReply(artCalls, artFailed).length > 0 && (
        <Suspense fallback={null}>
          <ArtifactCards sid={ctx.sid} invite={ctx.invite} events={ctx.events} calls={artCalls} failed={artFailed} lane={lane} />
        </Suspense>
      )}
      {signIn && (
        <Suspense fallback={null}>
          <SignInCard sid={ctx.sid} invite={ctx.invite} lane={lane} host={signIn.host} at={signIn.at} />
        </Suspense>
      )}
      {/* Asked you to decide (ask_human): the card in the chat, under the reply that asked, as well as docked over the box; the same
          question either way, so answering one clears both (Arun, 2026-11-17: "when an agent asks for a decision as well, make sure
          we load the decision card in the chat too"). */}
      {active && ((q) => (q ? pinned ? <PinnedLine sid={ctx.sid} kind="question" lane={lane} seq={q.seq} who={agentNameFor(ctx.state, lane)} what="a question" /> : <div className="rsp-ask-inline" data-needs={lane} data-ask={q.seq}><ChatQuestion ctx={ctx} q={q} /></div> : null))(questionsTo(ctx.state, ctx.me.id).find((x) => x.lane === lane))}
      {typing && typing !== "waiting" && <LiveStream sid={ctx.sid} lane={lane} {...(!runLog && since !== undefined ? { since } : {})} />}
      {/* "Not checked · Check it" is the way to check it, not a label (spec 13): Checking…, then how the tests went, Fix it. */}
      {checkSoon && (
        <span className="rsp-check" role="status">
          <span className="rsp-verdict none checking" title="Friday is checking the work">
            <StateRing state="checking" title="Checking" /> Checking…
          </span>
        </span>
      )}
      {/* Its own suite still running since the turn ended, under a reply with no badge of its own: Checking, live. */}
      {endSeq > 0 && !(verdict && finalMsg && !resulted && !chatty && !checkedV && !checkSoon) && <SuiteChecking events={ctx.events} lane={lane} endSeq={endSeq} />}
      {verdict && finalMsg && !resulted && !chatty && !checkedV && !checkSoon && (
        <CheckBadge
          verdict={verdict}
          title={tests?.command}
          sid={ctx.sid}
          invite={ctx.invite}
          lane={lane}
          endSeq={endSeq}
          events={ctx.events}
          canCheck={chipChecks}
          needed={soonNeeded}
          notify={ctx.notify}
        />
      )}
      {/* No closing words yet (a turn under way, waiting on a card): what it drew, here. */}
      {!(finalMsg && finalMsg !== loginLine) && drawn}
      {finalMsg && finalMsg !== loginLine && (
        <StreamingResponse
          status="complete"
          contentClassName="rsp-answer"
          actionsClassName="rsp-actions !gap-0.5"
          below={said.sources.length ? <><Suspense fallback={null}><SourceChips lane={lane} sources={said.sources} /></Suspense>{drawn}</> : drawn}
          showActions={!active}
          copyText={said.body}
          onCopy={copy}
          // The whole answer as a quote, as it reads, a press beside Copy (Arun, 2026-11-04: "make clicking quote easier too").
          // A crew mate's reply reads as a chat message: Copy and its own few, no quote and no thumbs (Arun, 2026-11-16: "get rid of
          // this for the agents too").
          noFeedback={isLocal() && !!ctx.state.options.team}
          {...(ctx.me.role !== "viewer" && !(isLocal() && ctx.state.options.team)
            ? {
                onQuote: (from: HTMLElement) => {
                  const row = from.closest(".feed-item");
                  const body = row?.querySelector(".rsp-answer");
                  if (!row || !body) return;
                  const all = document.createRange();
                  all.selectNodeContents(body);
                  const words = rangeText(all, row);
                  if (words) ctx.quote(words.length > 4000 ? `${words.slice(0, 4000).trimEnd()}…` : words, lane);
                },
              }
            : {})}
          feedback={(() => {
            const r = ctx.state.reactions[finalMsg.seq]?.[ctx.me.id];
            return r ? (r.up ? "up" : "down") : null;
          })()}
          onFeedbackChange={(v) => void ctx.send({ type: "react", seq: finalMsg.seq, up: v === "up" ? true : v === "down" ? false : null, quiet: true })}
          // Why it fell short, picked in the bar's own row under a thumbs down: the agent remembers it for next time.
          onFeedbackReason={(why) => void ctx.send({ type: "react", seq: finalMsg.seq, up: false, reason: why.slice(0, 300), quiet: true })}
          sources={[...sources]
            // Only the web reaches an href, checked again here where the links are made.
            .filter(([u]) => webUrl(u))
            .slice(0, 10)
            .map(([u, title]) => ({ id: u, title: title || hostOf(u), domain: hostOf(u), url: u }))}
          extraActions={nextActions || opinionBtn ? <>{nextActions}{opinionBtn}</> : undefined}
          {...(usedApart ? { actionsEnd: <button type="button" className="rsp-act-used" aria-expanded={fall} onClick={() => setFall(!fall)}><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 3h4M2 6h7M2 9h2.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>{shortTokens(used)} tokens</button> } : {})}
        >
          {/* With the card under it asking, the options are said there only: the prose keeps its lead-in (audit CODE-10 A). */}
          {/* A run with nothing new answers NO_UPDATE (a check-in, an automation): said in words, not as the token. */}
          <MessageResponse {...LIVE}>{asking ? askProse(said.body) : saysNoUpdate(finalMsg.body.text) ? "_Nothing new since the last run._" : said.body}</MessageResponse>
        </StreamingResponse>
      )}
      {result && (
        <div className="rsp-result">
          <p className="rsp-result-line">
            <StatusMark state="done" label="" />
            <span className="rsp-result-text">{result.text}</span>
            {result.href && (
              <a href={result.href} target="_blank" rel="noreferrer">
                Open
              </a>
            )}
          </p>
          {result.meta && <p className="rsp-result-meta">{result.meta}</p>}
        </div>
      )}
      {prsOpened.length > 0 && (
        <Suspense fallback={null}>
          {prsOpened.map((p) => <PrOpenedCard key={p.url} url={p.url} args={p.args} />)}
        </Suspense>
      )}
      {/* One card under the reply (2026-12-05 mock, "good to build"): the check and what proves it on top (EvidenceCard.tsx), the
          files it changed and Review, Commit or Fix it under them (ReviewCard), where they were two cards with a row between. */}
      {(checkedV || changeSet) && (
        <div className={cn("turn-card", checkedV && changeSet && "both", checkedV && `is-${verdictWords(checkedV).tone}`)}>
          {checkedV && (
        <Suspense fallback={null}>
          <EvidenceCard
            v={checkedV}
            events={ctx.events}
            lane={lane}
            sid={ctx.sid}
            invite={ctx.invite}
            agent={agentNameFor(ctx.state, lane)}
            onOpenChanges={ctx.onOpen && latest ? () => ctx.onOpen!("files") : undefined}
            // A pass is one folded line, and so is a check under way (spec 22); what failed, wasn't proven or needs you opens.
            startOpen={latest && checkedV.phase !== "verified" && checkedV.phase !== "checking"}
            onFix={changeSet ? undefined : fixIt}
            // Who reviews it, picked right on the card (ReviewWith.tsx): the owner's own tools, on this computer.
            pick={isLocal() && !ctx.replaying && ctx.me.role === "owner" ? { invite: ctx.invite, onError: (m: string) => ctx.notify(m) } : undefined}
            onCheckPage={isLocal() && latest && clipMode && clipMode !== "off" && ctx.me.role !== "viewer" ? () => void recordProofClip(ctx.sid, ctx.invite, lane).catch((e: Error) => ctx.notify(e.message)) : undefined}
          />
        </Suspense>
      )}
          {changeSet}
        </div>
      )}
      {/* Commit and open PR, one press, under the latest finished turn of a coding thread (Settings › Git offers it; off by default). */}
      {latest && item.ended && !active && !chatty && !mate && !asking && !ctx.replaying && ctx.me.role !== "viewer" && !ctx.state.options.work && !ctx.state.options.team && !waitsOnPerson(ctx.state, lane) && (
        <Suspense fallback={null}>
          <FinishBar state={ctx.state} events={ctx.events} me={ctx.me} sid={ctx.sid} invite={ctx.invite} send={ctx.send} lane={lane} turn={item.ended.seq} {...(ctx.onOpen ? { onChanges: () => ctx.onOpen!("files") } : {})} />
        </Suspense>
      )}
      {checkedV && (
        <Suspense fallback={null}>
          <TriesLine v={checkedV} events={ctx.events} lane={lane} agent={agentNameFor(ctx.state, lane)} />
        </Suspense>
      )}
      {/* The next steps it suggested toward a goal of its own (teammate-goals.ts), each with what it waits on and the go for it: under its words, as the mock has it. */}
      {chatty && ((asked) => asked.length > 0 && (
        <Suspense fallback={null}>
          <GoalSteps identity={ctx.identity} lane={lane} asked={asked} />
        </Suspense>
      ))(stepsOfReply(artCalls, artFailed))}
      {/* The workflows it built or changed (workflow-tool.ts), each a card that opens its canvas: there while it builds. */}
      {chatty && ((names) => names.length > 0 && (
        <Suspense fallback={null}>
          <WorkflowCards identity={ctx.identity} names={names} live={!item.ended} />
        </Suspense>
      ))(workflowsOfReply(msgs.flatMap((m) => m.body.toolCalls), artFailed))}
      {fall && usedApart && (
        <Suspense fallback={<div className="cwf-wait" />}>
          <TurnFall events={ctx.events} engines={ctx.state.engines} lane={lane} from={item.key} to={item.ended?.seq ?? msgs.at(-1)?.seq ?? item.key} ask={item.ask?.text} onClose={() => setFall(false)} />
        </Suspense>
      )}
      {/* The coding tool ended this answer asking something: its choices, answered here, for whoever can steer it. Gone once
          the lane has its next instruction or starts again, which is when the projection drops the ask. */}
      {/* Pinned over the box, its pointer line comes after the reply's own rows (pinnedLines, below Pass on): between them it split
          the reply's actions from its Pass on row. */}
      {asking && !pinned && <AskCard ctx={ctx} lane={lane} seq={finalMsg.seq} asks={ctx.state.asks[lane]!.questions} />}
      {/* A crew mate asking for an app (request_app; mate-apps.tsx), under what it said: Read, Draft or Act, Not now or Allow, its answer its next message. */}
      {chatty && artCalls.some((c) => /(^|__)request_app$/.test(c.name)) && (
        <Suspense fallback={null}>
          <AppAskCards identity={ctx.identity} events={ctx.events} lane={lane} calls={artCalls} output={(id) => ctx.results.get(id)?.body.output} after={msgs.at(-1)?.seq ?? 0} send={(text) => ctx.send({ type: "instruct", text, ...(lane !== MAIN_LANE ? { lane } : {}) }).then((r) => (r.ok ? r : Promise.reject(new Error(r.error ?? "Couldn't send that."))))} />
        </Suspense>
      )}
      {/* Other people's thumbs on this answer, with their reasons: a room reads its agents together. */}
      {finalMsg && Object.entries(ctx.state.reactions[finalMsg.seq] ?? {}).some(([id]) => id !== ctx.me.id) && (
        <div className="rsp-reactions">
          {Object.entries(ctx.state.reactions[finalMsg.seq] ?? {})
            .filter(([id]) => id !== ctx.me.id)
            .map(([id, r]) => (
              <span key={id} className={`rsp-reaction ${r.up ? "up" : "down"}`} title={r.reason ?? ""}>
                <Avatar name={r.name} id={id} size={16} /> {r.name.split(/\s+/)[0]} {r.up ? "👍" : "👎"}
                {r.reason && <span className="rsp-reaction-why">{r.reason}</span>}
              </span>
            ))}
        </div>
      )}
      {!chatty && runLog}

      {/* No reply to hang the actions on: they stand alone under the log. */}
      {!active && !finalMsg && item.ended && (nextActions || opinionBtn) && <div className="rsp-actions">{nextActions}{opinionBtn}</div>}

      {/* Why it stopped, before what to do about it: under the hand-off bar and the diff, it read as an afterthought. A usage
          limit is said by its note instead, with what to do; an older run's limit is history, said in a line, not in red. */}
      {/* Said in a line, "stopped · error", whose press shows what the tool said (audit CODE-4 C, Arun 2026-11-04: a five-line raw
          stack trace in red sat in the chat). */}
      {/* Cut short by Friday restarting (an update, a reinstall): the turn is put back and carries on by itself once the runner is back,
          in about 13 seconds in Arun's logs (86 of 87 did, 2026-11-21). Not an error of the work, so said quietly, not in red. */}
      {ended?.outcome === "error" && cutShort(ended.error) && !out && (
        <p className="rsp-restart" role="note">
          <RotateCwIcon className="size-3.5" aria-hidden /> {cutNote(ended.error, name, latest)}
        </p>
      )}
      {ended?.outcome === "error" && !cutShort(ended.error) && !planLimitHit(ended.error) && !out && <ErrorLine name={name} error={ended.error ?? ""} />}
      {out && <SignedOutNote ctx={ctx} lane={lane} latest={latest} />}
      {!active && limit && !onBackup && <LimitNote ctx={ctx} lane={lane} resetsAt={limit.resetsAt} canSteer={via === "instruct"} pass={passTo} why={ended?.error} />}
      {!active && hit && !limit && (
        <div className="limit-note">
          <ClockIcon className="size-4" />
          <span>{name} stopped here at its usage limit.</span>
        </div>
      )}
      {/* Cut short by the connection dropping (a lid shut, the network): nothing picks the turn up again by itself once it's back,
          so it is offered here, as for a usage limit. */}
      {!active && latest && !limit && ended?.outcome === "error" && /disconnected/i.test(ended.error ?? "") && via === "instruct" && (
        <div className="limit-note">
          <UnplugIcon className="size-4" />
          <span>The connection dropped mid-run. Once it's back, it can carry on from here.</span>
          <button type="button" className="btn small" onClick={() => void ctx.send({ type: "instruct", lane, text: "[session] Carry on where you left off." }).then((r) => !r.ok && ctx.notify(r.error ?? "Couldn't send that."))}>
            Carry on
          </button>
        </div>
      )}

      {/* Passing the work on is in view, not behind a word: who can take it, one press each. */}
      {!active && item.ended && !mate && (others.length > 0 || more) && (
        <>
          <div className="rsp-pass-row">
          {!passOffered && <HandoffBar
            {...(ctx.state.options.work ? { label: "Hand to another agent" } : {})} // In Work, plain words (Arun, 2026-10-28: "iron everything… focusing on UI and UX").
            active={handTo}
            // Mine, offline: started again as it is picked, when its folder is on this computer; mine from another computer is left
            // to it, without an error for something nobody asked for. What is handed to it waits in its queue until it is back.
            onPick={(id) => {
              if (id && id !== handTo && mayRestart(id)) {
                const cwd = ctx.state.engines[id]!.cwd;
                const of = ctx.state.engines[id]!.copyOf;
                void hostApi(ctx.identity, `/api/runner/describe?path=${encodeURIComponent(cwd)}&parked=1${of ? `&copyOf=${encodeURIComponent(of)}` : ""}`).then(() => reconnectLane(ctx, id), () => {});
              }
              setHandTo(id);
            }}
            targets={targets}
            {...(more ? { more } : {})}
            {...(keepGoing ? { onKeepGoing: () => openKeepGoing({ sid: ctx.sid, invite: ctx.invite, lane }) } : {})}
          />}
          {retryBtn}
          </div>
          {handTo && others.includes(handTo) && (
            <HandoffComposer
              from={name}
              to={{ id: handTo, name: agentNameFor(ctx.state, handTo) }}
              fromLook={agentLook(ctx.state, lane)}
              toLook={agentLook(ctx.state, handTo)}
              carried={carried}
              reason={reasonFor(name, agentNameFor(ctx.state, handTo), signals, pick?.id === handTo ? pick.why : undefined)}
              onCancel={() => setHandTo(null)}
              onSend={async (to, reason, carriedLines, task) => {
                // The agent taking it over keeps the mode its person picked: Friday never switches one by itself (Arun, 2026-11-30).
                const r = await ctx.send({ type: "instruct", lane: to, text: task, handoff: { fromLane: lane, reason, carried: carriedLines }, quiet: true });
                if (!r.ok) ctx.notify(r.error ?? "Couldn't hand that off. Make sure the other agent is connected, then try again.");
                return r.ok;
              }}
            />
          )}
        </>
      )}
      {retryBtn && !(!active && item.ended && !mate && (others.length > 0 || more)) && <div className="rsp-pass-row">{retryBtn}</div>}
      {asking && pinned && <PinnedLine sid={ctx.sid} kind="ask" lane={lane} seq={finalMsg.seq} who={agentNameFor(ctx.state, lane)} what="a question" />}
      {/* For as long as the bring-in runs, however long a clone takes; outside the bar, which may have nothing left to offer meanwhile. */}
      {bringing && (
        <p className="ho-bringing" role="status">
          {bringLine ?? `Starting ${ENGINE_NAMES[bringing]}…`}
        </p>
      )}
      {/* Keep it, change it or throw it away, and the files that decide it: one card, the decision on top and the changes under it. */}
      {/* What it stopped to ask, and what was said, when no review card keeps it (nothing changed): the card it was asked on
          leaves the feed once answered, and the record of who let a command run went with it. */}
      {/* Only what went unanswered: an answered card stays in the feed as its receipt ("You let Rex run …"), which says it once
          (audit CREW-24, 2026-11-04). */}
      {/* What Friday ran after this run, passed or not (Arun, 2026-11-13: "give more on what was reviewed/checked"). */}
      {item.ended &&
        ((ran) =>
          ran.length > 0 && (
            <ul className="rsp-asked" aria-label="Checks Friday ran after this">
              {ran.map((e) => (
                <li key={e.seq} className={e.body.ok ? "yes" : "no"}>
                  <Icon name={e.body.ok ? "check" : e.body.timedOut ? "clock" : "x"} size={12} />
                  <span>Friday ran</span> <code>{e.body.command}</code>
                  {/* A dot between the command and how it went: "Friday ran npm test passed" read as one run-on line. */}
                  <span className="rsp-asked-answer">· {e.body.ok ? "passed" : e.body.timedOut ? "timed out" : "failed"}</span>
                </li>
              ))}
            </ul>
          ))(ofType(ctx.events, "repo.checked", ctx.sid).filter((e) => e.body.run === item.ended!.seq))}
      {/* What its answer claimed passes, held against its turn (claims.ts), said only when it isn't so: a claim it backed with what it
          ran says nothing (Arun, 2026-11-18: "get rid of this too", a "Checked:" line carrying its whole command). Friday's own run
          of the check is the line above. */}
      {item.ended &&
        ((c) =>
          c && c.body.type === "claim.checked" && c.body.verdict !== "checked" && c.body.verdict !== "backed" ? (
            <p className={`rsp-claim ${c.body.verdict}`} role="note">
              <Icon name={c.body.verdict === "contradicted" ? "x" : "help"} size={12} />
              {c.body.verdict === "contradicted" ? (
                <span>
                  Not so: it said {claimSaid(c.body.kind)}, but <code>{c.body.command}</code> failed{" "}
                </span>
              ) : (
                <span>
                  Unverified: it said {claimSaid(c.body.kind)}, but nothing in its turn ran {c.body.kind === "tests" ? "them" : "it"}
                  {c.body.command ? (
                    <>
                      {" "}and Friday couldn't run <code>{c.body.command}</code> here
                    </>
                  ) : (
                    " and Friday found no command to check it"
                  )}
                </span>
              )}
            </p>
          ) : null)(ofType(ctx.events, "claim.checked", ctx.sid).findLast((e) => e.body.run === item.ended!.seq && (e.lane ?? MAIN_LANE) === lane))}
      {item.ended && !didChange(item.diffs.at(-1)?.body.files) && item.asked.some((a) => a.answer !== "yes" && a.answer !== "no") && (
        <ul className="rsp-asked" aria-label="What it asked before running">
          {item.asked.filter((a) => a.answer !== "yes" && a.answer !== "no").map((a, i) => (
            <li key={i} className={a.answer}>
              <Icon name={a.answer === "no" ? "x" : a.answer === "yes" ? "check" : "clock"} size={12} />
              <span>Asked before running</span> <code>{a.command}</code>
              <span className="rsp-asked-answer">{a.answer === "yes" ? "allowed" : a.answer === "no" ? "refused" : "not answered"}</span>
            </li>
          ))}
        </ul>
      )}
      {reviewShown && <div className="change-set mr-review">{review}</div>}
      </div>
    </div>
    </RunFacts.Provider>
  );
});

/** How long a coding tool's turn goes with nothing from it before its reply says so (ToolQuiet). */
const TOOL_QUIET_MS = Number(globalThis.localStorage?.getItem?.("friday.toolQuietMs")) || 90_000;

/**
 * A coding tool's turn that has gone silent (Arun, 2026-12-17: Joseph's Copilot said "Thinking" forever): after TOOL_QUIET_MS with
 * nothing on its lane, no step running and no words streaming, one quiet line under its live line says how long, with Nudge (a word
 * asking where it is) and Restart (the turn stopped and sent on from where it was). Nothing is written to the feed; it goes the moment
 * the tool says anything. A crew mate has the server's watchdog instead (QuietLine).
 */
function ToolQuiet({ ctx, lane }: { ctx: Ctx; lane: string }) {
  const now = useNow(15_000);
  const [busy, setBusy] = useState<"" | "nudge" | "restart">("");
  const last = ctx.events.findLast((e) => (e.lane ?? MAIN_LANE) === lane && e.body.type !== "run.quiet" && !(e.body.type === "instruction" && e.actor.kind === "system"));
  if (!last || now - last.ts < TOOL_QUIET_MS) return null;
  const name = agentNameFor(ctx.state, lane);
  const secs = Math.floor((now - last.ts) / 1000);
  const act = async (restart: boolean) => {
    setBusy(restart ? "restart" : "nudge");
    if (restart) await ctx.send({ type: "run.cancel", lane });
    const r = await ctx.send({ type: "instruct", lane, text: restart ? "Your last turn went quiet and was stopped. Carry on from where you were, and say in one line where that is." : "Are you stuck? Say in one line where you are and what's next." });
    if (!r.ok) ctx.notify(r.error ?? `Couldn't reach ${name}.`);
    setBusy("");
  };
  return (
    <div className="tool-quiet" role="status">
      <ClockIcon size={13} aria-hidden="true" />
      <span className="tool-quiet-text">No word from {name} for {secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)} min`}</span>
      <button type="button" className="btn small ghost" disabled={!!busy} onClick={() => void act(false)}>{busy === "nudge" ? "Asked" : "Nudge"}</button>
      <button type="button" className="btn small" disabled={!!busy} onClick={() => void act(true)}>{busy === "restart" ? "Restarting…" : "Restart"}</button>
    </div>
  );
}

/**
 * A crew mate gone quiet mid-turn (app.ts watchQuiet): while it still is, how long, with Nudge (a word asking how it stands) and
 * Restart (its turn stopped and started again from where it was); once it carries on, a quiet line that it was.
 */
export function QuietLine({ ev, ctx }: { ev: Ev<"run.quiet">; ctx: Ctx }) {
  const b = ev.body;
  const lane = ev.lane ?? MAIN_LANE;
  const name = agentNameFor(ctx.state, lane);
  const now = useNow(30_000);
  const [busy, setBusy] = useState(false);
  const still = runOf(ctx.state, lane).status === "running" && !ctx.events.some((e) => e.seq > ev.seq && (e.lane ?? MAIN_LANE) === lane && e.body.type !== "run.quiet" && !(e.body.type === "instruction" && e.actor.kind === "system"));
  const mins = Math.max(1, Math.round(((still ? now : ev.ts) - b.since) / 60_000));
  const act = async (restart: boolean) => {
    setBusy(true);
    if (restart) await ctx.send({ type: "run.cancel", lane });
    const r = await ctx.send({ type: "instruct", lane, text: restart ? "Your last turn stalled and was stopped. Carry on from where you were, and say in one line where that is." : "Are you stuck? Say in one line where you are and what you are waiting on, then carry on." });
    if (!r.ok) ctx.notify(r.error ?? "Couldn't reach it.");
    setBusy(false);
  };
  if (!still)
    return (
      <Notice ev={ev} icon={ClockIcon}>
        {name} was quiet for {mins} min{b.command ? <> while <code>{b.command}</code> ran</> : null}, then carried on.
      </Notice>
    );
  return (
    <Notice ev={ev} icon={ClockIcon} tone="warn">
      <span className="quiet-line">
        <span>
          {b.command ? (
            <>
              {name} has been running <code>{b.command}</code> for {mins} min
            </>
          ) : (
            <>
              {name} has been quiet for {mins} min{b.nudged ? ". Friday asked how it stands." : "."}
            </>
          )}
        </span>
        {ctx.me.role !== "viewer" && (
          <span className="quiet-acts">
            {!b.command && (
              <button type="button" className="rsp-text-btn" disabled={busy} onClick={() => void act(false)}>
                Nudge
              </button>
            )}
            <button type="button" className="rsp-text-btn" disabled={busy} onClick={() => void act(true)}>
              Restart
            </button>
          </span>
        )}
      </span>
    </Notice>
  );
}

/** The schedules "Do this again" offers: each a routine of its crew mate's at 09:00 in this computer's zone. */
export const AGAIN = [
  { label: "Every weekday at 9:00", every: "weekdays" as const, days: [] as number[] },
  { label: "Every day at 9:00", every: "daily" as const, days: [] as number[] },
  { label: "Every Monday at 9:00", every: "weekly" as const, days: [1] },
  { label: "Every hour", every: "hourly" as const, days: [] as number[], hours: undefined as number | undefined },
];

/** A claim said plainly: "the tests pass". */
export const claimSaid = (k: string) => (k === "tests" ? "the tests pass" : k === "build" ? "the build passes" : k === "lint" ? "the linter passes" : "the types check");

/** The branch a lane's run ended on, from the log (a folder switched or committed to a new branch, its tool attached): not the lane's now. */
/** What branchAt reads, kept as the log grows (log-memo.ts ofTypes). */
export const BRANCH_EVENTS: ReadonlySet<string> = new Set(["folder.switched", "folder.committed", "engine.attached"]);

export function branchAt(events: readonly SessionEvent[], lane: string, seq: number): string | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.seq > seq || (e.lane ?? MAIN_LANE) !== lane) continue;
    const b = e.body;
    if (b.type === "folder.switched" && b.branch) return b.branch;
    if (b.type === "folder.committed" && b.branch && !b.error) return b.branch;
    if (b.type === "engine.attached") return b.engine.branch;
  }
  return undefined;
}

/**
 * A teammate's finished work as a result (Arun, 2026-11-11, option 3A of the Crew overhaul, after Oh My Hermes' structured result):
 * what it was asked, then Changed, Checked and Branch as facts in rows, with the whole review (the diff, keep or undo, a second
 * look) a press away under "See the changes", and "Open the page" where its answer named one running here. Off a teammate's
 * turn (`on` false), the review card as it always was.
 */
export function MateResult({ on, lane, title, files, tests, failing, branch, sid, page, children }: { on: boolean; lane: string; title: string; files: DiffFile[]; tests: TestRun | null; failing: number; branch?: string | undefined; sid: string; page?: string | undefined; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!on) return <div className="change-set">{children}</div>;
  const add = files.reduce((n, f) => n + f.additions, 0);
  const del = files.reduce((n, f) => n + f.deletions, 0);
  const named = files.slice(0, 2).map((f) => f.path.split("/").pop() ?? f.path);
  const checked = tests ? (tests.status === "pass" ? { tone: "ok", text: `${truncate(tests.command, 48)} passes` } : { tone: "bad", text: failedWords(tests).text }) : failing ? { tone: "bad", text: `${failing} command${failing === 1 ? "" : "s"} still failing` } : { tone: "none", text: "No tests or checks ran" };
  // In the open-source edition, what a crew mate changed is the files themselves, under its answer (Arun, 2026-11-15: "what is
  // this? put this somewhere else"; "be able to click and view the files"): each a chip that opens it beside the chat, a check only
  // when one ran, and the whole review behind Review changes.
  if (isLocal())
    return (
      <div className="mr-strip-wrap">
        <div className="mr-strip" role="group" aria-label="What it changed">
          {files.slice(0, 4).map((f) => (
            <button key={f.path} type="button" className="mr-file" title={`${f.path}${ideHint()}`} onClick={() => dispatchEvent(new CustomEvent("friday:open-file", { detail: { path: f.path, lane }, cancelable: true }))}>
              <Icon name="file" size={13} />
              <span className="mr-file-name">{f.path.split("/").pop() ?? f.path}</span>
              {f.additions + f.deletions > 0 && (
                <span className="mr-num">
                  +{f.additions} −{f.deletions}
                </span>
              )}
            </button>
          ))}
          {files.length > 4 && <span className="mr-more">+{files.length - 4} more</span>}
          {checked.tone !== "none" && (
            <span className={`mr-check ${checked.tone}`} title={tests?.command}>
              <Icon name={checked.tone === "ok" ? "check" : "x"} size={13} />
              {checked.text}
            </span>
          )}
          <button type="button" className="mr-review-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? "Hide changes" : "Review changes"}
          </button>
          {page && (
            <button type="button" className="mr-review-btn" onClick={() => openInPreview(page, sid)}>
              Open the page
            </button>
          )}
        </div>
        {open && <div className="change-set mr-review">{children}</div>}
      </div>
    );
  return (
    <section className="mr" aria-label="What it changed">
      {title && <h3 className="mr-title">{title}</h3>}
      <dl className="mr-facts">
        <div>
          <dt>Changed</dt>
          <dd>
            {files.length} file{files.length === 1 ? "" : "s"}:{" "}
            {named.map((n, i) => (
              <span key={n + i}>
                {i > 0 && (i === named.length - 1 && files.length === named.length ? " and " : ", ")}
                <code>{n}</code>
              </span>
            ))}
            {files.length > named.length ? ` and ${files.length - named.length} more` : ""}
            <span className="mr-num">
              {" "}
              +{add} −{del}
            </span>
          </dd>
        </div>
        <div>
          <dt>Checked</dt>
          <dd className={`mr-check ${checked.tone}`} title={tests?.command}>
            {checked.tone !== "none" && <Icon name={checked.tone === "ok" ? "check" : "x"} size={13} />}
            {checked.text}
          </dd>
        </div>
        {branch && (
          <div>
            <dt>Branch</dt>
            <dd>
              <code>{branch}</code>
            </dd>
          </div>
        )}
      </dl>
      <div className="mr-acts">
        <button type="button" className="mp-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Hide the changes" : "See the changes"}
        </button>
        {page && (
          // In the Preview beside the chat, as any page running here opens: a link to localhost opened the viewer's own computer.
          <button type="button" className="mp-btn quiet mr-link" onClick={() => openInPreview(page, sid)}>
            Open the page
          </button>
        )}
      </div>
      {open && <div className="change-set mr-review">{children}</div>}
    </section>
  );
}

/**
 * A coding tool out of usage, under the run it cut short: carry on here when the allowance comes back, set with one press
 * and called off as easily (resume.at, sent by the server at that time). Handing the work to another agent meanwhile is
 * the hand-off bar under it, which suggests one on another account.
 */
/**
 * A coding tool that stopped because it isn't signed in on its computer: one plain instruction, with Sign in where this is that
 * computer, and where the work went if Friday handed it on (agent-mesh.ts onLimit). The run read the tool's "Please run /login"
 * and then the runner's "Run `claude auth login` in a terminal there", two commands and no button (Arun, 2026-10-28: "iron
 * everything and ensure we are good… any logic errors and fixes").
 */
export function SignedOutNote({ ctx, lane, latest }: { ctx: Ctx; lane: string; latest: boolean }) {
  const engine = ctx.state.engines[lane];
  const tool = engine?.tool;
  const who = tool ? ENGINE_NAMES[tool] : agentNameFor(ctx.state, lane);
  const [busy, setBusy] = useState(false);
  // What the press did, said in the note beside the button: a toast was gone before anyone read it, and a Terminal window opening
  // with no word first surprised somebody who never uses one (QA, 2026-10-28; Arun: "TEST EVERYTHING… EVERY INTERACTION").
  const [said, setSaid] = useState<{ url?: string; terminal?: boolean; command?: string } | null>(null);
  const ended = ctx.events.findLast((e) => e.body.type === "run.ended" && (e.lane ?? MAIN_LANE) === lane)?.seq ?? 0;
  const handed = ctx.events.findLast((e) => e.seq > ended && e.body.type === "instruction" && e.body.handoff?.fromLane === lane);
  const mine = !!tool && engine!.hostId === ctx.me.id && !!ctx.onConnect;
  // The message it stopped on, sent again once signed in: "send your message again" was a thing to work out how to do.
  const asked = ctx.events.findLast((e) => e.seq < ended && e.body.type === "instruction" && (e.lane ?? MAIN_LANE) === lane);
  const again = asked?.body.type === "instruction" && asked.body.text.trim() ? asked.body.text : "";
  const [sent, setSent] = useState(false);
  const tryAgain = async () => {
    setSent(true);
    const r = await ctx.send({ type: "instruct", text: again, ...(lane !== MAIN_LANE ? { lane } : {}) });
    if (!r.ok) (setSent(false), ctx.notify(r.error ?? "Couldn't send that again. Try once more."));
  };
  const signIn = async () => {
    if (!tool) return;
    setBusy(true);
    try {
      const r = await hostApi<{ opened?: boolean; command: string; url?: string }>(ctx.identity, "/api/runner/login", { method: "POST", body: JSON.stringify({ tool }) });
      // A page from the tool beats a terminal: the runner opens Terminal only when the tool prints no page (runner/local-api.ts).
      setSaid(r.url ? { url: r.url } : r.opened ? { terminal: true } : { command: r.command });
    } catch (e) {
      ctx.notify((e as Error).message || `Couldn't start ${who}'s sign-in.`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="limit-note" role="status">
      <UnplugIcon className="size-4" />
      <span>
        {handed?.body.type === "instruction" && handed.body.handoff ? (
          <>
            {who} isn't signed in, so <b>{handed.body.handoff.toName}</b> carries the work on.{mine && latest ? ` Sign in to use ${who} again.` : ""}
          </>
        ) : mine ? (
          `${who} isn't signed in on this computer. Sign in, then send your message again.`
        ) : (
          `${who} isn't signed in on ${engine ? `${engine.hostName.split(/\s+/)[0]}'s` : "its"} computer. Once it's signed in there, send the message again.`
        )}
        {mine && latest && (
          <small className="limit-note-sub">
            {said?.url ? (
              <>
                The sign-in page is open in your browser.{" "}
                <button type="button" className="link-btn" onClick={() => openOutside(said.url!)}>
                  Open it again
                </button>
              </>
            ) : said?.terminal ? (
              `A Terminal window opened with ${who}'s sign-in. Follow its steps there.`
            ) : said?.command ? (
              <>
                Run <code>{said.command}</code> in Terminal on this computer to sign in.
              </>
            ) : (
              `Sign in opens ${who}'s sign-in page in your browser, or a Terminal window if it has no page.`
            )}
          </small>
        )}
      </span>
      {/* Still there once the work went on elsewhere: otherwise nothing in the session led back to signing it in (Arun, 2026-10-28:
          "iron everything and ensure we are good"). */}
      {mine && latest && (
        <button type="button" className="btn small" disabled={busy} onClick={() => void signIn()}>
          {busy ? "Opening…" : said ? "Sign in again" : "Sign in"}
        </button>
      )}
      {mine && latest && said && again && !handed && (
        <button type="button" className="btn small primary" disabled={sent} onClick={() => void tryAgain()}>
          {sent ? "Sent" : "Try again"}
        </button>
      )}
    </div>
  );
}

/** "Nova", "Nova and Rex", "Nova, Rex and Mira". */
export const listOf = (n: string[]) => (n.length <= 1 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`);

/** One Continue for several stopped at once: each that nothing has moved on since carries on where it left off (audit CREW-23). */
export function ContinueAll({ ctx, stops }: { ctx: Ctx; stops: SessionEvent[] }) {
  const [sent, setSent] = useState(false);
  const open = stops.filter((st) => {
    const lane = st.lane ?? MAIN_LANE;
    return runOf(ctx.state, lane).status !== "running" && !ctx.events.some((e) => e.seq > st.seq && (e.lane ?? MAIN_LANE) === lane && (e.body.type === "instruction" || e.body.type === "run.started" || e.body.type === "run.resume"));
  });
  if (ctx.me.role === "viewer" || !open.length) return null;
  const go = async () => {
    setSent(true);
    const rs = await Promise.all(open.map((st) => ctx.send({ type: "instruct", text: "[session] Carry on where you left off.", ...((st.lane ?? MAIN_LANE) !== MAIN_LANE ? { lane: st.lane! } : {}) })));
    const bad = rs.find((r) => !r.ok);
    if (bad) (setSent(false), ctx.notify(bad.error ?? "Couldn't send that. Try once more."));
  };
  return (
    <button type="button" className="btn small stop-again" disabled={sent} onClick={() => void go()} title="Each picks up where it stopped, with what it already did">
      {sent ? "Continuing…" : open.length === 2 ? "Continue both" : open.length > 2 ? "Continue all" : "Continue"}
    </button>
  );
}

/**
 * In a crew, a teammate's plan left with steps open once its turn is over, said once in the feed under its last turn: "Nova
 * stopped at 3 of 5", with Continue and when (audit CREW-9, 2026-11-04). The plans chip over the box keeps live plans only.
 */
/**
 * A finished turn far from the view, before it is first drawn in full (feed.tsx FeedRow): who answered and every word it wrote,
 * with its steps in words, hidden until found. A long session opens every past turn this way at almost no cost, so the chat's
 * find (and the browser's) reaches the first turn; scrolled near, the turn is drawn as itself (Arun, 2026-12-12: "is there a way
 * we cannot have the past turns be folded away? It is hard to search for things in the past turns").
 */
export const RunSketch = memo(function RunSketch({ item, ctx }: { item: RunItem; ctx: Ctx }) {
  const said = item.messages.map((m) => m.body.text.trim()).filter(Boolean);
  const steps = item.messages.flatMap((m) =>
    m.body.toolCalls.map((c) => {
      let args: unknown = {};
      try {
        args = JSON.parse(c.arguments || "{}");
      } catch {}
      const words = args && typeof args === "object" ? Object.values(args as Record<string, unknown>).filter((v): v is string => typeof v === "string") : [];
      return { verb: c.name, target: words.join(" ").slice(0, 400) };
    }),
  );
  return (
    <div className="rsp rsp-sketch">
      <span className="rsp-avatar" aria-hidden />
      <div className="rsp-main">
        <div className="rsp-head">
          <span className="rsp-who">{agentNameFor(ctx.state, item.lane)}</span>
        </div>
        {said.map((t, i) => (
          <p key={i} className="rsp-sketch-text">{t}</p>
        ))}
        {steps.length > 0 && <FoundSteps groups={[{ key: "steps", steps }]} onFound={() => keepOpen(`${ctx.sid}:${item.lane}:${item.key}`)} />}
      </div>
    </div>
  );
});

export function PlanStopped({ ctx, lane, at }: { ctx: Ctx; lane: string; at: SessionEvent }) {
  const [sent, setSent] = useState(false);
  // The session's own count (projection planDone), which new work for the agent clears: the latest plan in the log came back as
  // "stopped at 4 of 5" after every later turn, long after it was over (2026-11-04 end-to-end check).
  const p = ctx.state.planDone?.[lane];
  const left = p && p.done < p.of ? { done: p.done, total: p.of } : null;
  if (!left || runOf(ctx.state, lane).status === "running" || pendingFor(ctx.state, lane).length) return null;
  const go = async () => {
    setSent(true);
    const r = await ctx.send({ type: "instruct", text: "[session] Carry on where you left off.", ...(lane !== MAIN_LANE ? { lane } : {}) });
    if (!r.ok) (setSent(false), ctx.notify(r.error ?? "Couldn't send that. Try once more."));
  };
  return (
    <div className="plan-stopped">
      <span className="dock-plan-stopped" aria-hidden="true" />
      <span>
        {agentNameFor(ctx.state, lane)} stopped at {left.done} of {left.total}
      </span>
      {ctx.me.role !== "viewer" && (
        <button type="button" className="btn small stop-again" disabled={sent} onClick={() => void go()} title="Picks up where it stopped, with what it already did">
          {sent ? "Continuing…" : "Continue"}
        </button>
      )}
      <Stamp ev={at} />
    </div>
  );
}

/**
 * Continue, where a task stopped: the agent picks up where it left off rather than being sent the whole message again, which
 * redid what was done (Arun, 2026-11-03, after Orca's Continue). The coding tools keep their conversation, so "carry on" is
 * enough. Only on the lane's latest stop, while nothing has been said or started on that lane since: once anyone here continues,
 * or moves on, it goes for everyone. Not for someone who only watches.
 */
export function CarryOn({ ctx, lane, seq }: { ctx: Ctx; lane: string; seq: number }) {
  const [sent, setSent] = useState(false);
  // A stop is a person's (pause, cancel) or a run that ended on an error; the turn's own end just after a person's stop is part of it.
  const stops = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane && (e.body.type === "run.pause" || e.body.type === "run.cancel" || (e.body.type === "run.ended" && e.body.outcome === "error"));
  const latest = ctx.events.findLast(stops)?.seq === seq;
  const since = ctx.events.some((e) => e.seq > seq && (((e.lane ?? MAIN_LANE) === lane && (e.body.type === "instruction" || e.body.type === "run.started" || e.body.type === "run.resume")) || (e.body.type === "instruction" && e.body.handoff?.fromLane === lane)));
  if (ctx.me.role === "viewer" || !latest || since || runOf(ctx.state, lane).status === "running") return null;
  const go = async () => {
    setSent(true);
    const r = await ctx.send({ type: "instruct", text: "[session] Carry on where you left off.", ...(lane !== MAIN_LANE ? { lane } : {}) });
    if (!r.ok) (setSent(false), ctx.notify(r.error ?? "Couldn't send that. Try once more."));
  };
  return (
    <button type="button" className="btn small stop-again" disabled={sent} onClick={() => void go()} title="Picks up where it stopped, with what it already did">
      {sent ? "Continuing…" : "Continue"}
    </button>
  );
}

/**
 * The message an agent stopped on, sent again with one press (2026-11-02 walk-through: a tool that quit as it started left
 * the error and nothing to do but type the message out again). Only on the lane's last stop, and only until something else
 * was said on that lane: by then the person has moved on, or the work was handed to another agent.
 */
export function StoppedAgain({ ctx, lane, seq, label }: { ctx: Ctx; lane: string; seq: number; label?: string }) {
  const latest = ctx.events.findLast((e) => e.body.type === "run.ended" && (e.lane ?? MAIN_LANE) === lane)?.seq === seq;
  const since = ctx.events.some((e) => e.seq > seq && e.body.type === "instruction" && ((e.lane ?? MAIN_LANE) === lane || e.body.handoff?.fromLane === lane));
  const asked = ctx.events.findLast((e) => e.seq < seq && e.body.type === "instruction" && (e.lane ?? MAIN_LANE) === lane);
  const again = asked?.body.type === "instruction" ? asked.body.text.trim() : "";
  // It had done some of the work before it stopped: carried on from there, not started over (Arun, 2026-11-03, after Orca's
  // Continue). Sending the whole message again redid what was done; a tool that quit as it started has nothing to carry on.
  const began = ctx.events.findLast((e) => e.seq < seq && e.body.type === "run.started" && (e.lane ?? MAIN_LANE) === lane)?.seq ?? seq;
  const worked = ctx.events.some((e) => e.seq > began && e.seq < seq && (e.lane ?? MAIN_LANE) === lane && e.body.type === "agent.message" && e.body.toolCalls.length > 0);
  if (worked && agentState(ctx.state, lane, ctx.me.id).retry?.mine) return <CarryOn ctx={ctx} lane={lane} seq={seq} />;
  if (!latest || since || !again || runOf(ctx.state, lane).status === "running") return null;
  return <RetryAction ctx={ctx} lane={lane} text={again} className="btn small stop-again" {...(label ? { label } : {})} />;
}

/**
 * What to do about an agent's error, the same rule for everyone (agent-state.ts retry): whoever is in control of it, and the
 * session's owner, get "Try again" (the owner taking control back first when somebody else has it, as the tip says); everyone
 * else asks them, by name, in the chat (audit B-18: only the person in control saw anything to do).
 */
export function RetryAction({ ctx, lane, text, className, label }: { ctx: Ctx; lane: string; text: string; className: string; label?: string }) {
  const [sent, setSent] = useState(false);
  const now = agentState(ctx.state, lane, ctx.me.id);
  if (now.phase !== "failed" || !now.retry) return null;
  const name = agentNameFor(ctx.state, lane);
  const driver = driverOf(ctx.state, lane);
  if (now.retry.mine) {
    const takeBack = !!driver && driver.id !== ctx.me.id;
    const tryAgain = async () => {
      setSent(true);
      if (takeBack) {
        const t = await ctx.send({ type: "control.force", ...(lane !== MAIN_LANE ? { lane } : {}) });
        if (!t.ok) return void (setSent(false), ctx.notify(t.error ?? "Couldn't take control back. Try once more."));
      }
      const r = await ctx.send({ type: "instruct", text, ...(lane !== MAIN_LANE ? { lane } : {}) });
      if (!r.ok) (setSent(false), ctx.notify(r.error ?? "Couldn't send that again. Try once more."));
    };
    const button = (
      <button type="button" className={className} disabled={sent} onClick={() => void tryAgain()}>
        {sent ? "Sent" : (label ?? "Try again")}
      </button>
    );
    return takeBack ? <Tip label={`Takes control of ${name} back from ${driver!.name.split(/\s+/)[0]} and sends its task again`}>{button}</Tip> : button;
  }
  const who = now.retry.ask;
  const to = Object.values(ctx.state.members).find((m) => !m.removed && m.name.split(/\s+/)[0] === who)?.name ?? who;
  return (
    <button type="button" className={className} disabled={sent} onClick={() => void ctx.send({ type: "say", text: `@${to} could you try ${name} again? It hit an error.`, quiet: true }).then((r) => (r.ok ? setSent(true) : ctx.notify(r.error ?? "Couldn't ask.")))}>
      {sent ? `Asked ${who}` : `Ask ${who} to retry`}
    </button>
  );
}

/** "3 PM" out of a hub line's "Out of usage until 3:00 PM · …": when an agent out of usage is back. */
export const backAtOf = (line: string): string => /\buntil ([^·]+?)\s*(?:·|$)/.exec(line)?.[1]?.replace(/:00(?=\s*[AP]M\b)/i, "") ?? "";

/**
 * Why a turn stopped, as a status line: "stopped · error", which opens what the tool said, whole and copyable, in a small card
 * under it (audit CODE-4 C, Arun 2026-11-04). The words stay out of the chat: a raw stack trace there was five red lines.
 */
/**
 * A turn cut short under its tool (limit-reset.ts cutShort), said quietly: Friday restarting, or the tool's connection dropping. A
 * dropped connection read "Failed · hit an error" in red while its turn waited to carry on (Arun, 2026-12-09: "ironing out any
 * visually or buggy stuff in the coding chats").
 */
export const cutNote = (error: string | undefined, name: string, latest: boolean): string =>
  /disconnected\. It carries on/.test(error ?? "")
    ? latest
      ? `${name} lost its connection here. It carries on from where it was as soon as it's back.`
      : `${name} lost its connection here, and carried on below.`
    : latest
      ? `Friday restarted here. ${name} carries on from where it was as soon as it's back.`
      : `Friday restarted here, and ${name} carried on below.`;

export function ErrorLine({ error, name }: { error: string; /** Whose error: the line reads "Rio hit an error · too many requests". */ name: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      wrap.current?.querySelector<HTMLElement>(".rsp-err-line")?.focus();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => (document.removeEventListener("mousedown", away), document.removeEventListener("keydown", esc));
  }, [open]);
  const text = error.trim() || "It stopped without saying why.";
  return (
    <div className="rsp-err" ref={wrap}>
      <button type="button" className="rsp-err-line" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)} data-tip="What it said when it stopped">
        {/* The kit's Response Stream failed state (kit experiment): the red Failed badge first. */}
        <span className="kit-fail">Failed</span>
        <span className="rsp-err-message">{name} hit an error · {plainError(error)}</span>
        <span className="rsp-err-more">Details</span>
        <InfoIcon className="size-3.5" aria-hidden />
      </button>
      {open && (
        <div className="rsp-err-pop" role="dialog" aria-label="What it said when it stopped">
          <pre>{text}</pre>
          <div className="rsp-err-foot">
            <button
              type="button"
              className="btn small"
              onClick={() =>
                void navigator.clipboard?.writeText(text).then(
                  () => (setCopied(true), setTimeout(() => setCopied(false), 1500)),
                  () => {},
                )
              }
            >
              <Icon name={copied ? "check" : "copy"} size={13} />
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * An own model's older turns compacted into a summary (agent/compact.ts; the mock's 1A and 1B): how many, from how big to how big,
 * with which model, and the summary one press away, with Undo (the full history sent again from the next turn) and its settings.
 */
export function CompactLine({ ctx, ev, lane }: { ctx: Ctx; ev: SessionEvent; lane: string }) {
  const b = ev.body as Extract<EventBody, { type: "context.compacted" }>;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const undone = ctx.events.some((e) => e.body.type === "context.restored" && e.body.of === ev.seq);
  const newer = ctx.events.some((e) => e.seq > ev.seq && (e.lane ?? MAIN_LANE) === lane && e.body.type === "context.compacted" && !!e.body.summary);
  const sections = summarySections(b.summary ?? "");
  const who = b.model ? ownModelName(b.model) : "";
  const undo = async () => {
    setBusy(true);
    await fetch(`/api/sessions/${encodeURIComponent(ctx.sid)}/compact?invite=${encodeURIComponent(ctx.invite)}`, { method: "POST", headers: { "content-type": "application/json", "x-friday-local": "1" }, body: JSON.stringify({ lane, undo: ev.seq }) }).catch(() => null);
    setBusy(false);
  };
  return (
    <div className={`compact-line${open ? " open" : ""}${undone ? " undone" : ""}`} role="group" aria-label={`Compacted ${b.turns ?? 0} turns`}>
      <div className="compact-line-row">
        <Icon name="collapseAll" size={13} />
        <span className="compact-line-what">
          <b>Compacted {b.turns ?? 0} turn{b.turns === 1 ? "" : "s"}</b>
          <span>
            {kTokens(b.before)}
            {b.after ? ` to ${kTokens(b.after)}` : ""} tokens{who ? `, with ${who}` : ""}
            {undone ? " · undone" : ""}
          </span>
        </span>
        <button type="button" className="link-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Hide summary" : "View summary"}
        </button>
      </div>
      {open && (
        <div className="compact-sum">
          {sections.map((sct) => (
            <div key={sct.title} className="compact-sum-sec">
              <h4>{sct.title}</h4>
              {sct.lines.length > 1 || /^(done|next)$/i.test(sct.title) ? (
                <ul>
                  {sct.lines.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              ) : (
                <p>{sct.lines[0]}</p>
              )}
            </div>
          ))}
          <div className="compact-sum-acts">
            {!undone && !newer && (
              <button type="button" className="btn small" disabled={busy} onClick={() => void undo()}>
                Undo compact
              </button>
            )}
            <button type="button" className="btn small" onClick={() => openSettings("own-models")}>
              Compact settings
            </button>
          </div>
          <p className="compact-sum-note">Undo sends the full history again from the next turn. The turns stay in the thread either way.</p>
        </div>
      )}
    </div>
  );
}

/** An own model's name from its id (own:<user>:<entry>): the name it was saved under, else its entry. */
export function ownModelName(id: string): string {
  const entry = id.split(":").pop() ?? id;
  return ownNames.get(entry) ?? (id.startsWith("own:") ? "your model" : id);
}

/** Own models' names by entry, filled once from Settings › Your models' list (runner own models). */
export const ownNames = new Map<string, string>();

if (typeof fetch === "function" && typeof window !== "undefined" && isLocal())
  void fetch("/api/runner/models.own.list", { method: "POST", headers: { "content-type": "application/json", "x-friday-local": "1" }, body: "{}" })
    .then((r) => (r.ok ? (r.json() as Promise<{ models?: { id: string; name: string }[] }>) : null))
    .then((j) => j?.models?.forEach((m) => ownNames.set(m.id, m.name)), () => {});

/** An own model's "Out of room" end (agent/window.ts roomError): how many tokens were asked, and its window. */
export const ROOM = /^Out of room: ([\d,]+) tokens asked, and its window is ([\d,]+|smaller)/;

export const kTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, "")}k` : String(n));

/**
 * Card 1C of the local-models mock (HANDOFF-local-models-2026-11-28): the model ran out of room even after Friday fitted the
 * history to its window and sent the step once more. Says by how much, with a bar, and offers what would help: a bigger window
 * (Settings, Your models). Hide folds it to its one line.
 */
export function RoomCard({ ev, error, name }: { ev: SessionEvent; error: string; name: string }) {
  const [hidden, setHidden] = useState(false);
  const m = ROOM.exec(error);
  const asked = m ? Number(m[1]!.replace(/,/g, "")) : 0;
  const window = m && m[2] !== "smaller" ? Number(m[2]!.replace(/,/g, "")) : 0;
  if (hidden)
    return (
      <Notice ev={ev} icon={XIcon} tone="danger">
        {name} ran out of room · {kTokens(asked)} tokens asked{window ? `, its window is ${kTokens(window)}` : ""}
      </Notice>
    );
  return (
    <div className="room-card" role="group" aria-label={`${name} ran out of room`}>
      <div className="room-card-head">
        <XIcon className="size-3.5" aria-hidden />
        <b>{name} ran out of room</b>
      </div>
      <div className="room-card-line">
        {kTokens(asked)} tokens asked{window ? `, its window is ${kTokens(window)}` : ""}
      </div>
      {window > 0 && (
        <div className="room-card-bar" aria-hidden>
          <i style={{ width: `${Math.min(100, (window / Math.max(asked, window)) * 100)}%` }} />
          <em style={{ left: `${Math.min(100, (window / Math.max(asked, window)) * 100)}%` }} />
        </div>
      )}
      <p className="room-card-why">Friday trimmed the conversation and tried again. It's still too big.</p>
      <div className="room-card-acts">
        <button type="button" className="btn small primary" onClick={() => openSettings("own-models")}>
          Raise its window
        </button>
        <button type="button" className="btn small" onClick={() => setHidden(true)}>
          Hide
        </button>
      </div>
    </div>
  );
}

/** Who an agent out of usage can pass its work to now, and the press that does it (the turn's primary action). */
export type LimitPass = { name: string; mark: ReactNode; go: () => void };

/**
 * A turn that ran out of usage, said once on one line: until when, what happens then, and who could take it now, with that as
 * the primary action (audit CODE-5 A, Arun 2026-11-04: it said "no other agent here could take it" while suggesting Codex, and
 * "carries on at 3:00 PM" twice).
 */
/** Which allowance ran out, in the tool's own words ("5-hour limit reached"), for the card's second line; "" when it doesn't say. */
export function limitKind(error: string | undefined): string {
  const e = error ?? "";
  if (/(?:5|five)[- ]hour limit/i.test(e)) return "5-hour limit";
  if (/weekly limit/i.test(e)) return "Weekly limit";
  if (/session limit/i.test(e)) return "Session limit";
  if (/credit balance is too low|out of (?:credits|extra usage)/i.test(e)) return "Out of credits";
  return "";
}

export function LimitNote({ ctx, lane, resetsAt, canSteer, pass = null, why = "" }: { ctx: Ctx; lane: string; resetsAt: number | null; canSteer: boolean; pass?: LimitPass | null; /** The run's error, for which allowance it was. */ why?: string | undefined }) {
  const due = ctx.state.resumes?.[lane];
  const tool = ctx.state.engines[lane]?.tool;
  const who = tool ? ENGINE_NAMES[tool] : agentNameFor(ctx.state, lane);
  // Another of its tool's accounts here with room, on the open-source app, for my own agent: carrying on there, the same
  // conversation, is one press (T3 Code and Orca offer the switch at a limit; neither switches by itself, nor does Friday).
  // Not on Friday or Friday Team, where a seat is one person's and the run's own message doesn't suggest it either (runner.ts).
  const accts = useLaneAccounts(ctx, lane, canSteer && isLocal());
  const [moving, setMoving] = useState(false);
  const other = canSteer && isLocal() && accts ? nextFreeAccount(accts.accounts, accts.current) : null;
  const moveBtn = other && (
    <button
      type="button"
      className="btn small primary"
      disabled={moving}
      onClick={() => {
        setMoving(true);
        void moveLaneAccount(ctx, lane, other, true).finally(() => setMoving(false));
      }}
    >
      Continue on {other.label}
    </button>
  );
  const send = async (cmd: Record<string, unknown>) => {
    const r = await ctx.send(cmd);
    if (!r.ok) ctx.notify(r.error ?? "Couldn't do that. Try again.");
  };
  // Already handed on since it ran out (by Friday on its own, limit-handoff.ts, or by somebody): where the work went, not a choice.
  const ended = ctx.events.findLast((e) => e.body.type === "run.ended" && (e.lane ?? MAIN_LANE) === lane)?.seq ?? 0;
  const handed = ctx.events.findLast((e) => e.seq > ended && e.body.type === "instruction" && e.body.handoff?.fromLane === lane);
  if (handed?.body.type === "instruction" && handed.body.handoff)
    return (
      <div className="limit-note" role="status">
        <ClockIcon className="size-4" />
        {/* The same sentence as a crew mate's switch to its backup (limit-words.ts). */}
        <span>{limitLine({ out: who, until: resetsAt ? clockUntil(resetsAt) : null, carrier: handed.body.handoff.toName })}</span>
      </div>
    );
  const passBtn = pass && (
    <button type="button" className={other ? "btn small" : "btn small primary"} onClick={pass.go}>
      <span className="limit-pass-mark" aria-hidden>
        {pass.mark}
      </span>
      Pass to {pass.name}
    </button>
  );
  const until = due?.at ?? resetsAt;
  // A small card (the redesign of 2026-11-27): until when on its first line, which allowance and what happens then on the second,
  // and Don't carry on as a button of its own, where it was underlined text under the sentence.
  const kind = limitKind(why);
  if (due)
    return (
      <div className="limit-card" role="status">
        <ClockIcon aria-hidden="true" />
        <div className="limit-words">
          {/* Its tool didn't say when the limit lifts: the time is Friday's next try, not the reset (agent-mesh.ts onLimit). */}
          <span className="limit-title">{resetsAt ? `Out of usage until ${clockTime(until!)}` : `Out of usage. Trying again at ${clockTime(until!)}`}</span>
          <span className="limit-why">
            {kind ? `${kind} on ${who}. ` : ""}
            {kind ? "It carries" : "Carries"} on by itself then{due.by !== ctx.me.id ? `, as ${due.byName.split(/\s+/)[0]} set it` : ""}
            {other ? <>, or continue on your {other.label} account now.</> : pass ? <>, or pass it to {pass.name} now.</> : "."}
          </span>
        </div>
        {canSteer && (
          <div className="limit-actions">
            <button type="button" className="btn small limit-dont" onClick={() => void send({ type: "resume.cancel", lane })}>
              Don't carry on
            </button>
            {passBtn}
            {moveBtn}
          </div>
        )}
      </div>
    );
  const back = resetsAt !== null && resetsAt <= Date.now();
  // A crew mate whose switch to its fallback waits on you: the card at the foot of its chat asks it (TeammatePage.tsx MateSwitchAsk), once.
  if (ctx.state.options.team && ((a) => !!a && a.sid === ctx.state.id && a.lane === lane)(mateOn(lane)?.switchAsk)) return null;
  const next = other ? `Continue on your ${other.label} account now${pass ? `, pass it to ${pass.name}` : ""}, or have it` : pass ? `Pass it to ${pass.name} now, or have it` : null;
  return (
    <div className="limit-card">
      <ClockIcon aria-hidden="true" />
      <div className="limit-words">
        <span className="limit-title">{back ? "It should be back" : resetsAt ? `Out of usage until ${clockTime(resetsAt)}` : "Out of usage on its account"}</span>
        <span className="limit-why">
          {back
            ? `${who} was out of usage until ${clockTime(resetsAt)}.`
            : `${kind ? `${kind} on ${who}. ` : ""}${next ? `${next} ${resetsAt ? "carry on then" : "try again in an hour"}.` : isLocal() ? `Hand the work to another agent, have it ${resetsAt ? "carry on here then" : "try again in an hour"}, or sign it in as another account.` : `Hand the work to another of your agents, have it ${resetsAt ? "carry on here then" : "try again in an hour"}, or add extra usage or credits to its account.`}`}
        </span>
      </div>
      {canSteer && (
        <div className="limit-actions">
          <button
            type="button"
            className="btn small"
            onClick={() =>
              void send(back ? { type: "instruct", lane, text: "Carry on with the task where you left off; don't start over." } : { type: "resume.at", lane, at: resetsAt ?? Date.now() + 3_600_000 })
            }
          >
            {back ? "Carry on now" : resetsAt ? `Carry on at ${clockTime(resetsAt)}` : "Try again in an hour"}
          </button>
          {!back && passBtn}
          {!back && moveBtn}
        </div>
      )}
    </div>
  );
}

/** An error's `commands` as code, the way the tools write them, rather than with their backticks showing. */
export function withCode(text: string) {
  return text.split(/`([^`\n]+)`/).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));
}

/** "3:00 PM" today, "Tue 3:00 PM" on another day. */
export function clockTime(t: number): string {
  const today = new Date(t).toDateString() === new Date().toDateString();
  return (today ? clock : clockOnDay).format(t);
}

/**
 * Files in this lane's diff that another lane has also changed.
 *
 * Keyed by path so the diff header can say it beside the file it is about.
 * Said as "Review also changed this" rather than repeating the path, which
 * is already the thing it sits next to.
 */
export function contendedPaths(state: SessionState, lane: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of collisionsFor(state, lane)) {
    const others = [...new Set(c.claims.filter((x) => x.lane !== lane).map((x) => (state.lanes.some((l) => l.id === x.lane) || x.lane === MAIN_LANE ? agentNameFor(state, x.lane) : "another lane")))];
    out[c.path] = `${others.join(", ")} also changed this`;
  }
  return out;
}

export const truncate = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** Shell commands in these steps whose most recent attempt failed. */
/** The site a reply's browsing needs the person signed in to (browser-screen.ts askSignIn) and when it asked, the latest such step's. */
export function signInOf(calls: readonly { id: string; name: string }[], results: Map<string, Ev<"tool.result">>): { host: string; at: number } | null {
  for (const c of [...calls].reverse()) {
    if (!isBrowserTool(c.name)) continue;
    const r = results.get(c.id);
    const out = r?.body.output ?? "";
    const host = out.startsWith(SIGN_IN_MARK) ? out.slice(SIGN_IN_MARK.length).trim().split(/\s/)[0]!.replace(/\.$/, "") : "";
    if (host) return { host, at: r!.ts };
  }
  return null;
}

export function failingCommands(messages: Ev<"agent.message">[], results: Map<string, Ev<"tool.result">>): { command: string; output: string }[] {
  const last = new Map<string, { command: string; output: string; failed: boolean }>();
  for (const m of messages)
    for (const c of m.body.toolCalls) {
      if (c.name !== "run_command" && c.name !== "shell") continue;
      const r = results.get(c.id);
      if (!r || r.body.interrupted) continue;
      // Friday's own command that never ran (waiting on a person's yes, told no, a machine that didn't answer) has nothing to fix.
      const failed = commandFailed(r.body);
      if (failed === null) continue;
      let command = "";
      try {
        command = String((JSON.parse(c.arguments || "{}") as { command?: unknown }).command ?? "").trim();
      } catch {
        continue;
      }
      // The same command run again (only its output trimmed: "| tail -40") is the same one: its last try is what stands.
      // Run again with a variable set first (`REDIS_URL=… npm test …` after a bare `npm test …` failed for want of it) is the same
      // check too: its pass stands, where the old failure stayed up as "failed · Fix it" under a reply that said it passed.
      if (command) last.set(commandKey(command).replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/, ""), { command, output: r.body.output, failed });
    }
  return [...last.values()].filter((c) => c.failed).map(({ command, output }) => ({ command, output }));
}

/** The instruction behind "Fix it": what failed, the end of what it printed, and what done looks like. */
export function fixFailuresText(failing: { command: string; output: string }[]): string {
  const parts = failing.slice(0, 4).map((f) => {
    // The shell's answer starts with the command line itself; it is already said above the block.
    const lines = f.output.split("\n");
    if (lines[0]?.trim() === `$ ${f.command}`) lines.shift();
    const tail = lines.slice(-40).join("\n").trim();
    return `$ ${f.command}\n\`\`\`\n${tail.slice(-3000)}\n\`\`\``;
  });
  return `${failing.length === 1 ? "This command is still failing" : "These commands are still failing"}:\n\n${parts.join("\n\n")}\n\nFind the cause, fix it, and run ${failing.length === 1 ? "it" : "them"} again until ${failing.length === 1 ? "it passes" : "they pass"}. Don't skip or disable anything to get there.`;
}

// ── diffs ─────────────────────────────────────────────────────────────

/** The Jump menu's places, by the key after g that goes there. */
export const JUMP_ICON: Record<JumpPlace["key"], IconName> = { q: "help", f: "x", d: "file", r: "check", m: "message" };

/** Undo belongs to the same people who can stop a run: whoever is driving it, or an owner. */
export function canUndo(ctx: Ctx, lane: string): boolean {
  return ctx.me.role === "owner" || driverOf(ctx.state, lane)?.id === ctx.me.id;
}

/** How a review is sent: straight to the agent, as a suggestion to whoever drives, or not at all. */
export type ReviewVia = "instruct" | "suggest" | null;

export function reviewVia(state: SessionState, me: Member, lane = MAIN_LANE): ReviewVia {
  // Someone else's own plan takes their work alone (own-plan.ts): a review of it goes to them as a suggestion.
  const e = state.engines[lane];
  if (ownPlan(e) && e.hostId !== me.id) return can(state, me.id, "suggest") ? "suggest" : null;
  const driver = driverOf(state, lane);
  if (driver?.id === me.id || (!driver && canDriveLane(state, me.id, lane))) return "instruct";
  return can(state, me.id, "suggest") ? "suggest" : null;
}

export type Note = { comment: LineComment; editing: boolean };

/**
 * Which files of a diff have been read, remembered.
 *
 * Keyed by path and by the size of the change, so a file the agent touches
 * again comes back unticked: what was reviewed is a particular version of it.
 * Kept in this browser only — it is a reader's bookmark, not a fact about the
 * session — and trimmed, so it cannot grow for ever.
 */
export const VIEWED_KEY = "mpa.viewed";

export const viewedSig = (f: DiffFile) => `${f.path}#${f.additions}/${f.deletions}/${f.patch.length}`;

export function readViewed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(VIEWED_KEY) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function useViewed() {
  const [seen, setSeen] = useState<Set<string>>(() => new Set(readViewed()));
  // The same files are listed in the chat and in the Diff panel: a tick in one is a tick in the other.
  useEffect(() => {
    const on = () => setSeen(new Set(readViewed()));
    window.addEventListener("friday:viewed", on);
    return () => window.removeEventListener("friday:viewed", on);
  }, []);
  const set = (sig: string, on: boolean) => {
    const next = new Set(seen);
    if (on) next.add(sig);
    else next.delete(sig);
    setSeen(next);
    try {
      localStorage.setItem(VIEWED_KEY, JSON.stringify([...next].slice(-400)));
      window.dispatchEvent(new Event("friday:viewed"));
    } catch {
      // Private mode: the ticks last until the panel closes, which is still useful.
    }
  };
  return { seen, set };
}

/** Unified or split, as this reader last left it. */
export const DIFF_MODE_KEY = "friday.diff.mode";

export function readMode(): DiffMode {
  try {
    return localStorage.getItem(DIFF_MODE_KEY) === "split" ? "split" : "unified";
  } catch {
    return "unified";
  }
}

/**
 * Change lists in the chat opened by hand, by what they hold: one starts closed (Arun, 2026-10-18: fifty-nine files pushed the
 * messages around it out of sight) and stays open while the chat redraws once opened.
 */
export const openDiffs = new Set<string>();
