import { ASK_FOCUS } from "../Attention.js";
import { ApprovalCard } from "@/components/aicss/ApprovalCard";
import { type Ask, askReply, parseChoices } from "../ask-choices.js";
import { Avatar, Icon } from "../icons.js";
import { Check, relTime } from "../ui.js";
import { ClockIcon } from "lucide-react";
import { DecisionCard } from "../decision-card.js";
import { ENGINE_NAMES, MAIN_LANE, type SessionEvent } from "../../types.js";
import { Face, mateOn, queueWhy } from "../Teammates.js";
import { type OpenQuestion, type SessionState, driverOf, runOf, signoffStatus } from "../../session/projection.js";
import { type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type TaskAction, teamTasks } from "../AgentTalk.js";
import { type TodoItem, TodoList } from "@/components/agents/todo-list";
import { type TodoStep } from "@/components/aicss/TodoList";
import { agentLook } from "../handoff-ui.js";
import { agentNameFor } from "../agent-name.js";
import { cn } from "@/lib/utils";
import { prefillComposer } from "../RunReview.js";
import { fileUrl } from "../api.js";
import { registerQueue, takeBack } from "../queue-take-back.js";
import { Ctx, Ev, jumpTo } from "./fold.js";
import { parseArgs, planSteps, queueHolds, stillPending, waitsOnPerson } from "./messages.js";
import { QuestionForm } from "./shared.js";
import "../queued-foot.css";

// ── above the composer ────────────────────────────────────────────────

/**
 * The plan, docked above the composer.
 *
 * It belongs next to the box you type in rather than buried in the run that
 * wrote it: a plan is a statement about now, and "how far along is this" is a
 * question you ask while deciding whether to send the next thing. It sits to
 * the right so the eye finds it without it taking a column of its own, opens
 * by default, and folds to its header when somebody would rather have the
 * room back.
 */
export function LivePlan({ events, state, lane: only, team: withTeam = true, control }: { events: SessionEvent[]; state: SessionState; /** A column of one agent: its plan only. */ lane?: string; /** The team's tasks too: in one place only, not in every column of a split. */ team?: boolean; /** A person's say over a board task, from its row's menu. */ control?: (id: string, action: TaskAction, to?: string) => void }) {
  // What the agents handed each other, with who has each and where it stands: nearest the box (the stack runs upward), since
  // it is the one place the whole team's work is in a list.
  // Once every task is done or dropped, the list goes: a finished board has nothing left to watch (Arun, 2026-10-20). The
  // chat keeps the record of who did what.
  // Worked out again as the log moves on: the page folds each event into the same state object, so keyed on it alone the list
  // was the one from when the page opened, and a board posted while somebody watched never showed (2026-10-21).
  const all = useMemo(() => (withTeam ? teamTasks(state, jumpTo, control) : []), [state, state.lastSeq, withTeam]); // eslint-disable-line react-hooks/exhaustive-deps
  const team = all.some((t) => t.status !== "completed" && t.status !== "cancelled") ? all : [];
  let tasksTitle = "Team tasks";
  if (state.options.team) tasksTitle = "Crew tasks"; // The crew's board (Arun, 2026-10-28: "rename team to something else").
  // Stuck tasks, cleared in one go (Arun, 2026-10-21): handed out again to whoever is free (never to one that turned it down),
  // or dropped, so what waited on them goes ahead.
  const stuck = withTeam && control ? (state.board?.tasks ?? []).filter((t) => t.status === "blocked") : [];
  const stuckBar =
    stuck.length > 0 ? (
      <div className="tt-stuck">
        <span>
          {stuck.length} stuck
        </span>
        <button type="button" className="tt-stuck-btn" onClick={() => stuck.forEach((t) => control!(t.id, "retry"))}>
          Hand {stuck.length === 1 ? "it" : "them"} out again
        </button>
        <button type="button" className="tt-stuck-btn quiet" onClick={() => stuck.forEach((t) => control!(t.id, "cancel"))}>
          Drop {stuck.length === 1 ? "it" : "them"}
        </button>
      </div>
    ) : null;
  // One list open at a time: opening one shuts the others, so lists never stack over each other (Arun, 2026-11-04: eight
  // agents' plans opened at once when each began new work).
  const [opened, setOpened] = useState<string | null>(null);
  // The same function every render, so a list whose steps haven't changed keeps still (DockTodo, TodoList's memo).
  const toggle = useCallback((key: string, on: boolean) => setOpened((cur) => (on ? key : cur === key ? null : cur)), []);
  // The crew's tasks only: each agent's own to-do list over the box is gone (Arun, 2026-11-28: "get rid of the to dos for
  // like the individual agents stuff"). The chat still shows each agent's plan where it made it.
  if (!team.length) return null;
  return (
    <div className="dock-plan">
      <div className="dock-plan-stack">
        <DockTodo key="team" steps={team} title={tasksTitle} {...(stuckBar ? { footer: stuckBar } : {})} id="team" open={opened === "team"} onToggle={toggle} />
      </div>
    </div>
  );
}

/** A row of the team's tasks or an agent's plan, as the beui to-do list shows it (Arun, 2026-10-21: "use this component"):
 *  the title, with who has it and where it stands on a line under it, and its menu at the end. */
