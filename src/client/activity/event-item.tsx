import { AgentTalkCard, AgentUpdateCard, BoardCard, MeshPauseCard, MeshPauseText } from "../AgentTalk.js";
import { repoLabel } from "../repo-label.js";
import { leadOf } from "../../orchestration.js";
import { BrainIcon, CheckIcon, CircleHelpIcon, ClockIcon, CrownIcon, FlagIcon, FoldVerticalIcon, GitMergeIcon, GitPullRequestIcon, HandIcon, LaptopIcon, LinkIcon, ListChecksIcon, MoonIcon, PauseIcon, PencilIcon, PlayIcon, PlusIcon, Redo2Icon, RotateCwIcon, SettingsIcon, ShieldCheckIcon, SparklesIcon, Undo2Icon, UnplugIcon, UserMinusIcon, UserPlusIcon, UsersIcon, WrenchIcon, XIcon } from "lucide-react";
import { BudgetLine } from "../TeammateBudget.js";
import { EFFORT_RESET_NOTE, ENGINE_EFFORT_INFO, ENGINE_MODEL_INFO, ENGINE_NAMES, MAIN_LANE, type SessionEvent, effortNote } from "../../types.js";
import { EngineMark } from "../AgentSwitch.js";
import { FoldersGiven, TeammateChanged, ToolSwitched } from "../Teammates.js";
import { FridayMark } from "../icons.js";
import { HuddleCard } from "../Huddle.js";
import { IdeLink } from "../ide/IdeLink.js";
import { ProposedSkill } from "../CrewSkills.js";
import { RouteWhy, RoutedForecast } from "../RouteWhy.js";
import { Suspense, lazy, memo } from "react";
import { agentNameFor } from "../agent-name.js";
import { canDriveLane, driverOf, runOf } from "../../session/projection.js";
import { cappedText } from "../../run-budget.js";
import { carried } from "../carried.js";
import { checkStateOf, fixFirstText } from "../check-badge.js";
import { cutShort, planLimitHit, signedOut } from "../../limit-reset.js";
import { forValue } from "../../routing.js";
import { isLocal } from "../edition.js";
import { isRedo, reversedBy } from "../../rewind.js";
import { isWorkflowBoard } from "../team-room.js";
import { latestOwn } from "../rule-latest.js";
import { plainError, saysItAll } from "../../agent-state.js";
import { recordProofClip } from "../proof-clips.js";
import { runawayText } from "../../runaway.js";
import { untilOf } from "../team-api.js";
import { verdictIndex } from "../../verdict-read.js";
import { wakeOf } from "../../teammate-checkins.js";
import { Ctx, Ev, LearnedLine, MateNote, RememberedLine, SuggestionCard, fridayNote, group } from "./fold.js";
import { CommitNext, GenCard, HandedLine, ManagedLine, OpenedThread, SplitCard, ProofClipCard, ProofStatusCard, RoomHandedLine, RuleCard, TakeOver, TeamCard, TestProofCard, severalAgents } from "./shared.js";
import { CheckOffer, ImportedNotice, Notice, OfflineNotice, RuleOffer, Stamp, StopFilled, SystemAsk, newestCommit, newestPr } from "./notices.js";
import { ChatMessage, HubCard, HumanMessage, PeerCard, hubTaskTitle } from "./messages.js";
import { FlowBoard, FlowBrief } from "./flow.js";
import { CarryOn, CompactLine, ContinueAll, QuietLine, ROOM, RoomCard, SignedOutNote, StoppedAgain, clockTime, cutNote, kTokens, listOf, reviewVia, withCode } from "./run-block.js";
import { OvernightOffer, PermissionCard, RuleSavedLine } from "./permissions.js";
import { ProofLine } from "../proof-line.js";
import { DiffCard, MODE_LABEL } from "./diff-card.js";
import { LandedLine } from "./landed-card.js";
import { swapLine } from "../swap-line.js";
// A helper's card draws its answer as Markdown, which the first load doesn't carry (test/client-bundle.test.ts).
const HelperCard = lazy(() => import("../helper-card.js").then((m) => ({ default: m.HelperCard })));
const LinkStartedCard = lazy(() => import("../group-strip.js").then((m) => ({ default: m.LinkStartedCard })));
const PrOpenedCard = lazy(() => import("../PrOpenedCard.js").then((m) => ({ default: m.PrOpenedCard })));
/** A split started from its card, by the person or by Friday while they were away: its threads are the split's live card's rows. */
const fromSplit = (ctx: { events: readonly SessionEvent[] }, split: string | undefined): boolean =>
  !!split && ctx.events.some((e) => e.body.type === "split.answered" && e.body.id === split && e.body.answer === "start");
/** The split a linked thread was started from, if it was. */
const splitOf = (ctx: { events: readonly SessionEvent[] }, sid: string): string | undefined =>
  ((e) => (e?.body.type === "thread.started" ? e.body.split : undefined))(ctx.events.findLast((e) => e.body.type === "thread.started" && e.body.sid === sid));
/** The linked thread called `title` was started and has since left the group (closed, deleted, unlinked). */
const ownerGone = (ctx: { events: readonly SessionEvent[] }, title: string): boolean => {
  const started = ctx.events.findLast((e) => e.body.type === "thread.started" && e.body.title === title);
  return started?.body.type === "thread.started" && ctx.events.some((e) => e.seq > started.seq && e.body.type === "thread.unlinked" && e.body.sid === (started.body as { sid: string }).sid);
};
const LinkUpdateCard = lazy(() => import("../group-strip.js").then((m) => ({ default: m.LinkUpdateCard })));
const EscalationCard = lazy(() => import("../group-strip.js").then((m) => ({ default: m.EscalationCard })));

const ResumeLine = lazy(() => import("./resume-line.js"));
// The crew's brief and its lines are rare in a coding session, and TeamBrief.tsx is 11 KB before compression: kept out of a session's
// first load (test/client-bundle.test.ts, 2026-12-16).
const BriefCard = lazy(() => import("../TeamBrief.js").then((m) => ({ default: m.BriefCard })));
const ProposedMate = lazy(() => import("../TeamBrief.js").then((m) => ({ default: m.ProposedMate })));
const HoldsLifted = lazy(() => import("../TeamBrief.js").then((m) => ({ default: m.HoldsLifted })));
const SelfRunLine = lazy(() => import("../TeamBrief.js").then((m) => ({ default: m.SelfRunLine })));

