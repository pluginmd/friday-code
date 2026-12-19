import { AGENT_DRAG, catchUpIndex, firstUnread, maxColumns, unreadByLane } from "../agentNav.js";
import { linksInstead, drivingLane } from "../group-data.js";
import { ALL, agentKey, focusAgent, jumpToNeeds, markSeen, nextKey, openedAt, useAgents, useFocusedAgent, useSeen } from "../agentFocus.js";
import { type AgentView } from "../../agents.js";
import { ChatFind } from "../ChatFind.js";
import { ChevronRightIcon, CrownIcon, SparklesIcon } from "lucide-react";
import { ContextGauge } from "../gauge.js";
import { ContextMenu, MenuButton, relTime, useConfirm } from "../ui.js";
import { Conversation, ConversationContent, ConversationEmptyState, ConversationScrollButton } from "@/components/ai-elements/conversation";
import { CrewTalk, type TalkEntry } from "../crew-talk.js";
import { CrewTyping, CrewWorkLine, Face, MateChatTop, MateSwitchCard, RoomIntro, RoomsNow, type TalkPiece, TeamRun, TeammateHeader, ThreadChip, ThreadHost, TypingRow, foldTeamTalk, forgetLaneRuns, isAgentTalk, learnLanes, mateOn, mergeSends, noteLaneRuns, pieceOf, plumbing, quietCheckIns, teamEmpty, teamEventKind, threadLaneOf, useLiveHere, useMateTab, useTeamVersion } from "../Teammates.js";
import { TalkGroup } from "../talk-group.js";
import { CrewWaiting, DraftCard } from "../crew-waiting.js";
import { ENGINE_NAMES, type EngineTool, MAIN_LANE, type Member, type PresenceMember, type SessionEvent } from "../../types.js";
import { EngineMark } from "../AgentSwitch.js";
import { FridayFace, agentLook, laneLabel } from "../handoff-ui.js";
import { FridayTui } from "../Tui.js";
import { GoalPill } from "../GoalPill.js";
import { Guard } from "../guard.js";
import { Icon, type IconName } from "../icons.js";
import { IdeChatContext, getMode } from "../ide/mode.js";
import { type Identity } from "../storage.js";
import { LaneTui, TERMINAL_TOOLS, friday, handBackWhenDone, handingBack, hasShells, openLaneTerminal, preferFriday, useTuiView, warmLaneTerminal } from "../Terminal.js";
import { type LeadInfo, blockFor, isLive, isPersonsWord, isWaiting, leadAnswers, nudgedRepeats, roomAsks, roomRunKind, switchedAfter, turnsFor, workflowChatter } from "../team-room.js";
import { type McpPublic } from "../../mcp-types.js";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { NOTE_TYPES, hiddenNotes } from "../../session-notes.js";
import { type OrderInfo, finishingOrder, heldOrder, roomOrder } from "../agent-order.js";
import { PatchSource } from "../patchSource.js";
import { PinBar } from "../PinBar.js";
import { type Plan } from "../../plan-types.js";
import { RaceCard, raceLanes } from "../Race.js";
import { type ReactNode, Suspense, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Send } from "../useSession.js";
import { type SessionState, can, driverOf, handedOn as handedLane, pendingFor, questionsTo, runOf } from "../../session/projection.js";
import { StartingLaneTab } from "../Lanes.js";
import { StateRing } from "../presence.js";
import { SubagentsDock } from "../Subagents.js";
import { type TaskAction } from "../AgentTalk.js";
import { TeamBanner } from "../TeamControls.js";
import { WorkflowAsks } from "../WorkflowAsks.js";
import { Working } from "../Response.js";
import { agentNameFor, laneNamesFrom } from "../agent-name.js";
import { askIosPreview, isLocalUrl, lookedAtOnly, lookOf, openInPreview, pageAppears, servedUrlIn, setPageLooker } from "../previewBus.js";
import { checkpointsByMessage, isSetAside, rewindsIn, undoneRuns } from "../../rewind.js";
import { cn } from "@/lib/utils";
import { createPortal } from "react-dom";
import { dayBreaks } from "../team-status.js";
import { eventsAfter, useLogFold, useLogMemo } from "../log-memo.js";
import { followTarget, openingTarget } from "../follow-target.js";
import { hostApi, installedOn } from "../local.js";
import { huddlesIn } from "../Huddle.js";
import { initials, tabOwner, tabRing, tabState, tabWords, tabsThatFit } from "../agent-tab.js";
import { isCodeChat } from "../ide/code-chats.js";
import { codeTalkKind, foldsCodeTalk } from "../code-talk.js";
import { lazy } from "react";
const SecondWriterOffer = lazy(() => import("../second-writer-offer.js"));
const OldLaneMove = lazy(() => import("../group-strip.js").then((m) => ({ default: m.OldLaneMove })));
const TaskFromCard = lazy(() => import("../group-strip.js").then((m) => ({ default: m.TaskFromCard })));
import { agentsOf, leadOf, oldMultiLane } from "../../orchestration.js";
import { isLocal } from "../edition.js";
import { jumpPlaces } from "../../session-line.js";
import { limitHit } from "../../limit-reset.js";
import { quickConnect, startingOn, useStarting } from "../quickConnect.js";
import { revertTo } from "../smartReach.js";
import { runMood } from "../Mascot.js";
import { runnableQueue } from "../../held.js";
import { shipPlan } from "../../ship-plan.js";
import { shortTokens } from "../../tool-usage.js";
import { splitTools } from "../engines.js";
import { startOf, whyRun } from "../../run-why.js";
import { subModelWords } from "../../sub-model.js";
import { subTasksIn } from "../Tasks.js";
import { tabListKeys, useRovingTabs } from "../roving.js";
import { teamsIn } from "../team-thread.js";
import { threadsOf } from "../team-threads.js";
import { useCrewAddRows } from "../crew-add-local.js";
import { useDocked } from "../decision-dock-store.js";
import { NowRow } from "./now-row.js";
import { useModelLaneRows } from "../model-lane-add.js";
import { useNear } from "../feed-near.js";
import { heightOf, watchHeight, widthOf } from "../feed-heights.js";
import { visibleComposer } from "../prefill.js";
import { Ctx, Ev, FEED_WINDOW, FIRST_WINDOW, FeedFilter, FeedItem, GroupFold, JUMP_MENU, MORE_W, PHONE_SWITCH, ROW_ALL, RunItem, ShipCard, Stream, feedKey, foldAllowed, foldNotes, group, jumpTo, rowStamp, sessionDock, tabIntoView, textWidth, typingOf, widths } from "./fold.js";
import { JUMP_ICON, PlanStopped, RunBlock, RunSketch, backAtOf, reviewVia, sentAt } from "./run-block.js";
/** The newest rows are always drawn in full; a finished turn older than these starts as its sketch until it comes near the view. */
const SKETCH_AFTER = 20;
import { QuoteBox, QuoteSelection, deliveredIn, stillPending, waitsOnPerson } from "./messages.js";
import { sameSent, sentMessages, type SentMessage } from "../sent-messages.js";
import { dropSent, publishSent } from "../sent-store.js";
import { AskLane, Stamp, askLane, reconnectLane, reconnecting, smartSwitch } from "./notices.js";
import { CONNECT_RETRIES_MS, connectDone, connectFailed, laneConnect, retryDue } from "../lane-connect.js";
import { EventItem } from "./event-item.js";
import { AgentState, TabName } from "./flow.js";
import { DecisionDock, MergedCard, ProposedTeam, RaceColumn, RoomPlanStrip } from "./shared.js";
import { AllowedLine, PermissionCard } from "./permissions.js";
import { AskCard, ChatQuestion, FeedQuestion, LivePlan, PlanApproval, QueuedInstructions, Redirects } from "./plan-queue.js";
import { Composer } from "./composer.js";

// Drawn again only when what it is given changes (SessionView keeps that steady): the session screen redrawn for something of its
// own, the thread card docking beside the chat as the sidebar folds or opens, drew every row of the feed again (Arun, 2026-12-06:
// "the whole app is laggy when i close and open the side bar when im working in a thread").
export const Activity = memo(ActivityFeed);