export const todoItem = (t: TodoStep): TodoItem => ({
  id: t.id,
  title: t.title,
  status: t.status === "active" ? "in-progress" : t.status,
  ...(t.who || t.note
    ? {
        meta: (
          <>
            {t.who && <span className="dock-todo-who">{t.who}</span>}
            {t.who && t.note && <span aria-hidden="true">·</span>}
            {t.note && <span className={`dock-todo-note${t.tone ? ` ${t.tone}` : ""}`}>{t.note}</span>}
          </>
        ),
      }
    : {}),
  ...(t.detail ? { tooltip: t.detail } : {}),
  ...(t.onSelect ? { onSelect: t.onSelect } : {}),
  ...(t.actions ? { actions: t.actions } : {}),
});

/** One list above the input: a chip that never moves, its list floating above it while open (style.css .dock-todo). Opens and
 *  folds again when what it should be changes (the team's list opens when new work arrives); a press in between is kept. */
export function DockTodo({ steps, title, icon, footer, id, open, onToggle, reopen = true }: { steps: TodoStep[]; title: string; icon?: ReactNode; footer?: ReactNode; id: string; open: boolean; onToggle: (id: string, open: boolean) => void; /** Opens by itself when new work follows a finished list. */ reopen?: boolean }) {
  // Shut until somebody opens it (Arun, 2026-10-22: "keep it closed by default"): the chip says how far along it is, and the
  // list opened by itself over the conversation every time a session was opened or new work arrived. Open or not is the stack's
  // (LivePlan), which keeps one open at a time.
  const setOpen = useCallback((on: boolean) => onToggle(id, on), [onToggle, id]);
  // A plan's steps are only ids, titles and states: a new array with the same of each (every event in the session makes one) is
  // the same list, so its rows keep still rather than being measured and laid out again many times a second with eight agents at
  // work. The team's, with its menus and presses, follows its steps as given.
  const plain = steps.every((t) => !t.onSelect && !t.actions && !t.who && !t.note && !t.detail && typeof t.title === "string");
  const sig = plain ? steps.map((t) => `${t.id}\u0001${t.status}\u0001${t.title as string}`).join("\u0002") : steps;
  const items = useMemo(() => steps.map(todoItem), [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="dock-todo" onKeyDown={(e) => e.key === "Escape" && open && (e.stopPropagation(), setOpen(false))}>
      <TodoList items={items} title={title} open={open} onOpenChange={setOpen} collapseOnComplete={false} reopenOnNew={reopen} maxHeight={300} {...(icon ? { icon } : {})} {...(footer ? { footer } : {})} />
    </div>
  );
}

/**
 * "Here is what I'll do": the plan-first gate.
 *
 * The agent has read and planned and its editing tools are held back; this is
 * where the driver lets them go. Shown once there is a plan to approve and the
 * agent has stopped, so it never asks about a plan that is still being written.
 */
export function PlanApproval({ ctx, events, lane }: { ctx: Ctx; events: SessionEvent[]; lane: string }) {
  const { state, me, send } = ctx;
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const [sent, setSent] = useState("");
  // The plan while its approver is changing it; null when they are not.
  const [edit, setEdit] = useState<string[] | null>(null);
  /** Steps left unticked before approving: the agent proceeds through the rest only. Null means all of them. */
  const [unticked, setUnticked] = useState<Set<number>>(new Set());
  if (!state.options.planFirst) return null;
  const run = runOf(state, lane);
  if (run.status === "running" || (state.planApproved[lane] ?? 0) > run.sinceSeq) return null;
  const planned = events.some((e) => (e.lane ?? MAIN_LANE) === lane && e.seq > run.sinceSeq && e.body.type === "agent.message" && e.body.toolCalls.some((c) => c.name === "update_plan"));
  if (!planned) return null;
  const may = driverOf(state, lane)?.id === me.id || me.role === "owner";
  // Whoever can't approve can still say what they think of it; that is what a sign-off is.
  const reviewer = !may && me.role !== "viewer";
  const so = signoffStatus(state, lane, me.id);
  const reviews = Object.entries(state.planReviews[lane] ?? {}).filter(([id]) => id !== me.id || reviewer);
  const mine = state.planReviews[lane]?.[me.id];
  const lane_ = lane !== MAIN_LANE ? { lane } : {};
  const tick = (i: number) => setUnticked((cur) => {
    const next = new Set(cur);
    next.has(i) ? next.delete(i) : next.add(i);
    return next;
  });
  const why = !may ? "Only the driver or an owner can approve" : so.changes.length ? `${so.changes.map((c) => c.name).join(" and ")} asked for changes` : so.have < so.need ? `Needs ${so.need - so.have} more sign-off${so.need - so.have === 1 ? "" : "s"}` : undefined;
  const review = async (verdict: "approve" | "changes", text = "") => {
    const r = await send({ type: "plan.review", verdict, ...(text ? { note: text } : {}), ...lane_ });
    if (r.ok) {
      setNoting(false);
      setNote("");
      setSent(verdict);
    } else ctx.notify(r.error ?? "Couldn't record that. Try again.");
  };
  const asked = so.changes.filter((c) => c.note).map((c) => `${c.name}: ${c.note}`);
  // The newest plan this agent wrote this run, as words: what is being approved, in front of whoever is approving it.
  const lastPlan = [...events].reverse().find((e) => (e.lane ?? MAIN_LANE) === lane && e.seq > run.sinceSeq && e.body.type === "agent.message" && e.body.toolCalls.some((c) => c.name === "update_plan"));
  const planCall = lastPlan && lastPlan.body.type === "agent.message" ? lastPlan.body.toolCalls.filter((c) => c.name === "update_plan").at(-1) : undefined;
  const steps = planCall ? planSteps(parseArgs(planCall.arguments), false).map((x) => x.title) : [];
  const canComment = me.role !== "viewer";
  const move = (i: number, d: number) => setEdit((cur) => {
    if (!cur || i + d < 0 || i + d >= cur.length) return cur;
    const next = [...cur];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    return next;
  });
  const approveEdited = async () => {
    const r = await send({ type: "plan.approve", steps: (edit ?? []).map((x) => x.trim()).filter(Boolean), ...lane_ });
    if (r.ok) setEdit(null);
    else ctx.notify(r.error ?? "Couldn't approve that. Try again, or ask the driver to.");
  };
  return (
    <div className="plan-approval">
      <div>
        <div className="plan-approval-title">Plan ready{so.need > 0 && ` · ${so.have} of ${so.need} sign-off${so.need === 1 ? "" : "s"}`}</div>
        <div className="plan-approval-sub">
          {agentNameFor(state, lane)} can read but not change anything until {so.need > 0 ? "the team signs off and " : ""}you approve.
        </div>
        {reviews.length > 0 && (
          <div className="plan-reviews">
            {reviews.map(([id, r]) => (
              <span key={id} className={`plan-review ${r.verdict}`} title={r.note || (r.verdict === "approve" ? "Looks good" : "Wants changes")}>
                <Icon name={r.verdict === "approve" ? "check" : "pencil"} size={11} /> {id === me.id ? "You" : r.name}
                {r.note && <span className="plan-review-note"> — {r.note}</span>}
              </span>
            ))}
          </div>
        )}
        {steps.length > 0 && !edit && (
          <ol className="plan-steps">
            {steps.map((t, i) => (
              <li key={`${i}-${t}`} className={unticked.has(i) ? "unticked" : ""}>
                {may ? (
                  <Check className="plan-step-tick" checked={!unticked.has(i)} label={`Step ${i + 1}: ${unticked.has(i) ? "left out" : "approved"}`} title={unticked.has(i) ? "Left out of what it may do" : "Untick to leave this step out"} onChange={() => tick(i)} />
                ) : (
                  <span className="plan-step-n">{i + 1}</span>
                )}
                <span className="plan-step-t">{t}</span>
                {canComment && !noting && (
                  <button type="button" className="icon-btn tiny plan-step-c" title="Comment on this step" aria-label={`Comment on step ${i + 1}`} onClick={() => (setNote(`Step ${i + 1}: `), setNoting(true))}>
                    <Icon name="chat" size={13} />
                  </button>
                )}
              </li>
            ))}
          </ol>
        )}
        {edit && (
          <div className="plan-edit">
            <div className="plan-edit-hint">Change the steps, then approve your version. The agent carries out what you leave here, in this order.</div>
            {edit.map((t, i) => (
              <div key={i} className="plan-edit-row">
                <span className="plan-step-n">{i + 1}</span>
                <input value={t} maxLength={300} aria-label={`Step ${i + 1}`} onChange={(e) => setEdit((cur) => cur && cur.map((x, j) => (j === i ? e.target.value : x)))} />
                <button type="button" className="icon-btn tiny" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                  <Icon name="arrowUp" size={13} />
                </button>
                <button type="button" className="icon-btn tiny" aria-label="Move down" disabled={i === edit.length - 1} onClick={() => move(i, 1)}>
                  <Icon name="arrowDown" size={13} />
                </button>
                <button type="button" className="icon-btn tiny" aria-label="Remove this step" onClick={() => setEdit((cur) => cur && cur.filter((_, j) => j !== i))}>
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
            {edit.length < 20 && (
              <button type="button" className="rules-add" onClick={() => setEdit((cur) => [...(cur ?? []), ""])}>
                <Icon name="plus" size={13} /> Add a step
              </button>
            )}
          </div>
        )}
        {noting && (
          <form
            className="plan-note"
            onSubmit={(e) => {
              e.preventDefault();
              void review("changes", note.trim());
            }}
          >
            <input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="What should change?" aria-label="What should change in the plan" maxLength={500} />
            <button type="button" className="btn ghost small" onClick={() => setNoting(false)}>
              Cancel
            </button>
            <button type="submit" className="btn primary small" disabled={!note.trim()}>
              Send
            </button>
          </form>
        )}
      </div>
      <div className="plan-approval-actions">
        {reviewer && !noting && (
          <>
            <button type="button" className={`btn ghost small ${mine?.verdict === "changes" ? "on" : ""}`} onClick={() => setNoting(true)}>
              Request changes
            </button>
            <button type="button" className={`btn small ${mine?.verdict === "approve" ? "primary" : "ghost"}`} onClick={() => void review("approve")}>
              <Icon name="check" size={13} /> {mine?.verdict === "approve" || sent === "approve" ? "Signed off" : "Looks good"}
            </button>
          </>
        )}
        {(may || !reviewer) && edit && (
          <>
            <button type="button" className="btn ghost small" onClick={() => setEdit(null)}>
              Cancel
            </button>
            <button type="button" className="btn primary small" disabled={!!why || !edit.some((x) => x.trim())} title={why} onClick={() => void approveEdited()}>
              <Icon name="check" size={13} /> Approve my version
            </button>
          </>
        )}
        {(may || !reviewer) && !edit && (
          <>
            {may && steps.length > 0 && (
              <button type="button" className="btn ghost small" title="Change the steps yourself, then approve" onClick={() => setEdit(steps)}>
                Edit steps
              </button>
            )}
            <button type="button" className="btn ghost small" title="Tell the agent what to change and let it rewrite the plan" onClick={() => prefillComposer(`Change the plan: ${asked.join("; ")}`.trimEnd() + (asked.length ? "" : " "))}>
              Ask for a new plan
            </button>
            <button
              type="button"
              className="btn primary small"
              disabled={!!why || unticked.size >= steps.length}
              title={why || (unticked.size ? "Only the ticked steps are approved" : undefined)}
              onClick={() => void send(unticked.size ? { type: "plan.approve", steps: steps.filter((_, i) => !unticked.has(i)), ...lane_ } : { type: "plan.approve", ...lane_ })}
            >
              <Icon name="check" size={13} /> {unticked.size ? `Approve ${steps.length - unticked.size} of ${steps.length} steps` : "Approve plan"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * What was said while the agent was busy, and is waiting its turn.
 *
 * Each one shows who said it and when, what is in it, and what will happen to it:
 * it is delivered when the current step finishes, or the person driving can send
 * it now, which cuts that step short. The button says what it does, in words, and
 * the whole of it is the button.
 */
/** Whether the queue of waiting instructions is folded to its header, kept across sessions and reloads. */
export const QUEUE_FOLDED = "friday.queue.folded";

/** A queued message as it is shown: Friday's own notes to an agent ("[Friday] …") in a line, not their whole text. */
export let queuedText = (text: string) => text;

/** Who a queued message is from, as it is shown: Friday's own notes are Friday's, not the person whose turn queued them. */
export let queuedBy = (_text: string, name: string) => name;

queuedText = (text) => (text.startsWith("[Friday] ") ? text.slice(9).split(/\n|(?<=\.)\s/)[0]! : text);

queuedBy = (text, name) => (text.startsWith("[Friday] ") ? "Friday" : name);

export function QueuedInstructions({ ctx, events, lane = MAIN_LANE }: { ctx: Ctx; events: SessionEvent[]; lane?: string }) {
  const { state, me, send } = ctx;
  const [sendingNow, setSendingNow] = useState(false);
  // Folds to its header line, and stays folded until it is opened again (Arun, 2026-10-24: "make the instructions/queued panel
  // collapsable"): the count, what it waits for and Send now stay in sight.
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem(QUEUE_FOLDED) === "1";
    } catch {
      return false;
    }
  });
  const fold = (v: boolean) => {
    setFolded(v);
    try {
      localStorage.setItem(QUEUE_FOLDED, v ? "1" : "0");
    } catch {}
  };
  // Each agent has its own queue, driver and run: what waits for one is not waiting for another.
  // People's messages only. What one agent sent another (a message, an answer, a handoff, another session's agent) is theirs
  // to sort out: it shows in the chat as the agents' own thread, and a "Send now" for it on a person's screen asked them to
  // manage the agents' mail (Arun, 2026-10-19: "the coding tools and agents need to handle this between themselves").
  const pending = stillPending(state, lane, ctx.delivered)
    .map((seq) => events.find((e) => e.seq === seq))
    .filter((e): e is Ev<"instruction"> => !!e && e.body.type === "instruction" && e.actor.kind === "human" && !e.body.mesh && !e.body.peer);
  // The queue on the page, to find its column's box from; a press under way, so a second can't take it back twice.
  const queueEl = useRef<HTMLElement | null>(null);
  const [taking, setTaking] = useState<number | null>(null);
  const takingNow = useRef(false);
  // Take back and Edit (queue-take-back.ts): withdrawn on the server, then its words and files back in this column's box. Edit
  // takes the keyboard there too; sent again, it queues again while the step runs.
  const back = async (ev: Ev<"instruction">, edit: boolean) => {
    if (takingNow.current) return;
    takingNow.current = true;
    setTaking(ev.seq);
    await takeBack({ seq: ev.seq, lane, text: ev.body.text, attachments: ev.body.attachments, edit, from: queueEl.current, send, fileUrl: (id) => fileUrl(ctx.sid, ctx.invite, id), notify: ctx.notify }).finally(() => ((takingNow.current = false), setTaking(null)));
  };
  // ↑ in this column's empty box: the last of your own messages still queued, back to edit.
  const lastMine = useRef<() => boolean>(() => false);
  lastMine.current = () => {
    const ev = pending.findLast((e) => e.actor.id === me.id && !!e.body.text);
    if (!ev || !queueHolds(state, lane)) return false;
    void back(ev, true);
    return true;
  };
  useEffect(() => registerQueue({ at: () => queueEl.current, editLast: () => lastMine.current() }), []);
  // To an idle agent a message is being picked up, not waiting: it shows in the feed, and a queue flashing up for a moment would be noise.
  if (!pending.length || !queueHolds(state, lane)) return null;
  // A coding session's queue is in the chat, each message its newest with its own Send now, Edit and Take back (QueuedFoot; Arun,
  // 2026-12-16: "get rid of this... and have the queued stuff in the chat instead"). Here only the place ↑ in the box edits from.
  if (!state.options.team) return <span ref={queueEl} hidden />;
  const laneDriver = driverOf(state, lane);
  const driving = laneDriver?.id === me.id;
  const running = runOf(state, lane).status === "running";
  // A coding agent that went offline: nothing is delivered until its runner is back, and saying "when this step finishes" was a promise nobody kept.
  const away = state.engines[lane]?.tool && !state.engines[lane]!.online ? state.engines[lane]! : null;
  const many = pending.length > 1;
  // Why the queue waits, when its agent isn't only busy: offline, or out of usage until a time (a teammate's, in a crew).
  let why = null as string | null;
  why = state.options.team ? queueWhy(lane) : null;
  const asked = (ts: number) => {
    const r = relTime(ts);
    return r === "now" ? "just now" : `${r} ago`;
  };
  // Pressed, it says so at once, and says why when it couldn't (Arun, 2026-11-18: "the send now button is so delayed and not even
  // functional at times"): it went quiet either way, and a refusal (the step had just ended, it was already on its way) was lost.
  const sendNow = async () => {
    if (sendingNow) return;
    setSendingNow(true);
    const r = await send({ type: "run.interrupt", ...(lane !== MAIN_LANE ? { lane } : {}) });
    if (!r.ok) {
      setSendingNow(false);
      // Already gone or no step left to cut short: what was queued is being delivered anyway, and saying "failed" would be wrong.
      if (!/isn't running|Nothing is queued/i.test(r.error ?? "")) ctx.notify(r.error ?? "Couldn't send it now. It's still queued and goes when this step finishes.");
      return;
    }
    // A tool that takes a minute to stop: the button comes back if the queue is still here, so it can be pressed again.
    window.setTimeout(() => setSendingNow(false), 20_000);
  };
  return (
    <section ref={queueEl} className={`qi dock-queue ${folded ? "folded" : ""}`} aria-label="Instructions waiting">
      <header className="qi-head">
        <button type="button" className="qi-fold" aria-expanded={!folded} title={folded ? "Show what's waiting" : "Fold to this line"} onClick={() => fold(!folded)}>
          <ClockIcon className="size-4" />
          <span className="qi-title">
            {/* Offline, there is no next step to wait for: the hint beside it says what it waits for instead. */}
            {/* As the kit's Run Controls says it (kit experiment, "less secondary text"): the count, what it waits for in the hint. */}
            {pending.length} queued
          </span>
          <Icon name="chevronDown" size={14} className="qi-caret" />
        </button>
        <span className="qi-hint" data-everyday={(!away && !state.approvals?.[lane] && !why && !(state.openQuestions?.[lane]) && runOf(state, lane).status !== "waiting_for_human" && running) || undefined}>
          {waitWords(ctx, lane, why, pending.some((e) => !!state.openQuestions?.[lane] && e.seq > state.openQuestions[lane]!.seq))}
        </span>
        {/* Cutting the step short delivers the whole queue, so it is one button for the queue, not one on each message that
            each sent all of them. */}
        {/* Not while it waits on an answer: cutting a turn short that is waiting for you only drops its question. */}
        {driving && running && !away && !waitsOnPerson(state, lane) && (
          <button type="button" className="qi-send" disabled={sendingNow} aria-busy={sendingNow} title="Give it to the agent now, without waiting for this step to finish" onClick={() => void sendNow()}>
            {sendingNow ? "Sending…" : `Send ${many ? "all " : ""}now`}
          </button>
        )}
        {/* What it waits for, a press away: the Reconnect in the feed had scrolled out of view behind this card. */}
        {away && away.hostId === me.id && away.cwd && (
          <button type="button" className="btn small qi-reconnect" onClick={() => window.dispatchEvent(new CustomEvent("friday:reconnect-lane", { detail: { lane, sid: ctx.sid } }))}>
            Reconnect
          </button>
        )}
      </header>
      {!folded && <ol className="qi-list">
        {pending.map((ev, i) => {
          const files = ev.body.attachments?.length ?? 0;
          // Its author may change their mind, and so may whoever is driving the agent it is for, and an owner.
          const mayChange = ev.actor.id === me.id || driving || me.role === "owner";
          return (
            <li key={ev.seq} className="qi-item">
              {/* The kit's queued row (Run Controls, kit experiment): its words on one line, the first marked Next; who queued it,
                  when and its files on hover, not a grey line under it. */}
              <Icon name="clock" size={13} className="qi-ico" />
              <div className="qi-body" title={`${queuedBy(ev.body.text, ev.actor.name)} · queued ${asked(ev.ts)}${files ? ` · ${files} file${files === 1 ? "" : "s"}` : ""}`}>
                <div className="qi-text">{queuedText(ev.body.text) || "(attachments)"}</div>
              </div>
              {i === 0 && many && <span className="qi-next">Next</span>}
              {mayChange && (
                <span className="qi-tools">
                  {ev.body.text && (
                    <button type="button" className="icon-btn tiny" title="Edit in the message box (↑ in an empty box)" aria-label="Edit this message in the message box" disabled={taking !== null} onClick={() => void back(ev, true)}>
                      <Icon name="pencil" size={14} />
                    </button>
                  )}
                  <button type="button" className="icon-btn tiny" title="Take back: the agent won't read it, and its words go back to the box" aria-label="Take this message back to the message box" disabled={taking !== null} onClick={() => void back(ev, false)}>
                    <Icon name="x" size={14} />
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ol>}
    </section>
  );
}

/** What a queued message waits for, in words: the queue's hint, and a coding session's queued message in the chat. */
function waitWords(ctx: Ctx, lane: string, why: string | null, answer: boolean): string {
  const { state, me } = ctx;
  const laneDriver = driverOf(state, lane);
  const driving = laneDriver?.id === me.id;
  const status = runOf(state, lane).status;
  const who = lane === MAIN_LANE ? "the agent" : agentNameFor(state, lane);
  const away = state.engines[lane]?.tool && !state.engines[lane]!.online ? state.engines[lane]! : null;
  // One still being brought in (no folder yet) has never connected, so it doesn't "re"connect.
  if (away) return `Waits until ${away.hostId === me.id ? "your" : `${away.hostName.split(/\s+/)[0]}'s`} ${ENGINE_NAMES[away.tool!]} ${away.cwd ? "reconnects" : "connects"}`;
  // The step is waiting on a person, not working: "when this step finishes" left out who finishes it.
  if (state.approvals?.[lane]) return `Delivered once ${driving ? "you answer" : `${laneDriver?.name.split(/\s+/)[0] ?? "the driver"} answers`} the request above`;
  if (why) return `Waits ${why}`;
  // What waits is the answer to its question: it said "Delivered once the agent's question is answered", the answer queued
  // behind itself (2026-10-29 verify).
  if (answer) return `Your answer goes to ${who} once it can read it`;
  // Waiting on a person's answer, not working: it goes once they answer (2026-10-27 audit).
  if (status === "waiting_for_human" || state.openQuestions?.[lane]) return `Delivered once ${who}'s question is answered`;
  // Nothing under way: there is no step to finish (2026-10-27 audit: "Delivered when this step finishes" under a teammate whose
  // last turn had stopped, with nothing running).
  if (status !== "running") return `Delivered when ${who} next starts${status === "error" ? ": its last turn stopped" : ""}`;
  if (laneDriver && !driving) return `${laneDriver.name.split(/\s+/)[0]} decides when`;
  return "Delivered when this step finishes";
}

/**
 * A coding session's message waiting its turn, the chat's newest (fold.tsx held): Queued and what it waits for, Send now (which cuts
 * the step short and delivers everything queued), Edit and Take back (queue-take-back.ts), on the message itself.
 */
export function QueuedFoot({ ctx, ev, lane, mine }: { ctx: Ctx; ev: Ev<"instruction">; lane: string; mine: boolean }) {
  const { state, me, send } = ctx;
  const [sending, setSending] = useState(false);
  const [taking, setTaking] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  const driving = driverOf(state, lane)?.id === me.id;
  const running = runOf(state, lane).status === "running";
  const away = state.engines[lane]?.tool && !state.engines[lane]!.online ? state.engines[lane]! : null;
  const mayChange = ev.actor.id === me.id || driving || me.role === "owner";
  const q = state.openQuestions?.[lane];
  const back = async (edit: boolean) => {
    if (taking) return;
    setTaking(true);
    await takeBack({ seq: ev.seq, lane, text: ev.body.text, attachments: ev.body.attachments, edit, from: el.current, send, fileUrl: (id) => fileUrl(ctx.sid, ctx.invite, id), notify: ctx.notify }).finally(() => setTaking(false));
  };
  // As the queue's Send now: said at once, and why when it couldn't; back after a while if the tool is slow to stop.
  const sendNow = async () => {
    if (sending) return;
    setSending(true);
    const r = await send({ type: "run.interrupt", ...(lane !== MAIN_LANE ? { lane } : {}) });
    if (!r.ok) {
      setSending(false);
      if (!/isn't running|Nothing is queued/i.test(r.error ?? "")) ctx.notify(r.error ?? "Couldn't send it now. It's still queued and goes when this step finishes.");
      return;
    }
    window.setTimeout(() => setSending(false), 20_000);
  };
  return (
    <div ref={el} className={cn("delivery queued qd", mine && "justify-end")}>
      <ClockIcon className="size-3 qd-ico" aria-hidden />
      <span className="qd-words">Queued · {waitWords(ctx, lane, null, !!q && ev.seq > q.seq)}</span>
      {driving && running && !away && !waitsOnPerson(state, lane) && (
        <button type="button" className="qd-send" disabled={sending} aria-busy={sending} title="Give it to the agent now, without waiting for this step to finish" onClick={() => void sendNow()}>
          {sending ? "Sending…" : "Send now"}
        </button>
      )}
      {away && away.hostId === me.id && away.cwd && (
        <button type="button" className="qd-send" onClick={() => window.dispatchEvent(new CustomEvent("friday:reconnect-lane", { detail: { lane, sid: ctx.sid } }))}>
          Reconnect
        </button>
      )}
      {mayChange && (
        <span className="qd-tools">
          {ev.body.text && (
            <button type="button" className="icon-btn tiny" title="Edit in the message box (↑ in an empty box)" aria-label="Edit this message in the message box" disabled={taking} onClick={() => void back(true)}>
              <Icon name="pencil" size={13} />
            </button>
          )}
          <button type="button" className="icon-btn tiny" title="Take back: the agent won't read it, and its words go back to the box" aria-label="Take this message back to the message box" disabled={taking} onClick={() => void back(false)}>
            <Icon name="x" size={13} />
          </button>
        </span>
      )}
    </div>
  );
}

/** How many redirects show before the rest fold away behind "Show N more". */
export const REDIRECTS_SHOWN = 3;

/**
 * What teammates have suggested, waiting for the person driving to decide.
 *
 * One redirect is a line. Several are a queue somebody has to get through, so each is a row with who said it, how long ago and
 * which agent it is for, and each has its own two answers: send it, or put it aside. The first few show; the rest fold away. With
 * more than one there is also a way to send all of them or clear them all, because "yes, all of that" and "none of it" are the two
 * commonest answers to a handful of suggestions and neither should take five clicks.
 */
export function Redirects({ ctx }: { ctx: Ctx }) {
  const { state, me, send } = ctx;
  const [all, setAll] = useState(false);
  // Folded away to just the heading, and remembered: a queue you are not ready to deal with should be able to get out of the way.
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem("mpa.redirectsFolded") === "1";
    } catch {
      return false;
    }
  });
  const fold = (v: boolean) => {
    setFolded(v);
    try {
      localStorage.setItem("mpa.redirectsFolded", v ? "1" : "0");
    } catch {
      // A preference; losing it costs a click.
    }
  };
  const [wide, setWide] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  // Only the ones for an agent you are driving: a redirect is sent by that agent's driver, and goes to that agent.
  const open = state.suggestions.filter((s) => !s.promoted && !s.dismissed && driverOf(state, s.lane ?? MAIN_LANE)?.id === me.id);
  if (!open.length) return null;
  const shown = all ? open : open.slice(0, REDIRECTS_SHOWN);
  const when = (seq: number) => {
    const ts = ctx.events.find((e) => e.seq === seq)?.ts;
    if (!ts) return "";
    const r = relTime(ts);
    return r === "now" ? "just now" : `${r} ago`;
  };
  const many = open.length > 1;
  const run = async (cmd: Record<string, unknown>) => {
    const r = await send({ ...cmd, quiet: true });
    if (!r.ok) ctx.notify(r.error ?? "That didn't go through.");
    return r.ok;
  };
  /** In the order they were written, one at a time: each is its own instruction, and the agent reads them together at its next step. */
  const everyone = async (kind: "promote" | "suggestion.dismiss") => {
    setBusy(true);
    try {
      for (const sug of open) if (!(await run({ type: kind, seq: sug.seq }))) break;
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={`redirects ${folded ? "folded" : ""}`} aria-label="Redirects from the team">
      {/* The whole heading folds and unfolds, not only the chevron: a bar that says "2 redirects" should open when you press the bar. The buttons in it keep their own jobs. */}
      <header className="redirects-head" onClick={(e) => !(e.target as HTMLElement).closest("button") && fold(!folded)}>
        <span className="redirects-title">
          <Icon name="chat" size={13} />
          {many ? `${open.length} redirects from the team` : "A redirect from the team"}
        </span>
        {!folded && <span className="redirects-hint">{many ? "Send what is right, put the rest aside" : "Send it to the agent, or put it aside"}</span>}
        <span className="redirects-all">
          {many && !folded && (
            <>
              <button type="button" className="rsp-text-btn" disabled={busy} onClick={() => void everyone("suggestion.dismiss")}>
                Dismiss all
              </button>
              <button type="button" className="btn small primary redirect-send" disabled={busy} onClick={() => void everyone("promote")}>
                Send all
              </button>
            </>
          )}
          {/* Over the ✕ column below, so the buttons in the heading and the buttons under it stand in the same two columns. */}
          <button type="button" className="icon-btn tiny redirect-fold-btn" aria-expanded={!folded} title={folded ? "Show the redirects" : "Fold them away"} aria-label={folded ? "Show the redirects" : "Fold the redirects away"} onClick={() => fold(!folded)}>
            <Icon name={folded ? "chevronDown" : "chevronUp"} size={14} />
          </button>
        </span>
      </header>
      {folded ? null : (
        <>
      <ul className={`redirects-list ${all ? "scrolls" : ""}`}>
        {shown.map((sug) => {
          const long = sug.text.length > 130 || sug.text.includes("\n");
          const expanded = wide.has(sug.seq);
          const lane = sug.lane ?? MAIN_LANE;
          return (
            <li key={sug.seq} className="redirect">
              <Avatar name={sug.from.name} id={sug.from.id} size={24} />
              <div className="redirect-main">
                <div className="redirect-meta">
                  <b>{sug.from.name.split(/\s+/)[0]}</b>
                  {when(sug.seq) && (
                    <>
                      <span className="redirect-dot" aria-hidden="true">·</span>
                      <span className="redirect-when">{when(sug.seq)}</span>
                    </>
                  )}
                  {lane !== MAIN_LANE && (
                    <>
                      <span className="redirect-dot" aria-hidden="true">·</span>
                      <span className="redirect-to">for {agentNameFor(state, lane)}</span>
                    </>
                  )}
                </div>
                <p className={`redirect-text ${expanded ? "open" : ""}`}>{sug.text}</p>
                {long && (
                  <button type="button" className="redirect-more" onClick={() => setWide((w) => new Set(expanded ? [...w].filter((x) => x !== sug.seq) : [...w, sug.seq]))}>
                    {expanded ? "Show less" : "Read all of it"}
                  </button>
                )}
              </div>
              <div className="redirect-actions">
                <button type="button" className="btn small primary redirect-send" disabled={busy} title="Send this to the agent" onClick={() => void run({ type: "promote", seq: sug.seq })}>
                  Send
                </button>
                <button type="button" className="icon-btn tiny" disabled={busy} title="Put it aside" aria-label={`Put aside ${sug.from.name.split(/\s+/)[0]}'s redirect`} onClick={() => void run({ type: "suggestion.dismiss", seq: sug.seq })}>
                  <Icon name="x" size={14} />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {open.length > REDIRECTS_SHOWN && (
        <button type="button" className="redirects-fold" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show ${open.length - REDIRECTS_SHOWN} more`} <Icon name={all ? "chevronUp" : "chevronDown"} size={12} />
        </button>
      )}
        </>
      )}
    </section>
  );
}

// ── composer ──────────────────────────────────────────────────────────

/**
 * Same input, different verb by role: the driver messages the agent;
 * people allowed to suggest post a redirect that waits for the driver;
 * everyone else just watches.
 */
/** An agent's question in the chat, under the reply that asked: its words and its choices as replies (decision-card.tsx). */
export function ChatQuestion({ ctx, q }: { ctx: Ctx; q: OpenQuestion }) {
  const parsed = useMemo(() => (q.options?.length ? { prompt: q.question, options: q.options } : ((p) => ({ prompt: p.prompt, options: p.options.map((o) => o.label) }))(parseChoices(q.question))), [q.question, q.options]);
  return (
    <DecisionCard
      id={q.seq}
      question={parsed.prompt}
      {...(q.detail ? { detail: q.detail } : {})}
      options={parsed.options}
      {...(q.recommended ? { recommended: q.recommended } : {})}
      // To the agent that asked, as the docked card sends it.
      onAnswer={(text) => ctx.send({ type: "instruct", text, lane: q.lane }).then((r) => r.ok)}
    />
  );
}

/**
 * An agent's question docked over the box, stepping aside while the same card in the chat (RunBlock, .rsp-ask-inline) is in view, so
 * the two never stand one over the other; scrolled away from it, or with no reply of its own on screen (a room), it is back. Answered
 * from the chat's card, it stays aside.
 */
export function FeedQuestion({ ctx, q }: { ctx: Ctx; q: OpenQuestion }) {
  const [under, setUnder] = useState(false);
  useEffect(() => {
    // Under its reply already (RunBlock's card for it): said there once. Looked for again as the feed comes and goes.
    const look = () => setUnder(!!document.querySelector(`.rsp-ask-inline[data-ask="${q.seq}"]`));
    look();
    const t = setInterval(look, 1000);
    return () => clearInterval(t);
  }, [q.seq]);
  if (under) return null;
  const mate = mateOn(q.lane);
  const look = agentLook(ctx.state, q.lane, 14);
  return (
    <div className="feed-ask" data-needs={q.lane}>
      <div className="feed-ask-who">
        {mate ? <Face seed={mate.look ?? mate.name} size={20} /> : <span className="feed-ask-mark">{look.mark}</span>}
        <b>{mate?.name ?? agentNameFor(ctx.state, q.lane)}</b>
        <span>is asking you</span>
      </div>
      <ChatQuestion ctx={ctx} q={q} />
    </div>
  );
}

/**
 * A coding tool's questions, from the end of its answer, as the card Friday's own questions get.
 *
 * Claude Code and Codex ask in prose ("[1] … a. … b. …") and wait for "1=b". The choices are read off the answer
 * (ask-parse.ts) and the answer goes back as that lane's next instruction, in the agent's own shorthand with the words
 * beside it, so the agent and the room read it the same.
 */
export function AskCard({ ctx, lane, seq, asks, live }: { ctx: Ctx; lane: string; seq: number; asks: Ask[]; /** Asked mid-turn while the tool waits (live-question.ts): the answer goes to it there, as the permission card's does. */ live?: { id: string; viaInstruct: boolean } }) {
  const [busy, setBusy] = useState(false);
  // Mid-turn, the words go as the answer to its question: a driver's as their message with the answer's id, anyone else's as an
  // answer that doesn't take the wheel (approval.answer), as PermissionCard answers.
  const send: Ctx["send"] = !live
    ? ctx.send
    : (cmd) =>
        cmd.type === "instruct" && typeof cmd.text === "string"
          ? ctx.send(live.viaInstruct ? { ...cmd, approval: { id: live.id, approve: true } } : { type: "approval.answer", lane, id: live.id, approve: true, answer: cmd.text })
          : ctx.send(cmd);
  const ref = useRef<HTMLDivElement>(null);
  // Arrived from its toast: brought into view, its first choice ready for the keyboard.
  useEffect(() => {
    try {
      if (sessionStorage.getItem(ASK_FOCUS) !== `${ctx.sid}:${seq}`) return;
      sessionStorage.removeItem(ASK_FOCUS);
    } catch {
      return;
    }
    ref.current?.scrollIntoView({ block: "center" });
    ref.current?.querySelector<HTMLElement>('[role="radio"]')?.focus({ preventScroll: true });
  }, [ctx.sid, seq]);
  // As a form (ade/AdeCards.tsx QuestionForm; ADE frame 8): option cards with the agent's pick, a segmented choice, its own words, a
  // file when it asks for one, Decide for me; answers go as askReply says them, the same as before. The old card while it loads.
  const said = ctx.events.find((e) => e.seq === seq);
  const old = (
      <ApprovalCard
        className={cn("agent-question", busy && "is-busy")}
        variant="questions"
        // Answer what matters and send: a coding tool's questions are often "1=a is enough to go on", and the rest can wait.
        partial
        mark={agentLook(ctx.state, lane, 18).mark}
        title={`${agentNameFor(ctx.state, lane)} is asking`}
        questions={asks.map((a, i) => ({
          id: String(i),
          prompt: a.question,
          options: a.options.map((o) => o.label),
          details: a.options.map((o) => o.detail),
          keys: a.options.map((o) => o.key),
        }))}
        approveLabel={busy ? "Sending…" : asks.length > 1 ? "Send answers" : "Send answer"}
        onApprove={(payload) => {
          if (busy) return;
          const text = askReply(
            asks,
            asks.map((a, i) => {
              const said = payload?.answers?.[String(i)];
              const o = a.options.find((x) => x.label === said);
              return o ? { key: o.key, label: o.label } : said ? { text: said } : undefined;
            }),
          );
          if (!text) return;
          setBusy(true);
          // To this agent's lane, as the composer sends; free again if it didn't go, or the card could never be answered.
          void send({ type: "instruct", text, lane }).then((r) => !r.ok && setBusy(false));
        }}
      />
  );
  return (
    <div ref={ref} data-needs={lane}>
      <Suspense fallback={old}>
        <QuestionForm sid={ctx.sid} invite={ctx.invite} lane={lane} state={ctx.state} asks={asks} text={said?.body.type === "agent.message" ? said.body.text : ""} send={send} viewer={ctx.me.role === "viewer"} />
      </Suspense>
    </div>
  );
}