export const EventItem = memo(function EventItem({ ev, ctx }: { ev: SessionEvent; ctx: Ctx }) {
  const { me, state } = ctx;
  const b = ev.body;
  const who = ev.actor.id === me.id ? "You" : ev.actor.name;
  const nameOf = (id: string) => (id === me.id ? "you" : (state.members[id]?.name ?? "someone"));

  switch (b.type) {
    // A lane's work handed to a crew mate or a crew room (crew-carry.ts): one line, kept up in place, its result back here.
    case "crew.handed":
      return state.handed?.[b.job] ? <Suspense fallback={null}><HandedLine h={state.handed[b.job]!} me={me.id} sid={ctx.sid} invite={ctx.invite} stamp={<Stamp ev={ev} />} /></Suspense> : null;
    case "crew.handed.room":
      return <Suspense fallback={null}><RoomHandedLine by={ev.actor} me={me.id} room={b.room} roomName={b.roomName} to={b.to} carried={b.carried} sid={ctx.sid} invite={ctx.invite} stamp={<Stamp ev={ev} />} brought={ctx.events.some((x) => x.body.type === "crew.handed.room.brought" && x.body.room === b.room && x.seq > ev.seq)} cleared={ctx.events.some((x) => x.body.type === "crew.handed.room.back" && x.body.room === b.room && x.seq > ev.seq)} /></Suspense>;
    case "instruction":
    case "suggestion":
      // Clicking Run it / Don't answers the agent; it is not something the person typed, so it is not shown as a message.
      // The answer to a tool's own question is the person's words, though (live-question.ts): shown as their message.
      if (b.type === "instruction" && b.approval && !ctx.events.some((e) => e.body.type === "engine.approval" && e.body.id === b.approval!.id && !!e.body.questions?.length)) return null;
      // What Friday or the reviewer told the agent is one line, with the full text a press away: it is not a person speaking.
      // A crew mate's wake: its reply says what woke it ("Woke on · …", run-why.ts), so the ask itself isn't a line of its own.
      if (b.type === "instruction" && state.options.team && wakeOf(b.text)) return null;
      // Friday telling the parent its linked threads started or ended: the split's live card says it, so no line of its own.
      // Nor its ask to settle a clash while they're brought together: the agent settles it (Arun, 2026-12-16).
      if (b.type === "instruction" && ev.actor.kind === "system" && ev.actor.id === "friday" && /^\[Friday\] (The person started the linked threads|Linked threads? ended:|Bringing the threads together, )/.test(b.text)) return null;
      // An older log's "[Friday] …" sent in the person's name too, in a coding session: Friday's line, folded with its turn (Arun, 2026-12-16).
      if (b.type === "instruction" && (ev.actor.kind === "system" ? ev.actor.id === "friday" || ev.actor.id === "reviewer" : !state.options.team && fridayNote(ev))) return <SystemAsk ev={ev as Ev<"instruction">} />;
      // A goal's nudge: its goal.checked line already says the agent was told to carry on, so the nudge isn't a chat message too.
      if (b.type === "instruction" && ev.actor.kind === "system" && ev.actor.id === "goal") return null;
      // A message from another session's agent: where it came from, not a person here speaking.
      if (b.type === "instruction" && b.peer) return <PeerCard ev={ev as Ev<"instruction">} ctx={ctx} />;
      // One agent here writing to another (agent-mesh.ts): a thread, with the answer under a question.
      if (b.type === "instruction" && b.mesh) {
        // A message to the team (message_team) is one card with everyone it went to, under the first of its copies.
        const copies = b.mesh.team ? ctx.events.filter((e) => e.body.type === "instruction" && e.body.mesh?.team === b.mesh!.team) : [];
        if (copies.length > 1 && copies[0]!.seq !== ev.seq) return null;
        const t = ctx.teams?.get(ev.seq);
        if (t) return t.anchor === ev.seq ? <Suspense fallback={null}><TeamCard info={t} state={state} events={ctx.events} send={ctx.send} notify={ctx.notify} sid={ctx.sid} /></Suspense> : null;
        const h = !b.mesh.team ? ctx.huddles?.get(ev.seq) : undefined;
        if (h) return h.anchor === ev.seq ? <HuddleCard h={h} state={state} delivered={ctx.delivered} events={ctx.events} /> : null;
        const team = copies.length > 1 ? copies.map((e) => (e.body.type === "instruction" ? (e.body.mesh?.toName ?? "") : "")) : undefined;
        return <AgentTalkCard ev={ev} state={state} me={me} send={ctx.send} notify={ctx.notify} delivered={ctx.delivered} stamp={<Stamp ev={ev} />} {...(team ? { team } : {})} events={ctx.events} />;
      }
      // Said on a person's behalf by the session (a plan approved, Resume, the usage limit reset): one quiet line, not a message
      // they typed with "[session]" in front of it.
      if (b.type === "instruction" && b.text.startsWith("[session] "))
        return (
          <Notice ev={ev} icon={PlayIcon} tone="control">
            {b.text.slice("[session] ".length).split(/\r?\n/)[0]}
          </Notice>
        );
      return (
        <>
          <HumanMessage ev={ev as Ev<"instruction">} ctx={ctx} />
          {b.type === "instruction" && !ctx.room && ev.actor.kind === "human" && severalAgents(state) && <Suspense fallback={null}><TakeOver ev={ev} state={state} events={ctx.events} /></Suspense>}
          {b.type === "instruction" && isLocal() && !ctx.room && !ctx.replaying && ev.actor.id === me.id && !b.mesh && !b.peer && !b.handoff && state.engines[ev.lane ?? MAIN_LANE]?.hostId === me.id && !!state.engines[ev.lane ?? MAIN_LANE]?.cwd && (
            <Suspense fallback={null}>
              <RuleCard text={b.text} sid={ctx.sid} seq={ev.seq} cwd={state.engines[ev.lane ?? MAIN_LANE]!.cwd} identity={ctx.identity} from={state.title?.trim() || "a chat"} latest={latestOwn(ctx.events, me.id) === ev.seq} />
            </Suspense>
          )}
        </>
      );
    case "chat":
      return <ChatMessage ev={ev as Ev<"chat">} ctx={ctx} />;
    // A helper (spec 31): one card, filled in from its helper.done as it lands.
    case "helper.started":
      return <Suspense fallback={null}><HelperCard ev={ev as Ev<"helper.started">} ctx={ctx} /></Suspense>;
    case "helper.done":
      return null;
    // A swap, not an add (spec 31 rule 1): one quiet line says who drives now.
    case "driver.swapped":
      return (
        <Notice ev={ev} icon={RotateCwIcon} tone="control">
          {swapLine(b)}
        </Notice>
      );
    case "peer.sent":
    case "peer.held":
      return <PeerCard ev={ev as Ev<"peer.sent"> | Ev<"peer.held">} ctx={ctx} />;
    case "lead.set": {
      let them = "agent";
      let does = "it hands the other agents their part of the work and puts it together";
      if (state.options.team) them = "crew mate";
      // Teammates are "they" (Arun, 2026-10-28: the critique's copy notes).
      if (state.options.team) does = "they hand the other teammates their part of the work and put it together";
      // A lead Friday picked as the agents changed (a room made or its members changed) rather than one somebody chose: said as
      // who leads, not as "You made Juno the lead" when nobody did (2026-10-27 audit). The log says which (lead.set auto), where
      // the timing of the event before it was a guess.
      const picked = !!b.auto;
      return (
        <Notice ev={ev} icon={CrownIcon} tone="control">
          {b.lane && picked ? `${agentNameFor(state, b.lane)} leads: ${does}` : <>{who} {b.lane ? `made ${agentNameFor(state, b.lane)} the lead: ${does}` : `stopped any ${them} leading the others`}</>}
        </Notice>
      );
    }
    case "preview.asked":
      return (
        <Notice ev={ev} icon={PlayIcon} tone="control">
          {ev.actor.name} opened {b.ios ? "the iOS app" : <span className="mono">{(b.url ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "")}</span>} in the Browser{b.newTab ? ", in a new tab" : ""}
        </Notice>
      );
    case "thread.started": {
      // Unlinked or closed since: its line stays, but it isn't filed in the sidebar again (OpenedThread `left`).
      const left = ctx.events.some((e) => e.seq > ev.seq && e.body.type === "thread.unlinked" && e.body.sid === b.sid);
      // A linked thread, from this end (spec 31 phase 3, Orca's "Started worker ↗"): one line, the thread a press away. A crew room
      // keeps its own line.
      // Filed with the project at once (OpenedThread, quiet), its card here.
      // A split's thread is a row of its split's live card (SplitLive): no card of its own here.
      if (!state.options.team && !state.options.work) return <Suspense fallback={null}><OpenedThread ev={ev} state={state} quiet left={left} />{!fromSplit(ctx, b.split) && <LinkStartedCard ev={ev} ctx={ctx} />}</Suspense>;
      return <Suspense fallback={null}>{b.split ? <OpenedThread ev={ev} state={state} quiet left={left} /> : <OpenedThread ev={ev} state={state} left={left} />}</Suspense>;
    }
    case "group.update":
      // A split's thread reports on its row of the split's live card; only one opened on its own keeps an Update card.
      if (fromSplit(ctx, splitOf(ctx, b.sid))) return null;
      return <Suspense fallback={null}><LinkUpdateCard ev={ev} ctx={ctx} /></Suspense>;
    case "group.watch": {
      // A linked thread changed a file another one owns (spec 31 job 4): said here, quietly, as Friday noting it. The parent's agent is
      // woken only when it must act (both changed it while one still works), so this is no "Noted." in the chat (Arun, 2026-12-14).
      if (b.kind !== "crossover") return null;
      // One line per thread and owner, not one per file (Arun, 2026-12-15: a line for each of 16 files was "spam"), and none once the
      // owner has left the group: nothing can clash with a thread that is gone.
      const owners = ctx.events.flatMap((e) => (e.body.type === "split.answered" ? (e.body.threads ?? []) : e.body.type === "split.proposed" ? e.body.threads : []));
      const ownerOf = (file: string) => owners.find((t) => t.title !== b.title && t.owns?.some((o) => o === file || file.startsWith(o.endsWith("/") ? o : `${o}/`)))?.title ?? "";
      const owner = ownerOf(b.detail ?? "");
      if (owner && ownerGone(ctx, owner)) return null;
      const same = ctx.events.filter((e) => e.body.type === "group.watch" && e.body.kind === "crossover" && e.body.title === b.title && ownerOf(e.body.detail ?? "") === owner);
      if (same[0] && same[0].seq !== ev.seq) return null;
      const files = same.map((e) => (e.body.type === "group.watch" ? (e.body.detail ?? "") : ""));
      return (
        <Notice ev={ev} icon={GitMergeIcon} tone="control">
          <span title={files.length > 1 ? files.join("\n") : undefined}>
            Friday noted “{b.title}” changed {files.length > 1 ? `${files.length} files` : <span className="mono">{b.detail}</span>}
            {owner ? <>{files.length > 1 ? " that" : ", which"} “{owner}” owns</> : null}
          </span>
        </Notice>
      );
    }
    case "group.escalated":
      return <Suspense fallback={null}><EscalationCard ev={ev} ctx={ctx} /></Suspense>;
    case "split.proposed":
      return <Suspense fallback={null}><SplitCard ev={ev} ctx={ctx} /></Suspense>;
    // Bringing linked threads in, and their end check, are Friday's and the parent's agent's (Arun, 2026-12-16: "get rid of these bring
    // it in cards and buttons, will let the agent handle this"): no card; Details' Linked threads says where it stands.
    // A pull request Ship when green opened is still a pull request opened in the chat: its card, once (the first view naming it).
    case "split.combine": {
      const v = b.view;
      if (v.state !== "done" || !v.prUrl || ctx.events.some((x) => x.seq < ev.seq && x.body.type === "split.combine" && x.body.view.prUrl === v.prUrl)) return null;
      return <Suspense fallback={null}><PrOpenedCard url={v.prUrl} title={v.message} branch={v.branch} /></Suspense>;
    }
    case "group.ended":
      return null;
    case "thread.managed":
      return <Suspense fallback={null}><ManagedLine ev={ev} ctx={ctx} /></Suspense>;
    case "split.answered":
      return null;
    case "board.posted":
      // A crew workflow's board is its run card where its run began, and nothing where a later stage of it was posted.
      // The lead's team, put to you before it starts (TeamCard.tsx ProposedTeam).
      // While it waits for a Start, the card itself is docked over the box (ProposedDock), where later messages can't push it out
      // of sight (Arun, 2026-11-18: "when the team board starts, i dont want it to get buried and hidden away"); here, a line.
      if (b.type === "board.posted" && state.board?.seq === ev.seq && state.board.proposed)
        return (
          <Notice ev={ev} icon={UsersIcon}>
            {b.fromName} proposed {b.tasks.length} task{b.tasks.length === 1 ? "" : "s"}: review {b.tasks.length === 1 ? "it" : "them"} over the message box
          </Notice>
        );
            return state.options.team && isWorkflowBoard(ev) ? <FlowBoard ev={ev} ctx={ctx} fallback={<BoardCard ev={ev} state={state} stamp={<Stamp ev={ev} />} />} /> : <BoardCard ev={ev} state={state} stamp={<Stamp ev={ev} />} />;
    case "mesh.posted":
      return <AgentUpdateCard ev={ev} state={state} stamp={<Stamp ev={ev} />} />;
    case "proof.clip":
      return <Suspense fallback={null}><ProofClipCard ev={ev} sid={ctx.sid} invite={ctx.invite} /></Suspense>;
    case "proof.tests": {
      // A run Friday checked by itself shows its tests in its evidence card (EvidenceCard.tsx), not a second card.
      if (verdictIndex(ctx.events).has(`${ev.lane ?? MAIN_LANE}:${b.run}`)) return null;
      // Fix it on the card of a failing check (Friday's run of the tests after the lane's latest run), for someone who may steer it,
      // until a later run moves on: where the reply's badge offered it above the answer before (the redesign of 2026-11-27).
      const lane = ev.lane ?? MAIN_LANE;
      const via = b.by === "friday" && !b.runs.every((r) => r.ok) && !ctx.replaying ? reviewVia(state, me, lane) : null;
      const onLane = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane;
      const current = !!via && ctx.events.findLast((e) => onLane(e) && e.body.type === "run.ended")?.seq === b.run && !ctx.events.some((e) => e.seq > ev.seq && onLane(e) && e.body.type === "run.started");
      const st = current ? checkStateOf(ctx.events, lane, b.run) : null;
      const onFix = st?.phase === "failed" && via ? () => void ctx.send({ type: via, text: fixFirstText(st), ...(lane !== MAIN_LANE ? { lane } : {}) }) : undefined;
      return <Suspense fallback={null}><TestProofCard ev={ev} sid={ctx.sid} by={agentNameFor(state, lane)} onFix={onFix} /></Suspense>;
    }
    case "proof.status":
      return <Suspense fallback={null}><ProofStatusCard ev={ev} events={ctx.events} sid={ctx.sid} invite={ctx.invite} onRetry={(lane) => void recordProofClip(ctx.sid, ctx.invite, lane).catch((e: Error) => ctx.notify(e.message))} /></Suspense>;
    case "ui.card": return <Suspense fallback={null}><GenCard ev={ev} state={state} events={ctx.events} send={ctx.send} sid={ctx.sid} invite={ctx.invite} /></Suspense>;
    case "teammate.folders":
      return <FoldersGiven ev={ev} stamp={<Stamp ev={ev} />} />;
    case "teammate.changed":
      return <TeammateChanged ev={ev} stamp={<Stamp ev={ev} />} />;
    case "teammate.switched":
      return <ToolSwitched ev={ev} stamp={<Stamp ev={ev} />} />;
    case "team.brief":
      // A brief of the same stretch posted later takes its place: the one so far, then the one as the person is back.
      if (ctx.events.some((e) => e.seq > ev.seq && e.body.type === "team.brief" && e.body.since === b.since && (e.lane ?? MAIN_LANE) === (ev.lane ?? MAIN_LANE))) return null;
      // A workflow's brief, where its run card already says it all: left out.
      if (b.workflow) return <FlowBrief run={b.workflow.run} sid={ctx.sid} fallback={<Suspense fallback={null}><BriefCard ev={ev} sid={ctx.sid} stamp={<Stamp ev={ev} />} /></Suspense>} />;
      return <Suspense fallback={null}><BriefCard ev={ev} sid={ctx.sid} identity={ctx.identity} stamp={<Stamp ev={ev} />} /></Suspense>;
    case "teammate.proposed":
      return <Suspense fallback={null}><ProposedMate ev={ev} identity={ctx.identity} stamp={<Stamp ev={ev} />} /></Suspense>;
    case "skill.proposed":
      return <ProposedSkill ev={ev} stamp={<Stamp ev={ev} />} />;
    case "holds.lifted":
      return <Suspense fallback={null}><HoldsLifted ev={ev} stamp={<Stamp ev={ev} />} /></Suspense>;
    case "team.selfrun":
      return <Suspense fallback={null}><SelfRunLine ev={ev} stamp={<Stamp ev={ev} />} /></Suspense>;
    case "team.budget":
      return <BudgetLine ev={ev} stamp={<Stamp ev={ev} />} />;
    case "mesh.paused":
      if (b.on) return <MeshPauseCard ev={ev} state={state} me={me} send={ctx.send} notify={ctx.notify} stamp={<Stamp ev={ev} />} />;
      return (
        <Notice ev={ev} icon={b.on ? PauseIcon : PlayIcon} tone="control">
          <MeshPauseText ev={ev} state={state} me={me} send={ctx.send} notify={ctx.notify} />
        </Notice>
      );
    case "hub.planned":
      return <HubCard ev={ev as Ev<"hub.planned">} ctx={ctx} />;
    case "hub.approved":
      return null;
    case "hub.task.started":
      return (
        <Notice ev={ev} icon={PlayIcon} tone="control">
          “{hubTaskTitle(state, b.id, b.task)}” {b.attempt > 1 ? "goes again" : "started"} on {ENGINE_NAMES[b.tool]}
        </Notice>
      );
    case "hub.task.ended":
      return (
        <Notice ev={ev} icon={b.outcome === "done" ? CheckIcon : XIcon} tone={b.outcome === "done" ? "control" : "danger"}>
          “{hubTaskTitle(state, b.id, b.task)}” {b.outcome === "done" ? "done" : b.outcome === "failed" ? "didn't get through" : "wasn't started"}
          {b.outcome === "done" && b.tests !== "none" ? ` · tests ${b.tests === "pass" ? "passed" : "failed"}` : ""}
          {b.outcome === "done" && b.files ? ` · ${b.files} file${b.files === 1 ? "" : "s"}` : ""}
        </Notice>
      );
    case "hub.merged":
      return (
        <Notice ev={ev} icon={b.conflicts.length ? XIcon : CheckIcon} tone={b.conflicts.length ? "danger" : "control"}>
          {b.files ? `${b.files} file${b.files === 1 ? "" : "s"} from “${hubTaskTitle(state, b.id, b.task)}” brought into the folder` : `Nothing new from “${hubTaskTitle(state, b.id, b.task)}”`}
          {b.conflicts.length ? ` · conflicts in ${b.conflicts.slice(0, 3).join(", ")}${b.conflicts.length > 3 ? ` and ${b.conflicts.length - 3} more` : ""}` : ""}
        </Notice>
      );
    case "hub.ended":
      // Moved onto linked threads (spec 32: hubs retired): said plainly, and nothing failed.
      if (b.outcome === "cancelled" && b.why === "Now runs as linked threads")
        return (
          <Notice ev={ev} icon={CheckIcon} tone="control">
            The plan now runs as linked threads
          </Notice>
        );
      return (
        <Notice ev={ev} icon={b.outcome === "done" ? CheckIcon : XIcon} tone={b.outcome === "done" ? "control" : "danger"}>
          The hub {b.outcome === "done" ? `finished: ${b.done} of ${b.tasks} task${b.tasks === 1 ? "" : "s"} done` : b.outcome === "cancelled" ? "was cancelled" : `failed: ${b.why ?? "no task got through"}`}
          {b.prUrl && (
            <a className="link-btn cp-action" href={b.prUrl} target="_blank" rel="noreferrer">
              Open pull request
            </a>
          )}
        </Notice>
      );
    case "folder.committed": {
      const lane = ev.lane ?? MAIN_LANE;
      const pr = b.prUrl && b.prCreated;
      const minds = me.role === "owner" || driverOf(state, lane)?.id === me.id;
      const seeing = !!pr && state.shepherd?.prUrl === b.prUrl;
      // The PR just opened is when seeing it through matters, so it is offered in words, on the newest one, to whoever may push
      // (gap report 2026-11-04: as the third of four equal buttons, its meaning in a tooltip, nobody found it).
      // A pull request Ship opened is Ship's to see through (ShipCard.tsx, the CI fixer on its checks): no second offer, and no
      // hand-run Fix the failing checks or Pull in review comments beside it.
      const shipped = !!state.ship?.prUrl && state.ship.prUrl === b.prUrl;
      const offer = !!pr && !b.error && !seeing && !state.pr?.merged && newestPr(ctx.events) === ev.seq && minds && !shipped;
      // Pulling in review comments and fixing failing checks are what seeing it through does, round after round: offered or on,
      // they would be two more buttons saying the same (Arun, 2026-11-04: the line was crowded). Once at a time, they stay in the
      // Changes panel's dock; here they show only where seeing it through isn't on the table.
      const manual = !!pr && !offer && !seeing && !shipped && canDriveLane(state, me.id, lane);
      // Merged, the merged card says where it went and opens it: the commit's line is the commit alone, with no ways on to a pull
      // request that is done (Arun, 2026-11-19: "get rid of this extra bs").
      const done = !!b.prUrl && !!state.pr?.merged;
      return (
        <>
        <Notice ev={ev} icon={CheckIcon} tone={b.error ? "danger" : "control"}>
          {/* A pull request opened from the Changes tab's PR form, with no commit of its own (core.ts folder.pr). */}
          {b.prOnly ? `${who} opened a ${b.draft ? "draft " : ""}pull request` : `${who} committed ${b.files} file${b.files === 1 ? "" : "s"}`}
          {b.repo ? ` in ${repoLabel(b.repo)}` : ""}
          {b.branch ? ` ${b.prOnly ? "for" : "to"} ${b.branch}` : ""}: “{b.message.split("\n")[0]}”
          {b.prUrl && b.base && !/^(main|master|trunk|develop)$/.test(b.base) ? ` · stacked on ${b.base}` : ""}
          {b.pushed && !b.prUrl && " · pushed"}
          {b.error && ` · not pushed: ${b.error}`}
          {/* The one next step, on the newest commit: Merge into main with no remote, else Push or Create pull request (fix 13). */}
          {!b.prUrl && !b.prOnly && !b.error && isLocal() && newestCommit(ctx.events) === ev.seq && (
            <span className="cp-acts">
              <Suspense fallback={null}>
                <CommitNext state={state} events={ctx.events} me={me} sid={ctx.sid} invite={ctx.invite} send={ctx.send} lane={lane} {...(ctx.onOpen ? { onChanges: () => ctx.onOpen!("files") } : {})} />
              </Suspense>
            </span>
          )}
          {b.prUrl && !done && (
            <span className="cp-acts">
              {/* A pull request this commit opened has its own card under the line (PrOpenedCard), which opens it. */}
              {!b.prCreated && (
                <a className="link-btn" href={b.prUrl} target="_blank" rel="noreferrer">
                  Create pull request
                </a>
              )}
              {!!pr && isLocal() && newestPr(ctx.events) === ev.seq && <IdeLink className="link-btn" pr={{ folder: state.engines[lane]?.cwd, base: b.base, head: b.branch, url: b.prUrl }} />}
              {manual && (
                <button
                  type="button"
                  className="link-btn"
                  title="Read what reviewers wrote on the pull request and give it to the agent"
                  onClick={async () => {
                    const r = await ctx.send({ type: "pr.feedback", lane });
                    ctx.notify(r.ok ? "Review comments sent to the agent." : (r.error ?? "Couldn't read the pull request."));
                  }}
                >
                  Pull in review comments
                </button>
              )}
              {manual && (
                <button
                  type="button"
                  className="link-btn"
                  title="Read the logs of the checks that failed on the pull request and give them to the agent"
                  onClick={async () => {
                    const r = await ctx.send({ type: "pr.checks", lane });
                    ctx.notify(r.ok ? "The failing checks are with the agent." : (r.error ?? "Couldn't read the checks. Make sure gh is signed in on the connected machine, then try again."));
                  }}
                >
                  Fix the failing checks
                </button>
              )}
              {seeing && minds && (
                <button
                  type="button"
                  className="link-btn"
                  title="Stop watching the pull request; nothing more is pushed"
                  onClick={async () => {
                    const r = await ctx.send({ type: "pr.shepherd", on: false, lane });
                    if (!r.ok) ctx.notify(r.error ?? "Couldn't stop it.");
                  }}
                >
                  Stop seeing it through
                </button>
              )}
            </span>
          )}
          {offer && (
            <span className="cp-offer">
              Friday can see this PR through to merge: failing checks and review comments go to {agentNameFor(state, lane)}.
              <button
                type="button"
                className="link-btn"
                onClick={async () => {
                  const r = await ctx.send({ type: "pr.shepherd", on: true, lane });
                  if (!r.ok) ctx.notify(r.error ?? "Couldn't hand the pull request over.");
                }}
              >
                See it through to merge
              </button>
            </span>
          )}
        </Notice>
        {/* Below the line, not in it: the card is a block of its own. */}
        {pr && !done && !b.error && (
          <Suspense fallback={null}>
            <PrOpenedCard url={b.prUrl!} title={b.message} branch={b.branch} base={b.base} draft={b.draft} />
          </Suspense>
        )}
        </>
      );
    }
    case "review.started":
    case "review.done":
      // Said on the change it is about, on the review card, not as a line of its own.
      return null;
    case "pr.shepherd":
      // Once it has merged, the merged card is the story: that Friday was asked to see it through is said by nothing more. Before
      // then, in a line, not a paragraph on how it works (Arun, 2026-11-19: "get rid of this extra bs").
      if (b.on && state.pr?.merged) return null;
      return (
        <Notice ev={ev} icon={GitPullRequestIcon} tone="control">
          {b.on ? `${who} handed the pull request to Friday to see through to merge.` : `${who} took the pull request back from Friday.`}
        </Notice>
      );
    case "pr.shepherd.step":
      return (
        <Notice ev={ev} icon={GitPullRequestIcon} tone="control">
          {b.text}
        </Notice>
      );
    case "pr.shepherd.ended":
      // "Merged. Friday saw the pull request through." said the merged card under it again.
      if (b.outcome === "merged") return null;
      return (
        <Notice ev={ev} icon={b.outcome === "stopped" ? CircleHelpIcon : GitPullRequestIcon} tone={b.outcome === "stopped" ? "danger" : "control"}>
          {b.text}
        </Notice>
      );
    // Watch it land (landed-watch.ts): main green after the merge in a line, main red in a card with Fix it.
    case "pr.landed":
      return <LandedLine ev={ev as Ev<"pr.landed">} ctx={ctx} />;
    case "resume.scheduled":
      // Worded from why the turn stopped (resume-line.tsx, a chunk of its own: not needed to draw the session).
      return (
        <Suspense fallback={null}>
          <ResumeLine ev={ev as Ev<"resume.scheduled">} ctx={ctx} />
        </Suspense>
      );
    case "overnight.offer":
      return <OvernightOffer ev={ev as Ev<"overnight.offer">} ctx={ctx} />;
    case "rule.saved":
      return (
        <Suspense fallback={null}>
          <RuleSavedLine ev={ev as Ev<"rule.saved">} ctx={ctx} />
        </Suspense>
      );
    case "proof.posted":
      // Work that isn't code: its proof line in a one-row result card (proof-line.tsx; spec 28 behaviour 7).
      return <ProofLine ev={ev as Ev<"proof.posted">} ctx={ctx} />;
    case "selfrun.sleeping":
      // A room on its own with nothing to do now, asleep until its wake (team-selfrun.ts; spec 24 wave 2).
      return (
        <Notice ev={ev} icon={MoonIcon}>
          {b.what}
        </Notice>
      );
    case "crew.folded":
      // Not started twice: another mate already has it (crew-dupes.ts; spec 24 wave 2).
      return (
        <Notice ev={ev} icon={GitMergeIcon}>
          {agentNameFor(ctx.state, ev.lane ?? MAIN_LANE)} left “{b.what}” to {b.withName}, who's already on it
        </Notice>
      );
    case "crew.slept":
      // The computer slept with crew work in hand (spec 24): one quiet line, how long, in the Crew room.
      return (
        <Notice ev={ev} icon={MoonIcon}>
          {b.text}
        </Notice>
      );
    case "resume.cancelled":
      return (
        <Notice ev={ev} icon={ClockIcon} tone={b.why ? "warn" : "control"}>
          {b.why ? `${agentNameFor(ctx.state, ev.lane ?? MAIN_LANE)} didn't carry on by itself: ${b.why}` : `${ev.actor.name.split(/\s+/)[0]} called off ${agentNameFor(ctx.state, ev.lane ?? MAIN_LANE)} carrying on by itself.`}
        </Notice>
      );
    case "run.capped":
      return (
        <Notice ev={ev} icon={CircleHelpIcon} tone="danger">
          {cappedText(b.spent, b.cap)}
        </Notice>
      );
    case "files.overlap":
      return (
        // Two agents heading for one file, said before either writes it: whoever reads this can settle who does it.
        <Notice ev={ev} icon={GitMergeIcon} tone="warn">
          {agentNameFor(state, b.lane)}'s plan changes <code>{b.path}</code>, which {b.with.length === 1 ? b.with[0] : `${b.with.slice(0, -1).join(", ")} and ${b.with.at(-1)}`} {b.with.length === 1 ? "is" : "are"} also working on. Settle who does it before either writes, or they'll meet in a merge conflict.
        </Notice>
      );
    case "run.quiet":
      return <QuietLine ev={ev as Ev<"run.quiet">} ctx={ctx} />;
    case "guard.refused":
      // A step the go-ahead list refuses outright (the floor: a disk wiped, the web piped into a shell): one quiet line where it
      // happened, and kept in the thread card's Go-aheads.
      return (
        <Notice ev={ev} icon={PauseIcon} tone="warn">
          {(ev as Ev<"guard.refused">).body.why} Refused <code>{(ev as Ev<"guard.refused">).body.item.slice(0, 120)}</code>.
        </Notice>
      );
    case "run.guarded":
      return (
        // A pause that protects the run, not a failure: said like the pause it is, with the command as code.
        <Notice ev={ev} icon={PauseIcon} tone="warn">
          {withCode(runawayText(b))}
        </Notice>
      );
    case "lane.othersFull":
      return (
        <Notice ev={ev} icon={SettingsIcon} tone="control">
          {b.on ? `${who} let others' messages run commands on their computer without asking, as far as their own` : `${who} set others' messages to change files only on their computer, with commands needing their OK`}
        </Notice>
      );
    case "lane.effort":
      return (
        <Notice ev={ev} icon={SettingsIcon} tone="control">
          {effortNote(who, b.tool, b.effort, b.running)}
        </Notice>
      );
    // Not said in the chat: switching the terminal view on and off is how it is looked at, not something that happened (Arun,
    // 2026-10-30: "get rid of these logs in chat too"). The note over the box says while it is out.
    case "lane.terminal":
      return null;
    case "effort.skipped":
      return (
        <Notice ev={ev} icon={CircleHelpIcon} tone="warn">
          {b.tool ? ENGINE_NAMES[b.tool] : "This agent"} has no effort levels here, so it uses its default, not {ENGINE_EFFORT_INFO[b.effort].label}.
        </Notice>
      );
    case "account.switched":
      return (
        <Notice ev={ev} icon={UserPlusIcon}>
          {b.tool ? ENGINE_NAMES[b.tool] : "This agent"}'s {b.from.label} account ran out of usage{b.until ? ` until ${clockTime(b.until)}` : ""}, so it carried on as {b.to.label}
        </Notice>
      );
    case "brain.briefed": {
      const tools = b.tools.length ? ` by ${b.tools.length} agent${b.tools.length === 1 ? "" : "s"}` : "";
      return (
        <Notice ev={ev} icon={BrainIcon} tone="control">
          Briefed on {b.repo}: {b.count} thing{b.count === 1 ? "" : "s"} learned{tools} in {b.sessions} earlier session{b.sessions === 1 ? "" : "s"}
        </Notice>
      );
    }
    case "mate.learned":
      return b.undone ? null : (
        <Suspense fallback={null}>
          <LearnedLine identity={ctx.identity} ev={ev} events={ctx.events} sid={ctx.sid} replaying={!!ctx.replaying} />
        </Suspense>
      );
    case "mate.note":
      return b.held ? null : (
        <Suspense fallback={null}>
          <MateNote ev={ev} />
        </Suspense>
      );
    case "mate.suggestion":
      return (
        <Suspense fallback={null}>
          <SuggestionCard identity={ctx.identity} ev={ev} events={ctx.events} sid={ctx.sid} replaying={!!ctx.replaying} />
        </Suspense>
      );
    case "mate.suggestion.answered":
      return null;
    case "brain.remembered":
      return (
        <Notice ev={ev} icon={BrainIcon} tone="control">
          <Suspense fallback={null}>
            <RememberedLine identity={ctx.identity} b={b} replaying={!!ctx.replaying} />
          </Suspense>
        </Notice>
      );
    case "brain.check.proposed":
      return b.how ? <RuleOffer ev={ev as Ev<"brain.check.proposed">} ctx={ctx} /> : <CheckOffer ev={ev as Ev<"brain.check.proposed">} ctx={ctx} />;
    case "brain.check.answered": {
      const offer = ctx.events.findLast((e) => e.seq < ev.seq && e.body.type === "brain.check.proposed" && e.body.entry === b.entry);
      const command = offer?.body.type === "brain.check.proposed" ? offer.body.command : "the check";
      // A rule's answer is said on its own card (RuleOffer), where it was offered: no second line for it.
      if (offer?.body.type === "brain.check.proposed" && offer.body.how) return null;
      return (
        <Notice ev={ev} icon={b.take ? ShieldCheckIcon : XIcon} tone="control">
          {b.take ? (
            <>
              {who} added <code>{command}</code>: Friday runs it after every change in this repository
            </>
          ) : (
            <>
              {who} said no to <code>{command}</code>
            </>
          )}
        </Notice>
      );
    }
    case "folder.applied": {
      const where = b.into.split(/[\\/]/).filter(Boolean).pop() ?? "the folder";
      return (
        <Notice ev={ev} icon={b.conflicts?.length ? CircleHelpIcon : CheckIcon} tone={b.conflicts?.length ? "danger" : "control"}>
          {who} brought {b.files} file{b.files === 1 ? "" : "s"} into {where}
          {b.conflicts?.length ? ` · changed there meanwhile too, so check ${b.conflicts.length === 1 ? "it" : "them"}: ${b.conflicts.slice(0, 4).join(", ")}${b.conflicts.length > 4 ? "…" : ""}` : ""}
          {/* The conflicts to the agent in that folder, as a hub's are (agent gaps, 2026-12-12): not left for the person to find. */}
          {!!b.conflicts?.length && !ctx.replaying && (ctx.me.role === "owner" || driverOf(state, leadOf(state, MAIN_LANE))?.id === me.id) && runOf(state, leadOf(state, MAIN_LANE)).status !== "running" && (
            <button type="button" className="link-btn cp-action" onClick={() => ctx.send({ type: "instruct", text: `Bringing another agent's work into this folder left conflict markers in: ${b.conflicts!.slice(0, 20).join(", ")}. Resolve each one, keeping what both sides meant, then run the project's checks and say what they printed.` })}>
              <WrenchIcon className="size-3" /> Resolve with agent
            </button>
          )}
        </Notice>
      );
    }
    case "goal.set":
      return (
        <Notice ev={ev} icon={FlagIcon} tone="control">
          {who} set the goal: “{b.text}”{b.check ? <> · proof: <code>{b.check}</code></> : ""}. Every finished turn is read against it.
        </Notice>
      );
    case "goal.checked":
      return (
        <Notice ev={ev} icon={b.met ? CheckIcon : FlagIcon} tone={b.met ? "control" : ""}>
          {b.met ? <b>Goal met.</b> : b.nudge ? "Goal not met yet; the agent was told to carry on." : "Goal not met yet."} {b.why}
        </Notice>
      );
    case "goal.cleared":
      return (
        <Notice ev={ev} icon={FlagIcon}>
          {who} stopped the goal.
        </Notice>
      );
    case "folder.git":
      return (
        <Notice ev={ev} icon={b.action === "pull" || b.action === "merge" ? CheckIcon : Undo2Icon} tone="control">
          {b.action === "pull"
            ? `${who} pulled the upstream's new commits${b.note ? `: ${b.note.split("\n").find((l) => /files? changed|Already up to date|Fast-forward/.test(l)) ?? ""}` : ""}`
            : b.action === "sync"
              ? `${who} synced the branch with its upstream`
              : b.action === "force"
                ? `${who} force pushed the branch, with lease`
                : b.action === "abort"
                  ? `${who} aborted the ${b.note || "merge"}`
                  : b.action === "continue"
                    ? `${who} finished the ${b.note || "merge"}`
                    : b.action === "merge"
                      ? `${who} merged: ${b.note || "the branch went into main"}`
                    : `${who} threw away the changes to ${b.paths?.length === 1 ? b.paths[0] : `${b.paths?.length ?? 0} files`} in the Git panel`}
        </Notice>
      );
    case "folder.restored": {
      // A Redo is said as one, and an undo already redone (or a redo already undone) offers nothing more: pressing Redo added a
      // second "undid a run" with its own Redo (Arun's e2e pass, 2026-11-04).
      const redo = isRedo(ctx.events, ev);
      const reversed = ctx.events.some((e) => e.seq > ev.seq && e.body.type === "folder.restored" && reversedBy(ctx.events, e)?.seq === ev.seq);
      // A redo of a whole rewind says so, rather than "a run" between two rewinds (wave 4).
      const undone = redo ? reversedBy(ctx.events, ev) : undefined;
      const undoneRewind = undone?.body.type === "folder.restored" && undone.body.whole === true;
      const mayRedo = !redo && !reversed && (ctx.me.role === "owner" || driverOf(state, ev.lane ?? MAIN_LANE)?.id === me.id);
      return (
        <Notice ev={ev} icon={redo ? Redo2Icon : Undo2Icon} tone="control">
          {/* A redo changes the files again, as the run had them: "put back" was the undo's word (2026-11-04 retest). */}
          {b.rewoundTo !== undefined || (b.whole && !redo) ? `${who} rewound to before an earlier message` : redo ? `${who} redid ${undoneRewind ? "the rewind" : "a run"}` : `${who} undid a run`}: {b.restored} file{b.restored === 1 ? "" : "s"} {redo && b.rewoundTo === undefined ? "changed again" : "put back"}{b.removed ? `, ${b.removed} removed` : ""}
          {b.rewoundTo !== undefined && " · what followed is set aside"}
          {b.missed?.length ? ` · ${b.missed.join(", ")} couldn't be put back and stays as the run left it` : ""}
          {mayRedo && b.rewoundTo === undefined && (
            <button type="button" className="link-btn cp-action" onClick={() => ctx.send({ type: "folder.restore", sha: b.undo, lane: ev.lane ?? MAIN_LANE })}>
              <Redo2Icon className="size-3" /> Redo
            </button>
          )}
        </Notice>
      );
    }
    // Not said (kit experiment, "less secondary text"): the thread opens on its first message, not a line about who started it.
    case "session.created":
      return null;
    case "session.updated": {
      const o = b.options;
      const changes = [
        // Named by its first message (a linked thread opened with no task, core.ts nameFromFirst): as a new thread is, with no line.
        b.title && o.nameFromFirst !== false && `renamed the session to “${b.title}”`,
        o.agent !== undefined && (o.agent ? `switched the agent to ${o.agent.name}` : "switched back to the default agent"),
        o.controlMode && `set handoff to ${o.controlMode === "takeover" ? "instant takeover" : "ask the driver"}`,
        o.webSearch !== undefined && `turned web search ${o.webSearch ? "on" : "off"}`,
        o.thinking !== undefined && `set thinking to ${o.thinking}`,
        o.mcp !== undefined && `turned connections ${o.mcp ? "on" : "off"}`,
        o.policy && "changed what people can do",
      ].filter(Boolean);
      // Switching model says nothing here on purpose: it changes what the
      // next step costs, not what the room is looking at, and a row reading
      // "You" with nothing after it is worse than no row. The event is still
      // in the log for anyone auditing the session.
      if (!changes.length) return null;
      return (
        <Notice ev={ev} icon={b.title ? PencilIcon : SettingsIcon} tone="control">
          {who} {changes.join(", ")}
        </Notice>
      );
    }
    case "plan.reviewed":
      return (
        <Notice ev={ev} icon={b.verdict === "approve" ? CheckIcon : PencilIcon} tone={b.verdict === "approve" ? "control" : "warn"}>
          {who} {b.verdict === "approve" ? "signed off on the plan" : "asked for changes to the plan"}
          {b.note ? `: “${b.note}”` : ""}
        </Notice>
      );
    case "pr.feedback":
      return (
        <Notice ev={ev} icon={ListChecksIcon} tone="control">
          {b.count ? `${b.count} review comment${b.count === 1 ? "" : "s"} passed to the agent` : ""}
          {b.held ? (b.count ? `, ${b.held} held back (no write access)` : `${b.held} new comment${b.held === 1 ? "" : "s"} held back: no write access to the repo`) : ""}
          <a className="link-btn cp-action" href={b.prUrl} target="_blank" rel="noreferrer">
            {b.held ? "Read them on GitHub" : "Open pull request"}
          </a>
        </Notice>
      );
    case "member.joined":
      return (
        <Notice ev={ev} icon={UserPlusIcon}>
          {who} joined as {b.role}
        </Notice>
      );
    case "session.moved":
      return (
        <Notice ev={ev} icon={UserPlusIcon} tone="control">
          {who} brought this session into {b.workspaceName}, so the people invited can work in it
        </Notice>
      );
    case "member.role_changed":
      return (
        <Notice ev={ev} icon={UserPlusIcon} tone="control">
          {who} made {nameOf(b.userId)} {b.role === "viewer" ? "a" : "an"} {b.role}
        </Notice>
      );
    case "member.removed":
      return (
        <Notice ev={ev} icon={UserMinusIcon} tone="danger">
          {who} removed {b.name} from the session
        </Notice>
      );
    case "link.updated":
      return (
        <Notice ev={ev} icon={LinkIcon} tone="control">
          {who} {b.enabled ? `updated the ${b.role} invite link` : `turned off the ${b.role} invite link`}
        </Notice>
      );
    // An agent brought in, said to the others here (audit B-20): with nobody else, the new tab says it.
    case "lane.added":
      if (Object.keys(state.members).length < 2 || state.options.team) return null;
      return (
        <Notice ev={ev} icon={PlusIcon} tone="control">
          {who} added {b.lane.agent?.name ?? b.lane.name}
        </Notice>
      );
    case "control.requested":
      return (
        <Notice ev={ev} icon={HandIcon} tone="control">
          {who} asked for control{state.lanes.length ? ` of ${agentNameFor(state, ev.lane ?? MAIN_LANE)}` : ""}
        </Notice>
      );
    case "role.requested":
      return (
        <Notice ev={ev} icon={HandIcon} tone="control">
          {who} asked to edit
        </Notice>
      );
    case "role.declined":
      return null;
    case "control.granted": {
      // Of which agent, once there is more than one (audit B-22).
      const of = state.lanes.length ? ` of ${agentNameFor(state, ev.lane ?? MAIN_LANE)}` : "";
      const text =
        (b.reason === "claim"
          ? `${b.toName} took control`
          : b.reason === "yield"
            ? `${who} gave control to ${b.toName}`
            : b.reason === "force"
              ? `${b.toName} took back control`
              : b.reason === "takeover"
                ? `${b.toName} took over control`
                : `${b.toName} took over automatically (the driver disconnected)`) + of;
      return (
        <Notice ev={ev} icon={HandIcon} tone="control">
          {text}
        </Notice>
      );
    }
    case "control.denied":
      return (
        <Notice ev={ev} icon={HandIcon} tone="control">
          {who} declined {nameOf(b.to)}'s request
        </Notice>
      );
    case "control.released":
      return (
        <Notice ev={ev} icon={HandIcon} tone="control">
          {b.reason === "yield"
            ? `${who} released control`
            : b.reason === "disconnect"
              ? `${nameOf(b.from)} disconnected, so nobody has control`
              : `${nameOf(b.from)} lost control (${b.reason === "removed" ? "removed" : "role changed"})`}
        </Notice>
      );
    case "run.pause": {
      // In a crew, one person stopping several at once (the box's Stop all) is one line naming them, with one Continue for all
      // (audit CREW-23, 2026-11-04), in place of a toast that said it again over the chat.
      if (state.options.team) {
        const near = (e: SessionEvent) => e.body.type === "run.pause" && e.actor.id === ev.actor.id && Math.abs(e.ts - ev.ts) < 5_000;
        const group = ctx.events.filter(near);
        if (group.length > 1) {
          if (group[0]!.seq !== ev.seq) return null;
          const lanes = group.map((e) => e.lane ?? MAIN_LANE);
          return (
            <Notice ev={ev} icon={StopFilled}>
              {who} stopped {listOf(lanes.map((l) => agentNameFor(ctx.state, l)))}
              <ContinueAll ctx={ctx} stops={group} />
            </Notice>
          );
        }
      }
      // A person stopping a task is a stop marker, said quietly: amber is for what waits on you (DIRECTION.md §1.4). A filled
      // square, as a stop button's: an outline read as an unticked checkbox (audit CODE-22 A, Arun 2026-11-04).
      return (
        <Notice ev={ev} icon={StopFilled}>
          {who} stopped {ev.lane && ev.lane !== MAIN_LANE ? `${agentNameFor(ctx.state, ev.lane)}'s` : "the agent's"} task
          <CarryOn ctx={ctx} lane={ev.lane ?? MAIN_LANE} seq={ev.seq} />
        </Notice>
      );
    }
    case "team.away":
      // Stepping away and back, said where the work is rather than in a toast over it (audit CREW-23).
      return (
        <Notice ev={ev} icon={MoonIcon}>
          {b.until ? `${who} stepped away until ${untilOf(b.until)}` : `${who === "You" ? "You're" : `${who} is`} back`}
        </Notice>
      );
    case "run.resume":
      return (
        <Notice ev={ev} icon={PlayIcon}>
          {who} resumed the agent
        </Notice>
      );
    case "run.cancel": {
      // Stopped so the work could go on in another tool (usage-aware routing's Hand on): said so, not in red as if it went wrong.
      const lane = ev.lane ?? MAIN_LANE;
      const handed = ctx.events.some((e) => e.seq > ev.seq && e.body.type === "instruction" && e.body.handoff?.fromLane === lane);
      return handed ? (
        <Notice ev={ev} icon={StopFilled}>
          {who} stopped the run to hand the work on
        </Notice>
      ) : (
        <Notice ev={ev} icon={StopFilled} tone="danger">
          {who} cancelled the run
        </Notice>
      );
    }
    case "run.ended": {
      // Stopped before it ran because its tool isn't signed in (a first message on a fresh install, most often): the way to sign
      // in, where it stopped, as a finished turn has it, rather than red words saying to run a command in a terminal (Arun,
      // 2026-10-30: the first few minutes after install are where people quit).
      const lane = ev.lane ?? MAIN_LANE;
      if (b.outcome === "error" && signedOut(b.error)) {
        const latest = ctx.events.findLast((e) => e.body.type === "run.ended" && (e.lane ?? MAIN_LANE) === lane)?.seq === ev.seq;
        return <SignedOutNote ctx={ctx} lane={lane} latest={latest} />;
      }
      // Cut by Friday restarting before the run said anything (so no reply of its own carries the note): the turn is put back and
      // carries on once the runner is back, so it is said quietly, as a reply's own restart note is, never in red (spec 13).
      if (b.outcome === "error" && cutShort(b.error)) {
        const latest = ctx.events.findLast((e) => e.body.type === "run.ended" && (e.lane ?? MAIN_LANE) === lane)?.seq === ev.seq;
        const name = agentNameFor(state, lane);
        return (
          <Notice ev={ev} icon={RotateCwIcon}>
            {cutNote(b.error, name, latest)}
          </Notice>
        );
      }
      // An own model's window too small for the step even after Friday fitted it and sent it again (agent/window.ts roomError):
      // how big each was and what to do, never the server's raw text, and no Try again that would send the same request.
      if (b.outcome === "error" && ROOM.test(b.error ?? "")) return <RoomCard ev={ev} error={b.error!} name={agentNameFor(state, lane)} />;
      return (
        <Notice ev={ev} icon={XIcon} tone="danger">
          {/* A tool's raw error (a stack trace) is said as what it means, the trace itself one click away (Arun, 2026-10-29:
              "node:internal/modules/cjs/loader:1…"; agent-state.ts plainError). */}
          {/* Its own name, "hit an error" (never "stopped", which is what a person pressing Stop does) and what it means, the
              provider's own words one press away, the same line for everyone (audit B-18, B-19). */}
          {/* The kit's Response Stream failed state (kit experiment): a red Failed badge first, then what it means. */}
          <span className="kit-fail">Failed</span>
          {b.error && !saysItAll(b.error) ? (
            <details className="stop-detail">
              <summary>{agentNameFor(state, lane)} hit an error · {plainError(b.error)}</summary>
              <pre>{b.error}</pre>
            </details>
          ) : (
            <>{agentNameFor(state, lane)} hit an error · {plainError(b.error)}</>
          )}
          {b.outcome === "error" && !planLimitHit(b.error) && <StoppedAgain ctx={ctx} lane={lane} seq={ev.seq} />}
        </Notice>
      );
    }
    case "context.compacted": {
      // Housekeeping in a crew's chat says nothing (Arun, 2026-12-08: "ensure everything in the crew chat is beautiful and clean").
      if (ctx.state.options.team) return null;
      // A coding tool's own compaction, by itself mid-turn or by /compact (Arun, 2026-12-07): one quiet line with how big it was;
      // while it ran, its live line said "Compacting its context".
      if (!b.summary && b.tool) {
        const lane = ev.lane ?? MAIN_LANE;
        return (
          <Notice ev={ev} icon={FoldVerticalIcon}>
            {b.idle ? "Tidied the context while idle" : <>{agentNameFor(ctx.state, lane)} compacted its context{b.before ? ` from ${kTokens(b.before)} tokens` : ""}</>}
            {b.idle ? "" : b.auto ? ", as it filled up" : ""}
          </Notice>
        );
      }
      if (!b.summary) return null;
      return <CompactLine ctx={ctx} ev={ev} lane={ev.lane ?? MAIN_LANE} />;
    }
    case "model.routed": {
      // An Auto lane's coding tool: the model picked for this message, against the tool's other models as they were weighed.
      if (b.tool) {
        const name = (id: string) => ENGINE_MODEL_INFO[b.tool!].find((m) => m.id === id)?.label ?? id;
        // The task it picked for: the person's message just before it on this lane, for its forecast (forecast.ts).
        const routedLane = ev.lane ?? MAIN_LANE;
        const asked = ctx.events.findLast((e) => e.seq < ev.seq && (e.lane ?? MAIN_LANE) === routedLane && e.body.type === "instruction" && e.actor.kind === "human");
        const askedText = asked?.body.type === "instruction" ? asked.body.text : "";
        return (
          <Notice ev={ev} icon={SparklesIcon}>
            <details className="routed">
              <summary>
                {/* "Smart", as the pill names routing (fix 14): it said Auto here, Smart there and Smart routing on the crew. */}
                Smart picked <b>{name(b.model)}</b> · {b.why}
              </summary>
              <RouteWhy
                tier={b.tier}
                why={b.why}
                forecast={askedText ? <RoutedForecast identity={ctx.identity} tool={b.tool} model={b.model} text={askedText} engine={ctx.state.engines[routedLane]} me={ctx.me.id} /> : undefined}
                options={(b.options ?? []).map((o) => ({ key: o.model, label: name(o.model), mark: <EngineMark tool={b.tool!} size={14} />, room: null, odds: o.success, best: o.model === b.model, value: o.model === b.model && forValue(o, b.options ?? []) }))}
              />
            </details>
          </Notice>
        );
      }
      const pro = !!b.model;
      return (
        <Notice ev={ev} icon={SparklesIcon}>
          <details className="routed">
            <summary>
              Auto picked <b>{pro ? "Friday Pro" : "Friday"}</b> · {b.why}
            </summary>
            <RouteWhy
              tier={b.tier}
              why={b.why}
              options={[
                { key: "base", label: "Friday", mark: <FridayMark size={14} />, room: 1, best: !pro },
              ]}
            />
          </details>
        </Notice>
      );
    }
    // Somebody else's work a coding tool on its host's own plan won't take (own-plan.ts): said where it would have run.
    case "instruction.refused":
      return (
        <Notice ev={ev} icon={LaptopIcon} tone="control">
          Not sent to the agent: {b.why}
        </Notice>
      );
    case "engine.expected":
      return (
        <Notice ev={ev} icon={LaptopIcon} tone="control">
          {who} set this lane to run on {b.hostId === me.id ? "your" : b.hostId === ev.actor.id ? "their" : `${b.hostName}'s`} {ENGINE_NAMES[b.tool]}. Instructions wait until it connects.
          {b.effortReset ? ` ${EFFORT_RESET_NOTE}.` : ""}
        </Notice>
      );
    case "engine.attached": {
      const e = b.engine;
      // In Work, one quiet line: who is working and in which folder, by its name; no computer, account, branch or mode (the
      // 2026-10-28 critique: "You connected your Claude Code on ArunsMacStudio · Main account · …/x on main · auto").
      if (ctx.state.options.work && e.tool) return <Notice ev={ev} icon={LaptopIcon} tone="control">{ENGINE_NAMES[e.tool]} is working in <b>{e.cwd.split(/[\\/]/).filter(Boolean).pop() ?? "its folder"}</b>{e.resumedFrom ? `, carrying on “${e.resumedFrom.title}”` : ""}</Notice>;
      return (
        <Notice ev={ev} icon={LaptopIcon} tone="control">
          {who} {e.tool ? "connected" : "lent"} {ev.actor.id === me.id ? "your" : "their"} {e.tool ? ENGINE_NAMES[e.tool] : "folder to Friday Code"}
          {e.machine ? ` on ${e.machine}` : ""}
          {/* "auto" as a model is Smart routing's pick ("Smart" on the pill): beside the mode, "auto · … · manual" read as two
              contradicting modes (2026-10-28 QA). The mode says it is one. */}
          {e.model ? ` · ${e.model === "auto" ? "Smart" : e.model}` : ""}
          {e.account ? ` · ${e.account.label} account` : ""} · <span className="mono">{shortPath(e.cwd)}</span>
          {e.branch ? ` on ${e.branch}` : ""}
          {MODE_LABEL[e.mode] ? ` · ${MODE_LABEL[e.mode]} mode` : ""}
          {e.resumedFrom && ` · continuing “${e.resumedFrom.title}”${e.resumedFrom.messages ? ` (${e.resumedFrom.messages} messages)` : ""}`}
          {b.effortReset ? ` · ${EFFORT_RESET_NOTE}` : ""}
        </Notice>
      );
    }
    case "engine.approval":
      return <PermissionCard ev={ev as Ev<"engine.approval">} ctx={ctx} />;
    case "session.imported":
      return <ImportedNotice ev={ev as Ev<"session.imported">} />;
    case "engine.detached": {
      const tool = b.tool ? ENGINE_NAMES[b.tool] : "coding agent";
      if (b.reason === "released")
        return (
          <Notice ev={ev} icon={SparklesIcon} tone="control">
            {who} handed the lane back to Friday Code
          </Notice>
        );
      // Its host taken out of the session, or out of its workspace: their computer works here no more (core.releaseWheels).
      if (b.reason === "removed") {
        const host = ev.lane ? (ctx.events.findLast((x) => x.seq < ev.seq && x.body.type === "engine.attached" && (x.lane ?? MAIN_LANE) === (ev.lane ?? MAIN_LANE))?.body as { engine?: { hostName?: string } } | undefined)?.engine?.hostName : undefined;
        const name = host ?? "Its host";
        return (
          <Notice ev={ev} icon={UnplugIcon} tone="control">
            {name}'s {tool} left this session: {name} {b.workspace ? "is no longer in this workspace" : "was removed from it"}.
          </Notice>
        );
      }
      // Said only while it is still away. A tool comes back by itself after a drop, is brought back as its computer links
      // (app.ts reattach) or as the session opens, and "went offline" kept in the feed after that read as the tool being gone
      // (Arun, 2026-10-25: "the coding tool disconnected text").
      const e = ctx.state.engines[ev.lane ?? MAIN_LANE];
      if (!e || e.online || e.sinceSeq !== ev.seq) return null;
      return <OfflineNotice ev={ev} ctx={ctx} tool={tool} />;
    }
    case "agent.diff":
      // Inside a run block this is rendered once at the end, from the newest
      // diff. Loose in the feed — a diff from a run whose messages have been
      // trimmed away — it stands on its own. One with nothing in it says nothing: after a Stop all, three "No changes in the
      // folder." lines stood at the foot of the Crew room with no name on them (2026-11-02 crew walk-through).
      if (!b.files.length) return null;
      return <DiffCard files={b.files} />;
  }
  return null;
});

/** "/Users/ada/code/app" → "~/code/app"-ish: the last two folders are what people recognise. */
export const shortPath = (p: string) => {
  const parts = p.split("/").filter(Boolean);
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : p;
};