export function ActivityFeed({
  /** How far this person had read when they opened the room: the "new since you looked" line sits after it. */
  seenSeq,
  readers,
  merged,
  onPlayBack,
  replayLink,
  plan,
  solo,
  soloSure,
  connections,
  state,
  me,
  events,
  streams,
  send,
  sid,
  invite,
  notify,
  identity,
  onOpen,
  onConnect,
  agents,
  presence,
  live,
  replaying = false,
  pin,
  secondary = false,
  onFocusLane,
  onCloseColumn,
  onPickLane,
  otherLanes,
  under,
  split,
}: {
  /** The session's status bar: the Jump menu and the context gauge go there instead of under the box. */
  under?: HTMLElement | null;
  /** Two agents' chats side by side (SessionView): offered in an agent tab's menu. `toggle(lane)` opens that agent beside the one in view. */
  split?: { on: boolean; can: boolean; toggle: (lane?: string) => void };
  /** Which agent this column shows is chosen from its header; picking the other column's agent swaps the two. */
  onPickLane?: (lane: string) => void;
  /** The agents the other columns show, so the list can say so. */
  otherLanes?: string[];
  /** Show only this agent, and write only to it: one column of a split chat. */
  pin?: string;
  /** The second column: leaves out what the first already does for the whole session. */
  secondary?: boolean;
  /** This column was used, so the panels beside it should follow its agent. */
  onFocusLane?: (lane: string) => void;
  /** Close this column and go back to one view. */
  onCloseColumn?: () => void;
  plan: Plan;
  solo?: boolean;
  soloSure?: boolean;
  connections: McpPublic[];
  state: SessionState;
  me: Member;
  events: SessionEvent[];
  /** What each agent is typing right now, by lane. */
  streams: Record<string, Stream>;
  /** Wound back: the feed is history, so there is nothing to write into. */
  replaying?: boolean;
  seenSeq?: number;
  readers?: { id: string; name: string; path: string; line: number }[];
  /** The pull request this session opened has merged: the last card. */
  merged?: { url: string; at: number } | null;
  /** Open the History panel and play the session from the start. */
  onPlayBack?: () => void;
  /** The recording's link, for the card at the end. */
  replayLink?: string;
  send: Send;
  sid: string;
  invite: string;
  notify: (m: string) => void;
  identity: Identity;
  onOpen?: (what: "files" | "tree" | "preview", picked?: boolean) => void;
  onConnect?: (lane: string, tool?: EngineTool | "", from?: string) => void;
  agents?: AgentView[];
  presence?: PresenceMember[];
  /** What each lane's tool is doing in its own screen, from its hooks (useSession `live`). */
  live?: Record<string, { state: "working" | "waiting" | "ready"; step?: string; at: number }>;
}) {
  const [filter, setFilter] = useState<FeedFilter>("all");
  /** Where the feed was opened back to (a seq), past its newest FEED_WINDOW items; null shows only those. */
  const [from, setFrom] = useState<number | null>(null);
  // Redrawn as the crew changes: the feed names and draws teammates from it (Teammates.tsx).
  useTeamVersion();
  // With more than one lane running, the feed is unreadable as one column. Which agent is in view is the page's one
  // choice (agentFocus.ts): the rail, the box, the panels and the keys all read and set the same one. A column of a split
  // keeps to its own agent.
  const focusedHere = useFocusedAgent(sid);
  const laneFilter = pin ?? focusedHere;
  // The tab a teammate's page is on: its chat, or its Activity, Settings and the rest (TeammatePage.tsx).
  const mateTabNow = useMateTab(laneFilter);
  const mateTab = state.options.team && laneFilter !== ALL ? mateTabNow : "chat";
  // Whether the feed is at its end, following new work, or someone has moved up to read (the All agents order waits for them).
  const [following, setFollowing] = useState(true);
  const setLaneFilter = useCallback((lane: string) => (pin ? undefined : focusAgent(sid, lane)), [pin, sid]);
  // A crew mate's thread always opens on that crew mate, never on a room's view of one.
  const threadLane = state.options.team ? threadLaneOf(sid) : null;
  useEffect(() => {
    if (threadLane && laneFilter === ALL) setLaneFilter(threadLane);
  }, [threadLane, laneFilter, setLaneFilter]);
  // The header shows All and as many agents as fit (at most SHOWN); the rest wait behind the "+N" button.
  const SHOWN = 6;
  // Not a main lane that only reads, in a thread switched the old way (orchestration.ts mainReads).
  let everyone = agentsOf(state);
  // The team (teammates.ts): its main lane is the room itself, nobody's agent, so only the teammates have tabs.
  if (state.options.team) everyone = state.lanes.map((l) => l.id);
  // A coding agent pressed in from this page: a tab from that moment, which starts until its runner attaches.
  const startingNow = useStarting(sid);
  const startingAhead = startingNow.filter((s) => !s.lane || !everyone.includes(s.lane));
  // Each agent's state from the one place that works it out (agents-hub.ts, via the session view), and how much of its
  // work this person hasn't seen: what the rail shows on every tab, so nobody has to open a panel to know who wants them.
  const hubAgents = useAgents();
  const statusOf = (id: string) => hubAgents.find((a) => a.lane === id);
  const needs = pin ? [] : hubAgents.filter((a) => a.needsYou);
  const seen = useSeen(sid);
  // Where this page came in, shared by every column of a split, so an agent dropped into a new column still has its unread work.
  const openSeq = openedAt(sid, events.at(-1)?.seq ?? 0);
  const lastSeqNow = events.at(-1)?.seq ?? 0;
  const unread = useMemo(() => unreadByLane(events, seen, openSeq, me.id), [events, seen, openSeq, me.id]);
  // Coming to an agent with work you haven't seen: its feed opens at the first of it, under a "New since you looked" line
  // of its own (Arun, 2026-10-18), rather than at the bottom with the count gone and no telling where the new part began.
  // Taken as the agent comes into view, before its work is marked seen, and kept until another agent is chosen.
  const catchUp = useRef<{ lane: string; seq: number } | null>(null);
  /** This chat's own section: where Details' Messages list looks for its rows (sent-store.ts). */
  const sectionRef = useRef<HTMLElement>(null);
  const cameTo = useRef<string | null>(null);
  // Opened back to an older point by a jump (jumpTo), from anywhere in the app.
  useEffect(() => {
    const open = (e: Event) => {
      // A bare number opens every chat back to it; `{ seq, column }` only the chat in that column (jump-to-seq.ts).
      const d = (e as CustomEvent<number | { seq: number; column?: Element | null }>).detail;
      const seq = typeof d === "number" ? d : d.seq;
      if (typeof d === "object" && d.column && sectionRef.current && !d.column.contains(sectionRef.current) && !sectionRef.current.contains(d.column)) return;
      setFrom((cur) => Math.min(cur ?? Infinity, Number(seq)));
    };
    addEventListener("friday:feed-from", open);
    return () => removeEventListener("friday:feed-from", open);
  }, []);
  // Another agent's feed, or another filter, starts at its newest again.
  const windowOf = `${sid}|${laneFilter}|${filter}`;
  const windowFor = useRef(windowOf);
  if (windowFor.current !== windowOf) {
    windowFor.current = windowOf;
    if (from !== null) setFrom(null);
  }
  if (cameTo.current !== laneFilter) {
    cameTo.current = laneFilter;
    const at = laneFilter !== ALL && (unread[laneFilter] ?? 0) > 0 ? firstUnread(events, laneFilter, seen[laneFilter] ?? openSeq, me.id) : null;
    catchUp.current = at === null ? null : { lane: laneFilter, seq: at };
  }
  const inView = laneFilter === ALL ? everyone.join(",") : laneFilter;
  useEffect(() => {
    if (replaying) return;
    const mark = () => {
      if (document.hidden) return;
      for (const l of inView.split(",")) markSeen(sid, l, lastSeqNow);
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [inView, lastSeqNow, sid, replaying]);
  // As many agents as the bar's width takes (at most SHOWN), the rest behind +N: each tab is a card now, its width its name's
  // or its state's, so the count is worked out from those rather than fixed. Which ones stay in sight goes by what matters
  // now: the one you are looking at, then any that need you, then the ones at work; they keep their places in the row, so a
  // tab never jumps along it as its agent changes state.
  const [fit, setFit] = useState(SHOWN);
  const shownN = fit === ROW_ALL ? everyone.length : Math.min(SHOWN, fit);
  const urgency = (id: string) => (id === laneFilter ? 0 : statusOf(id)?.needsYou ? 1 : statusOf(id)?.status === "working" ? 2 : 3);
  const ranked = everyone.map((id, i) => ({ id, i })).sort((a, b) => urgency(a.id) - urgency(b.id) || a.i - b.i).map((x) => x.id);
  const inSight = new Set(ranked.slice(0, shownN));
  const shownIds = everyone.filter((id) => inSight.has(id));
  let bar = true;
  // The team has the sidebar's Team tab to move between teammates, and the header names who is in view: no tabs here.
  if (state.options.team) bar = false;
  // A coding thread in the open-source edition: its agents are in the thread card at its top right (ThreadCard.tsx; Arun,
  // 2026-11-16), not a strip of tabs over the chat. What is left here is a chip while one agent's work is in view, and the menus.
  const cardHere = isLocal() && !state.options.team && !state.options.work;
  // Every agent's work at once, as a filter says it: "All", or what it is filtered to (audit B-21: "All agents" read as a list of
  // agents, and the menu under it chose what kind of message shows).
  // "Everything" for every agent's work at once (Arun, 2026-11-09, option C: no ambiguous "All").
  let allLabel = filter === "team" ? "Team messages" : filter === "agent" ? "Agent work" : "Everything";
  if (state.options.team) allLabel = "Crew room";
  const hiddenIds = everyone.filter((id) => !inSight.has(id));
  const pickLane = (id: string) => setLaneFilter(id);
  // The name the feed, the box and the sidebar use (agent-name.ts): the main tab read "Main" over "Friday Code"'s answers (C-14).
  const ownerOf = (id: string) => {
    const engine = state.engines[id];
    const mine = engine?.hostId === me.id ? `${me.name.split(/\s+/)[0]}'s ` : "";
    const said = agentNameFor(state, id);
    return tabOwner(mine && said.startsWith(mine) ? said.slice(mine.length) : said, engine?.hostId ? { id: engine.hostId, name: engine.hostName } : null, me.id);
  };
  /** The line under an agent's name: whose it is when it isn't yours, and where it stands. */
  const tabSub = (id: string, steady = false) => {
    if (id === "all") {
      const working = hubAgents.filter((a) => a.status === "working").length;
      return working ? `${working} of ${hubAgents.length} working` : `${hubAgents.length} agents`;
    }
    const st = statusOf(id);
    const owner = ownerOf(id).owner;
    const at = tabState(st?.status, st?.needsYou);
    // Measured with its widest time, so the count of tabs doesn't change as the seconds tick.
    const words = steady && at === "working" ? "Working · 59m" : tabWords(at, st?.startedAt, Date.now(), st?.now.word);
    return `${owner ? `${owner.split(/\s+/)[0]} · ` : ""}${words}`;
  };
  const cardWidths = ranked.map((id) => {
    const { name } = ownerOf(id);
    const st = statusOf(id);
    // A segment of the agents' switch is one line: 8 + 12 of padding, the 20px face and 7 of gap, the name; its state dot (14 and
    // 7 of gap) while it has one, the crown, the unread count and, on the one in view, the chevron. Whose it is is in its tip.
    const ring = !!st && st.status !== "limited" && !!tabRing(tabState(st.status, st.needsYou));
    const behind = laneFilter !== id && (unread[id] ?? 0) > 0;
    return Math.ceil(47 + Math.min(128, textWidth(name, "500 13px")) + (ring ? 21 : 0) + (state.lead === id ? 19 : 0) + (behind ? 24 : 0) + (laneFilter === id ? 19 : 0));
  });
  const widthsKey = cardWidths.join(",");
  const tabsEl = useRef<HTMLDivElement>(null);
  // Filter by agent is a tab list: only the picked tab is a Tab stop, the arrows move between them (roving.ts).
  useRovingTabs(tabsEl);
  const [tabsOver, setTabsOver] = useState(false);
  // Which ends of a switch that scrolls (a phone's) have more past them: a soft edge on that side only.
  const [edges, setEdges] = useState({ l: false, r: false });
  const edgesOf = useCallback((el: HTMLElement) => {
    const l = el.scrollLeft > 1;
    const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((was) => (was.l === l && was.r === r ? was : { l, r }));
  }, []);
  const tabsEdge = tabsOver ? `${edges.l ? " fade-l" : ""}${edges.r ? " fade-r" : ""}` : "";
  useEffect(() => {
    const el = tabsEl.current;
    if (!el) return;
    const measure = () => {
      setTabsOver(el.scrollWidth > el.clientWidth + 1);
      edgesOf(el);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [state.lanes.length]);
  useEffect(() => {
    const bar = tabsEl.current?.closest<HTMLElement>(".feed-toolbar");
    if (!bar) return;
    const measure = () => {
      // A phone's switch scrolls sideways under a soft edge, every agent in it, the one in view scrolled to (Arun, 2026-11-09).
      if (innerWidth <= PHONE_SWITCH) return setFit((was) => (was === ROW_ALL ? was : ROW_ALL));
      const cs = getComputedStyle(bar);
      const pill = bar.querySelector<HTMLElement>(".needs-pill");
      const list = tabsEl.current;
      const wrap = list?.parentElement;
      const all = list?.firstElementChild as HTMLElement | null;
      if (!list || !wrap) return;
      // The chat column's width, less its padding, the needs-you pill, the switch's own edge, Everything, + and Side by side:
      // what is left is the agents' (the switch is only as wide as the segments it already shows).
      const ws = getComputedStyle(wrap);
      const edge = parseFloat(ws.paddingLeft) + parseFloat(ws.paddingRight) + parseFloat(ws.borderLeftWidth) + parseFloat(ws.borderRightWidth);
      const gap = parseFloat(ws.columnGap) || 0;
      const beside = Array.from((wrap.children ?? []) as ArrayLike<Element>).filter((c) => c !== list && !c.classList.contains("lane-more")).reduce((a, c) => a + (c as HTMLElement).offsetWidth + gap, 0);
      const room = bar.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - (pill ? pill.offsetWidth + 8 : 0) - edge - beside - (all?.offsetWidth ?? 100) - gap;
      const widths = widthsKey.split(",").map(Number);
      // Not even one with its name whole: none in the row, all of them behind the named "N agents" (audit C-10, B-24: a tab cut to
      // its mark or one letter). The one in view is named on that button.
      const n = widths.length && room < widths[0]! + (widths.length > 1 ? MORE_W : 0) ? 0 : tabsThatFit(widths, room, gap, MORE_W, SHOWN);
      setFit((was) => (was === n ? was : n));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [widthsKey, needs.some((a) => hiddenIds.includes(a.lane))]);
  const [agentMenu, setAgentMenu] = useState<{ x: number; y: number } | null>(null);
  const [addMenu, setAddMenu] = useState<{ x: number; y: number } | null>(null);
  /** Your crew mates, first in the add menu (crew-add-local.tsx; Code and Crew, connected). */
  const crewAddRows = useCrewAddRows(state, me, identity);
  /** Your own models, after the coding tools: each a lane of its own here, Friday Code on that model (model-lane-add.tsx). */
  const modelAddRows = useModelLaneRows(state, me, identity, invite);
  /** The agent tab menu, and which agent it is for: the one in view, or the tab right-clicked. */
  const [kindMenu, setKindMenu] = useState<{ x: number; y: number; lane?: string } | null>(null);
  // An agent's menu asked for from the thread card (ThreadCard.tsx): this chat's own, where it was pressed.
  // Kept out of sight in Code's column while Agents shows: the menus and messages the window sends without naming a session are the
  // one in view's (the hidden chat opened a second menu, reconnected its own lane, took a message meant for Agents).
  const inColumn0 = useContext(IdeChatContext) !== null;
  const offstage = () => inColumn0 && getMode() !== "code";
  useEffect(() => {
    if (pin) return;
    const on = (e: Event) => !offstage() && setKindMenu((e as CustomEvent<{ x: number; y: number; lane?: string }>).detail);
    addEventListener("friday:agent-menu", on);
    return () => removeEventListener("friday:agent-menu", on);
  }, [pin]);
  const [askRemove, removeUI] = useConfirm();
  // Which agent the composer is writing to. Filtering the feed to one follows
  // through to the box, since that is almost always what you meant.
  const [target, setTarget] = useState<string>(() => pin ?? openingTarget(state, state.lead && laneFilter === ALL ? state.lead : (state.driverLane ?? MAIN_LANE)));
  // The person writes to the thread's driver (spec 31 rule 2): after a swap, the box goes with it.
  const driverNow = state.options.team ? undefined : state.driverLane;
  useEffect(() => {
    if (!pin && driverNow && laneFilter === ALL) setTarget(openingTarget(state, driverNow));
  }, [driverNow]); // eslint-disable-line react-hooks/exhaustive-deps
  // With an agent leading, what a person writes on the overview goes to it: handing out the work is its job.
  const leadNow = state.lead ?? null;
  useEffect(() => {
    if (!pin && leadNow && laneFilter === ALL) setTarget(openingTarget(state, leadNow));
  }, [leadNow]); // eslint-disable-line react-hooks/exhaustive-deps
  const [pinning, setPinning] = useState(false);
  // A person choosing an agent themselves outranks the box following the work (follow-target.ts), for a while.
  const pickedAt = useRef(0);
  const pick = useCallback((lane: string) => {
    pickedAt.current = Date.now();
    setTarget(lane);
  }, []);
  useEffect(() => {
    if (laneFilter !== "all") pick(laneFilter);
    // Back in a team's room, the box writes to its lead again, not to the teammate whose chat was open (teammates.ts).
    else if (state.options.team && state.lead) setTarget(state.lead);
  }, [laneFilter, pick]);
  // The box follows the work as it moves: to the agent a handoff went to, the one that asked a question, the one waiting on
  // a yes. Only from what arrives after the room opened, never while words are in the box, and it says when it moves.
  const seenFollow = useRef(events.at(-1)?.seq ?? 0);
  useEffect(() => {
    const fresh = eventsAfter(events, seenFollow.current);
    seenFollow.current = events.at(-1)?.seq ?? seenFollow.current;
    if (pin || !fresh.length) return;
    // Asked first as if nothing were being typed, and the box looked at only when that would move it: which box is in view is
    // read from the page (offsetParent), and that read made the browser lay out the whole feed after every event, a stream of
    // tool steps spending half its time there (2026-12-13 measure: 2.5 s of every 5 s, 300+ steps in the thread).
    const ask = (typing: boolean) => followTarget({ target, me: me.id, state, fresh, typing, pickedAt: pickedAt.current, now: Date.now(), mayWrite: (l) => reviewVia(state, me, l) === "instruct", name: (l) => agentNameFor(state, l) });
    const first = ask(false);
    if (!first) return;
    const next = visibleComposer(tabsEl.current)?.value.trim() ? ask(true) : first;
    if (!next) return;
    setTarget(next.lane);
    // Looking at one agent, the view goes with the box: the box writing to one agent while the feed shows another was the
    // drift people lost track in. On the overview, the feed already shows it.
    if (laneFilter !== ALL) setLaneFilter(next.lane);
    notify(next.why);
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // A lane that has gone away can't be written to: the box goes to the thread's driver (a second switch the old way took the
    // first one's lane away as the driver moved on, and the box went to the main lane, which only reads).
    if (target !== MAIN_LANE && !state.lanes.some((l) => l.id === target)) setTarget(leadOf(state, MAIN_LANE));
  }, [state.lanes, target]); // eslint-disable-line react-hooks/exhaustive-deps
  // Pressing an agent's card in the Agents hub points the box at it, ready to write to.
  useEffect(() => {
    if (pin) return;
    const on = (e: Event) => {
      const lane = (e as CustomEvent<{ lane?: string }>).detail?.lane;
      if (!lane) return;
      pick(lane);
      setLaneFilter(lane);
      requestAnimationFrame(() => visibleComposer(tabsEl.current)?.focus());
    };
    window.addEventListener("friday:focus-lane", on);
    return () => window.removeEventListener("friday:focus-lane", on);
  }, [pin]);
  const lanes = state.lanes;
  // Carried on over each event as it comes, rather than made again from the whole log (log-memo.ts).
  const index = useLogFold(events, () => ({ results: new Map<string, Ev<"tool.result">>(), questions: new Map<string, Ev<"agent.question">>(), delivered: new Set<number>() }), (x, e) => {
    const b = e.body;
    if (b.type === "tool.result") x.results.set(b.callId, e as Ev<"tool.result">);
    else if (b.type === "agent.question") x.questions.set(b.callId, e as Ev<"agent.question">);
    else if (b.type === "instructions.delivered" || b.type === "run.started") for (const q of deliveredIn([e])) x.delivered.add(q);
    // Put back in the queue (the tool couldn't take it mid-turn): waiting again, so the queue shows it with Send now.
    else if (b.type === "instructions.requeued") for (const q of b.seqs) x.delivered.delete(q);
    return x;
  });
  /**
   * Something is happening, said before the model has said anything.
   *
   * This used to mean "text has started arriving", which left a gap between
   * sending an instruction and seeing any sign of life — the model's first
   * token can be seconds away, and the screen in the meantime was the screen
   * from before you pressed anything. A lane that is running is working, and
   * that is knowable the instant the run starts.
   */
  /**
   * Messages sent from this browser that the log hasn't echoed back yet.
   *
   * The feed is built from the session log, which is the right way round —
   * but it means your own message doesn't exist until the server says so.
   * These stand in for the gap, and each disappears the moment the real event
   * arrives, because the real one is the one that counts.
   */
  const [pending, setPending] = useState<{ id: number; text: string; lane: string; after: number }[]>([]);
  // Matched only against what arrived after it was sent: the same words sent twice took the second's "Sending…" away the
  // moment it appeared, on the first one's echo.
  const lastSeq = useRef(0);
  lastSeq.current = events.at(-1)?.seq ?? 0;
  /**
   * The replies on their way: an instruction that starts an idle agent shows its reply at once, "Thinking" with its clock running,
   * before the server has the instruction, let alone a start from its runner (Arun, 2026-11-04: "there should be something there
   * instantly from the coding agent to make the user feel like that the app is fast which it is"). Each gives way to the reply
   * the server's start draws, which looks the same and keeps its clock (liveSince), or goes after half a minute without one.
   */
  const [expected, setExpected] = useState<{ id: number; lane: string; at: number; after: number }[]>([]);
  const echo = useCallback((text: string, lane: string, starts = false) => {
    const id = Date.now() + Math.random();
    setPending((p) => [...p, { id, text, lane, after: lastSeq.current }]);
    if (starts) {
      const at = Date.now();
      sentAt.set(`${sid}|${lane}`, at);
      setExpected((x) => [...x.filter((e) => e.lane !== lane), { id, lane, at, after: lastSeq.current }]);
      setTimeout(() => setExpected((x) => x.filter((e) => e.id !== id)), 30_000);
    }
    return () => {
      setPending((p) => p.filter((x) => x.id !== id));
      setExpected((x) => x.filter((e) => e.id !== id));
    };
  }, [sid]);
  /** Whether the lane's own reply has taken over from the one drawn as it was sent: its run started, or is already over. */
  const startedSince = (lane: string, after: number) => {
    if (runOf(state, lane).status === "running") return true;
    for (let i = events.length - 1; i >= 0 && events[i]!.seq > after; i--) {
      const e = events[i]!;
      if ((e.lane ?? MAIN_LANE) === lane && (e.body.type === "run.started" || e.body.type === "run.ended" || e.body.type === "agent.message")) return true;
    }
    return false;
  };
  useEffect(() => {
    if (expected.length && expected.some((e) => startedSince(e.lane, e.after))) setExpected((x) => x.filter((e) => !startedSince(e.lane, e.after)));
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!pending.length) return;
    // A suggestion is echoed back as one too, and the log keeps the first 8000 characters of a long message (a pasted log).
    const since = Math.min(...pending.map((x) => x.after));
    const mine = events.filter((e) => e.seq > since && (e.body.type === "instruction" || e.body.type === "suggestion") && e.actor.id === me.id);
    setPending((p) => p.filter((x) => !mine.some((e) => e.seq > x.after && (e.body as { text: string }).text.slice(0, 8000) === x.text.slice(0, 8000))));
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps

  // The lanes whose agent is working this instant: running, or with words arriving. Each gets its own live block.
  const workingLanes = [MAIN_LANE, ...state.lanes.map((l) => l.id)].filter((id) => runOf(state, id).status === "running" || !!(streams[id]?.text || streams[id]?.reasoning));
  const streamKey = workingLanes.join(",");
  // The notes nobody needs (session-notes.ts): an agent dropping off and straight back, the same connection again, the
  // wheel on Solo. Still in the log and in History; just not in the conversation.
  const quiet = useLogMemo(events, (l) => hiddenNotes(l as SessionEvent[], me.id, !!solo), (e) => NOTE_TYPES.has(e.body.type), `${me.id}|${!!solo}`);
  // The names of lanes this log has had, for any since taken away (agentNameFor).
  laneNamesFrom(events);
  learnLanes(events);
  // A crew mate's home chat deleted (lane.cleared): what came before it is gone from its conversation. Only the feed leaves it
  // out; the session's state stays whole.
  const cleared = state.cleared;
  // The feed's grouping, carried from one event to the next (group's `keep`).
  const grouped = useRef<{ fold?: GroupFold }>({});
  const clearedKey = JSON.stringify(cleared ?? null);
  const quietKey = useMemo(() => [...quiet].join(","), [quiet]);
  const items = useMemo(
    // A coding session folds Friday's notes into their turns and leaves quiet turns out (fold.tsx quietTurn; Arun, 2026-12-16).
    () => foldNotes(group(events, new Set(streamKey ? streamKey.split(",") : []), grouped.current, { key: `${quietKey}|${clearedKey}|${!state.options.team}`, skip: (e) => quiet.has(e.seq) || (!!cleared && e.seq <= (cleared[e.lane ?? MAIN_LANE] ?? 0)), notes: !state.options.team })),
    [events, streamKey, quietKey, clearedKey, !state.options.team], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // A run block belongs to the lane that produced it.
  const laneOfItem = (it: FeedItem) => (it.kind === "event" ? it.ev.lane : it.kind === "notes" ? it.evs[0]?.lane : it.lane) ?? MAIN_LANE;
  // Which permission requests somebody answered, by id: those stay as a one-line receipt saying who said what (ApprovalReceipt).
  const answeredIds = useLogFold(events, () => new Set<string>(), (ids, e) => (e.body.type === "instruction" && e.body.approval ? ids.add(e.body.approval.id) : ids));
  // The go-aheads let through because the person trusts the mate with their kind (goahead.trusted), by id: in a crew's chat a run of
  // them folds to one line (AllowedLine).
  const trustedIds = useLogFold(events, () => new Set<string>(), (ids, e) => (e.body.type === "goahead.trusted" ? ids.add(e.body.id) : ids));
  // The splits put to the person and answered (Start, Do it here, or started while Away), by id.
  const splitsAnswered = useLogFold(events, () => new Set<string>(), (ids, e) => (e.body.type === "split.answered" ? ids.add(e.body.id) : ids));
  const logOrder = items.filter(
    (it) =>
      // An agent brought in is a note for the others in a shared session; on your own the new tab says it.
      !(it.kind === "event" ? it.ev.body.type === "lane.added" : it.kind === "notes" && it.evs.every((e) => e.body.type === "lane.added")) &&
      // A permission card that went unanswered (the run moved on, or stopped) goes once it isn't waiting; an answered one stays as
      // its receipt (Arun, 2026-11-03, after Orca's resolution receipts: in a shared session who said yes matters).
      !(it.kind === "event" && it.ev.body.type === "engine.approval" && state.approvals[it.ev.lane ?? MAIN_LANE]?.id !== it.ev.body.id && !answeredIds.has(it.ev.body.id)) &&
      (filter === "all" ? true : filter === "agent" ? it.kind === "run" || (it.kind === "event" && it.ev.body.type === "run.ended") : it.kind !== "run" && !(it.kind === "event" && it.ev.body.type === "run.ended")) &&
      // An aside is to the people in the room, not to one agent: it shows whichever agent's feed you are looking at.
      (laneFilter === "all" || laneOfItem(it) === laneFilter || (it.kind === "event" && it.ev.body.type === "chat")) &&
      // A press on a card an agent drew is said in the card itself (GenUI.tsx), not again as a message of the person's.
      !(it.kind === "event" && it.ev.body.type === "instruction" && it.ev.body.card),
  );
  // The newest block of each agent: that is the one that is live, and the one that offers review.
  // The point of the session, for the pinned line; and where the new part starts, fixed at the read mark this person opened with.
  const seenAtOpen = useRef<number | null>(null);
  // Only what was already there when the room opened is "new since you looked": what arrives while you watch, you saw arrive.
  const lastAtOpen = useRef(0);
  if (seenAtOpen.current === null && seenSeq !== undefined) (seenAtOpen.current = seenSeq), (lastAtOpen.current = events.at(-1)?.seq ?? 0);
  // Only what is news counts: something an agent said or another person wrote. Friday's notes and settings changes made as you
  // (a new teammate's effort set as it was made) put "New since you looked" over a chat with nothing new in it (2026-10-27 audit).
  const news = (e: SessionEvent) => e.actor.id !== me.id && ((e.body.type === "agent.message" && !!e.body.text.trim()) || ((e.body.type === "instruction" || e.body.type === "suggestion" || e.body.type === "chat") && e.actor.kind === "human"));
  const firstUnseen = seenAtOpen.current ? eventsAfter(events, seenAtOpen.current).find((e) => e.seq > seenAtOpen.current! && e.seq <= lastAtOpen.current && news(e))?.seq : undefined;
  const seqOfItem = (it: FeedItem) => (it.kind === "run" ? it.key : it.kind === "notes" ? it.evs[0]!.seq : it.ev.seq);
  // A turn that was stopped sits where it was stopped, above the Stop's note, though what it had written was logged just after it.
  const lastOfItem = (it: FeedItem) =>
    it.kind === "run" && it.placeBefore !== undefined
      ? it.placeBefore - 0.5
      : it.kind === "run" && !it.ended && (it.closedBy === "run.pause" || it.closedBy === "run.cancel") && it.closedSeq !== undefined
        ? it.closedSeq - 0.5
        : it.kind === "run" ? Math.max(it.key, ...it.messages.map((m) => m.seq), ...it.diffs.map((d) => d.seq), it.ended?.seq ?? 0) : it.kind === "notes" ? it.evs.at(-1)!.seq : it.ev.seq;
  /** Each agent's latest run, which is drawn at work until it ends or is stopped (a stop that no run end followed kept a
   * "Working · 27m" spinner over the stop's own line; 2026-10-28 QA). */
  const lastRunKeys = new Map<string, number>();
  // Every run stays open as it was, however many came after it: a finished run used to fold to one line once two newer ones had
  // come, and its answer was hard to find again (Arun, 2026-12-12: "is there a way we cannot have the past turns be folded away?").
  for (const it of items) if (it.kind === "run") lastRunKeys.set(it.lane, it.key);
  // All agents at once: each turn where it finished, so the agent that just finished settles above the ones still working and
  // the one at work stays at the bottom, in view (agent-order.ts). Held as it was while someone reads further up, and put in
  // order once they are back at the bottom, so nothing moves under the words being read.
  const ordering = laneFilter === "all" && !pin && state.lanes.length > 0;
  /** Whether a message to an agent goes with the run that takes it up, rather than keeping its own place in the log. */
  let goesWithRun = (_e: SessionEvent) => true;
  // In a team, what the agents send each other keeps its place: it folds into a line of their talk, and gone with a teammate's
  // run still under way (which the room doesn't show) it sat under newer messages until that ended (2026-10-27 audit).
  if (state.options.team) goesWithRun = (e) => !isAgentTalk(e);
  // Where a finished turn sits: when it ended, or in a team's room when it last spoke, so what a teammate says to another during
  // its turn ("Kit, can you take the Safari test?" and the task it hands Kit) reads after its words, not above the request it
  // answers (2026-11-01: with the agents' talk shown in the room, the task came first).
  const spokeAt = (it: RunItem) => (state.options.team && laneFilter === ALL ? (it.messages.at(-1)?.seq ?? it.ended!.seq) : it.ended!.seq);
  // A crew's room keeps strict post order: nothing said moves (agent-order.ts roomOrder).
  const inRoom = !!state.options.team && laneFilter === ALL;
  const finishing = ordering
    ? finishingOrder(
        logOrder,
        (it): OrderInfo => {
          const x: OrderInfo = it.kind === "run"
            ? { kind: "run", lane: it.lane, ...(it.ended ? { ended: spokeAt(it) } : {}), live: it.key === lastRunKeys.get(it.lane) && workingLanes.includes(it.lane) }
            : it.kind === "event" && (it.ev.body.type === "instruction" || it.ev.body.type === "suggestion") && goesWithRun(it.ev)
              ? { kind: "ask", lane: it.ev.lane ?? MAIN_LANE, seq: it.ev.seq }
              : it.kind === "event" && it.ev.body.type === "engine.approval"
                ? { kind: "after", lane: it.ev.lane ?? MAIN_LANE, seq: it.ev.seq }
                : { kind: "other", seq: seqOfItem(it) };
          return inRoom ? roomOrder(x, it.kind === "event" && it.ev.body.type === "engine.approval" && state.approvals[it.ev.lane ?? MAIN_LANE]?.id === it.ev.body.id) : x;
        },
        lastOfItem,
        new Set(workingLanes),
      )
    : logOrder;
  const shownOrder = useRef<() => string[]>(() => []);
  // The lead's turns the Team room has shown as its answers, which stay shown (team-room.ts leadAnswers).
  const leadShown = useRef(new Set<string>());
  // How each teammate stands in this chat, for its faces and working line, rather than across every room (Teammates.tsx statusIn).
  // Keyed on how each lane stands, not on laneRuns itself: the live state is changed in place, so a stop never reached the team's
  // view and the room said "Kit is working" after Stop all (Arun, 2026-10-28: "really iron out bugs and feature problems and gaps").
  // One held on the person mid-turn (a command to approve, a question) waits rather than works (audit CREW-2).
  const laneRunsKey = state.options.team ? Object.entries(state.laneRuns).map(([l, r]) => `${l}:${r.status}:${waitsOnPerson(state, l) ? 1 : 0}`).join(",") : "";
  useEffect(() => void (state.options.team && noteLaneRuns(sid, state.laneRuns, (l) => waitsOnPerson(state, l))), [sid, laneRunsKey, state.options.team]);
  useEffect(() => () => forgetLaneRuns(sid), [sid]);
  // Following, or one agent: the feed is in finishing order as it is, and its keys are only made if someone reads further up (spec 13).
  const feedOrder = following || !ordering ? null : heldOrder(shownOrder.current(), finishing.map(feedKey));
  shownOrder.current = feedOrder ? () => feedOrder : ((was: FeedItem[], keys?: string[]) => () => (keys ??= was.map(feedKey)))(finishing);
  const byKey = feedOrder && new Map(finishing.map((it) => [feedKey(it), it] as const));
  let visible = feedOrder ? feedOrder.map((k) => byKey!.get(k)!) : finishing;
  // Who is speaking over an agent's items: in a team its mascot and name already head every message.
  let tags = true;
  if (state.options.team) tags = false;
  let emptyTitle = filter === "all" ? (replaying ? "Nothing in this recording" : "Nothing here yet") : "Nothing to show";
  let emptyText = filter === "all" ? (replaying ? "Nobody wrote to the agent before this was shared." : "Messages to the agent, its steps and handoffs appear here.") : "Try the All tab.";
  // A team's room or a teammate's chat, before anything is said in it (Teammates.tsx teamEmpty).
  if (state.options.team) [emptyTitle, emptyText] = teamEmpty(state.lanes.length, laneFilter === ALL ? null : laneFilter);
  // The queues docked over the box: every agent's, or in a team only the teammate's whose chat is open (the room shows none:
  // one teammate's waiting messages over every chat was the loudest thing on screen).
  let queuesShown = [MAIN_LANE, ...state.lanes.map((l) => l.id)];
  /** Whether the board's tasks show over the box here. */
  let boardHere = true;
  // In a teammate's own chat only while one of the board's tasks is its own (2026-10-27 audit: the Team tasks pill showed in
  // every teammate's chat).
  if (state.options.team && laneFilter !== ALL) boardHere = (state.board?.tasks ?? []).some((t) => t.lane === laneFilter && t.status !== "done" && t.status !== "cancelled");
  // In a room, none: the one line over the box says who is on what, and the board is in the room's ⋯ (Arun, 2026-11-01).
  if (state.options.team && laneFilter === ALL) boardHere = false;
  if (state.options.team) queuesShown = laneFilter === ALL ? [] : [laneFilter];
  // The Team room and a room show each teammate's run as one message, what it is on or what it said last; the work itself is
  // in its own chat (Arun, 2026-10-27: "the actual stuff runs in the individual agent chats").
  // Cast, not annotated: where nothing sets it (the public edition) an annotated null narrows to never.
  let teamRun = null as ((it: RunItem) => ReactNode) | null;
  let teamGroup = null as ((it: FeedItem) => ReactNode) | null;
  // A finished turn's last words take a side thread (team-threads.ts), shown beside the room.
  // Under a turn still going too, on its latest words, or on the one of its messages a thread already hangs off (Arun, 2026-10-28:
  // "really iron out bugs and feature problems and gaps"; a teammate at work had no "Reply in thread").
  const threadOn = (it: RunItem) => { const said = it.messages.filter((m) => m.body.text.trim()); const root = (said.findLast((m) => threadsOf(events).byRoot.has(m.seq)) ?? said.at(-1))?.seq; return root ? <ThreadChip sid={sid} root={root} lane={it.lane} events={events} /> : undefined; };
  // Its turn under way is the newest block of a lane whose agent is running; one waiting on the person "needs you", and a block cut
  // short in a turn long since ended is neither (2026-10-27 audit). A usage limit its teammate switched tools on is the switch's line.
  // In the open-source edition a room's replies are drawn as a crew mate's own chat draws them (RunBlock): its face, its steps in
  // one line, its answer whole, its actions under it (Arun, 2026-11-15: "follow the design of the agent response bubble thing like
  // we have in the agent individual rooms too for the crew rooms").
  if (state.options.team && laneFilter === ALL && !isLocal()) teamRun = (it) => <TeamRun thread={threadOn(it)} sid={sid} lane={it.lane} active={isLive(it, { lastKey: lastRunKeys.get(it.lane), status: runOf(state, it.lane).status })} doing={statusOf(it.lane)?.line ?? ""} said={it.messages.findLast((m) => m.body.text.trim())?.body.text ?? ""} outcome={it.ended?.body.outcome === "error" && limitHit(it.ended.body.error) ? (switchedAfter(events, it.lane, it.ended.seq) ? "switched" : "limited") : (it.ended?.body.outcome ?? (isWaiting(it, { lastKey: lastRunKeys.get(it.lane), status: runOf(state, it.lane).status }) ? "waiting" : null))} changed={new Set(it.diffs.flatMap((d) => d.body.files.map((f) => f.path))).size} stamp={((m) => (m ? <Stamp ev={m} /> : null))(it.messages.findLast((m) => m.body.text.trim()) ?? it.messages[0])} />;
  // The team reads as a group chat: tools connecting and lanes being made are left out (Teammates.tsx plumbing).
  if (state.options.team) visible = visible.filter((it) => !(it.kind === "notes" ? it.evs.every((e) => plumbing(e.body.type)) : it.kind === "event" && plumbing(it.ev.body.type)));
  // A crew mate's own chat is a chat with it (Arun, 2026-11-15: "make this feel like more of a chat than so much info"): who leads
  // the crew and the lead's task boards are the Crew room's, and say nothing here.
  if (state.options.team && laneFilter !== ALL) visible = visible.filter((it) => !(it.kind === "notes" ? it.evs.every((e) => e.body.type === "lead.set" || e.body.type === "board.posted") : it.kind === "event" && (it.ev.body.type === "lead.set" || it.ev.body.type === "board.posted")));
  // Check-ins with nothing new leave nothing in the chat: neither the ask nor the answer (Teammates.tsx quietCheckIns).
  if (state.options.team) visible = ((q) => visible.filter((it) => !q.has(it.kind === "run" ? it.key : it.kind === "event" ? it.ev.seq : -1)))(quietCheckIns(events));
  // One message to several teammates shown once, in the room (Teammates.tsx mergeSends).
  if (state.options.team && laneFilter === ALL) visible = mergeSends(sid, visible, (it) => (it.kind === "event" ? it.ev : null));
  // A side thread's replies and answers live in the thread, not the room's main flow (team-threads.ts).
  if (state.options.team && laneFilter === ALL) visible = ((h) => visible.filter((it) => (it.kind === "run" ? !(it.messages.length > 0 && it.messages.every((m) => h.has(m.seq))) : it.kind === "event" ? !h.has(it.ev.seq) : true)))(threadsOf(events).hidden);
  // A race started from Code is its card over the box, one row per racer (ide/race-column.tsx): the racers' own replies and cards
  // aren't drawn in the chat above it as well (Arun, 2026-12-08, of the race chat: "Yes, hide them"). Compare opens a racer's work.
  if (isCodeChat(sid)) {
    const racers = new Set(raceLanes(state).map((l) => l.id));
    if (racers.size) visible = visible.filter((it) => !racers.has(it.kind === "run" ? it.lane : it.kind === "event" ? (it.ev.lane ?? MAIN_LANE) : (it.evs[0]?.lane ?? MAIN_LANE)));
  }
  // The room shows results, the person's words and what needs them; the agents' talk folds to a line (Teammates.tsx foldTeamTalk).
  // In the room a turn shows when it answers the person or is the lead's answer; a teammate's turn on work the lead gave it folds
  // with the talk, its result going back to the lead (OpenBot: "a summary comes back to the lead, the full answer stays in its
  // chat"). A turn under way is the working line over the box (team-room.ts roomRunKind).
  // Whom each turn answers, made again only when a message, a delivery or a run's start or end is added (log-memo.ts), not on every
  // event or menu opened: it read the whole log on every draw of a coding thread's Everything view.
  const turnsNow = useLogMemo(events, turnsFor, (e) => e.body.type === "instruction" || e.body.type === "instructions.delivered" || e.body.type === "run.started" || e.body.type === "run.ended" || e.body.type === "agent.message");
  if (state.options.team) {
    const room = laneFilter === ALL;
    // Whom each teammate's turn answers, from everything it was handed (team-room.ts turnsFor): a turn on the lead's work that is
    // handed the person's message answers them too.
    const turns = turnsNow;
    const now = (lane: string) => ({ lastKey: lastRunKeys.get(lane), status: runOf(state, lane).status });
    const switched = (it: RunItem) => !!it.ended && it.ended.body.outcome === "error" && !!limitHit(it.ended.body.error) && switchedAfter(events, it.lane, it.ended.seq);
    // The lead's answers (team-room.ts leadAnswers): its last turn before the person next speaks, and each turn that ends a stretch
    // of its work with something to say. Read over what the room shows: the hidden and the turn under way don't count.
    const answers = leadAnswers(visible, (it): LeadInfo => {
      if (it.kind === "event") return isPersonsWord(it.ev) ? { kind: "person" } : teamEventKind(it.ev, room) === "hide" ? { kind: "skip" } : { kind: "other" };
      if (it.kind !== "run") return { kind: "skip" };
      if (it.lane === state.lead && it.ended) return { kind: "lead", key: it.key, text: it.messages.findLast((m) => m.body.text.trim())?.body.text ?? "" };
      return roomRunKind(it, { room, now: now(it.lane), turns, lead: state.lead, leadAnswers: new Set(), switched: switched(it) }) === "hide" ? { kind: "skip" } : { kind: "other" };
    });
    // One shown as the lead's answer stays shown while the room is open, whatever comes after it.
    for (const k of answers) leadShown.current.add(`${sid}:${k}`);
    for (const k of leadShown.current) if (k.startsWith(`${sid}:`)) answers.add(Number(k.slice(sid.length + 1)));
    // In a crew mate's own chat, a turn on work the crew handed it (the lead's, a teammate's) is the Crew room's: one line here,
    // live or done, unless it waits on the person (Arun, 2026-11-15: "their work doesnt appear in their own agent chat").
    // In the open-source edition a crew mate's turn shows while it works, its steps open under its line, in a room and in its own
    // chat alike, crew work too, rather than only "Thinking" (Arun, 2026-11-17: "where is the step stuff in the proposed design???",
    // "Steps need to show as the agent is working not after it is done"); done, it goes by the rules below.
    const liveInRoom = (it: RunItem) => isLocal() && isLive(it, now(it.lane));
    const runKind = (it: RunItem) => liveInRoom(it) ? "show" as const : ((k) => (!room && k !== "hide" && blockFor(it, turns) === "team" && !isWaiting(it, now(it.lane)) ? "talk" : k))(roomRunKind(it, { room, now: now(it.lane), turns, lead: state.lead, leadAnswers: answers, switched: switched(it) }));
    const keyOf = (it: FeedItem) => (it.kind === "run" ? it.key : it.kind === "event" ? it.ev.seq : it.evs[0]!.seq);
    // A room reads as a group chat: what the teammates say to each other and hand back is said in it, each as its own post, rather
    // than folded to a line to open (Arun, 2026-11-01, after OpenBot's channels: "i want to be simplier and easy to digest as a
    // user for crew"). A teammate's own chat still folds it. The board stays where it was posted: pinned to the foot it was one
    // more thing on screen.
    // In the open-source edition their talk to each other folds into one card of them working together, as in a crew mate's own
    // chat (Arun, 2026-11-15, of "Sage to the crew · Not read yet" posts: "need a better design for this, what happened to one you
    // sent me before like agents working together"); a crew mate's turn stays a reply of its own.
    const kindIn = (k: "show" | "talk" | "hide", it: FeedItem) => (room && k === "talk" ? (isLocal() && it.kind === "event" ? "talk" : "show") : k);
    // A crew workflow's steps handed out, reviewed and done are its run card's to say, not each a post (WorkflowRunCard.tsx).
    if (room) {
      const flow = workflowChatter(events);
      visible = visible.filter((it) => (it.kind === "event" ? !flow.events.has(it.ev.seq) : it.kind === "run" ? !(it.messages.length ? it.messages.every((m) => flow.messages.has(m.seq)) : !it.ended && flow.live.has(it.lane)) : true));
      // A teammate told to keep going that only says the same thing again posts it once (team-room.ts nudgedRepeats; audit CREW-4).
      const repeats = nudgedRepeats(events);
      visible = visible.filter((it) => !(it.kind === "run" && ((said) => said.length > 0 && said.every((m) => repeats.has(m.seq)))(it.messages.filter((m) => m.body.text.trim()))));
    }
    const folded = foldTeamTalk(visible, (it) => kindIn(it.kind === "run" ? runKind(it) : it.kind === "event" ? teamEventKind(it.ev, room) : "show", it), keyOf);
    visible = folded.items;
    const pieceOfItem = (it: FeedItem): TalkPiece => (it.kind === "run" ? { who: [{ lane: it.lane, name: agentNameFor(state, it.lane) }], text: it.messages.findLast((m) => m.body.text.trim())?.body.text ?? "", turn: true } : it.kind === "event" ? pieceOf(it.ev) : { who: [], text: "" });
    teamGroup = (it) => {
      const g = folded.groups.get(keyOf(it));
      if (!g) return null;
      // Crew work goes to the Crew room; Friday's own notes to this crew mate (a switch to its fallback, a carry-on) stay here, folded.
      if (room && isLocal()) {
        // Said in the room as a group chat, a row per message (crew-talk.tsx CrewTalk): an agent's message or update by its event,
        // anything else in the stretch as it is drawn on its own.
        const entries: TalkEntry[] = g.map((x) =>
          x.kind === "event" && ((x.ev.body.type === "instruction" && !!x.ev.body.mesh) || x.ev.body.type === "mesh.posted")
            ? { key: keyOf(x), ev: x.ev }
            : { key: keyOf(x), node: x.kind === "run" ? <RunBlock item={x} ctx={ctx} folded active={false} latest={false} typing={null} /> : x.kind === "event" ? <EventItem ev={x.ev} ctx={ctx} /> : null },
        );
        return <CrewTalk entries={entries} state={state} delivered={ctx.delivered} events={events} />;
      }
      if (!room && g.map(pieceOfItem).some((p) => !p.note))
        return (
          <CrewWorkLine pieces={g.map(pieceOfItem)} times={g.map((x) => (x.kind === "run" ? (x.messages.findLast((m) => m.body.text.trim()) ?? x.messages[0])?.ts : x.kind === "event" ? x.ev.ts : undefined))} live={g.some((x) => x.kind === "run" && isLive(x, now(x.lane)))} {...(isLocal() ? {} : { onOpen: () => setLaneFilter(ALL) })} />
        );
      return (
        <TalkGroup pieces={g.map(pieceOfItem)}>
          {g.map((x) => (
            <div key={keyOf(x)}>{x.kind === "run" ? (teamRun?.(x) ?? <RunBlock item={x} ctx={ctx} folded active={false} latest={false} typing={null} />) : x.kind === "event" ? <EventItem ev={x.ev} ctx={ctx} /> : null}</div>
          ))}
        </TalkGroup>
      );
    };
  }
  // Two or more go-aheads in a row that one crew mate was trusted with fold to one line, "Sage did 5 things you allowed", that opens to
  // each (Arun, 2026-12-08: five "Allowed on its own" rows in a row in the room).
  if (state.options.team) visible = foldAllowed(visible, trustedIds);
  // A linked thread's task from its parent is the Task from card at its top (spec 31 phase 3), not a line of agent talk too.
  if (state.options.parent) {
    const task = events.find((e) => e.body.type === "instruction" && e.body.peer?.fromSid === state.options.parent)?.seq;
    if (task !== undefined) visible = visible.filter((it) => !(it.kind === "event" && it.ev.seq === task));
  }
  // A Code thread's agent talk (spec 31 F4): what the agents said to each other, and another agent's turn spent answering it, fold
  // into one quiet line the person opens when they want to see how they worked it out. The driver's turns stay as they are.
  // The head of a folded stretch of talk: its line names who talked, so no name tag over it.
  let talkHead: (it: FeedItem) => boolean = () => false;
  if (foldsCodeTalk(state, laneFilter === ALL)) {
    const turns = turnsNow;
    const keyOf = (it: FeedItem) => (it.kind === "run" ? it.key : it.kind === "event" ? it.ev.seq : it.evs[0]!.seq);
    const folded = foldTeamTalk(visible, (it) => codeTalkKind(state, it as never, turns), keyOf);
    if (folded.groups.size) {
      visible = folded.items;
      talkHead = (it) => folded.groups.has(keyOf(it));
      const piece = (it: FeedItem): TalkPiece => (it.kind === "run" ? { who: [{ lane: it.lane, name: agentNameFor(state, it.lane) }], text: it.messages.findLast((m) => m.body.text.trim())?.body.text ?? "", turn: true } : it.kind === "event" ? pieceOf(it.ev) : { who: [], text: "" });
      teamGroup = (it) => {
        const g = folded.groups.get(keyOf(it));
        if (!g) return null;
        return (
          <TalkGroup pieces={g.map(piece)}>
            {g.map((x) => (
              <div key={keyOf(x)}>{x.kind === "run" ? <RunBlock item={x} ctx={ctx} folded active={false} latest={false} typing={null} /> : x.kind === "event" ? <EventItem ev={x.ev} ctx={ctx} /> : null}</div>
            ))}
          </TalkGroup>
        );
      };
    }
  }
  // Threads put to the person and not yet started stay the chat's last message, under whatever came after, so the card with Start
  // is never lost up the chat; once answered it keeps its place in the log (Arun, 2026-12-15: "it is just the latest message until
  // the user clicks to start the threads, after that it can be unpinned").
  {
    const waiting = (it: FeedItem) => it.kind === "event" && it.ev.body.type === "split.proposed" && !splitsAnswered.has(it.ev.body.id);
    if (visible.some(waiting) && !waiting(visible.at(-1)!)) visible = [...visible.filter((it) => !waiting(it)), ...visible.filter(waiting)];
  }
  // The messages the person sent, as drawn here, for Details' Messages list (sent-store.ts): published only when the list changes.
  const sentNow = useRef<readonly SentMessage[]>([]);
  {
    // Each lane's queue worked out once, not once per message (a long chat has thousands).
    const queues = new Map<string, Set<number>>();
    const queue = (lane: string) => queues.get(lane) ?? (queues.set(lane, new Set(stillPending(state, lane, index.delivered))), queues.get(lane)!);
    const sent = sentMessages(visible, (lane, seq) => queue(lane).has(seq));
    if (!sameSent(sentNow.current, sent)) sentNow.current = sent;
  }
  const sentList = sentNow.current;
  const sentSlotKey = pin ?? "single";
  const columnOf = useRef(() => sectionRef.current).current;
  useEffect(() => {
    if (!replaying) publishSent(sid, sentSlotKey, { messages: sentList, column: columnOf });
  }, [sid, sentSlotKey, sentList, replaying]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => dropSent(sid, sentSlotKey, columnOf), [sid, sentSlotKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // A message to an agent with that agent's reply right under it: the reply names the agent, so a tag over the message too
  // said it twice.
  const answeredBelow = (i: number) => {
    const it = visible[i]!;
    const next = visible[i + 1];
    return it.kind === "event" && (it.ev.body.type === "instruction" || it.ev.body.type === "suggestion") && next?.kind === "run" && next.lane === laneOfItem(it);
  };
  // One agent's catch-up takes the place of the session's line: two "new since" lines in one feed would disagree.
  // A session's first draw is its newest few items, the rest of the window in a task of its own just after: all at once, opening a
  // long session was one 80 ms stall (spec 13). Where nothing watches what is in view (a test), all at once as before.
  const [warm, setWarm] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (warm || !visible.length) return;
    const t = setTimeout(() => setWarm(true), 0);
    return () => clearTimeout(t);
  }, [warm, visible.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const agentUnreadAt = catchUp.current && catchUp.current.lane === laneFilter ? catchUpIndex(visible.map((it) => ({ lane: laneOfItem(it), last: lastOfItem(it) })), catchUp.current.lane, catchUp.current.seq) : -1;
  let breaks: (string | null)[] = [];
  // A long team chat's days, each with a divider (team-status.ts dayBreaks; Arun, 2026-10-28).
  if (state.options.team) breaks = ((at) => dayBreaks(visible.map((it) => at.get(seqOfItem(it)))))(new Map(events.map((e) => [e.seq, e.ts] as const)));
  const unreadAt = agentUnreadAt !== -1 ? agentUnreadAt : firstUnseen === undefined ? -1 : visible.findIndex((it) => seqOfItem(it) >= firstUnseen);
  // The newest FEED_WINDOW items, and the rest behind "Show earlier": a crew's day drew every item it ever had, 18,000 elements
  // after half an hour of six agents (2026-11-04 soak), and the room slowed as the day went on. Opened back to a point (a press,
  // a jump, the "new since you looked" line), it stays open from there as new items arrive.
  let start = Math.max(0, visible.length - (warm ? FEED_WINDOW : FIRST_WINDOW));
  // From the item that holds that point: the last one starting at or before it.
  if (from !== null) start = Math.min(start, Math.max(0, visible.findLastIndex((it) => seqOfItem(it) <= from)));
  if (unreadAt !== -1 && unreadAt < start) start = Math.max(0, unreadAt - 3);
  // Each lane's last turn the feed shows, ended: where a crew teammate's stopped plan is said (PlanStopped).
  const lastShownRun = new Map<string, number>();
  for (const it of visible) if (it.kind === "run") lastShownRun.set(it.lane, it.key);
  const lastCommit = useLogFold<SessionEvent | undefined>(events, () => undefined, (was, e) => (e.body.type === "folder.committed" && !e.body.error ? e : was));
  const lastCommitSeq = lastCommit?.seq ?? 0;
  const lastApplySeq = useLogFold(events, () => 0, (was, e) => (e.body.type === "folder.applied" ? e.seq : was));
  // While the driver has the session open, reviewers' comments on its pull
  // request reach the agent on their own, a few minutes at most after they are
  // written. Quiet when there is nothing new; it stops at the first real error
  // (no gh on the machine, no network) rather than asking every minute.
  // The agent started the site for the person: open the Preview panel on it,
  // and tell the panel to look rather than wait for its next poll. Only for
  // what just happened, so loading an old session doesn't throw panels open.
  const shown = useRef(0);
  const lookedTo = useRef(0);
  // Whether an address on the machine doing the work has a page to show, asked of its runner (preview.fetch): the Preview opens
  // by itself only on a page, never on a server with nothing to look at (Arun, 2026-10-20).
  const lookAt = (port: number, path: string) => hostApi<{ status: number; type: string }>(identity, "/api/runner/preview.fetch", { method: "POST", body: JSON.stringify({ port, path, probe: true }) }).then(lookOf);
  // The live preview card looks the same way before it draws (previewBus pageFor).
  useEffect(() => (setPageLooker(lookAt), () => setPageLooker(null)), [identity]); // eslint-disable-line react-hooks/exhaustive-deps
  const openIfPage = (url: string, tab?: "auto" | "new") =>
    void pageAppears(url, lookAt).then((page) => {
      if (!page) return;
      onOpen?.("preview");
      openInPreview(url, sid, tab);
    });
  useEffect(() => {
    // On the call, not the result: installing dependencies can take minutes,
    // and the panel shows that as it happens.
    if (secondary) return;
    const ev = eventsAfter(events, Math.max(shown.current, lookedTo.current)).findLast((e) => e.body.type === "agent.message" && e.body.toolCalls.some((c) => c.name === "show_preview"));
    lookedTo.current = Math.max(lookedTo.current, events.at(-1)?.seq ?? 0);
    if (!ev || ev.seq <= shown.current) return;
    shown.current = ev.seq;
    if (Date.now() - ev.ts > 60_000) return;
    // An address it started itself, once it serves a page; or the iOS app: shown as asked. The iOS build runs on the folder's machine.
    const call = ev.body.type === "agent.message" ? ev.body.toolCalls.findLast((c) => c.name === "show_preview") : undefined;
    let args: { url?: unknown; ios?: unknown } = {};
    try {
      args = JSON.parse(call?.arguments || "{}") as typeof args;
    } catch {
      /* no arguments: the project's own dev server */
    }
    if (typeof args.url === "string" && /^https?:\/\//i.test(args.url)) return openIfPage(args.url);
    onOpen?.("preview");
    if (args.ios === true) return askIosPreview(sid, false);
    // Once the server has registered it, and again when it should be up.
    for (const ms of [1500, 6000, 20000]) setTimeout(() => dispatchEvent(new Event("friday:preview-started")), ms);
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps
  // A coding tool's own show_preview (the friday MCP tool, agent-mesh.ts): the page it asked for, opened in its tab, once,
  // when it was just asked. The iOS app likewise.
  const asked = useRef(0);
  useEffect(() => {
    if (secondary) return;
    const fresh = eventsAfter(events, asked.current).filter((e) => e.seq > asked.current && e.body.type === "preview.asked");
    // Looked at up to here: the next event is looked at alone, not the whole log again (spec 13).
    asked.current = Math.max(asked.current, events.at(-1)?.seq ?? 0);
    if (!fresh.length) return;
    for (const e of fresh) {
      if (e.body.type !== "preview.asked" || Date.now() - e.ts > 60_000) continue;
      if (e.body.ios) {
        onOpen?.("preview");
        askIosPreview(sid, true);
      } else if (e.body.url) openIfPage(e.body.url, e.body.newTab ? "new" : "auto");
    }
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps
  // A coding tool that doesn't use show_preview runs the dev server itself and tells the people where ("it's up at
  // http://localhost:3000"). That address, in its answer, opens the Preview panel on it, once, when it was just said, and only
  // once a page answers there. Not from a command's output: a tool starting a server to test its own work (an API, a server it
  // curls and stops) is not something to show, and opened the panel on nothing (Arun, 2026-10-20).
  const said = useRef(0);
  const shownUrl = useRef("");
  useEffect(() => {
    if (secondary) return;
    const fresh = eventsAfter(events, said.current).filter((e) => e.seq > said.current && e.body.type === "agent.message" && !!state.engines[e.lane ?? MAIN_LANE]?.tool);
    said.current = Math.max(said.current, events.at(-1)?.seq ?? 0);
    if (!fresh.length) return;
    const recent = fresh.filter((e) => Date.now() - e.ts < 60_000);
    // A site a server says it is serving, not any local address: an API, a database or a model server mentioned in code is not
    // something to look at (servedUrlIn).
    // "Preview: ios" (the line Friday asks every coding tool to print, engine/hub.ts SYSTEM_NOTE): the iOS app, built and run
    // in a simulator on this Mac, in the Preview panel's iOS side.
    const ios = recent.some((e) => e.body.type === "agent.message" && /^\s*preview:\s*ios\s*$/im.test(e.body.text));
    if (ios) {
      onOpen?.("preview");
      askIosPreview(sid, true);
    }
    const saidIt = recent.findLast((e) => !!servedUrlIn(e.body.type === "agent.message" ? e.body.text : ""));
    const url = saidIt?.body.type === "agent.message" ? servedUrlIn(saidIt.body.text) : undefined;
    if (!url || url === shownUrl.current) return;
    shownUrl.current = url;
    // A page the agent only screenshotted for itself this turn stays out of the panel (previewBus lookedAtOnly).
    const lane = saidIt!.lane ?? MAIN_LANE;
    const calls: { name: string; arguments: string }[] = [];
    for (let i = events.length - 1; i >= Math.max(0, events.length - 2000); i--) {
      const e = events[i]!;
      if ((e.lane ?? MAIN_LANE) !== lane) continue;
      if (e.body.type === "instruction") break;
      if (e.body.type === "agent.message") calls.push(...e.body.toolCalls);
    }
    if (lookedAtOnly(url, calls)) return;
    openIfPage(url);
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps
  const watchedPr = lastCommit?.body as { prUrl?: string; prCreated?: boolean } | undefined;
  const watching = !secondary && !!watchedPr?.prUrl && !!watchedPr.prCreated && state.driver?.id === me.id && state.run.status !== "running";
  useEffect(() => {
    if (!watching) return;
    let live = true;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      const r = await send({ type: "pr.feedback" });
      if (live && !r.ok && !/No new comments/.test(r.error ?? "")) clearInterval(timer);
    };
    const timer = setInterval(() => void tick(), 120_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [watching, lastCommitSeq]); // eslint-disable-line react-hooks/exhaustive-deps
  // Made again only when an event they read is added (log-memo.ts): at 20,000 events these were most of an event's cost (spec 13).
  const rewinds = useLogMemo(events, (l) => rewindsIn(l as SessionEvent[]), (e) => e.body.type === "folder.restored");
  const checkpoints = useLogMemo(events, (l) => checkpointsByMessage(l as SessionEvent[]), (e) => e.body.type === "instruction" || e.body.type === "run.started" || e.body.type === "run.checkpoint");
  const lastRestoreSeq = useLogFold(events, () => 0, (was, e) => (e.body.type === "folder.restored" ? e.seq : was));
  const undone = useLogMemo(events, (l) => undoneRuns(l as SessionEvent[]), (e) => e.body.type === "run.started" || e.body.type === "run.checkpoint" || e.body.type === "run.ended" || e.body.type === "folder.restored");
  // A quote goes to this column's own box, not to every box open (a split has one a column; a window event reached them all).
  const quoteBox = useRef<QuoteBox | null>(null);
  const quoteTo = useRef<(text: string, from: string | null) => void>(() => {});
  const quote = useCallback((text: string, from: string | null) => quoteTo.current(text, from), []);
  // Pinned over the box (DecisionDock.tsx): the feed's own question cards step aside for it.
  const docked = useDocked(sid);
  // The same object until something it holds changes. Made fresh on every draw, it was new on every frame of streamed
  // text, so every run block and notice in the feed redrew (and re-read every tool call) sixty times a second.
  // `state` is changed in place by each event, which changes `events` too, so `events` stands for both.
  // Two agents' messages to each other since the person last wrote, as one card at the latest (Huddle.tsx); a crew's room keeps its own talk.
  // One agent handing work to two or more others: the whole team as one live card where it was handed out (TeamCard.tsx), shown in Everything.
  // Both read only messages: made again when one is added (log-memo.ts), not on every event (spec 13).
  const teams = useLogMemo(events, (l) => (state.options.team || laneFilter !== ALL ? undefined : teamsIn(l, () => true)), (e) => e.body.type === "instruction", `${laneFilter}|${!!state.options.team}`);
  const huddles = useLogMemo(events, (l) => (state.options.team ? undefined : huddlesIn(l, (e) => laneFilter === ALL || (e.lane ?? MAIN_LANE) === laneFilter, teams)), (e) => e.body.type === "instruction", useMemo(() => ({}), [laneFilter, state.options.team, teams]));
  const ctx: Ctx = useMemo(
    () => ({ me, plan, ...(solo ? { solo } : {}), ...(soloSure ? { soloSure } : {}), connections, state, ...index, ...(huddles ? { huddles } : {}), ...(teams?.size ? { teams } : {}), send, sid, invite, notify, identity, echo, quote, quoteBox, lastCommitSeq, lastApplySeq, lastRestoreSeq, undone, rewinds, checkpoints, events, ...(onOpen ? { onOpen } : {}), ...(onConnect ? { onConnect } : {}), ...(agents ? { agents } : {}), ...(presence ? { presence } : {}), ...(replayLink ? { replayLink } : {}), ...(replaying ? { replaying } : {}), ...(inRoom ? { room: true } : {}) }),
    [me, plan, solo, soloSure, connections, state, index, huddles, teams, send, sid, invite, notify, identity, echo, quote, quoteBox, lastCommitSeq, lastApplySeq, lastRestoreSeq, undone, rewinds, checkpoints, events, onOpen, onConnect, agents, presence, replayLink, replaying, inRoom],
  );
  // "Reconnect" from an agent's card in the Agents hub: the same start this view's own Reconnect makes.
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  useEffect(() => {
    if (pin) return;
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ lane?: string; sid?: string; handled?: boolean; reply?: (r: { ok: boolean }) => void }>).detail;
      const lane = d?.lane;
      // Meant for one session (the IDE's restore bar): the others on the page let it go by.
      if (d?.sid && d.sid !== ctxRef.current.sid) return;
      if (!d?.sid && offstage()) return;
      if (!lane) return;
      if (d?.sid) d.handled = true;
      void reconnectLane(ctxRef.current, lane).then(() => d?.reply?.({ ok: true }));
    };
    window.addEventListener("friday:reconnect-lane", on);
    return () => window.removeEventListener("friday:reconnect-lane", on);
  }, [pin]);
  // Asked from outside the box (the Work rail's "Carry on"): sent the way the box sends it, my agent started first if it isn't
  // running here, then switched to what the message calls for. Sent bare, it sat "Queued" behind an agent nobody started while
  // everything said Ready (QA, 2026-10-28; Arun: "TEST EVERYTHING… EVERY INTERACTION, EVERY VISUAL").
  useEffect(() => {
    if (pin) return;
    const on = (e: Event) => {
      const d = (e as CustomEvent<AskLane>).detail;
      // Something that needs the session's live state, not a message ("Hand on to Codex now", ide/hand-on.ts; Arun, 2026-11-20).
      if (d?.run && d.sid === ctxRef.current.sid) return void ((d.handled = true), d.run(() => ctxRef.current, quickConnect));
      if (!d?.text) return;
      // Meant for one session (a card's own, the header's button): the others on the page let it go by, unhandled.
      if (d.sid && d.sid !== ctxRef.current.sid) return;
      if (!d.sid && offstage()) return;
      d.handled = true;
      // `whenIdle`: held until the lane's run is over (a plan card's Go ahead, pressed while the plan is still being written: sent
      // at once it queued, and ran in whatever mode the plan run was in). Up to ten minutes, then it goes anyway.
      // This view gone meanwhile (another session or page opened): its state no longer moves, so the wait ends and it's sent then,
      // not ten minutes later from what the view last saw.
      const go = async () => {
        for (let i = 0; i < 2000 && d.whenIdle && alive && runOf(ctxRef.current.state, d.lane).status === "running"; i++) await new Promise((r) => setTimeout(r, 300));
        return askLane(ctxRef.current, d.lane, d.text);
      };
      void go().then(d.reply);
    };
    let alive = true;
    window.addEventListener("friday:ask-lane", on);
    return () => ((alive = false), window.removeEventListener("friday:ask-lane", on));
  }, [pin]);
  // "Leave it" on the IDE's restore bar (RestoreBar.tsx): the lane's cut run is ended for good, its queue cleared, so the tool is not
  // handed the turn again when it is next brought back. (Review, 2026-11-19.)
  useEffect(() => {
    if (pin) return;
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ sid: string; lane: string; reply: (r: { ok: boolean; error?: string }) => void; handled?: boolean }>).detail;
      if (!d || d.sid !== ctxRef.current.sid) return;
      d.handled = true;
      void ctxRef.current.send({ type: "run.cancel", ...(d.lane !== MAIN_LANE ? { lane: d.lane } : {}) }).then(d.reply);
    };
    window.addEventListener("friday:stop-lane", on);
    return () => window.removeEventListener("friday:stop-lane", on);
  }, [pin]);

  // Opening a session brings its coding tools back: an agent of mine that is offline is started again on its folder, if that
  // folder is on this computer, without waiting for a message to be sent first. Quietly, and tried again a couple of times if it
  // didn't take (Friday still starting, a folder being made again): once per offline spell left a tool that couldn't start at the
  // very moment the page opened offline until the page was reloaded (Arun, 2026-12-12: "on load it should be auto connected").
  // Again when the window comes back (a wake, the app brought forward). The feed reads how far it got (lane-connect.ts).
  const offlineMine = [MAIN_LANE, ...state.lanes.map((l) => l.id)]
    .filter((id) => {
      const e = state.engines[id];
      return !!e?.tool && !e.online && e.hostId === me.id && !!e.cwd && !replaying;
    })
    .join(",");
  const [connectTick, setConnectTick] = useState(0);
  useEffect(() => {
    if (pin) return;
    const lanes = offlineMine ? offlineMine.split(",") : [];
    // Back, or not mine to bring back any more: forgotten, so a later drop starts afresh.
    for (const lane of [MAIN_LANE, ...ctxRef.current.state.lanes.map((l) => l.id)]) if (!lanes.includes(lane)) connectDone(sid, lane);
    if (!lanes.length) return;
    const now = Date.now();
    let next = Infinity;
    for (const lane of lanes) {
      const c = laneConnect(sid, lane);
      // A start that went through but whose tool never came: counted as a failed try.
      if (c?.phase === "connecting" && !reconnecting.has(`${sid}|${lane}`) && now - c.at > 45_000) connectFailed(sid, lane, "It didn't come back");
      const cur = laneConnect(sid, lane);
      if (!retryDue(cur, now)) {
        const wait = cur?.phase === "failed" ? CONNECT_RETRIES_MS[cur.tries] : cur?.phase === "connecting" ? 46_000 : undefined;
        if (wait !== undefined && cur) next = Math.min(next, cur.at + wait - now);
        continue;
      }
      const c2 = ctxRef.current;
      const cwd = c2.state.engines[lane]?.cwd;
      if (!cwd) continue;
      // With the folder it is a copy of, so a removed worktree can be made again from its branch (local-api describe).
      const of = c2.state.engines[lane]?.copyOf;
      void hostApi(c2.identity, `/api/runner/describe?path=${encodeURIComponent(cwd)}&parked=1${of ? `&copyOf=${encodeURIComponent(of)}` : ""}`).then(
        () => reconnectLane(ctxRef.current, lane, true),
        (err: Error) => connectFailed(sid, lane, err.message || "Its folder isn't on this computer"),
      ).finally(() => setConnectTick((t) => t + 1));
    }
    if (next !== Infinity) {
      const t = setTimeout(() => setConnectTick((x) => x + 1), Math.max(250, next));
      return () => clearTimeout(t);
    }
  }, [offlineMine, pin, sid, connectTick]);
  // Back in the window (a wake, the app brought forward): what had used up its tries gets one more round.
  useEffect(() => {
    if (pin) return;
    const again = () => {
      if (document.visibilityState !== "visible") return;
      const c = ctxRef.current;
      for (const lane of [MAIN_LANE, ...c.state.lanes.map((l) => l.id)]) {
        const was = laneConnect(c.sid, lane);
        // Not on every click into the window: only what failed a while ago.
        if (was?.phase === "failed" && Date.now() - was.at > 60_000) connectDone(c.sid, lane);
      }
      setConnectTick((t) => t + 1);
    };
    window.addEventListener("focus", again);
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [pin]);

  // A mode switched to automatically was for my own run: once that run is over, my agent goes back to the one I picked by hand.
  const revert = [MAIN_LANE, ...state.lanes.map((l) => l.id)]
    .filter((id) => state.engines[id]?.hostId === me.id && !replaying && revertTo(state, id))
    .join(",");
  useEffect(() => {
    if (!revert) return;
    // A column of a split chat goes back for its own agent: a lane switched in split view never went back before.
    for (const lane of revert.split(",").filter((l) => !pin || l === pin)) {
      const c = ctxRef.current;
      const hand = revertTo(c.state, lane);
      // Quiet: nobody pressed anything, so it is said on the mode's own pill, on hover, not as a note floating over the box the
      // pointer happens to rest on (Arun's e2e pass, 2026-11-04).
      if (hand) void smartSwitch(c, lane, { mode: hand, why: "the run it was switched for is over" }, false, true);
    }
  }, [revert, pin]);

  // Where an older change set's patches are fetched from, as its card is opened (patchSource.ts). The same value while the
  // session is: a new one on every render had React look through the whole feed for its readers on every live event.
  const patchSource = useMemo(() => ({ sid: ctx.sid, invite: ctx.invite }), [ctx.sid, ctx.invite]);
  // One agent as a terminal (Arun, 2026-10-30: "LIKE HERDR DOES IT… A TOGGLE… SWTICHING FROM GUI TO TUI", "a custom TUI for like
  // all of the coding tools"): Friday's own TUI for any agent in view (Tui.tsx), and from there, for Claude Code and Codex on
  // this person's computer, the tool's own screen on the same conversation (Terminal.tsx LaneTui), its turns held meanwhile.
  // Code sessions only: a Crew room or a Work session reads as it is.
  const tuiHere = !replaying && !state.options.team && !state.options.work;
  const tuiLane = laneFilter !== ALL && tuiHere ? laneFilter : null;
  const tuiTool = tuiLane ? state.engines[tuiLane]?.tool : undefined;
  const nativeCan = !!tuiLane && !!tuiTool && state.engines[tuiLane]?.hostId === me.id && TERMINAL_TOOLS.has(tuiTool) && hasShells();
  const [tuiView, setTuiView] = useTuiView();
  // Sent back to Friday's view (← friday) while its tool finishes in its screen: Friday's view at once, the screen handed back after.
  // Back to chat while its tool works there: chat at once, the screen handed back once the tool is done.
  const nativeOn = nativeCan && !!state.terminals?.[tuiLane!] && !friday(sid, tuiLane!) && (tuiView || !handingBack(sid, tuiLane!));
  const [, redraw] = useState(0);
  const toFriday = (l: string) => (preferFriday(sid, l, true), handBackWhenDone(sid, invite, l), redraw((n) => n + 1));
  // All agents too: every agent's own screen side by side (Arun, 2026-10-30: "also do it for the all agents tab too").
  const ftuiAll = tuiView && laneFilter === ALL && tuiHere && everyone.length > 0;
  // A coding tool's own screen is the terminal view, always; Friday's TUI only for an agent sent to it (← friday), a tool with no
  // screen to resume in, and All agents (Arun, 2026-10-30: "always load on native coding tool terminal the friday TUI will be
  // only visible if selected"). While its screen opens, or if it can't, the view says so rather than showing Friday's.
  const wantsNative = !!tuiLane && tuiView && nativeCan && !friday(sid, tuiLane);
  // Why its screen didn't open, as of which attach of its runner: once it attaches again (a restart, a reconnect), it is tried
  // again by itself rather than waiting on Try again.
  const [nativeErrs, setNativeErr] = useState<Record<string, { msg: string; seq: number }>>({});
  const nativeErr: Record<string, string> = {};
  for (const [l, e] of Object.entries(nativeErrs)) if (e.seq === (state.engines[l]?.sinceSeq ?? -1)) nativeErr[l] = e.msg;
  const laneOnline = !!tuiLane && !!state.engines[tuiLane]?.online;
  // At work, or with work about to start: switching views never stops it (Arun, 2026-10-30: "dont make the thing stop when
  // witching from GUI to TUI or TUI to GUI"). Its turn goes on in Friday's view, and its own screen opens once it is done.
  const atWork = (l: string) => {
    const st = runOf(state, l).status;
    return st === "running" || st === "waiting_for_human" || (st !== "paused" && runnableQueue(events, l, pendingFor(state, l)).length > 0);
  };
  const tuiBusy = !!tuiLane && !nativeOn && atWork(tuiLane);
  const nativeWaiting = wantsNative && !nativeOn && !tuiBusy;
  const ftuiOn = (!!tuiLane && tuiView && !nativeOn && (!wantsNative || tuiBusy)) || ftuiAll;
  const tuiOn = nativeOn || ftuiOn || nativeWaiting;
  const toNative = async () => {
    preferFriday(sid, tuiLane!, false);
    const r = await openLaneTerminal(sid, invite, tuiLane!);
    if ("error" in r && !r.busy) ctx.notify(r.error);
  };
  // Something for an agent open in its own screen (another agent's message, a nudge): the screen goes back to Friday as soon as
  // its tool is waiting and its person isn't typing, the turn runs, and the screen opens again after it. The terminal view never
  // holds the team's work up.
  const takeBack = !secondary && hasShells() ? Object.keys(state.terminals ?? {}).filter((l) => state.engines[l]?.hostId === me.id && runOf(state, l).status !== "paused" && runnableQueue(events, l, pendingFor(state, l)).length > 0) : [];
  const takeBackKey = takeBack.join(",");
  useEffect(() => {
    for (const l of takeBackKey ? takeBackKey.split(",") : []) handBackWhenDone(sid, invite, l, { typedFor: 15_000 });
  }, [takeBackKey, sid]); // eslint-disable-line react-hooks/exhaustive-deps
  // The terminal view is the tool's own wherever it can be (Arun, 2026-10-30: "make sure the terminal view is using native
  // view"): Claude Code or Codex on this computer opens on its conversation, its turns held, as the view comes to it. Friday's
  // TUI is for the rest, for one that couldn't open (said once), and for an agent its person sent back to it ("← friday").
  // Every other agent here that opens in its own screen, started ahead in the background, so its tab is instant (warmLaneTerminal):
  // only the main chat does it, one at a time, and never one sent back to Friday's view.
  // An agent at work is left to it, and started ahead once it is done.
  const warmable = !secondary && tuiView && tuiHere && hasShells() ? everyone.filter((l) => l !== tuiLane && state.engines[l]?.hostId === me.id && state.engines[l]?.online && TERMINAL_TOOLS.has(state.engines[l]?.tool ?? "") && !state.terminals?.[l] && !friday(sid, l) && !atWork(l)) : [];
  const warmKey = warmable.join(",");
  const [rewarm, setRewarm] = useState(0);
  useEffect(() => {
    if (!warmKey) return;
    let gone = false;
    void (async () => {
      for (const lane of warmKey.split(",")) {
        if (gone) return;
        const r = await warmLaneTerminal(sid, invite, lane, state.engines[lane]?.computer ?? state.engines[lane]?.machine);
        // Still finishing (its runner letting the turn go): asked again in a moment.
        if (r?.busy) setTimeout(() => !gone && setRewarm((n) => n + 1), 2_000);
        else if (r) (preferFriday(sid, lane, "briefly"), redraw((n) => n + 1));
      }
    })();
    return () => void (gone = true);
  }, [warmKey, sid, rewarm]); // eslint-disable-line react-hooks/exhaustive-deps
  const autoNative = nativeWaiting && laneOnline && !nativeErr[tuiLane!];
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!autoNative) return;
    const lane = tuiLane!;
    let gone = false;
    // Its shell started with the request, not after the view has heard back: the tool is already starting as its screen draws.
    const seq = state.engines[lane]?.sinceSeq ?? -1;
    void warmLaneTerminal(sid, invite, lane, state.engines[lane]?.computer ?? state.engines[lane]?.machine).then((r) => {
      if (gone || !r) return;
      if (r.busy) setTimeout(() => !gone && setRetry((n) => n + 1), 2_000);
      else setNativeErr((e) => ({ ...e, [lane]: { msg: r.error, seq } }));
    });
    return () => void (gone = true);
  }, [autoNative, sid, tuiLane, retry]); // eslint-disable-line react-hooks/exhaustive-deps

  // Quoted words turn the box to the agent that wrote them, so "this part, but…" goes to the right one (QuoteSelection).
  quoteTo.current = (text, from) => {
    const known = !!from && (from === MAIN_LANE || state.lanes.some((l) => l.id === from));
    if (known && !pin && from !== target) (pick(from), laneFilter !== ALL && setLaneFilter(from));
    requestAnimationFrame(() => quoteBox.current?.add(text));
  };

  return (
    <PatchSource.Provider value={patchSource}>
    <section
      ref={sectionRef}
      className={`activity-main${pin ? " is-column" : ""}${tuiOn ? " is-tui" : ""}`}
      data-crew={isLocal() && state.options.team ? "" : undefined}
      aria-label={pin ? `${laneLabel(state, pin)} chat` : "Activity"}
      {...(pin && onFocusLane ? { onPointerDownCapture: () => onFocusLane(pin), onFocusCapture: () => onFocusLane(pin) } : {})}
      // "It's up at http://localhost:5174/" opens in the Preview browser beside
      // the conversation, not in a window of its own. Anything else is left alone.
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest?.("a[href]");
        const href = a?.getAttribute("href") ?? "";
        if (!a || !isLocalUrl(href) || !onOpen) return;
        e.preventDefault();
        openInPreview(href, sid);
        onOpen("preview", true);
      }}
    >
      {removeUI}
      {pin && (
        <div className="col-head">
          {onPickLane ? (
            <MenuButton
              className="col-pick"
              label="Which agent this column shows"
              text={laneLabel(state, pin)}
              mark={agentLook(state, pin, 15).mark}
              width={260}
              items={() => [
                { heading: "Show in this column" },
                ...everyone.map((id) => ({
                  label: laneLabel(state, id),
                  mark: agentLook(state, id, 14).mark,
                  checked: id === pin,
                  hint: otherLanes?.includes(id) ? "other column" : undefined,
                  live: runOf(state, id).status === "running",
                  onSelect: () => onPickLane(id),
                })),
              ]}
            />
          ) : (
            <>
              <span className="col-mark">{agentLook(state, pin, 15).mark}</span>
              <span className="col-name">{laneLabel(state, pin)}</span>
            </>
          )}
          {state.engines[pin]?.branch && <span className="col-branch">{state.engines[pin]!.branch}</span>}
          {runOf(state, pin).status === "running" && <span className="lane-tab-live" title="Working" />}
          {onCloseColumn && (
            <button type="button" className="icon-btn tiny col-x" aria-label="Close this column" title="Close this column" onClick={onCloseColumn}>
              <Icon name="x" size={14} />
            </button>
          )}
        </div>
      )}
      {/* One agent on Solo has nothing to switch between and no one else's messages to filter out: no bar for it. Except in the
          local edition, where the bar's + is how a second agent joins, and a team of agents is the point. */}
      {!pin && bar && (cardHere || filter !== "all" || lanes.length > 0 || startingNow.length > 0 || needs.length > 0 || (!solo && events.length > 15) || (isLocal() && Object.keys(state.engines).length > 0)) && (
      // The agents' switch, pinned at the top of the chat column and centred over it (Arun, 2026-11-09, option C: the header holds
      // only the session and its people). Above the feed's scroller, so it stays as the chat scrolls and never lies over a message.
      <div className={cardHere ? "agent-only" : "feed-toolbar agent-switch"} data-slot="session.agents">
        {cardHere && laneFilter !== ALL && (
          <span className="agent-only-chip">
            <span className="tc-mark" style={{ "--tint": agentLook(state, laneFilter, 11).tint } as React.CSSProperties}>{agentLook(state, laneFilter, 11).mark}</span>
            Showing {agentNameFor(state, laneFilter)} only
            <button type="button" className="agent-only-x" aria-label="Show every agent's work" title="Show every agent's work" onClick={() => setLaneFilter(ALL)}>
              <Icon name="x" size={12} />
            </button>
          </span>
        )}
        {!cardHere && (
          <div className="lane-tabs-wrap">
          <div className={`lane-tabs${tabsOver ? " over" : ""}${tabsEdge}`} ref={tabsEl} role="tablist" aria-label="Filter by agent" onKeyDown={tabListKeys} onScroll={(e) => edgesOf(e.currentTarget)}>
            {[...([["all", allLabel], ...shownIds.map((id) => [id, agentNameFor(state, id)])] as [string, string][]).map(([id, name]) => {
              const look = id === "all" ? null : agentLook(state, id, 13);
              const st = id === "all" ? undefined : statusOf(id);
              const behind = id === "all" || laneFilter === id ? 0 : (unread[id] ?? 0);
              const key = everyone.indexOf(id) + 1;
              let tokens = st?.tokens ? ` · ${shortTokens(st.tokens)} tokens used` : "";
              if (state.options.work) tokens = ""; // no token counts in Work, the tab's tip included (Arun, 2026-10-28: "iron everything and ensure we are good")
              // Whose it is and where it stands, in its tip ("Claude Code · Bea's · working"): the switch shows the name alone.
              const owned = id === "all" ? null : ownerOf(id);
              const whose = owned?.owner ? `${owned.owner.split(/\s+/)[0]}'s` : id !== "all" && state.engines[id]?.hostId === me.id ? "yours" : "";
              const word = st ? tabWords(tabState(st.status, st.needsYou), st.startedAt, Date.now(), st.now.word) : "";
              const said = `${[owned?.name ?? name, whose, word && word[0]!.toLowerCase() + word.slice(1)].filter(Boolean).join(" · ")}${tokens}`;
              const tip = id === "all" ? `Every agent's work · ${agentKey(0)}` : `${said}${key && key < 10 ? ` · ${agentKey(key)}` : ""}`;
              const coming = id === "all" ? undefined : startingOn(startingNow, state, id);
              const who = id === "all" ? null : ownerOf(id);
              // Keyed by its tool while it starts, so the tab drawn before its lane existed is the same one, and its mark eases in once.
              if (coming) return <StartingLaneTab key={`starting-${coming.tool}`} tool={coming.tool} name={name} on={laneFilter === id} onClick={() => pickLane(id)} />;
              return (
                <button key={id} type="button" role="tab" aria-selected={laneFilter === id} ref={laneFilter === id ? tabIntoView : undefined} className={`lane-tab${laneFilter === id ? " on" : ""}${st?.needsYou ? " needs" : ""}`} data-state={id === "all" ? undefined : tabState(st?.status, st?.needsYou)} data-owned={who?.owner ? "" : undefined} data-tip={id === "all" || maxColumns(innerWidth) < 2 ? tip : `${tip} · drag onto the chat to open beside`} draggable={id !== "all"} onDragStart={id === "all" ? undefined : (e) => {
                    // Dragged onto the chat, it opens in a column beside the agent in view (SessionView).
                    e.dataTransfer.setData(AGENT_DRAG, id);
                    e.dataTransfer.effectAllowed = "copy";
                    dispatchEvent(new CustomEvent("friday:agent-drag", { detail: { lane: id } }));
                  }} onDragEnd={id === "all" ? undefined : () => dispatchEvent(new CustomEvent("friday:agent-drag", { detail: { lane: null } }))} aria-label={st ? `${name}: ${st.line}` : name} style={look ? ({ "--tint": look.tint } as React.CSSProperties) : undefined} onClick={(e) => {
                    if (laneFilter !== id) return pickLane(id);
                    const r = e.currentTarget.getBoundingClientRect();
                    setKindMenu(kindMenu ? null : { x: r.left, y: r.bottom + 4 });
                  }} onContextMenu={id === "all" ? undefined : (e) => {
                    // Right-click on any agent's tab: its menu where the pointer is, without switching the view to it.
                    e.preventDefault();
                    setKindMenu({ x: e.clientX, y: e.clientY, lane: id });
                  }}>
                  {look && <span className="lane-tab-mark">{look.mark}</span>}
                  <span className="lane-tab-text">
                    <span className="lane-tab-name">
                      <TabName name={who?.name ?? name} />
                      {/* Out of usage: when it is back, after its name, its mark dimmed and no ring, which read as a spinner (audit CODE-23 B). */}
                      {id !== "all" && st?.status === "limited" && backAtOf(st.line) && <span className="lane-tab-until"> · {backAtOf(st.line)}</span>}
                    </span>
                  </span>
                  {/* Its state as the small ring just after the name, in place of the big one round its mark (Arun, 2026-11-03). */}
                  {id !== "all" && st?.status !== "limited" && <StateRing state={tabRing(tabState(st?.status, st?.needsYou))} />}
                  {id !== "all" && state.lead === id && <CrownIcon className="lane-tab-lead size-3.5" aria-label="Leads the other agents" />}
                  {st && <AgentState status={st.status} needsYou={st.needsYou} word={st.now.word} />}
                  {behind > 0 && <span className="lane-tab-unread" aria-label={`${behind} new`}>{behind > 9 ? "9+" : behind}</span>}
                  {laneFilter === id && filter !== "all" && <span className="lane-tab-kind">{filter === "team" ? "Team" : "Agent"}</span>}
                  {laneFilter === id && <Icon name="chevronDown" size={12} />}
                </button>
              );
            }),
            // One list with the tabs above, so this tab and its lane's are one element.
            ...startingAhead.map((s) => <StartingLaneTab key={`starting-${s.tool}`} tool={s.tool} name={ENGINE_NAMES[s.tool]} />)]}
          </div>
          {hiddenIds.length > 0 && (
            // Named in words, never "≡ +1" (audit B-24): the agent in view when it is behind it, else how many there are.
            <button type="button" className={cn("lane-all lane-more", hiddenIds.includes(laneFilter) && "on")} aria-haspopup="menu" aria-expanded={!!agentMenu} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAgentMenu(agentMenu ? null : { x: Math.max(8, r.right - 240), y: r.bottom + 4 }); }}>
              {hiddenIds.includes(laneFilter) ? (
                <>
                  <span className="lane-tab-mark">{agentLook(state, laneFilter, 13).mark}</span>
                  <span className="lane-more-name">{ownerOf(laneFilter).name}</span>
                  {hiddenIds.length > 1 && <span className="lane-more-n">+{hiddenIds.length - 1}</span>}
                </>
              ) : (
                <span>{shownIds.length ? `${hiddenIds.length} more` : `${hiddenIds.length} agents`}</span>
              )}
              {hiddenIds.some((id) => statusOf(id)?.needsYou) ? <AgentState status="waiting" needsYou /> : hiddenIds.some((id) => runOf(state, id).status === "running") && <span className="lane-tab-live" aria-label="One is working" />}
              <Icon name="chevronDown" size={13} />
            </button>
          )}
          {/* Another agent, one press from the agents already here. Beside the tabs rather than the last of them: in the list it
              was the part a narrow window cut off and faded under "More agents", and a button is no tab of a tab list (Arun,
              2026-10-28: "iron everything and ensure we are good… any logic errors and fixes"). */}
          {onConnect && me.role !== "viewer" && (
            <button
              type="button"
              className="lane-add"
              aria-label={linksInstead(state) ? "Open a linked thread" : "Add an agent"}
              data-tip={linksInstead(state) ? "Open a linked thread" : "Add an agent"}
              aria-expanded={!!addMenu}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setAddMenu(addMenu ? null : { x: r.left, y: r.bottom + 4 });
              }}
            >
              <Icon name="plus" size={14} />
            </button>
          )}
          </div>
        )}
        {/* Everything any agent here is held up on you for, one press (or ⌘J) from each in turn. */}
        {/* Each agent in sight says it needs you on its own card: the pill is for those behind +N, and for ⌘J. */}
        {!cardHere && needs.some((a) => hiddenIds.includes(a.lane)) && (
          <button type="button" className="needs-pill" data-tip={`${needs.map((a) => a.name).join(", ")} · ${nextKey()} goes to the next`} onClick={() => jumpToNeeds(sid, hubAgents)}>
            <AgentState status="waiting" needsYou />
            <span>{needs.length === 1 ? `${needs[0]!.name} needs you` : `${needs.length} need you`}</span>
            <kbd>{nextKey()}</kbd>
          </button>
        )}
        {addMenu && onConnect && (
          <ContextMenu
            at={addMenu}
            onClose={() => setAddMenu(null)}
            items={() => [
              ...(linksInstead(state) ? [] : crewAddRows()),
              { heading: linksInstead(state) ? "Open a linked thread" : "Add an agent" },
              // The ones on this computer first: a tool that isn't installed has nothing to join with.
              ...splitTools(installedOn(identity)).here.map((t) => ({ label: ENGINE_NAMES[t], mark: <EngineMark tool={t} size={14} />, onSelect: () => onConnect("", t) })),
              { label: "Other agents…", icon: "plus" as const, onSelect: () => onConnect("") },
              ...(linksInstead(state) ? [] : modelAddRows()),
            ]}
          />
        )}
        {agentMenu && (
          <ContextMenu
            at={agentMenu}
            onClose={() => setAgentMenu(null)}
            items={() => [
              { heading: "More agents" },
              // Each as its tab would show it: the mark in its state's ring, whose it is, and where it stands under the name.
              ...hiddenIds.map((id) => {
                const st = statusOf(id);
                const who = ownerOf(id);
                return {
                  label: who.name,
                  title: laneLabel(state, id),
                  mark: (
                    <span className="menu-agent-mark" data-state={tabState(st?.status, st?.needsYou)}>
                      {agentLook(state, id, 13).mark}
                      {who.owner && <span className="lane-tab-owner" aria-hidden="true">{initials(who.owner)}</span>}
                    </span>
                  ),
                  sub: `${state.lead === id ? "Leads · " : ""}${tabSub(id)}`,
                  onSelect: () => pickLane(id),
                };
              }),
            ]}
          />
        )}
        {kindMenu && (
          <ContextMenu
            at={kindMenu}
            onClose={() => setKindMenu(null)}
            items={() => {
              const target = kindMenu.lane ?? laneFilter;
              return [
              { heading: "Show" },
              // On Solo there is no team to read messages from, so it is everything or the agents' work.
              ...(([["all", "Everything", "list"], ["team", "Team messages", "users"], ["agent", "Agent work", "agent"]] as [FeedFilter, string, IconName][]).filter(([v]) => !(solo && v === "team"))).map(([v, label, icon]) => ({ label, icon, checked: filter === v, onSelect: () => setFilter(v) })),
              // Two agents' chats side by side, from the agent's own menu (Arun, 2026-10-24: "get rid of this button and move this
              // function as an option for the coding tools dropdown"): this one beside the one in view, or the two closed back to one.
              ...(split && target !== "all" && (split.on || split.can)
                ? [
                    { heading: "View" },
                    split.on
                      ? { label: "Back to one chat", icon: "sidePanel" as const, onSelect: () => split.toggle() }
                      : { label: target === laneFilter ? "Side by side with another agent" : "Open beside this chat", icon: "sidePanel" as const, onSelect: () => split.toggle(target === laneFilter ? undefined : target) },
                  ]
                : []),
              // An agent added beside the main one can leave from its own tab, as it can from the Agents hub.
              ...(target !== "all" && (me.role === "owner" || me.role === "editor")
                ? [
                    { heading: "Agent" },
                    // The boss: one agent hands the others work and puts it together (agent-mesh.ts assign_task).
                    ...(everyone.length > 1
                      ? [
                          state.lead === target
                            ? { label: "Stop leading the others", icon: "x" as const, onSelect: () => void send({ type: "lead.set", lane: null }).then((r) => !r.ok && notify(r.error ?? "Couldn't do that.")) }
                            : {
                                label: "Make it lead the others",
                                icon: "crown" as const,
                                onSelect: () => void send({ type: "lead.set", lane: target }).then((r) => !r.ok && notify(r.error ?? "Couldn't do that.")),
                              },
                        ]
                      : []),
                    {
                      label: "Rename",
                      icon: "pencil" as const,
                      onSelect: () => {
                        const id = target;
                        askRemove({
                          title: `Rename ${laneLabel(state, id)}`,
                          body: "Everyone in the session sees the new name, in the chat and in the Agents panel.",
                          action: "Rename",
                          danger: false,
                          input: { label: "Agent name", value: laneLabel(state, id), maxLength: 40 },
                          onConfirm: async (name) => {
                            const r = await send({ type: "lane.rename", laneId: id, name });
                            if (!r.ok) throw new Error(r.error ?? "Couldn't rename the agent.");
                          },
                        });
                      },
                    },
                  ]
                : []),
              ...(target !== "all" && target !== MAIN_LANE && me.role === "owner"
                ? [
                    {
                      label: "Remove agent",
                      icon: "trash" as const,
                      danger: true,
                      onSelect: () => {
                        const id = target;
                        askRemove({
                          title: `Remove ${laneLabel(state, id)}?`,
                          body: "It stops and leaves this session. Its changes stay in the folder.",
                          action: "Remove agent",
                          onConfirm: async () => {
                            const r = await send({ type: "lane.remove", laneId: id });
                            if (r.ok) setLaneFilter("all");
                            else throw new Error(r.error ?? "Couldn't remove the agent.");
                          },
                        });
                      },
                    },
                  ]
                : []),
            ];
            }}
          />
        )}
      </div>
      )}
      {/* Opens at the bottom at once: scrolling smoothly down through the whole history, every time a session opened, was a
          wait dressed up as an animation. New words still glide in (resize). */}
      {/* A fresh view for each agent and each filter: it opens on the latest message, rather than gliding down to it. */}
      {nativeOn ? (
        // One per agent: kept across a switch, it ran the last agent's line in the next one's screen (Arun, 2026-10-30: "it properly
        // switches the native terminals based on the coding tool lane").
        <LaneTui key={`${sid}|${tuiLane}`} sid={sid} invite={invite} lane={tuiLane!} tool={tuiTool!} live={live?.[tuiLane!]} title={laneLabel(state, tuiLane!)} {...((state.engines[tuiLane!]?.computer ?? state.engines[tuiLane!]?.machine) ? { machine: (state.engines[tuiLane!]!.computer ?? state.engines[tuiLane!]!.machine)! } : {})} onBack={() => toFriday(tuiLane!)} />
      ) : nativeWaiting ? (
        <div className="lane-tui lane-tui-wait" role="status">
          {nativeErr[tuiLane!] ? (
            <>
              <p className="small">
                {laneLabel(state, tuiLane!)}'s screen couldn't open: {nativeErr[tuiLane!]}
              </p>
              <span className="lane-tui-wait-acts">
                <button type="button" className="btn small" onClick={() => (setNativeErr(({ [tuiLane!]: _gone, ...rest }) => rest), setRetry((n) => n + 1))}>
                  Try again
                </button>
                <button type="button" className="link-btn small" onClick={() => (preferFriday(sid, tuiLane!, true), setRetry((n) => n + 1))}>
                  Use Friday's view
                </button>
              </span>
            </>
          ) : (
            <p className="muted small">{laneOnline ? `Opening ${laneLabel(state, tuiLane!)}…` : `Waiting for ${laneLabel(state, tuiLane!)} to reconnect…`}</p>
          )}
        </div>
      ) : ftuiAll ? (
        // All agents: each one's own screen side by side, its tool's where it has one and Friday's for the rest (Arun, 2026-10-30:
        // "make sure terminal view works for the all agents tab"). One terminal for everyone had every agent held and nothing
        // sent there ran.
        // The last pane takes what its row leaves, so three agents are two above and one across, never an empty quarter (Arun,
        // 2026-11-02: "design this better for terminal view").
        <div className="tui-grid" style={((cols) => ({ "--tui-cols": cols, "--tui-last": everyone.length % cols ? cols - (everyone.length % cols) + 1 : 1 }))(everyone.length > 4 ? 3 : everyone.length > 1 ? 2 : 1) as React.CSSProperties}>
          {everyone.map((l) => {
            const tool = state.engines[l]?.tool;
            const native = !!tool && TERMINAL_TOOLS.has(tool) && state.engines[l]?.hostId === me.id && hasShells() && !friday(sid, l);
            if (native && state.terminals?.[l]) return <LaneTui key={`${sid}|${l}`} sid={sid} invite={invite} lane={l} tool={tool} live={live?.[l]} title={laneLabel(state, l)} {...((state.engines[l]?.computer ?? state.engines[l]?.machine) ? { machine: (state.engines[l]!.computer ?? state.engines[l]!.machine)! } : {})} onBack={() => toFriday(l)} />;
            if (native && !atWork(l) && state.engines[l]?.online)
              return (
                <div key={`${sid}|${l}`} className="lane-tui lane-tui-wait" role="status">
                  <p className="muted small">Opening {laneLabel(state, l)}…</p>
                </div>
              );
            return (
              <FridayTui
                key={`${sid}|${l}`}
                sid={sid}
                lanes={[l]}
                to={l}
                state={state}
                events={events}
                me={me}
                send={send}
                notify={ctx.notify}
                onChat={() => setTuiView(false)}
                {...(native ? { onNative: () => (preferFriday(sid, l, false), redraw((n) => n + 1)) } : {})}
              />
            );
          })}
        </div>
      ) : ftuiOn ? (
        <FridayTui
          key={`${sid}|${tuiLane}`}
          sid={sid}
          lanes={[tuiLane!]}
          to={tuiLane!}
          state={state}
          events={events}
          me={me}
          send={send}
          notify={ctx.notify}
          onChat={() => setTuiView(false)}
          {...(nativeCan ? { onNative: () => void toNative() } : {})}
        />
      ) : (
      <>
      {/* The room's plan over its chat (crew-plan.tsx): the goal and whose each step is, live. */}
      {isLocal() && state.options.team && laneFilter === ALL && (
        <Suspense fallback={null}>
          <RoomPlanStrip sid={sid} invite={ctx.invite} state={state} events={events} />
        </Suspense>
      )}
      {/* A scroller per teammate tab: its Settings or Activity opens at its top, its Chat at the newest (audit CREW-11, 2026-11-04). */}
      <Conversation key={`${laneFilter}|${filter}|${mateTab}`} data-slot="session.feed" className="min-h-0 flex-1" initial="instant" onFollow={setFollowing} {...(mateTab !== "chat" ? { openAt: ".tm-page" } : agentUnreadAt !== -1 ? { openAt: "[data-catchup]" } : {})}>
        <ConversationContent className="mx-auto w-full max-w-[var(--read-w,860px)] gap-5 px-6 py-5">
          {state.options.team && laneFilter !== ALL && (isLocal() ? <MateChatTop lane={laneFilter} identity={ctx.identity} notify={ctx.notify} empty={visible.length === 0} /> : <TeammateHeader lane={laneFilter} identity={ctx.identity} notify={ctx.notify} {...(state.engines[laneFilter]?.branch ? { branch: state.engines[laneFilter]!.branch! } : {})} />)}
          {state.options.team && <ThreadHost sid={sid} events={events} send={(c) => send(c as never)} meId={me.id} />}
          {state.options.team && laneFilter === ALL && <RoomIntro sid={sid} />}
          {/* A workflow in this room waiting for your OK (WorkflowAsks.tsx): at the top, where it can't be missed. */}
          {state.options.team && laneFilter === ALL && ctx.identity && <WorkflowAsks identity={ctx.identity} sid={sid} />}
          {state.options.team && laneFilter === ALL && <RoomsNow sid={sid} identity={ctx.identity} empty={visible.length === 0} onOpen={(r) => dispatchEvent(new CustomEvent("friday:open-session", { detail: { sid: r.sid, invite: r.invite } }))} />}
          {visible.length === 0 ? (
            // A crew mate's empty chat is its greeting (MateHello), which says if it is offline too.
            isLocal() && state.options.team && laneFilter !== ALL ? null : <ConversationEmptyState
              icon={<SparklesIcon className="size-6" />}
              title={emptyTitle}
              description={emptyText}
            />
          ) : (
            <>
            {/* A thread from before one driver per thread (spec 31, migration rule 2): open as before, said once at its top. */}
            {start === 0 && oldMultiLane(state) && <p className="feed-old-lanes">This thread has several agents from before. New agents open as linked threads.</p>}
            {/* A linked thread opens with the task its parent gave it, one press back to the parent (Orca's "Task from coordinator ↗"). */}
            {start === 0 && !!state.options.parent && ((ev) => (ev ? <Suspense fallback={null}><TaskFromCard ev={ev} ctx={ctx} /></Suspense> : null))(events.find((e) => e.body.type === "instruction" && e.body.peer?.fromSid === state.options.parent))}
            {start > 0 && (
              <button
                type="button"
                className="feed-earlier"
                onClick={(e) => {
                  // The words being read stay where they are as the earlier ones are drawn above them (audit CREW-22, 2026-11-04):
                  // kept at the same distance from the feed's end, a few frames while it settles.
                  const sc = e.currentTarget.closest<HTMLElement>("[data-scroll-root]");
                  const fromEnd = sc ? sc.scrollHeight - sc.scrollTop : 0;
                  setFrom(seqOfItem(visible[Math.max(0, start - FEED_WINDOW)]!));
                  if (sc) for (const ms of [0, 50, 150, 300]) setTimeout(() => (sc.scrollTop = sc.scrollHeight - fromEnd), ms);
                }}
              >
                Show earlier · {start}
              </button>
            )}
            {visible.slice(start).map((it, at) => {
              const i = at + start;
              const laneId = laneOfItem(it);
              const idx = lanes.findIndex((l) => l.id === laneId);
              // Only work from an extra lane is marked; the main lane is the
              // default and a tag on every card would just be noise.
              const lane = idx === -1 ? null : lanes[idx]!;
              const seq = it.kind === "run" ? it.key : it.kind === "notes" ? it.evs[0]!.seq : it.ev.seq;
              // In a crew room, a mate's reply right after its own last one, with nothing between and within ten minutes of it, carries on
              // under the same face and name rather than drawing them again (Arun, 2026-12-01, the room revamp: "more simpler and not
              // over crowding").
              const prev = i > 0 ? visible[i - 1] : undefined;
              // A reply with a reason of its own in its head (woke on, a routine, a goal, another mate's ask) keeps its head: tucked
              // under the last one it would hide why it came (local-crew-wakes: a second wake's "Woke on" went unseen).
              const ownWhy = (r: { lane: string; key: number }) => {
                const st = startOf(ctx.events, r.lane, r.key);
                const w = st ? whyRun(ctx.events, st, ctx.me.id) : null;
                return !!w && w.label !== "You asked";
              };
              // A message still waiting its turn draws nothing here (it sits in the queue over the box) and is drawn once read: it is not
              // settled until then, or a row scrolled off while it waited stayed held empty (local-git-flow: "Resolve with" sent as the
              // turn ended never showed in the conversation).
              const cont = !!state.options.team && isLocal() && it.kind === "run" && prev?.kind === "run" && prev.lane === it.lane && !breaks[i] && !ownWhy(it) && i !== unreadAt && Math.abs((it.messages[0]?.ts ?? Date.now()) - (prev.messages.at(-1)?.ts ?? prev.ended?.ts ?? 0)) < 10 * 60_000;
              return (
                // data-seq anchors the catch-up panel's "jump to where you left off".
                <FeedRow key={feedKey(it)} sketch={it.kind === "run" && it.ended && !state.options.team && i < visible.length - SKETCH_AFTER ? <RunSketch item={it} ctx={ctx} /> : undefined} settled={it.kind === "run" ? !!it.ended : !(it.kind === "event" && it.ev.body.type === "instruction" && stillPending(state, laneId, ctx.delivered).includes(seq))} data-seq={seq} data-lane={laneId} data-feed-sid={ctx.sid} {...(cont ? { "data-cont": "" } : {})} className={`${lane ? "feed-item agent-lane" : "feed-item"}${isSetAside(rewinds, seq, laneId) ? " set-aside" : ""}`} style={lane ? ({ "--tint": agentLook(state, lane.id).tint } as React.CSSProperties) : undefined}>
                  {breaks[i] && <div className="tm-daybreak" role="separator">{breaks[i]}</div>}
                  {/* Where the new part starts: what arrived after this person last looked, as a line that stays where it was when they opened the room. */}
                  {i === unreadAt && <div className="feed-unread" role="separator" aria-label="New since you looked" {...(i === agentUnreadAt ? { "data-catchup": "" } : {})}><span>New since you looked</span></div>}
                  {/* Who is speaking, once per stretch: the name over the first of an agent's items, not over every one. */}
                  {tags && lane && it.kind !== "run" && !talkHead(it) && (i === 0 || laneOfItem(visible[i - 1]!) !== laneId) && !answeredBelow(i) && (
                    <span className="lane-tag">
                      <span className="lane-tag-mark">{agentLook(state, lane.id, 12).mark}</span>
                      {agentNameFor(state, lane.id)}
                    </span>
                  )}
                  {/* One row that can't be drawn is one quiet line, not the whole window (guard.tsx). */}
                  <Guard where="feed row" reset={rowStamp(it)}>
                  {it.kind === "run" ? (
                    <>
                      {teamGroup?.(it) ?? teamRun?.(it) ?? <RunBlock item={it} ctx={ctx} latest={it.key === lastRunKeys.get(it.lane)} handed={it.key === lastRunKeys.get(it.lane) && !!handedLane(state, it.lane)} active={!it.ended && it.key === lastRunKeys.get(it.lane) && it.closedBy !== "run.pause" && it.closedBy !== "run.cancel" && runOf(state, it.lane).status !== "idle" && runOf(state, it.lane).status !== "error"} typing={it.streaming ? typingOf(streams[it.lane]) : null} {...(streams[it.lane]?.tool ? { drafting: streams[it.lane]!.tool } : {})} />}
                      {state.options.team && it.key === lastShownRun.get(it.lane) && ((at) => at && <PlanStopped ctx={ctx} lane={it.lane} at={at} />)(it.ended ?? it.messages.at(-1))}
                    </>
                  ) : it.kind === "notes" ? (
                    it.allowed ? <AllowedLine evs={it.evs as Ev<"engine.approval">[]} ctx={ctx} /> : <NotesLine evs={it.evs} ctx={ctx} />
                  ) : (
                    teamGroup?.(it) ?? <EventItem ev={it.ev} ctx={ctx} />
                  )}
                  </Guard>
                </FeedRow>
              );
            })}
            </>
          )}
          {/* Your own message, standing in for itself until the log has it. */}
          {pending.map((p) => (
            <div key={p.id} className="feed-item">
              <Message from="user" className="max-w-none pending-echo">
                <MessageContent>
                  <MessageResponse>{p.text}</MessageResponse>
                </MessageContent>
              </Message>
              <div className="delivery justify-end">
                <span className="pulse-dot" /> Sending…
              </div>
            </div>
          ))}
          {/* The reply it starts, already thinking, until the server's start draws the same reply in its place. */}
          {expected
            .filter((e) => (laneFilter === ALL || laneFilter === e.lane) && filter !== "team" && !startedSince(e.lane, e.after))
            .map((e) => (
              <PendingRun key={e.id} ctx={ctx} lane={e.lane} since={e.at} />
            ))}
          {/* The subagents at work now, the chat's last thing under every reply while they run, new replies coming in above it (Arun,
              2026-11-29: "pinned at the bottom of the chat like it is there even work is being done above it like the responses"). Their
              reply's own card keeps the record once they are back (SubagentsDock). */}
          {!state.options.team && filter !== "team" && <SubagentsDock tasks={subTasksIn(events)} lane={pin ?? (laneFilter !== ALL ? laneFilter : null)} agentOf={(l) => ({ name: agentNameFor(state, l), ...(state.engines[l]?.tool ? { tool: state.engines[l]!.tool! } : {}), ...(subModelWords(state.engines[l]?.model) ? { model: subModelWords(state.engines[l]?.model) } : {}) })} />}
          {/* Crew mates at work with no live reply here yet: typing, under the last message (open-source edition). */}
          {isLocal() && ctx.state.options.team && filter !== "team" && <CrewTyping sid={ctx.sid} {...(laneFilter !== ALL ? { only: laneFilter } : {})} />}
          {/* An agent's question to you, in the chat, never floating over it (Arun, 2026-11-17: "make sure like the decisions card thing
              is on the chat and not hovering above it or overlapping it"): under the reply that asked when that reply is here, else
              at the chat's end, with who is asking. */}
          {!docked && questionsTo(state, me.id)
            .filter((q) => !pin || q.lane === pin)
            .map((q) => (
              <FeedQuestion key={q.lane} ctx={ctx} q={q} />
            ))}
          {/* The end: one slim row, with the pull request and the recording a press away. */}
          {merged && !pin && (
            <Suspense fallback={null}>
              <MergedCard
                merged={merged}
                events={events}
                replayLink={replayLink}
                sid={sid}
              />
            </Suspense>
          )}
          {/* Who it asked or handed work to and how each stands, while any hasn't answered (crew-waiting.tsx). */}
          {isLocal() && state.options.team && laneFilter !== ALL && <CrewWaiting events={events} state={state} lane={laneFilter} />}
          {/* Something it would send, waiting on the person's yes (crew-waiting.tsx DraftCard). */}
          {state.options.team && laneFilter !== ALL && <DraftCard events={events} lane={laneFilter} send={(text) => void send({ type: "instruct", text, ...(laneFilter !== MAIN_LANE ? { lane: laneFilter } : {}) })} />}
          {/* The session's ship (ShipCard.tsx): under way or waiting on the person, at the foot of the chat. */}
          {isLocal() && state.ship && state.ship.phase !== "closed" && (
            <Suspense fallback={null}>
              <ShipCard ship={state.ship} sid={sid} invite={ctx.invite} may={ctx.me.role === "owner" || driverOf(state, MAIN_LANE)?.id === ctx.me.id} readyNow={state.ship.phase === "queued" && shipPlan(state).ready.length > 0} />
            </Suspense>
          )}
          {/* A switch to a fallback waiting on you, at the foot of the chat it ran out in (TeammatePage.tsx MateSwitchAsk). */}
          {isLocal() && state.options.team && laneFilter !== ALL && ctx.identity && <MateSwitchCard identity={ctx.identity} lane={laneFilter} sid={sid} />}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
      </>
      )}
      {/* Nothing to write into while you are looking at the past: a composer
          under a session wound back to Tuesday would send to today, which is
          not what anybody reading it would expect. */}
      {/* Not under a teammate's Activity, Settings and the like: a box and its plans over a form (audit CREW-29). */}
      {!replaying && !tuiOn && mateTab === "chat" && (
        <div ref={sessionDock} className="composer-dock" data-slot="session.box">
          {/* A race started from Code is one row per racer (ide/race-column.tsx): the three columns of Agents' card don't fit its column. */}
          {isCodeChat(sid) ? <Suspense fallback={null}><RaceColumn state={state} me={me} events={events} identity={identity} sid={sid} invite={invite} send={send} /></Suspense> : <RaceCard state={state} me={me} events={events} identity={identity} sid={sid} invite={invite} send={send} />}
          {/* Away or paused, said over every team chat's box with the one press that ends it (TeamControls.tsx). */}
          {state.options.team && <TeamBanner identity={identity} notify={ctx.notify} />}
          {/* One panel per agent that has something waiting: each has its own queue and its own driver. A column of a split
              shows its own agent's only: three columns each repeating every agent's queue and questions buried the chats. */}
          {/* A team the lead put to you, kept in sight over the box until it is started or declined (Arun, 2026-11-18). */}
          {!secondary && !pin && state.board?.proposed && (() => {
            const posted = events.find((e) => e.seq === state.board!.seq);
            return posted ? (
              <div className="proposed-dock">
                <Suspense fallback={null}>
                  <ProposedTeam ev={posted} state={state} send={send} notify={ctx.notify} />
                </Suspense>
              </div>
            ) : null;
          })()}
          {/* The one Now line: what is live here, read fresh each draw, never posted (now-line.ts, Arun 2026-12-16). */}
          {!secondary && !state.options.team && <NowRow sid={sid} events={events} />}
          {queuesShown.filter((id) => !pin || id === pin).map((id) => (
            <QueuedInstructions key={id} ctx={ctx} events={events} lane={id} />
          ))}
          <Redirects ctx={ctx} />
          <PinBar state={state} me={me} sid={sid} invite={invite} send={send} lane={target} open={pinning} onClose={() => setPinning(false)} />
          <PlanApproval ctx={ctx} events={events} lane={target} />
          {/* In a crew's room, a teammate's questions at the end of its answer, docked here as its chat has them under the answer: the
              same card from the same ask, so answering in either place (or in Needs you) clears both (audit CREW-1, 2026-11-04). */}
          {!docked && state.options.team && laneFilter === ALL && !pin && roomAsks(state, (l) => reviewVia(state, me, l) === "instruct").map((a) => (
            <div key={`ask-${a.lane}`} className="needs-anchor">
              <AskCard ctx={ctx} lane={a.lane} seq={a.seq} asks={a.questions} />
            </div>
          ))}
          {/* Everything waiting on you here, pinned over the box until answered (DecisionDock.tsx, Arun 2026-12-02). */}
          <Suspense fallback={null}>
          <DecisionDock
            sid={sid}
            state={state}
            meId={me.id}
            events={events}
            lane={pin ?? null}
            who={(l) => ((mate) => ({ name: mate?.name ?? agentNameFor(state, l), mark: mate ? <Face seed={mate.look ?? mate.name} size={16} /> : agentLook(state, l, 14).mark }))(mateOn(l))}
            render={{
              approval: (seq) => ((ev) => (ev ? <PermissionCard ev={ev} ctx={ctx} docked /> : null))(events.find((e): e is Ev<"engine.approval"> => e.seq === seq && e.body.type === "engine.approval")),
              question: (q) => <ChatQuestion ctx={ctx} q={q} />,
              ask: (l, seq, asks) => <AskCard ctx={ctx} lane={l} seq={seq} asks={asks} />,
            }}
            send={(l, text) => send({ type: "instruct", text, ...(l !== MAIN_LANE ? { lane: l } : {}) }).then((r) => (r.ok || ctx.notify(r.error ?? "Couldn't send that."), r.ok))}
            onReply={(l) => (pick(l), laneFilter !== ALL && setLaneFilter(l), requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(`[data-slot="session.box"] textarea`)?.focus()))}
            onShow={(seq) => jumpTo(seq)}
            act={(cmd) => send(cmd as never)}
          />
          </Suspense>
          {/* ⌘F in this chat (ChatFind.tsx). */}
          <ChatFind primary={!secondary} />
          {/* A second writer refused, and a linked thread offered in its place (spec 31 F3). */}
          {!secondary && <Suspense fallback={null}><SecondWriterOffer identity={identity} sid={sid} send={send} title={state.title} /></Suspense>}
          {/* An old thread's other agent, typed to: it carries on in a linked thread of its own (migration rule 2). */}
          {!secondary && me.role !== "viewer" && oldMultiLane(state) && target !== drivingLane(state) && state.lanes.some((l) => l.id === target) && !!state.engines[target]?.tool && (
            <Suspense fallback={null}>
              <OldLaneMove ctx={ctx} lane={target} name={agentNameFor(state, target)} />
            </Suspense>
          )}
          {/* Words selected in the chat, quoted into the box and sent to whoever wrote them (QuoteSelection). */}
          {me.role !== "viewer" && <QuoteSelection onQuote={quote} />}
          <Composer ctx={ctx} lane={target} locked={!!pin} onLane={(l) => (pick(l), laneFilter !== ALL && setLaneFilter(l))} onPin={() => setPinning(true)} events={events} plan={<LivePlan events={events} state={state} {...(pin ? { lane: pin } : laneFilter !== ALL && !state.options.team ? { lane: laneFilter } : {})} team={!secondary && boardHere && !!state.options.team} {...(me.role !== "viewer" ? { control: (id: string, action: TaskAction, to?: string) => void send({ type: "board.task", id, action, ...(to ? { to } : {}) }).then((r) => !r.ok && ctx.notify(r.error ?? "Couldn't change that task.")) } : {})} />} />
          {/* Under the box: the way back through the session on the left, and what the agent's context has cost on the right, under send.
              In the Focus layout both live in the status bar along the window's foot instead. */}
          {(() => {
            const jumpMenu =
              JUMP_MENU && !pin && events.length > 3 ? (
              <MenuButton
                text="Jump"
                {...(state.options.work ? { text: "Go to…" } : {})} // Work's words for it (Arun, 2026-10-28: "iron everything… focusing on UI and UX").
                caret="chevronsUpDown"
                label="Jump to a place in this session"
                above
                width={340}
                items={() => {
                  // Each place says what is waiting there and how long ago, not just its name: the files, the command that
                  // failed, the words of your message. Only the ones this session has; then its start and its latest.
                  let places = jumpPlaces(events, me.id);
                  if (state.options.work) places = jumpPlaces(events, me.id, true); // Work's words for them
                  const ago = (ts: number) => (relTime(ts) === "now" ? "just now" : `${relTime(ts)} ago`);
                  const start = events.find((e) => e.body.type === "instruction")?.seq;
                  const end = events.at(-1)?.seq;
                  return [
                    { heading: places.length ? "Jump to" : "Nothing to jump to yet" },
                    ...places.map((p) => ({ label: p.label, icon: JUMP_ICON[p.key], sub: `${p.detail} · ${ago(p.ts)}`, hint: `g ${p.key}`, onSelect: () => jumpTo(p.seq) })),
                    ...(start ? [{ heading: "This session" }, { label: "The beginning", icon: "arrowUp" as const, sub: "The first message", onSelect: () => jumpTo(start) }] : []),
                    ...(end ? [{ label: "The latest", icon: "arrowDown" as const, sub: "Back to now", onSelect: () => jumpTo(end) }] : []),
                  ];
                }}
              />
              ) : null;
            // The agent the box is aimed at, with its own model: pick Codex and the ring is Codex's.
            const eng = state.engines[target];
            let gauge: ReactNode = <ContextGauge key={`${target}:${eng?.tool ?? ""}`} sid={state.id} invite={ctx.invite} solo={!!solo} events={events} lane={target} friday={!eng?.tool} model={eng?.tool ? (eng.model ?? "") : (state.options.model ?? "")} identity={identity} {...(eng?.tool ? { tool: eng.tool } : {})} {...(eng?.account ? { account: eng.account.id } : {})} />;
            // A team's chats have no coding gauge or jump menu under the box: they are a conversation (teammates.ts).
            if (state.options.team) return null;
            // Nor Work's: a context ring is coding chrome, and hidden it still carried its "Context: not reported yet" (Arun,
            // 2026-10-28: "iron everything and ensure we are good").
            if (state.options.work) gauge = null;
            // Nor in the open-source build: the usage under the box is gone (Arun, 2026-11-16: "remove this usage limit thing"); the
            // thread card's foot and Usage still say it.
            // Except for Friday's agent on an own model (the local-models mock's 1D): its window is the one that runs out, so its ring
            // shows, once a step has said how full it is (agent/window.ts).
            const ownRing = !eng?.tool && !!events.findLast((e) => (e.lane ?? MAIN_LANE) === target && e.body.type === "agent.message" && !!e.body.context && !!e.body.window);
            if (isLocal() && !ownRing) gauge = null;
            // The goal for the agent the box is aimed at, beside its context ring rather than in the box's own row of pills, where it
            // crowded the agent and model (Arun, 2026-11-04: "move the goal button somewhere else… properly placed and accessible").
            const goal: ReactNode = null;
            if (under) return createPortal(<>{jumpMenu}{goal}{gauge}</>, under);
            return (
              <div className="composer-under">
                {jumpMenu ?? <span />}
                <span className="composer-under-end">
                  {goal}
                  {gauge}
                </span>
              </div>
            );
          })()}
        </div>
      )}
    </section>
    </PatchSource.Provider>
  );
}

// ── small pieces ──────────────────────────────────────────────────────

/**
 * One row of the feed: drawn again with the rest while it is near the view, and, once its turn is over, left as it last was
 * while it is far from it (feed-near.ts). A turn still going always draws, wherever it is.
 */
/**
 * An agent's reply, drawn the moment the person sends what starts it: its mark, its name and "Thinking" with its clock running,
 * as the reply the server's start draws (RunBlock) looks before it has anything to say, so one gives way to the other unseen.
 */
export function PendingRun({ ctx, lane, since }: { ctx: Ctx; lane: string; since: number }) {
  // A crew mate just asked is typing, as it will be until its reply comes (open-source edition).
  const mateNow = isLocal() && ctx.state.options.team ? mateOn(lane) : undefined;
  useLiveHere(ctx.sid, lane, !!mateNow);
  if (mateNow) return <TypingRow sid={ctx.sid} lane={lane} m={mateNow} />;
  const tool = ctx.state.engines[lane]?.tool;
  const extra = ctx.state.lanes.some((l) => l.id === lane);
  return (
    <div className={extra ? "feed-item agent-lane" : "feed-item"} data-lane={lane} data-pending-run="" style={extra ? ({ "--tint": agentLook(ctx.state, lane).tint } as React.CSSProperties) : undefined}>
      <div className="rsp">
        <span className="rsp-avatar" aria-hidden>
          {tool ? <EngineMark tool={tool} size={15} /> : <FridayFace state={ctx.state} lane={lane} mood={runMood({ active: true, outcome: undefined, failing: 0 })} size={26} still={false} />}
        </span>
        <div className="rsp-main">
          <div className="rsp-head">
            <span className="rsp-who">{agentNameFor(ctx.state, lane)}</span>
          </div>
          <div className="rsp-live">
            <Working label="Thinking" since={since} />
          </div>
        </div>
      </div>
    </div>
  );
}

export function FeedRow({ settled, sketch, children, ...div }: React.HTMLAttributes<HTMLDivElement> & { settled: boolean; /** Drawn in its place until the row first comes near the view (RunSketch). */ sketch?: React.ReactNode; "data-seq": number; "data-lane": string; "data-feed-sid"?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const near = useNear(ref);
  // Near once, drawn in full from then on.
  const [ever, setEver] = useState(false);
  if (near && !ever) setEver(true);
  const sketched = !!sketch && settled && !ever;
  const key = `${div["data-feed-sid"] ?? ""}|${div["data-lane"]}|${div["data-seq"]}`;
  // A sketch takes the height its turn had when it was last drawn in full (feed-heights.ts), so the page is as tall as it was and
  // drawing the turn as it comes near moves nothing; its height is kept as long as it is drawn in full.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!sketched) return watchHeight(el, key);
    const h = heightOf(key, widthOf(el));
    el.style.minHeight = h ? `${h}px` : "";
    return () => void (el.style.minHeight = "");
  }, [sketched, key]);
  return (
    <div ref={ref} {...div}>
      {sketched ? sketch : <Held keep={settled && !near}>{children}</Held>}
    </div>
  );
}

/** Its children as they were while `keep` stays true; drawn afresh the moment it is false. */
export const Held = memo(
  function Held({ children }: { keep: boolean; children: React.ReactNode }) {
    return <>{children}</>;
  },
  (was, now) => was.keep && now.keep,
);

/**
 * "3 session notes ›": the housekeeping between messages, as one quiet line that opens to them (DIRECTION.md §5 and §9.6: system
 * events are one collapsible line). Folded to begin with: the line says how many, and a press shows each.
 */
export const NotesLine = memo(function NotesLine({ evs, ctx }: { evs: SessionEvent[]; ctx: Ctx }) {
  const [open, setOpen] = useState(false);
  // Said as an ordinary event line, in their own words joined: "Session started by arundass · Claude Code connected on …", with
  // its time, folded, rather than "2 session notes ›" alone at the top left (audit CODE-13 A, Arun 2026-11-04). The words are the
  // notes' own, read from them as drawn (kept, hidden, until opened).
  const list = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState("");
  useLayoutEffect(() => {
    const words = [...(list.current?.querySelectorAll(".cp-text") ?? [])].map((e) => e.textContent?.replace(/\s+/g, " ").trim() ?? "").filter(Boolean);
    setSaid(words.join(" · "));
  }, [evs.length, evs[0]?.seq]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="notes-line">
      <button type="button" className="notes-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)} title={said || undefined}>
        <ChevronRightIcon className={`size-3.5 shrink-0 ${open ? "rotate-90" : ""}`} />
        <span className="notes-said">{said || `${evs.length} session notes`}</span>
        <span className="notes-stamp">
          <Stamp ev={evs[0]!} />
        </span>
      </button>
      <div ref={list} className="notes-list" hidden={!open}>
        {evs.map((ev) => (
          <EventItem key={ev.seq} ev={ev} ctx={ctx} />
        ))}
      </div>
    </div>
  );
});

// Made once: toLocaleTimeString and toLocaleString build a formatter on every call, and every event's stamp asked for two
// on every render of the conversation.
export const clock = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit" });

export const clockOnDay = new Intl.DateTimeFormat([], { weekday: "short", hour: "numeric", minute: "2-digit" });

// What toLocaleString() with no options shows: the date and the time to the second.
export const dateAndTime = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });

export const time = (ts: number) => clock.format(ts);
