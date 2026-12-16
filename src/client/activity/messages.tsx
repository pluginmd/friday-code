import { type AgentRing, agentState, phaseRing } from "../../agent-state.js";
import { Avatar, Icon } from "../icons.js";
import { CheckIcon, CircleHelpIcon, FilePenIcon, FileTextIcon, GlobeIcon, ListChecksIcon, type LucideIcon, PencilIcon, PlugIcon, QuoteIcon, Redo2Icon, SearchIcon, SparklesIcon, TerminalIcon, Trash2Icon, WrenchIcon, XIcon, ZapIcon } from "lucide-react";
import { CheckInLine, FridayLine, HandoffLine, MentionText, isCheckIn, queueWhy, queueWhyAll, useSendCopies, useSentTo } from "../Teammates.js";
import { InTalkCard } from "../talk-group.js";
import { ContextMenu, Picker, useConfirm } from "../ui.js";
import { type DiffFile, ENGINE_NAMES, type EngineTool, MAIN_LANE, type SessionEvent, type ToolCall } from "../../types.js";
import { EngineMark } from "../AgentSwitch.js";
import { GoAheadText } from "../RefactorPlanCard.js";
import { HandoffCard } from "../Response.js";
import { IdeChatContext } from "../ide/mode.js";
import { Message, MessageContent } from "@/components/ai-elements/message";
import { type ProgressStatus, type ProgressStep } from "@/components/agents/agent-progress";
import { QueuedActions } from "../TeamControls.js";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { SendNowRow } from "../SendNowRow.js";
import { type SessionState, can, canDriveLane, driverOf, pendingFor, runOf } from "../../session/projection.js";
import { StateRing } from "../presence.js";
import { type SteerWait, sendNowBlocked, steerWaiting } from "../../steer-wait.js";
import { agentLook, handoffTaskText, laneIdByName } from "../handoff-ui.js";
import { agentNameFor } from "../agent-name.js";
import { carried } from "../carried.js";
import { cn } from "@/lib/utils";
import { createPortal } from "react-dom";
import { forkSession } from "../github-menu.js";
import { isGoAhead } from "../refactor-plan.js";
import { isLocal } from "../edition.js";
import { isSetAside, rewindImpact } from "../../rewind.js";
import { isStepGo } from "../../teammate-goals.js";
import { loadRecents } from "../storage.js";
import { prefillComposer } from "../RunReview.js";
import { queuedFor, selectedText, splitQuote, splitQuotes } from "../team-room.js";
import { shortcut } from "../Shortcuts.js";
import { splitSeen } from "../../seen-tag.js";
import { workAskOf } from "../work-ask.js";
import { Ctx, Ev } from "./fold.js";
import { AttachmentList, OpenSession, Stamp } from "./notices.js";
import { QueuedFoot, queuedText } from "./plan-queue.js";
import { useDocked } from "../decision-dock-store.js";

/**
 * A message between sessions: one that arrived for an agent here, one this session's agent sent, or one waiting here for
 * someone who can steer the agent to let it through.
 */
export function PeerCard({ ev, ctx }: { ev: Ev<"instruction"> | Ev<"peer.sent"> | Ev<"peer.held">; ctx: Ctx }) {
  const { me, state, delivered, send, notify } = ctx;
  const b = ev.body;
  const lane = ev.lane ?? MAIN_LANE;
  const [busy, setBusy] = useState(false);
  // Held for you, it is decided in the card over the box (DecisionDock.tsx, Arun 2026-12-16): no second pair of buttons here.
  const docked = useDocked(ctx.sid);
  let note = "";
  let actions: ReactNode = null;
  if (b.type === "peer.sent") {
    note = b.held ? "Waits there until someone who can steer that agent lets it through" : "";
    // A question across threads (ask_session): its answer under it once it comes (Arun, 2026-11-18).
    if (b.ask) {
      const ans = ctx.events.find((e) => e.body.type === "peer.answer" && e.body.re === b.ask);
      if (ans?.body.type === "peer.answer") note = `Answered: ${ans.body.text.split("\n").find((l) => l.trim())?.slice(0, 220) ?? ""}`;
      else if (!b.held) note = "Waiting for its answer";
    }
    actions = <OpenSession sid={b.to.sid} />;
  } else {
    const p = b.type === "peer.held" ? b.from : b.peer!;
    actions = <OpenSession sid={p.fromSid} />;
    if (b.type === "instruction") {
      note = [`${p.by.name}'s agent`, p.approvedBy ? `let through by ${p.approvedBy}` : "", stillPending(state, lane, delivered).includes(ev.seq) ? "queued" : delivered.has(ev.seq) ? "read" : ""].filter(Boolean).join(" · ");
    } else {
      const settled = ctx.events.find((e) => e.body.type === "peer.settled" && e.body.id === b.id);
      if (settled?.body.type === "peer.settled") {
        note = settled.body.delivered ? `Let through by ${settled.actor.id === me.id ? "you" : settled.actor.name}` : `Turned away by ${settled.actor.id === me.id ? "you" : settled.actor.name}`;
      } else {
        note = `Waiting: ${p.by.name} can't steer this agent, so someone who can decides`;
        const settle = async (deliver: boolean) => {
          setBusy(true);
          const r = await send({ type: "peer.settle", id: b.id, deliver, lane });
          setBusy(false);
          if (!r.ok) notify(r.error ?? "Couldn't do that.");
        };
        if ((canDriveLane(state, me.id, lane) || driverOf(state, lane)?.id === me.id) && docked) note = "Waiting on you · pinned below";
        else if (canDriveLane(state, me.id, lane) || driverOf(state, lane)?.id === me.id) {
          actions = (
            <>
              {actions}
              <button type="button" className="btn ghost small" disabled={busy} onClick={() => void settle(false)}>
                Turn away
              </button>
              <button type="button" className="btn primary small" disabled={busy} onClick={() => void settle(true)}>
                Let it through
              </button>
            </>
          );
        }
      }
    }
  }
  const here = agentNameFor(state, lane);
  const from = b.type === "peer.sent" ? null : b.type === "peer.held" ? b.from : b.peer!;
  const at = new Date(ev.ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const quiet = note && note !== `${from?.by.name}'s agent · read` && !note.endsWith(" · read") ? note.replace(/^[^·]*'s agent · /, "") : "";
  const openSid = b.type === "peer.sent" ? b.to.sid : from!.fromSid;
  const canOpen = loadRecents().some((r) => r.sid === openSid);
  // As one quiet line (Arun, 2026-11-29: of the thread-to-thread mockups, "pick the most clean ... possible", option 3, inline
  // rows): the sender's tool and the thread it came from, or "→" the thread it went to, the first words, the time; pressed, it opens
  // in place with who sent it, the whole message, what's worth a word (waiting, its answer) and the thread to open. The thread leads,
  // not "Claude Code ·" (Arun, 2026-12-16: every row read the same tool name first).
  const who = (b.type === "peer.sent" ? here : from!.fromName).replace(/^[^']+'s /, "");
  const title = b.type === "peer.sent" ? b.to.title : from!.fromTitle;
  const tool = b.type === "peer.sent" ? state.engines[lane]?.tool : (Object.entries(ENGINE_NAMES).find(([, n]) => from!.fromName.replace(/^[^']+'s /, "").startsWith(n))?.[0] as EngineTool | undefined);
  const first = b.text.split("\n").find((l) => l.trim())?.trim() ?? "";
  const waiting = b.type === "peer.held" && !note.startsWith("Let") && !note.startsWith("Turned");
  return <PeerRow open={waiting} tool={tool} out={b.type === "peer.sent"} title={title} by={b.type === "peer.sent" ? `Sent by ${who}` : `${who} in ${title}`} first={first} at={at} text={b.text} note={quiet ? quiet.charAt(0).toUpperCase() + quiet.slice(1) : ""} waiting={waiting} actions={b.type === "peer.held" ? actions : null} openSid={canOpen ? openSid : null} />;
}

/** One message between threads as a line; pressed, the whole of it in place. Waiting on someone here, it starts open. */
export function PeerRow({ open: startOpen, tool, out, title, by, first, at, text, note, waiting, actions, openSid }: { open: boolean; tool?: EngineTool | undefined; /** Sent from here: "→" the thread it went to. */ out: boolean; title: string; /** Who sent it, said once it is open. */ by: string; first: string; at: string; text: string; note: string; waiting: boolean; actions: ReactNode; openSid: string | null }) {
  const inCard = useContext(InTalkCard);
  const [open, setOpen] = useState(startOpen || inCard);
  const mark = tool ? <EngineMark tool={tool} size={14} /> : <span className="peer-row-letter">{(by.replace("Sent by ", "")[0] ?? "·").toUpperCase()}</span>;
  const row = (
    <button type="button" className="peer-row-line" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="peer-row-mark" aria-hidden="true">{mark}</span>
      <span className="peer-row-src" title={title}>
        {out && "→ "}
        {title}
      </span>
      <span className="peer-row-first">{open ? by : first}</span>
      {waiting && !open && <span className="peer-row-wait">Waiting</span>}
      <span className="peer-row-time">{at}</span>
    </button>
  );
  if (!open) return <div className="peer-row">{row}</div>;
  return (
    <div className="peer-row opened">
      {row}
      <p className="peer-row-text">{text}</p>
      {(note || actions || openSid) && (
        <div className="peer-row-acts">
          {note && <span className={cn("peer-row-note", waiting && "waiting")}>{note}</span>}
          <span className="peer-row-gap" />
          {actions}
          {openSid && (
            <button type="button" className="btn ghost small" onClick={() => window.dispatchEvent(new CustomEvent("friday:open-session", { detail: { sid: openSid } }))}>
              Open thread
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ── hubs (hubs.ts): one plan, several agents at once ─────────────────

export const HUB_STATUS: Record<string, string> = { waiting: "waiting", running: "working", done: "done", failed: "failed", skipped: "skipped" };

/** The hub's card: the plan to approve, then where each task stands, then how it went. One card, read from the session's state. */
export function HubCard({ ev, ctx }: { ev: Ev<"hub.planned">; ctx: Ctx }) {
  const { me, state, send, notify } = ctx;
  const b = ev.body;
  const hub = state.hub?.id === b.id ? state.hub : null;
  const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set());
  const [tools, setTools] = useState<Record<string, EngineTool>>({});
  const [busy, setBusy] = useState(false);
  const owner = me.role === "owner";
  const planned = !hub || hub.status === "planned";
  const tasks = hub?.tasks ?? b.tasks;
  const kept = tasks.filter((t) => !dropped.has(t.id));
  const act = async (cmd: Parameters<typeof send>[0]) => {
    setBusy(true);
    const r = await send(cmd);
    setBusy(false);
    if (!r.ok) notify(r.error ?? "That didn't work.");
  };
  const approve = () => act({ type: "hub.approve", id: b.id, tasks: kept.map((t) => ({ id: t.id, ...(tools[t.id] ? { tool: tools[t.id]! } : {}) })) });
  const cancel = () => act({ type: "hub.cancel", id: b.id });
  const counts = hub ? Object.values(hub.runs).reduce((n, r) => ((n[r.status] = (n[r.status] ?? 0) + 1), n), {} as Record<string, number>) : {};
  const moved = hub?.status === "cancelled" && hub.why === "Now runs as linked threads";
  const line = moved ? "moved to linked threads" : !hub || hub.status === "planned"
    ? `${tasks.length} task${tasks.length === 1 ? "" : "s"}, ${b.width} at once`
    : hub.status === "running"
      ? `${counts.running ?? 0} working · ${counts.done ?? 0} done${counts.failed ? ` · ${counts.failed} failed` : ""}`
      : hub.status === "merging"
        ? "bringing the copies together"
        : hub.status === "done"
          ? `${counts.done ?? 0} of ${tasks.length} done${hub.prUrl ? " · pull request opened" : hub.sha ? " · committed" : ""}`
          : hub.status;
  const testsWord = (t: "pass" | "fail" | "none" | undefined) => (t === "pass" ? "tests passed" : t === "fail" ? "tests failed" : "");
  return (
    <div className={cn("hub-card", hub?.status ?? "planned")}>
      <div className="hub-head">
        <SparklesIcon className="size-3.5 shrink-0" />
        <b>Parallel work</b>
        <span className="hub-line">{line}</span>
        <Stamp ev={ev} />
      </div>
      <p className="hub-goal">{b.goal}</p>
      <ol className="hub-tasks">
        {tasks.map((t, i) => {
          const r = hub?.runs[t.id];
          const off = dropped.has(t.id);
          const after = t.dependsOn.map((d) => tasks.findIndex((x) => x.id === d) + 1).filter((n) => n > 0);
          const tool = tools[t.id] ?? t.tool;
          return (
            <li key={t.id} className={cn("hub-task", off && "off", r?.status)}>
              <span className="hub-task-n">{i + 1}</span>
              <div className="hub-task-main">
                <div className="hub-task-title">
                  {t.title} <span className={`hub-tier ${t.tier}`}>{t.tier === "heavy" ? "hard" : t.tier === "light" ? "small" : "everyday"}</span>
                </div>
                <div className="rv-meta">
                  <span title={t.files.join("\n")}>{t.files.length ? `${t.files.slice(0, 3).join(", ")}${t.files.length > 3 ? ` +${t.files.length - 3}` : ""}` : "files as needed"}</span>
                  {after.length > 0 && <span>after {after.join(", ")}</span>}
                  {t.check && (
                    <span>
                      <code>{t.check}</code>
                    </span>
                  )}
                  {r && r.status !== "waiting" && (
                    <span className={`hub-status ${r.status}`}>
                      {HUB_STATUS[r.status]}
                      {r.attempt > 1 ? `, second try` : ""}
                      {r.status !== "running" && r.tests && testsWord(r.tests) ? ` · ${testsWord(r.tests)}` : ""}
                    </span>
                  )}
                </div>
                {r?.summary && r.status !== "running" && <p className="hub-task-summary">{r.summary}</p>}
              </div>
              <span className="hub-task-tool">
                {planned && owner ? (
                  <Picker<EngineTool | "">
                    className="small-pick"
                    value={tool ?? ""}
                    label={`Tool for ${t.title}`}
                    onChange={(x) => x && setTools({ ...tools, [t.id]: x })}
                    options={b.tools.map((x) => ({ value: x, label: ENGINE_NAMES[x], mark: <EngineMark tool={x} size={13} /> }))}
                  />
                ) : (
                  <span className="hub-tool-name">
                    <EngineMark tool={tool ?? ""} size={13} /> {tool ? ENGINE_NAMES[tool] : ""}
                  </span>
                )}
                {planned && owner && (
                  <button type="button" className="icon-btn tiny" title={off ? "Put it back" : "Leave this task out"} aria-pressed={off} onClick={() => setDropped((d) => { const n = new Set(d); if (n.has(t.id)) n.delete(t.id); else n.add(t.id); return n; })}>
                    {off ? <Redo2Icon className="size-3" /> : <XIcon className="size-3" />}
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {planned && (
        <div className="hub-actions">
          {/* Spec 32: hubs are retired. A plan still waiting moves onto linked threads, one agent and one worktree each. */}
          <span className="muted small">{owner ? "Parts now run as linked threads, each in its own worktree." : "Waiting for the owner."}</span>
          {owner && (
            <>
              <button type="button" className="btn ghost small" disabled={busy} onClick={cancel}>
                Cancel
              </button>
              <button type="button" className="btn primary small" disabled={busy || !kept.length} onClick={approve}>
                Run as linked threads
              </button>
            </>
          )}
        </div>
      )}
      {hub && (hub.status === "running" || hub.status === "merging") && (
        <div className="hub-actions">
          <span className="muted small">{hub.status === "merging" ? "Each copy's work is brought into the folder, in order; conflicts go to the main agent." : "Tasks that miss get one more try, one model up."}</span>
          {owner && (
            <button type="button" className="btn ghost small" disabled={busy} onClick={cancel}>
              Cancel the hub
            </button>
          )}
        </div>
      )}
      {hub && (hub.status === "done" || hub.status === "failed" || hub.status === "cancelled") && (
        <div className="hub-actions">
          <span className="muted small">{hub.status === "cancelled" ? (hub.why || "Cancelled.") : hub.why ? hub.why : hub.status === "failed" ? "No task got through." : hub.prUrl ? "Shipped as one pull request." : hub.sha ? `Committed as ${hub.sha.slice(0, 7)}.` : "Done."}</span>
          {hub.prUrl && (
            <a className="btn primary small" href={hub.prUrl} target="_blank" rel="noreferrer">
              Open pull request
            </a>
          )}
        </div>
      )}
    </div>
  );
}

/** A task's title, from the session's hub, for the one-line notices. */
export const hubTaskTitle = (state: SessionState, id: string, task: string) => (state.hub?.id === id ? state.hub.tasks.find((t) => t.id === task)?.title : undefined) ?? task;

// ── team messages ─────────────────────────────────────────────────────

/**
 * The messages agents have read: each delivery logged, and the message each run started from, whether or not a delivery was
 * logged for it (2026-10-27 audit: an answered message still said "Queued for the agent's next step" over the reply to it).
 */
export function deliveredIn(events: readonly SessionEvent[]): Set<number> {
  const out = new Set<number>();
  for (const e of events) {
    if (e.body.type === "instructions.delivered") e.body.seqs.forEach((s) => out.add(s));
    else if (e.body.type === "run.started") out.add(e.body.causedBy);
    // Handed over and refused (the tool takes nothing before its first output): back in the queue, so not delivered. It showed
    // "Agent picked this up" for a whole turn with no queue row and no Send now (the 2026-12-10 sweep).
    else if (e.body.type === "instructions.requeued") e.body.seqs.forEach((s) => out.delete(s));
  }
  return out;
}

/**
 * What still waits for an agent: its queue as the session has it, less any message already read (`delivered`: an instructions
 * delivery, or the start of a run it started). A label never says "queued" over the agent's reply to it (2026-10-27 audit).
 */
export const stillPending = (state: SessionState, lane: string, delivered: ReadonlySet<number>): number[] => pendingFor(state, lane).filter((s) => !delivered.has(s));

/**
 * Whether an agent's turn waits on a person: stopped for their answer, a question it asked mid-turn, or a permission to answer.
 * Everything that speaks of the turn says so then, the feed, the queue and the box alike (2026-10-27 audit: the bar said
 * "Waiting for you" while the feed said "Working · 40m", the queue "Delivered when this step finishes" and the box "Redirect").
 */
export const waitsOnPerson = (state: SessionState, lane: string): boolean => runOf(state, lane).status === "waiting_for_human" || !!state.openQuestions?.[lane] || !!state.approvals?.[lane];

/** Each log's steered messages not yet come to, per lane, worked out once per log rather than once per message. */
export const steerWaitCache = new WeakMap<readonly SessionEvent[], Map<string, SteerWait[]>>();

export function steerWaitsOf(events: readonly SessionEvent[], lane: string): SteerWait[] {
  let m = steerWaitCache.get(events);
  if (!m) steerWaitCache.set(events, (m = new Map()));
  let w = m.get(lane);
  if (!w) m.set(lane, (w = steerWaiting(events, lane)));
  return w;
}

export const SEND_NOW_KEYS = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘↵" : "Ctrl ↵";

/** Whether what is queued for an agent is waiting (a step under way, a request to answer, its tool away), not being picked up now. */
export const queueHolds = (state: SessionState, lane: string): boolean =>
  runOf(state, lane).status !== "idle" || (!!state.engines[lane]?.tool && !state.engines[lane]!.online) || !!state.approvals?.[lane];

/** A sent message's quotes, each with a bar at its left (teammates.css .tm-quote), and the words after them (team-room.ts splitQuote). */
export function QuotedText({ text }: { text: string }) {
  const q = splitQuote(text);
  if (!q) return <>{text}</>;
  return (
    <span className="tm-sent-text">
      <span className="tm-quote">{q.quote}</span>
      {q.rest && <QuotedText text={q.rest} />}
    </span>
  );
}

/** "Edit and send again" on a message that quoted: its quotes back over the box as chips, its own words in the box. */
export function sendAgain(ctx: Ctx, text: string) {
  const { quotes, rest } = splitQuotes(text);
  if (quotes.length && ctx.quoteBox.current) ctx.quoteBox.current.set(quotes);
  prefillComposer(quotes.length && ctx.quoteBox.current ? rest : text);
}

/** Who has read the person's message in a crew room, said once under their latest: "Seen by Nova", "Seen by Nova and Kit". */
export function seenNames(seq: number, said: string, copies: { lane: string; seq: number }[] | null, delivered: Set<number>, state: SessionState, ctx: Ctx): ReactNode {
  const last = ctx.events.findLast((e) => e.body.type === "instruction" && e.actor.id === ctx.me.id && !e.body.text.startsWith("[Friday] "));
  if (!last || (last.seq !== seq && !(copies ?? []).some((c) => c.seq === last.seq))) return null;
  const lanes = copies ? copies.filter((c) => delivered.has(c.seq)).map((c) => c.lane) : [said];
  const names = [...new Set(lanes.map((l) => agentNameFor(state, l)))];
  if (!names.length) return null;
  return (
    <span className="delivery-seen">
      <CheckIcon className="size-3" /> Seen by {names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`}
    </span>
  );
}

export function HumanMessage({ ev, ctx }: { ev: Ev<"instruction"> | Ev<"suggestion">; ctx: Ctx }) {
  const { me, state, delivered, send } = ctx;
  const [ask, confirmUI] = useConfirm();
  // In Code's column, a rewind is the column's (ide/rewind-column.tsx): its confirm says which files go back and which are unsaved.
  const inColumn = useContext(IdeChatContext) !== null;
  const b = ev.body;
  // Before any early return, as a hook must be; what it offers is what this message allows when it opens (can, below).
  const can = useRef<() => MessageActions>(() => ({}));
  const menu = useMessageMenu(b.text, () => can.current());
  // A long message (a pasted log, a spec) shows its first lines, the rest a press away, as a teammate's bubble does (2026-10-27
  // audit: a 2,000-character wall stood in the chat whole).
  const [whole, setWhole] = useState(false);
  const long = isLongMessage(b.text);
  let receipt = true;
  if (state.options.team) receipt = false;
  let sentTo = "";
  sentTo = useSentTo(ctx.sid, !!state.options.team, ev.lane ?? MAIN_LANE, ev.seq);
  // Whom a message still waiting for its turn waits for, where it is shown in the conversation rather than the queue: null, it is
  // in the queue over the box instead. Cast, not annotated: where nothing sets it (the public edition) an annotated null narrows
  // to never.
  let queuedNames = null as string[] | null;
  /** Whether another copy of it (a message sent to several, each a copy on its lane) has been picked up. */
  let copySeen = false;
  /** Why it waits, when the agent isn't only busy (its tool offline, out of usage). */
  let waitWhy = null as string | null;
  // In the Team room, which shows no queues, a message waiting for a busy teammate stays where it was said, saying whom it waits
  // for: each copy of a message to several is queued or picked up on its own lane, and a lane since taken out of the room
  // counts for nothing (Teammates.tsx useSendCopies; 2026-10-27 audit).
  const copies = useSendCopies(ctx.sid, !!state.options.team, ev.lane ?? MAIN_LANE, ev.seq);
  if (copies) (queuedNames = queuedFor(copies, (l) => stillPending(state, l, delivered), (l) => agentNameFor(state, l))), (copySeen = copies.some((c) => delivered.has(c.seq)));
  waitWhy = queuedNames?.length ? queueWhyAll((copies ?? []).filter((c) => stillPending(state, c.lane, delivered).includes(c.seq)).map((c) => c.lane)) : state.options.team ? queueWhy(ev.lane ?? MAIN_LANE) : null;
  // A check-in asked of a teammate (teammates.ts) is a line, not a message from the person.
  if (state.options.team && b.type === "instruction" && isCheckIn(b.text)) return <CheckInLine text={b.text} lane={ev.lane ?? MAIN_LANE} stamp={<Stamp ev={ev} />} />;
  if (state.options.team && b.type === "instruction" && b.text.startsWith("[Friday] ")) return <FridayLine text={b.text} lane={ev.lane ?? MAIN_LANE} stamp={<Stamp ev={ev} />} />;
  let shown: ReactNode = b.text;
  // A refactor plan's "Go ahead" (RefactorPlanCard): said as the short line the person pressed, the full instruction a press away.
  if (b.type === "instruction" && isGoAhead(b.text)) shown = <GoAheadText text={b.text} />;
  // The person's go on a goal step (teammate-goals.ts stepGoText): the step in a line, as they pressed it.
  if (b.type === "instruction" && isStepGo(b.text)) shown = b.text.split("\n\n")[0]!;
  // In a team, each @Name in what was sent stays its teammate's pill (Arun, 2026-10-27: "make sure the tag is still there").
  else if (state.options.team) shown = <MentionText sid={ctx.sid} text={b.text} />;
  // A quote it starts with, drawn as the room draws it: in a session it was sent as "> " lines and shown as them.
  else if (splitQuote(b.text)) shown = <QuotedText text={b.text} />;
  // Sent from the ⌘⇧Space box with what you were on (beside.ts): your words, and under them the one line of where.
  const besideAsk = b.type === "instruction" ? splitSeen(b.text) : null;
  if (besideAsk)
    shown = (
      <>
        {state.options.team ? <MentionText sid={ctx.sid} text={besideAsk.text} /> : besideAsk.text}
        {besideAsk.about && <span className="work-ask-about">From {besideAsk.about}</span>}
      </>
    );
  // Asked from Work: their words, and under them which artifact and passage; the line for the mate stays the mate's.
  const workAsk = b.type === "instruction" ? workAskOf(b.text) : null;
  if (workAsk)
    shown = (
      <>
        {state.options.team ? <MentionText sid={ctx.sid} text={workAsk.text} /> : workAsk.text}
        <span className="work-ask-about">
          In {workAsk.title}
          {workAsk.quote ? `: “${workAsk.quote.length > 90 ? `${workAsk.quote.slice(0, 90)}…` : workAsk.quote}”` : ""}
        </span>
      </>
    );
  if (b.type === "instruction" && b.handoff) {
    const h = b.handoff;
    const status = pendingFor(state, ev.lane ?? MAIN_LANE).includes(ev.seq) ? "queued" : delivered.has(ev.seq) ? `${h.toName} picked this up` : "";
    // Between teammates, one centred line that opens (Arun, 2026-10-29: "so clean and beautiful…"; DIRECTION.md §9.1).
    if (state.options.team) return <HandoffLine from={h.fromName} to={h.toName} fromLane={laneIdByName(state, h.fromName)} toLane={laneIdByName(state, h.toName)} task={handoffTaskText(b.text)} reason={h.reason} carried={h.carried} status={status === "queued" ? "Waiting for its turn" : status} stamp={<Stamp ev={ev} />} />;
    return (
      <div className="rsp-ho-wrap">
        {/* Each end by the name its agent goes by everywhere (agent-name.ts): the log keeps the lane's, which read "Main" (audit B-20). */}
        <HandoffCard from={((id) => (id ? agentNameFor(state, id) : h.fromName))(laneIdByName(state, h.fromName))} to={((id) => (id ? agentNameFor(state, id) : h.toName))(laneIdByName(state, h.toName))} fromLook={agentLook(state, laneIdByName(state, h.fromName))} toLook={agentLook(state, laneIdByName(state, h.toName))} reason={h.reason} carried={h.carried} task={handoffTaskText(b.text)} by={ev.actor.kind === "human" ? (ev.actor.id === me.id ? "you" : ev.actor.name) : undefined} />
        <div className="rsp-ho-meta">
          {/* No mono "handoff" tag: the card above already says it is one. */}
          {status && <span>{status}</span>}
          <Stamp ev={ev} />
        </div>
      </div>
    );
  }
  const mine = ev.actor.id === me.id;
  const isSuggestion = b.type === "suggestion";
  /** Whom it was said to, over it. */
  let toWhom = "to agent";
  // In a team, by name: "You to agent" over a message to Kit (2026-10-27 audit).
  if (state.options.team) toWhom = `to ${sentTo || agentNameFor(state, ev.lane ?? MAIN_LANE)}`;
  // With several agents in a session, which one it went to: "You to agent" told two Claude Codes apart by nothing (2026-11-04 UX pass).
  else if (state.lanes.length > 0) toWhom = `to ${agentNameFor(state, ev.lane ?? MAIN_LANE)}`;
  const atts = b.attachments ?? [];
  // Whose lane this was said to: its driver, its queue. The main lane's are only the main lane's.
  const said = ev.lane ?? MAIN_LANE;
  // A message waiting its turn lives in the queue under the feed, where it can be edited or sent now; it joins the conversation
  // when the agent reads it. Shown in both, it read as said twice.
  // A coding session's is the chat's newest instead, with its own Send now, Edit and Take back (QueuedFoot).
  if (b.type === "instruction" && state.options.team && queuedNames === null && queueHolds(state, said) && stillPending(state, said, delivered).includes(ev.seq)) return null;
  const laneDriver = driverOf(state, said);
  const driving = laneDriver?.id === me.id;
  let footer: ReactNode = null;
  // Asked first, and the fork opened once made: one press beside Copy started a session with every agent in it, said nothing and
  // stayed here (Arun, 2026-10-28: "iron everything and ensure we are good… any logic errors and fixes").
  const tools = [...new Set(Object.values(state.engines).flatMap((e) => (e.tool ? [ENGINE_NAMES[e.tool]] : [])))];
  const fork = () =>
    ask({
      title: "Fork a new session from here?",
      body: `A new session of your own starts with this conversation up to this message${tools.length ? `, and ${tools.join(" and ")} ${tools.length === 1 ? "joins" : "join"} it in the same folder` : ""}. This one stays as it is.`,
      action: "Fork",
      // Nothing is lost by a fork: a fork's mark and an ordinary button, not a trash can and a red one (Arun, 2026-10-28: "iron
      // everything and ensure we are good").
      danger: false,
      icon: "gitFork",
      onConfirm: () => void forkSession(ctx.sid, ctx.invite, ev.seq).then((e) => e && ctx.notify(e)),
    });
  let forks = true;
  // A team's message is never the start of a new coding session: no Fork on it (Arun, 2026-10-28: the critique's "no 'Fork a new
  // session' on team messages").
  if (state.options.team) forks = false;
  can.current = () => ({ ...(forks ? { fork } : {}), again: () => sendAgain(ctx, b.text), ...(mayRewind ? { rewind } : {}), ...decideAction(ctx, ev.seq) });

  // Going back to before this message: its files, and the agent's memory of what followed. Only where there is a checkpoint to go to,
  // only while nothing is running, and only for who can undo. A coding tool keeps its own conversation, which Friday can't wind back:
  // there it is the files only, said so, and the log keeps everything after (Claude Code, Zed and Factory restore code alone too).
  const checkpoint = b.type === "instruction" && !b.text.startsWith("[session]") ? ctx.checkpoints.get(ev.seq) : undefined;
  const anyRunning = state.run.status === "running" || Object.values(state.laneRuns).some((r) => r.status === "running");
  const mayRewind = !!checkpoint && (me.role === "owner" || driving) && !anyRunning && !isSetAside(ctx.rewinds, ev.seq, said);
  const tool = state.engines[said]?.tool;
  const rewind = () => {
    if (inColumn) {
      // `onDone` puts the message back in the box its own way (a quote as a chip) once the files are back.
      const asked = { sid: ctx.sid, seq: ev.seq, handled: false, onDone: () => b.type === "instruction" && sendAgain(ctx, b.text) };
      window.dispatchEvent(new CustomEvent("friday:rewind-to", { detail: asked }));
      // The column's own ran it; if it hasn't drawn yet, the confirm below does the same.
      if (asked.handled) return;
    }
    if (tool)
      return ask({
        title: "Put the files back to before this message?",
        body: `The files go back to how they were before this was acted on. ${ENGINE_NAMES[tool]} keeps its own conversation, so it still remembers what came after; the message goes back into the box so you can tell it what changed.`,
        action: "Restore the files",
        danger: true,
        onConfirm: async () => {
          const r = await send({ type: "folder.restore", sha: checkpoint!, lane: said, rewindTo: ev.seq });
          if (!r.ok) return ctx.notify(r.error ?? "Couldn't restore. The folder may have moved on since; check the Changes panel, then try again.");
          if (b.type === "instruction") sendAgain(ctx, b.text);
        },
      });
    const n = rewindImpact(ctx.events, ev.seq);
    const parts = [n.runs ? `${n.runs} run${n.runs === 1 ? "" : "s"}` : "", n.messages > 1 ? `${n.messages} messages` : "", n.files ? `${n.files} file${n.files === 1 ? "" : "s"} the agent changed` : ""].filter(Boolean);
    ask({
      title: "Rewind to before this message?",
      body: `The files go back to how they were before this was acted on, and the agent forgets everything after it${parts.length ? ` (${parts.join(", ")})` : ""}. The log keeps all of it, and you can fork a new chat from any message first to keep a copy. The message goes back into the box so you can change it and send it again.`,
      action: "Rewind to here",
      danger: true,
      onConfirm: async () => {
        const r = await send({ type: "folder.restore", sha: checkpoint!, lane: said, rewindTo: ev.seq });
        if (!r.ok) return ctx.notify(r.error ?? "Couldn't rewind. The folder may have moved on since; check the Changes panel, then try again.");
        if (b.type === "instruction") sendAgain(ctx, b.text);
      },
    });
  };

  if (b.type === "instruction") {
    const status = queuedNames?.length || stillPending(state, said, delivered).includes(ev.seq) ? "queued" : delivered.has(ev.seq) || copySeen ? "seen" : state.withdrawn.includes(ev.seq) ? "withdrawn" : "dropped";
    const queuedText = waitWhy ? `Queued ${waitWhy}` : queuedNames?.length ? `Queued for ${queuedNames.length > 1 ? `${queuedNames.slice(0, -1).join(", ")} and ${queuedNames.at(-1)}` : queuedNames[0]}` : null;
    const fromName = b.fromSuggestion !== undefined ? state.suggestions.find((s) => s.seq === b.fromSuggestion)?.from.name : undefined;
    // Handed to its turn mid-step but not come to yet (steer-wait.ts): said so, with Send now, for its author or the lane's driver.
    const stepWait = status === "seen" && (mine || driving) ? steerWaitsOf(ctx.events, said).find((w) => w.seq === ev.seq) : undefined;
    if (status === "queued" && !state.options.team && queueHolds(state, said)) {
      footer = <QueuedFoot ctx={ctx} ev={ev as Ev<"instruction">} lane={said} mine={mine} />;
    } else if (stepWait) {
      footer = <SendNowRow send={send} notify={ctx.notify} lane={said} cut={stepWait.cut} handed={!!stepWait.handed} blocked={sendNowBlocked(state, said, me.id)} mine={mine} shortcut={SEND_NOW_KEYS} />;
    } else footer = (
      <div className={cn("delivery", status, mine && "justify-end")}>
        {status === "queued" && (
          <>
            <span className="pulse-dot" /> {queuedText ?? (state.engines[said]?.tool && !state.engines[said]!.online ? `Queued until ${ENGINE_NAMES[state.engines[said]!.tool!]} reconnects` : "Queued for the agent's next step")}
            {/* Still waiting, in a team chat: change it or take it back before it is read (Arun, 2026-10-28: the critique's "queued messages get Edit and Cancel"). */}
            {state.options.team && mine && <QueuedActions seqs={(copies ?? [{ lane: said, seq: ev.seq }]).filter((c) => stillPending(state, c.lane, delivered).includes(c.seq))} send={send} onEdit={() => sendAgain(ctx, b.text)} />}
          </>
        )}
        {status === "seen" && receipt && !stepWait && (
          <>
            <CheckIcon className="size-3" /> Agent picked this up
          </>
        )}
        {/* In a crew room, who has read it, under the person's latest message only (Arun, 2026-12-01: the crew room's gaps, "Yes,
            top five"): "Seen by Nova", as the crew's own talk says it. */}
        {status === "seen" && !receipt && isLocal() && mine && seenNames(ev.seq, said, copies, delivered, state, ctx) }
        {status === "withdrawn" && "Taken back before the agent read it"}
        {status === "dropped" && "Not delivered: the run was cancelled first"}
        {fromName && <span className="muted"> · adopted from {fromName}'s suggestion</span>}
      </div>
    );
  } else {
    const sug = state.suggestions.find((s) => s.seq === ev.seq);
    footer = (
      <div className={cn("delivery", mine && "justify-end")}>
        {sug?.promoted ? (
          <>
            <CheckIcon className="size-3" /> Sent to the agent by the driver
          </>
        ) : driving ? (
          <button className="link-btn" onClick={() => send({ type: "promote", seq: ev.seq })}>
            Send to agent
          </button>
        ) : (
          `Waiting for ${laneDriver ? (laneDriver.id === me.id ? "you" : laneDriver.name) : "someone to take control"}`
        )}
      </div>
    );
  }

  return (
    <Message from="user" className={cn(!mine && "human-other ml-0 mr-auto items-start")} onContextMenu={menu.onContextMenu}>
      {confirmUI}
      {menu.menu}
      <div className={cn("msg-meta", mine && "justify-end mine", sentTo && "sent-to")}>
        {!mine && <Avatar name={ev.actor.name} id={ev.actor.id} size={22} />}
        <Who actor={ev.actor} mine={mine} />
        <span>{isSuggestion ? "suggested a redirect" : toWhom}</span>
        {b.type === "instruction" && b.interrupt && (
          <span className="tag warn">
            <ZapIcon className="size-3" /> interrupt
          </span>
        )}
        <Stamp ev={ev} />
      </div>
      {sentTo && <div className={cn("tm-sent-to", mine && "mine")}>To {sentTo}</div>}
      <AttachmentList atts={atts} ctx={ctx} align={mine ? "end" : "start"} />
      {b.text && (
        <MessageContent
          className={cn(
            "msg-bubble whitespace-pre-wrap",
            !mine && "group-[.is-user]:ml-0",
            isSuggestion && "group-[.is-user]:border group-[.is-user]:border-dashed group-[.is-user]:border-input group-[.is-user]:bg-transparent",
          )}
        >
          {long && !whole ? <div className="msg-clamp">{shown}</div> : shown}
          {long && (
            <button type="button" className="msg-more" aria-expanded={whole} onClick={() => setWhole(!whole)}>
              {whole ? "Show less" : "Show more"}
            </button>
          )}
        </MessageContent>
      )}
      <DecidedTag state={state} seq={ev.seq} mine={mine} />
      {b.text && <CopyMessage text={b.text} mine={mine} {...(forks ? { fork } : {})} {...(mayRewind ? { rewind } : {})} />}
      {footer}
    </Message>
  );
}

/**
 * Who said it: you, or them by name; or the agent outside Friday that sent it for someone (outside-agents.ts), by its name, so a
 * session Claude Code started says Claude Code started it (Arun, 2026-10-30).
 */
export function Who({ actor, mine }: { actor: SessionEvent["actor"]; mine: boolean }) {
  if (!actor.via) return <span className="who">{mine ? "You" : actor.name}</span>;
  return (
    <>
      <span className="who">{mine ? actor.via : `${actor.via} for ${actor.name}`}</span>
      <span className="tag" title={`Sent by ${actor.via} through Friday's MCP server, on ${mine ? "your" : `${actor.name}'s`} behalf`}>
        outside agent
      </span>
    </>
  );
}

/** A message long enough to fold to its first lines: over 600 characters, or more than 10 lines. */
export const isLongMessage = (text: string): boolean => text.length > 600 || text.split("\n").length > 10;

/**
 * An aside: something said to the people here, which no agent reads. Drawn as people talking, a thread apart from the work, with
 * "to the people here" where a message to an agent says "to agent"; a line that names you stands out.
 */
export function ChatMessage({ ev, ctx }: { ev: Ev<"chat">; ctx: Ctx }) {
  const { me } = ctx;
  const mine = ev.actor.id === me.id;
  const forMe = !mine && (ev.body.mentions ?? []).includes(me.id);
  const menu = useMessageMenu(ev.body.text, () => decideAction(ctx, ev.seq));
  return (
    <Message from="user" className={cn("chat-aside", !mine && "human-other ml-0 mr-auto items-start")} onContextMenu={menu.onContextMenu}>
      {menu.menu}
      <div className={cn("msg-meta", mine && "justify-end mine")}>
        {!mine && <Avatar name={ev.actor.name} id={ev.actor.id} size={22} />}
        <Who actor={ev.actor} mine={mine} />
        <span>to the people here</span>
        {forMe && <span className="tag chat-you">mentioned you</span>}
        <Stamp ev={ev} />
      </div>
      <MessageContent className={cn("msg-bubble whitespace-pre-wrap chat-bubble", !mine && "group-[.is-user]:ml-0", forMe && "chat-for-me")}>{ev.body.text}</MessageContent>
      <DecidedTag state={ctx.state} seq={ev.seq} mine={mine} />
      <CopyMessage text={ev.body.text} mine={mine} />
    </Message>
  );
}

/** A column's message box, to the quotes held over it (Composer): one more, or a sent message's own put back. */
export interface QuoteBox {
  add: (text: string) => void;
  set: (quotes: string[]) => void;
}

/** ⌘' (Ctrl+' on Windows and Linux) quotes what is selected in the chat, as Mail's "quote" key: nothing else in Friday takes it. */
export const QUOTE_KEY = "⌘'";

export const isQuoteKey = (e: KeyboardEvent): boolean => (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === "'" || e.code === "Quote");

/**
 * What a selection in a message says, as it reads: a line per block, one space between inline pieces, a file chip as its path,
 * nothing from a button, a code block's head or anything hidden (team-room.ts selectedText).
 */
export function rangeText(range: Range, row: Element): string {
  const root = range.commonAncestorContainer;
  const walk = document.createTreeWalker(root.nodeType === Node.ELEMENT_NODE ? root : (root.parentNode ?? root), NodeFilter.SHOW_TEXT);
  const pieces: { text: string; block: unknown; pre?: boolean }[] = [];
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    if (!range.intersectsNode(n)) continue;
    const el = n.parentElement;
    if (!el || !el.getClientRects().length) continue;
    const skip = el.closest(".ans-code-head, .file-chip-title, [aria-hidden='true'], .sr-only, svg, button:not(.file-chip)");
    if (skip && row.contains(skip)) continue;
    const from = n === range.startContainer ? range.startOffset : 0;
    const to = n === range.endContainer ? range.endOffset : n.data.length;
    // Its block: the nearest box that is not inside an inline one (a file chip is inline-flex, its path a block within it).
    const chain: Element[] = [];
    for (let e: Element | null = el; e && e !== row; e = e.parentElement) chain.push(e);
    chain.push(row);
    let lastInline = -1;
    chain.forEach((e, i) => getComputedStyle(e).display.startsWith("inline") && (lastInline = i));
    pieces.push({ text: n.data.slice(from, to), block: chain[lastInline + 1] ?? row, pre: getComputedStyle(el).whiteSpace.startsWith("pre") });
  }
  return selectedText(pieces) || range.toString().trim();
}

/**
 * Words selected in the chat, quoted into the message box (Arun, 2026-11-03, after Orca's "Quote"): a small button by the
 * selection, or ⌘', puts them in as a quote, kept above whatever is already typed, and turns the box to the agent that wrote them,
 * so "this part, but…" goes to the right one. Only in the feed, and never over a text field's own selection; Escape puts it away.
 */
export function QuoteSelection({ onQuote }: { onQuote: (text: string, lane: string | null) => void }) {
  const [at, setAt] = useState<{ x: number; y: number; text: string; lane: string | null } | null>(null);
  // Where it sits, to tell its own column of the chat from another open beside it (a split): each quotes only its own.
  const anchor = useRef<HTMLSpanElement>(null);
  const quoteNow = useRef(onQuote);
  quoteNow.current = onQuote;
  useEffect(() => {
    /** The selection, when it is in one message of this column's chat: its words, where, and whose. */
    const selected = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
      const range = sel.getRangeAt(0);
      const node = range.commonAncestorContainer;
      const el = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement) as Element | null;
      const row = el?.closest(".feed-item");
      if (!row || el?.closest("textarea, input, [contenteditable='true']")) return null;
      const column = anchor.current?.closest(".composer-dock")?.parentElement;
      if (column && !column.contains(row)) return null;
      const text = rangeText(range, row);
      const r = range.getBoundingClientRect();
      if (!text || (!r.width && !r.height)) return null;
      // Under the selection, clear of the name and time over it (audit CREW-38, 2026-11-04).
      return { x: Math.min(Math.max(r.left + r.width / 2, 64), innerWidth - 64), y: Math.min(r.bottom, innerHeight - 40), text: text.slice(0, 4000), lane: row.getAttribute("data-lane") };
    };
    // Put away with Escape, it stays away until the selection changes: the key's own keyup brought it straight back.
    let hushed = false;
    const read = () => setAt(hushed ? null : selected());
    // After the pointer or a shift-arrow lets go, once the selection has settled; gone as soon as it is.
    const settle = () => setTimeout(read, 0);
    const gone = () => {
      hushed = false;
      const s = window.getSelection();
      if (!s || s.isCollapsed) setAt(null);
    };
    const hide = () => setAt(null);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") return (hushed = true), setAt(null);
      if (!isQuoteKey(e)) return;
      const got = selected();
      if (!got) return;
      e.preventDefault();
      quoteNow.current(got.text, got.lane);
      setAt(null);
      window.getSelection()?.removeAllRanges();
    };
    document.addEventListener("mouseup", settle);
    document.addEventListener("keyup", settle);
    document.addEventListener("keydown", key);
    document.addEventListener("selectionchange", gone);
    addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("mouseup", settle);
      document.removeEventListener("keyup", settle);
      document.removeEventListener("keydown", key);
      document.removeEventListener("selectionchange", gone);
      removeEventListener("scroll", hide, true);
    };
  }, []);
  const quote = at && (
    <button
      type="button"
      className="quote-pop"
      style={{ left: at.x, top: at.y }}
      title={`Quote it in your message (${shortcut(QUOTE_KEY)})`}
      // Pressed without taking the selection away first.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        onQuote(at.text, at.lane);
        setAt(null);
        window.getSelection()?.removeAllRanges();
      }}
    >
      <QuoteIcon className="size-3.5" aria-hidden />
      Quote
      <kbd className="quote-pop-key">{shortcut(QUOTE_KEY)}</kbd>
    </button>
  );
  return (
    <span ref={anchor} hidden>
      {quote && createPortal(quote, document.body)}
    </span>
  );
}

/**
 * A right-click on something a person said: the same things its buttons under it do, and a couple more (Arun, 2026-10-24:
 * "also be able to right click on the input chats too"). Words selected in it can be copied on their own.
 */
export type MessageActions = { fork?: () => void; rewind?: () => void; /** Put the words back in the message box, to change and send again. */ again?: () => void; /** Mark it decided, or take the mark off: every agent reads it from then on. */ decide?: { on: boolean; toggle: () => void } };

/** Marked as decided (core.ts "decide"): kept in the session's memory as `decision:<seq>`. */
export const decidedAt = (state: SessionState, seq: number) => state.memory.some((m) => m.key === `decision:${seq}` && !!m.text);

/** Mark or unmark, for someone who may suggest: the menu's item, or nothing. */
export function decideAction(ctx: Ctx, seq: number): Pick<MessageActions, "decide"> {
  if (!can(ctx.state, ctx.me.id, "suggest")) return {};
  const on = decidedAt(ctx.state, seq);
  return { decide: { on, toggle: () => void ctx.send({ type: "decide", seq, on: !on, quiet: true }).then((r) => !r.ok && ctx.notify(r.error ?? "Couldn't mark that.")) } };
}

/** The mark on a message decided, beside its time. */
// Under the message, not in its header: a second message from the same person shares the first one's header, which hides its own.
export const DecidedTag = ({ state, seq, mine }: { state: SessionState; seq: number; mine: boolean }) =>
  decidedAt(state, seq) ? (
    <div className={cn("msg-decided-row", mine && "mine")}>
      <span className="tag msg-decided" title="Every agent here reads this as decided">
        Decided
      </span>
    </div>
  ) : null;

export function useMessageMenu(text: string, actions: () => MessageActions = () => ({})) {
  const [at, setAt] = useState<{ x: number; y: number; picked: string; can: MessageActions } | null>(null);
  const copy = (t: string) => void navigator.clipboard.writeText(t).catch(() => {});
  const onContextMenu = (e: React.MouseEvent) => {
    if (!text) return;
    e.preventDefault();
    const sel = window.getSelection();
    const picked = sel && !sel.isCollapsed && e.currentTarget.contains(sel.anchorNode) ? sel.toString().trim() : "";
    setAt({ x: e.clientX, y: e.clientY, picked, can: actions() });
  };
  const menu = at && (
    <ContextMenu
      at={at}
      compact
      onClose={() => setAt(null)}
      items={() => [
        !!at.picked && { label: "Copy selection", icon: "copy" as const, onSelect: () => copy(at.picked) },
        { label: "Copy message", icon: "copy" as const, onSelect: () => copy(text) },
        at.can.again && { label: "Edit and send again", icon: "pencil" as const, sub: "Puts it back in the message box", onSelect: at.can.again },
        at.can.decide && (at.can.decide.on ? { label: "No longer decided", icon: "x" as const, onSelect: at.can.decide.toggle } : { label: "Mark as decided", icon: "check" as const, sub: "Every agent here reads it from now on", onSelect: at.can.decide.toggle }),
        at.can.fork && { label: "Fork a new session from here", icon: "gitFork" as const, onSelect: at.can.fork },
        at.can.rewind && { label: "Rewind to before this message", icon: "rewind" as const, danger: true, onSelect: at.can.rewind },
      ]}
    />
  );
  return { onContextMenu, menu };
}

/** Copy what was said, from under the message it belongs to. */
export function CopyMessage({ text, mine, fork, rewind }: { text: string; mine: boolean; fork?: () => void; rewind?: () => void }) {
  const [done, setDone] = useState(false);
  // In Code's column the rewind says what it is, in words, on hover (Arun, 2026-11-19, wave 4: a quiet "Rewind to here").
  const inColumn = useContext(IdeChatContext) !== null;
  return (
    <div className={cn("msg-actions", mine && "mine")}>
      <button
        type="button"
        className="icon-btn tiny msg-copy"
        title={done ? "Copied" : "Copy message"}
        aria-label={done ? "Message copied" : "Copy message"}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          } catch {
            // Clipboard refused; nothing else to do.
          }
        }}
      >
        <Icon name={done ? "check" : "copy"} size={14} />
      </button>
      {fork && (
        <button type="button" className="icon-btn tiny msg-copy" title="Fork a new session from here" aria-label="Fork a new session from this message" onClick={fork}>
          <Icon name="gitFork" size={14} />
        </button>
      )}
      {rewind && (
        <button type="button" className={`icon-btn tiny msg-copy${inColumn ? " msg-rewind" : ""}`} title="Rewind to before this message" aria-label={inColumn ? "Rewind to here, before this message" : "Rewind to before this message"} onClick={rewind}>
          <Icon name={inColumn ? "rewindTo" : "rewind"} size={14} />
          {inColumn && <span>Rewind to here</span>}
        </button>
      )}
    </div>
  );
}

// ── agent runs ────────────────────────────────────────────────────────

export function reasoningText(details: unknown[] | undefined): string {
  return (details ?? [])
    .map((d) => {
      const r = d as { text?: string; summary?: string };
      return r.text ?? r.summary ?? "";
    })
    .join("")
    .trim();
}

export function parseArgs(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return {};
  }
}

export function describeTool(call: ToolCall, args: Record<string, unknown>, question?: Ev<"agent.question">): { icon: LucideIcon; title: string; detail?: string } {
  const s = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : "");
  switch (call.name) {
    case "write_section":
      return { icon: PencilIcon, title: "Updated section", detail: s("title") || s("section_id") };
    case "delete_section":
      return { icon: Trash2Icon, title: "Deleted section", detail: s("section_id") };
    case "remember":
      return { icon: PencilIcon, title: "Noted for later", detail: s("note") };
    case "web_search":
      return { icon: GlobeIcon, title: "Searched the web", detail: s("query") };
    // Coding agents' tools, as the runner names them for every CLI.
    case "shell":
      return { icon: TerminalIcon, title: "Ran a command", detail: s("command") };
    case "edit":
      return { icon: FilePenIcon, title: "Edited", detail: s("path") };
    case "write":
      return { icon: FilePenIcon, title: "Wrote", detail: s("path") };
    case "read":
      return { icon: FileTextIcon, title: "Read", detail: s("path") };
    case "search":
      return { icon: SearchIcon, title: "Searched the code", detail: s("pattern") };
    case "web_fetch":
      return { icon: GlobeIcon, title: "Opened a page", detail: s("url") };
    case "todo":
      return { icon: ListChecksIcon, title: "Updated its plan" };
    case "ask_human":
      return { icon: CircleHelpIcon, title: `Asked ${question?.body.toName ?? "the driver"} for a decision`, detail: s("question") };
    case "run_background":
      return { icon: TerminalIcon, title: "Started in the background", detail: s("command") };
    case "read_background":
      return { icon: TerminalIcon, title: "Checked a background command", detail: s("id") };
    case "stop_background":
      return { icon: TerminalIcon, title: "Stopped a background command", detail: s("id") };
    default: {
      const first = Object.values(args).find((v) => typeof v === "string") as string | undefined;
      if (call.name.startsWith("mcp__")) {
        const [, server, tool] = call.name.split("__");
        return { icon: PlugIcon, title: `${server} · ${tool}`, detail: first };
      }
      return { icon: WrenchIcon, title: call.name, detail: first };
    }
  }
}

/**
 * A plan, from whichever agent wrote it.
 *
 * A CLI writes `todo` with `todos`; Friday Code writes `update_plan` with
 * `steps`. Same idea, same block — the room shouldn't have to know which agent
 * it is watching to read how much is left.
 */
export function planSteps(args: Record<string, unknown>, live: boolean): ProgressStep[] {
  const raw = Array.isArray(args.steps) ? args.steps : Array.isArray(args.todos) ? args.todos : Array.isArray(args.items) ? args.items : [];
  return raw.slice(0, 20).flatMap((t: unknown, i: number) => {
    const o = (t ?? {}) as { content?: unknown; title?: unknown; status?: unknown };
    const title = typeof o.content === "string" ? o.content : typeof o.title === "string" ? o.title : "";
    if (!title) return [];
    const s = String(o.status ?? "pending");
    const done = s === "completed" || s === "done";
    const running = s === "in_progress" || s === "in-progress";
    // A finished run has nothing in progress. Leaving a spinner on the step it
    // died on would be the UI insisting work is happening when it stopped.
    const status: ProgressStatus = done ? "completed" : s === "cancelled" ? "cancelled" : running && live ? "active" : "pending";
    return [{ id: `${i}-${title.slice(0, 24)}`, title, status }];
  });
}

export const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

/**
 * Whether a run's diff says anything. A diff with no files, or files with nothing added or taken out, is a run that
 * changed nothing, and a card asking you to review "0 files +0 −0" is a card with nothing to decide.
 */
export function didChange(files: DiffFile[] | undefined): files is DiffFile[] {
  return !!files?.some((f) => f.additions > 0 || f.deletions > 0 || f.status !== "modified");
}

/** Where an agent stands, as the small ring after its name draws it: working, waiting on you, or stopped. */
/** The ring after an agent's name in the box: the one selector's (agent-state.ts), so it is amber only for whoever it waits on. */
export function sendRing(state: SessionState, lane: string, meId: string): AgentRing {
  return phaseRing(agentState(state, lane, meId));
}

/** The box's agent half: who it goes to, with its tool's mark and its ring. */
export function SendToFace({ state, lane, toPeople, name, meId }: { state: SessionState; lane: string; toPeople: boolean; name: string; more?: number; meId: string }) {
  return (
    <>
      <span className="menu-pill-mark">{toPeople ? <Icon name="users" size={14} /> : <EngineMark tool={state.engines[lane]?.tool ?? ""} size={14} />}</span>
      <span className="send-to-name">{name}</span>
      {!toPeople && <StateRing state={sendRing(state, lane, meId)} />}
      {/* No "+1" after it: it read as a vote (audit B-20). The agents' switch says who else is here. */}
    </>
  );
}

/**
 * What a turn itself changed, out of the lane's diff as it ended (the folder against its base, every earlier turn in it): a file
 * whose patch is the one already logged before the turn began is the earlier turns' work, and left off its card. The log keeps a
 * patch it has seen as a reference to the change set that first held it (DiffFile.at), so an unchanged file says so by that.
 */
export function turnFilesOf(files: DiffFile[] | undefined, events: readonly SessionEvent[], lane: string, began: number): DiffFile[] {
  if (!didChange(files)) return [];
  const before = events.findLast((e) => e.seq < began && e.body.type === "agent.diff" && (e.lane ?? MAIN_LANE) === lane);
  const was = new Map(before?.body.type === "agent.diff" ? before.body.files.map((f) => [f.path, f]) : []);
  return files.filter((f) => {
    if (f.at !== undefined && f.at < began) return false;
    const p = was.get(f.path);
    return !(p && p.patch && p.patch === f.patch && p.additions === f.additions && p.deletions === f.deletions);
  });
}

/** A command that checks the work: what "still failing" means to whoever takes it over. */
export const CHECK = /\b(test|tests|pytest|jest|vitest|mocha|tsc|lint|eslint|ruff|mypy|build|cargo|go (test|vet|build)|make|gradle|mvn|dotnet|npm run|pnpm|yarn|bun run|check)\b/i;
