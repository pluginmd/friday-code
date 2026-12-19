// Threads an agent runs for the person, and their work brought together as one commit (Arun, 2026-12-12: "give as much like
// visual and confirmation stuff to the user so they are not lost"; the approved mock, thread-mock 9958d3a1a). Server side:
// thread-split.ts (what is pure), thread-combine.ts (the merging), app.ts (start_session, manage_threads, split.act).
//   SplitCard: a split.proposed event: the threads put to you (Start / Edit / Do it here), then the same card live as they work,
//     with the lines for each thread opened, folded once they're all done. Their work is brought in by the parent thread's agent
//     (group-run.ts, manage_threads bring_together), with no card or button of its own (Arun, 2026-12-16).
//   ManagedLine: a thread.managed event: a thread renamed or handed a note, with Open and, for a rename, Undo.
import { useEngineModelLists } from "./EngineModelPill.js";
import { leadOf } from "../orchestration.js";
import { lazy, Suspense, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
const SplitLiveCard = lazy(() => import("./group-strip.js").then((m) => ({ default: m.SplitLive })));
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  Checkbox,
  IconButton,
  TextField,
} from "@/components/affect";
import { ENGINE_MODEL_INFO, ENGINE_NAMES, MAIN_LANE, type EngineInfo, type EngineTool, type SessionEvent } from "../types.js";
import { modelNamed, toolNamed, toolOfModel } from "../thread-run.js";
import { placeCard, useDismiss } from "./ui.js";
import { EngineMark } from "./BrandMarks.js";
import { useMachine } from "./local.js";
import type { Identity } from "./storage.js";
import type { SplitThread } from "../thread-split.js";
import { Icon } from "./icons.js";
import { ThreadsCtx, type ThreadsData } from "./threads-data.js";
import type { Ctx } from "./activity/fold.js";
import "./thread-split.css";

const openSession = (sid: string, invite?: string) =>
  dispatchEvent(
    new CustomEvent("friday:open-session", {
      detail: { sid, ...(invite ? { invite } : {}) },
    }),
  );
const clock = (ts: number) =>
  new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

type Act = { action: string; [k: string]: unknown };
function useAct(ctx: Ctx) {
  const [busy, setBusy] = useState("");
  // Said on the card itself, where it was pressed: a session's notes go only to a screen reader.
  const [err, setErr] = useState("");
  const act = (cmd: Act) => {
    setBusy(cmd.action);
    setErr("");
    void ctx.send({ type: "split.act", ...cmd }).then((r) => {
      setBusy("");
      if (!r.ok) setErr(r.error ?? "That didn't go through.");
    });
  };
  const said = err ? (
    <p className="tsp-err" role="alert">
      {err}
    </p>
  ) : null;
  return { busy, act, said };
}

function Line({
  icon,
  children,
  time,
  actions,
}: {
  icon: string;
  children: ReactNode;
  time?: number;
  actions?: ReactNode;
}) {
  return (
    <div className="tsp-line">
      <Icon name={icon as never} size={14} />
      <span className="tsp-line-w">{children}</span>
      {time ? <span className="tsp-time">{clock(time)}</span> : null}
      {actions}
    </div>
  );
}

// ── The split ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

export function SplitCard({ ev, ctx }: { ev: SessionEvent; ctx: Ctx }) {
  const d = useContext(ThreadsCtx);
  const b = ev.body.type === "split.proposed" ? ev.body : null;
  const answer = useMemo(
    () =>
      b
        ? ctx.events.find(
            (e) => e.body.type === "split.answered" && e.body.id === b.id,
          )
        : undefined,
    [ctx.events, b?.id],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  if (!b) return null;
  const said = answer?.body.type === "split.answered" ? answer.body : null;
  if (!said) return <Proposed id={b.id} threads={b.threads} ctx={ctx} lane={b.fromLane} />;
  if (said.answer === "dismissed") return null;
  if (said.answer === "here")
    return (
      <Line icon="check">
        You had {b.fromName} do it here instead of in{" "}
        {b.threads.length === 1 ? "a thread" : `${b.threads.length} threads`}
      </Line>
    );
  const started = ctx.events.flatMap((e) =>
    e.body.type === "thread.started" && e.body.split === b.id
      ? [{ ...e.body, ts: e.ts }]
      : [],
  );
  // Started by Friday while the person was Away (the project's "Start splits on their own while Away"): said once, so coming back
  // they know nobody pressed Start. The walk found the card simply gone (e2e/local-orchestration-away.spec.ts).
  // One live card for the split's threads (group-strip.tsx SplitLive), in place of a card per start and per update: one Friday started
  // while the person was away too, which drew the old Started and Update card per thread under its line.
  void started;
  void Live;
  const live = (
    <Suspense fallback={null}>
      <SplitLiveCard id={b.id} titles={(said.threads ?? b.threads).map((t) => t.title)} ctx={ctx} />
    </Suspense>
  );
  if (said.auto)
    return (
      <>
        <Line icon="moon" time={answer!.ts}>
          Friday started {b.threads.length === 1 ? "the thread" : `${b.threads.length} threads`} while you were away
        </Line>
        {live}
      </>
    );
  return live;
}

function Proposed({
  id,
  threads,
  ctx,
  lane,
}: {
  id: string;
  threads: SplitThread[];
  ctx: Ctx;
  /** The agent that asked: each thread runs on its tool, model and account unless one was named. */
  lane: string;
}) {
  const { busy, act, said } = useAct(ctx);
  const [edit, setEdit] = useState<SplitThread[] | null>(null);
  // What each runs on, as picked on the card (RunChip): over the agent's, sent with Start.
  const [runs, setRuns] = useState<Record<number, Run>>({});
  const rows = (edit ?? threads).map((t, i) => (runs[i] ? { ...withoutRun(t), ...runs[i] } : t));
  // "Same as this thread" is the tool driving it now: the one that proposed the split, unless the person switched tools since.
  const parent = ctx.state.engines[leadOf(ctx.state, lane)] ?? ctx.state.engines[MAIN_LANE];
  // In this thread's own worktree rather than a copy each (Arun's go, 2026-12-14): Friday keeps them apart file by file.
  const [shared, setShared] = useState(false);
  const n = rows.filter((t) => t.title.trim()).length;
  const set = (i: number, k: "title" | "does", v: string) =>
    setEdit(rows.map((t, j) => (j === i ? { ...t, [k]: v } : t)));
  return (
    <Card
      as="section"
      className="tsp-card"
      aria-label={
        threads.length === 1
          ? "Open a thread"
          : `Split into ${threads.length} threads`
      }
    >
      <CardHeader
        icon={<Icon name="gitBranch" size={16} />}
        action={
          <IconButton
            size="sm"
            icon={<Icon name="x" size={14} />}
            label="Dismiss"
            title=""
            disabled={!!busy}
            onClick={() => act({ action: "dismiss", id })}
          />
        }
        titleAs="h4"
        title={
          threads.length === 1
            ? "Open a thread"
            : `Split into ${threads.length} threads`
        }
      />
      <CardContent>
        <ol className="tsp-rows">
          {rows.map((t, i) => (
            <li key={i} className={edit ? "is-edit" : undefined}>
              <span className="tsp-n">{i + 1}</span>
              {edit ? (
                <>
                  <TextField
                    className="tsp-in-name"
                    aria-label={`Thread ${i + 1} name`}
                    value={t.title}
                    onChange={(e) => set(i, "title", e.target.value)}
                  />
                  <TextField
                    className="tsp-in-does"
                    aria-label={`Thread ${i + 1} does`}
                    value={t.does}
                    onChange={(e) => set(i, "does", e.target.value)}
                  />
                </>
              ) : (
                <>
                  <span className="tsp-name">{t.title}</span>
                  <span className="tsp-does">{t.does}</span>
                </>
              )}
              <RunChip t={t} parent={parent} identity={ctx.identity} onSet={(r) => setRuns({ ...runs, [i]: r })} />
              {/* What it waits on and the files it owns (the group's task list), one quiet line under its name. */}
              {!edit && (t.after?.length || t.owns?.length) ? (
                <span className="tsp-plan-meta">
                  {t.after?.length ? <span>After {t.after.join(", ")}</span> : null}
                  {t.owns?.length ? (
                    <span>
                      {t.owns.slice(0, 4).map((f, k) => (
                        <code key={k}>{k ? `, ${f}` : f}</code>
                      ))}
                      {t.owns.length > 4 ? ` +${t.owns.length - 4}` : ""}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
        <label className="tsp-shared">
          <Checkbox checked={shared} onChange={(e) => setShared(e.target.checked)} label="Same worktree as this thread" />
        </label>
        {said}
      </CardContent>
      <CardFooter className="tsp-acts">
        <Button
          variant="ghost"
          size="sm"
          disabled={!!busy}
          onClick={() => act({ action: "here", id })}
        >
          Do it here instead
        </Button>
        {edit ? (
          <Button variant="secondary" size="sm" onClick={() => setEdit(null)}>
            Cancel
          </Button>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setEdit(threads)}
          >
            Edit
          </Button>
        )}
        <Button
          size="sm"
          disabled={!!busy || !n}
          onClick={() =>
            act({
              action: "start",
              id,
              ...(edit || Object.keys(runs).length ? { threads: rows.filter((t) => t.title.trim()) } : {}),
              ...(shared ? { shared: true } : {}),
            })
          }
        >
          {busy === "start"
            ? "Starting…"
            : `Start ${n === 1 ? "the thread" : `${n} threads`}`}
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * Where a split's threads were started: a line each, Open beside it. Their live state, the budget and Bring together are the group
 * strip's, over the box (group-strip.tsx, spec 31 phase 3), so the chat doesn't say them twice.
 */
function Live({
  threads,
  d,
}: {
  threads: { sid: string; title: string; invite: string; ts: number }[];
  d: ThreadsData | null;
}) {
  const titleOf = (sid: string, fallback: string) => d?.recents.find((r) => r.sid === sid)?.alias || d?.recents.find((r) => r.sid === sid)?.title || fallback;
  if (!threads.length) return null;
  return (
    <div className="tsp-lines">
      {threads.map((t) => (
        <Line
          key={t.sid}
          icon="gitBranch"
          time={t.ts}
          actions={
            <Button variant="ghost" size="sm" onClick={() => openSession(t.sid, t.invite)}>
              Open
            </Button>
          }
        >
          Opened linked thread <b>{titleOf(t.sid, t.title)}</b>
        </Line>
      ))}
    </div>
  );
}

// ── A thread managed by an agent ───────────────────────────────────────────────────────────────────────────────────────────

export function ManagedLine({ ev, ctx }: { ev: SessionEvent; ctx: Ctx }) {
  const d = useContext(ThreadsCtx);
  const { busy, act, said } = useAct(ctx);
  const b = ev.body.type === "thread.managed" ? ev.body : null;
  if (!b) return null;
  const invite = d?.recents.find((r) => r.sid === b.sid)?.invite;
  const open = (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => openSession(b.sid, invite)}
    >
      Open
    </Button>
  );
  // The newest rename of this thread is the one Undo takes back.
  const latest = !ctx.events.some(
    (e) =>
      e.seq > ev.seq &&
      e.body.type === "thread.managed" &&
      e.body.sid === b.sid &&
      e.body.action === "renamed",
  );
  if (b.action === "renamed")
    return (
      <>
        <Line
          icon="pencil"
          time={ev.ts}
          actions={
            <>
              {latest && b.was && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!!busy}
                  onClick={() => act({ action: "unrename", sid: b.sid })}
                >
                  Undo
                </Button>
              )}
              {open}
            </>
          }
        >
          {b.fromName} renamed <b>{b.was}</b> to <b>{b.title}</b>
        </Line>
        {said}
      </>
    );
  // Closed: the thread is gone, so there is nothing to open; its branch stays in the repository. Closes made together are one card,
  // a row each (Arun, 2026-12-15, mock A), drawn where the first of them is.
  if (b.action === "closed") {
    const run = closedRun(ctx.events, ev.seq);
    if (!run.length) return null;
    return <ClosedCard rows={run} ts={ev.ts} fromName={b.fromName} />;
  }
  if (b.action === "stopped")
    return (
      <Line icon="pause" time={ev.ts} actions={open}>
        {b.fromName} stopped <b>{b.title}</b>
      </Line>
    );
  return (
    <Line icon="send" time={ev.ts} actions={open}>
      {b.fromName} handed <b>{b.title}</b> a note
    </Line>
  );
}

/** A linked thread closed, as its row says it: its name, where its work went, and the branch it left. */
export interface ClosedRow {
  sid: string;
  title: string;
  /** brought: merged in by a Bring together (its commit); none: it changed nothing; in: its work was in the branch already. */
  how: "brought" | "none" | "in";
  sha?: string;
  branch?: string;
}

/** Closes this far apart, or with the person's own words between, are told apart. */
const CLOSE_RUN_MS = 3 * 60_000;

/**
 * The closes made together with the one at `seq`, when it is the first of them (else none: the first one draws them all): each with
 * how its work came in, from the log itself (the Bring together that took it in, or its last update's files).
 */
export function closedRun(events: readonly SessionEvent[], seq: number): ClosedRow[] {
  const isClose = (e: SessionEvent) => e.body.type === "thread.managed" && e.body.action === "closed";
  const at = events.findIndex((e) => e.seq === seq);
  if (at < 0 || !isClose(events[at]!)) return [];
  // Not the first: an earlier close belongs with this one.
  for (let i = at - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.actor.kind === "human" || events[at]!.ts - e.ts > CLOSE_RUN_MS) break;
    if (isClose(e)) return [];
  }
  const run: SessionEvent[] = [events[at]!];
  for (let i = at + 1; i < events.length; i++) {
    const e = events[i]!;
    if (e.actor.kind === "human" || e.ts - run.at(-1)!.ts > CLOSE_RUN_MS) break;
    if (isClose(e)) run.push(e);
  }
  return run.flatMap((e): ClosedRow[] => {
    if (e.body.type !== "thread.managed") return [];
    const sid = e.body.sid;
    const landed = events.findLast((x) => x.seq < e.seq && x.body.type === "split.combine" && x.body.view.state === "done" && x.body.view.steps.some((s) => s.thread?.sid === sid));
    const upd = events.findLast((x) => x.seq < e.seq && x.body.type === "group.update" && x.body.sid === sid);
    const branch = e.body.note?.match(/its branch (\S+) stays/)?.[1];
    const sha = landed?.body.type === "split.combine" ? landed.body.view.sha : undefined;
    const how: ClosedRow["how"] = landed ? "brought" : upd?.body.type === "group.update" && upd.body.files === 0 ? "none" : "in";
    return [{ sid, title: e.body.title, how, ...(sha ? { sha: sha.slice(0, 7) } : {}), ...(branch ? { branch } : {}) }];
  });
}

const CLOSED_BADGE: Record<ClosedRow["how"], { text: string; tone: "success" | "neutral" }> = {
  brought: { text: "Brought in", tone: "success" },
  in: { text: "In your branch", tone: "success" },
  none: { text: "No changes", tone: "neutral" },
};

/** One card for linked threads closed together: a row each, its commit or branch, and where its work went. */
function ClosedCard({ rows, ts, fromName }: { rows: ClosedRow[]; ts: number; fromName: string }) {
  const one = rows.length === 1 ? rows[0]! : null;
  const anyIn = rows.some((r) => r.how !== "none");
  // One thread's badge already says where its work went.
  // Brought in by one commit: its sha once, in the head, not the same seven letters on every row.
  const shas = [...new Set(rows.map((r) => r.sha).filter(Boolean))];
  const shared = !one && shas.length === 1 && rows.every((r) => r.sha) ? shas[0]! : null;
  const line = one ? "" : rows.every((r) => r.how === "none") ? "nothing to bring in" : shared ? shared : anyIn ? "their work is in this thread" : "";
  return (
    <Card as="section" className="tsp-card tsp-closed" data-none={rows.every((r) => r.how === "none") ? "" : undefined} aria-label={one ? `Closed ${one.title}` : `Closed ${rows.length} linked threads`}>
      <CardHeader
        icon={<Icon name={rows.every((r) => r.how === "none") ? "x" : "check"} size={13} />}
        titleAs="h4"
        title={
          <span className="tsp-head">
            <span className="tsp-closed-title">{one ? `Closed ${one.title}` : `Closed ${rows.length} linked threads`}</span>
            {line && (
              <span className="tsp-of" title={shared ? `Brought in as commit ${shared}` : undefined}>
                {shared ? <span className="tsp-mono">{shared}</span> : line}
              </span>
            )}
          </span>
        }
        action={
          <span className="tsp-closed-end">
            {one && (one.sha || one.branch) && <span className="tsp-muted tsp-mono" title={one.branch ? `Its branch ${one.branch} stays in the repository` : undefined}>{one.sha ?? one.branch}</span>}
            {one && <Badge tone={CLOSED_BADGE[one.how].tone}>{CLOSED_BADGE[one.how].text}</Badge>}
            <span className="tsp-time" title={`Closed by ${fromName}`}>{clock(ts)}</span>
          </span>
        }
      />
      {/* One thread: the head says it all, on one line; several: a row each. */}
      {!one && (
      <CardContent>
        <ul className="tsp-rows tsp-closed-rows">
          {rows.map((r) => {
            const badge = CLOSED_BADGE[r.how];
            return (
              <li key={r.sid} aria-label={`${r.title}: ${badge.text}`}>
                <span className="tsp-closed-x" aria-hidden="true">
                  <Icon name="x" size={9} />
                </span>
                <span className="tsp-name tsp-closed-name">{r.title}</span>
                <span className="tsp-does" />
                {!shared && (r.sha || r.branch) && (
                  <span className="tsp-muted tsp-mono" title={r.branch ? `Its branch ${r.branch} stays in the repository` : undefined}>
                    {r.sha ?? r.branch}
                  </span>
                )}
                <Badge tone={badge.tone}>{badge.text}</Badge>
              </li>
            );
          })}
        </ul>
      </CardContent>
      )}
    </Card>
  );
}

// ── What a thread runs on ──────────────────────────────────────────────────────────────────────────────────────────────────

type Run = Pick<SplitThread, "tool" | "model" | "account">;
const withoutRun = ({ tool: _t, model: _m, account: _a, ...rest }: SplitThread): SplitThread => rest;

/**
 * A thread's tool, model and account on the plan card (Arun, 2026-12-14: "open up threads with certain models and accounts based on
 * the prompt"): what the agent set from the person's words, or the agent's own, quiet; pressed, the tools on this computer with their
 * models, and the tool's accounts when it has more than one. "Same as this thread" puts it back. Checked again when it starts.
 *
 * Two panes since Arun's pick (2026-12-16, mock A of "can we also design this better??? easier to use and navigate"): it was one
 * long menu with a flyout per tool and the accounts scrolled out of sight. Now the tools sit on the left (pressing one only shows
 * its models), the shown tool's models on the right (pressing one sets it), and the account under both, all in view at once.
 */
function RunChip({ t, parent, identity, onSet }: { t: SplitThread; parent: EngineInfo | undefined; identity: Identity; onSet: (r: Run) => void }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const { state: machine } = useMachine(identity);
  const own = parent?.tool;
  const tool = toolNamed(t.tool) ?? (t.tool ? null : toolOfModel(t.model)) ?? own ?? "claude";
  const set = !!(t.tool || t.model || t.account);
  const modelId = t.model ? (modelNamed(tool, t.model)?.id ?? t.model) : tool === own ? parent?.model : undefined;
  // Each tool's models as the message box loads them: Antigravity, Cursor and the ACP tools have no short list here, so read from it
  // alone they offered no model at all (as the linked-thread dialog did, 2b173f411).
  const modelsOf = useEngineModelLists(machine.tools.filter((x) => x.path && !x.unavailable).map((x) => x.tool), identity);
  const modelLabel = modelId ? (modelsOf(tool).find((m) => m.id === modelId)?.label ?? ENGINE_MODEL_INFO[tool].find((m) => m.id === modelId)?.label ?? modelId) : "";
  const text = [modelLabel || ENGINE_NAMES[tool], t.account ?? ""].filter(Boolean).join(" · ");
  const here = machine.tools.filter((x) => x.path && !x.unavailable);
  const label = `What it runs on: ${ENGINE_NAMES[tool]}${text ? `, ${text}` : ""}`;
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`menu-pill tsp-run${set ? " is-set" : ""}${open ? " on" : ""}`}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <span className="menu-pill-mark">
          <EngineMark tool={tool} size={12} />
        </span>
        <span>{text}</span>
        <Icon name="chevronDown" size={13} className="menu-pill-caret" />
      </button>
      {open && <RunPanel trigger={btn.current} here={here} tool={tool} own={own} parent={parent} t={t} set={set} modelId={modelId} modelLabel={modelLabel} modelsOf={modelsOf} onSet={onSet} onClose={() => setOpen(false)} />}
    </>
  );
}

function RunPanel({ trigger, here, tool, own, parent, t, set, modelId, modelLabel, modelsOf, onSet, onClose }: {
  trigger: HTMLButtonElement | null;
  here: ReturnType<typeof useMachine>["state"]["tools"];
  tool: EngineTool;
  own: EngineTool | undefined;
  parent: EngineInfo | undefined;
  t: SplitThread;
  set: boolean;
  modelId: string | undefined;
  modelLabel: string;
  modelsOf: ReturnType<typeof useEngineModelLists>;
  onSet: (r: Run) => void;
  onClose: () => void;
}) {
  const pop = useRef<HTMLDivElement>(null);
  // The tool whose models show on the right: the one it runs on, until another is pressed on the left.
  const [view, setView] = useState(here.some((x) => x.tool === tool) ? tool : (here[0]?.tool ?? tool));
  useDismiss(pop, onClose, trigger);
  const r = trigger?.getBoundingClientRect();
  if (!r) return null;
  const place = placeCard(r, 480, { want: 380, min: 220 });
  const models = modelsOf(view).filter((m) => !m.gate && m.group !== "More models");
  const accounts = here.find((x) => x.tool === view)?.accounts ?? [];
  const accountOn = (a: { id: string; label: string }) => (view === tool && t.account ? t.account === a.label : a.id === (view === own ? (parent?.account?.id ?? "default") : "default"));
  const pick = (r: Run) => {
    onSet(r);
    onClose();
  };
  const now = [ENGINE_NAMES[tool], modelLabel].filter(Boolean).join(" · ");
  return createPortal(
    <div ref={pop} className="tsp-rp" style={place} role="dialog" aria-label="What it runs on" onMouseDown={(e) => e.stopPropagation()}>
      <div className="tsp-rp-top">
        <span className="tsp-rp-now">
          Runs on <b>{now}</b>
          {set ? "" : ", same as this thread"}
        </span>
        {set && (
          <button type="button" className="tsp-rp-reset" onClick={() => pick({})}>
            Same as this thread
          </button>
        )}
      </div>
      <div className="tsp-rp-panes">
        <div className="tsp-rp-tools" role="tablist" aria-label="Tool">
          {here.map((x) => (
            <button key={x.tool} type="button" role="tab" aria-selected={x.tool === view} className={`tsp-rp-tool${x.tool === view ? " on" : ""}`} onClick={() => setView(x.tool)}>
              <EngineMark tool={x.tool} size={14} />
              <span className="tsp-rp-name">{x.name}</span>
              {x.tool === tool && <span className="tsp-rp-dot" aria-label="In use" />}
            </button>
          ))}
        </div>
        <div className="tsp-rp-models" role="tabpanel" aria-label={`${ENGINE_NAMES[view]} models`}>
          {models.length ? (
            models.map((m) => (
              <button key={m.id} type="button" className={`tsp-rp-model${view === tool && modelId === m.id ? " on" : ""}`} onClick={() => pick({ tool: view, model: m.id })}>
                <span className="tsp-rp-text">
                  <span className="tsp-rp-name">{m.label}</span>
                  {m.blurb && m.blurb !== m.id && <span className="tsp-rp-sub">{m.blurb}</span>}
                </span>
                {view === tool && modelId === m.id && <Icon name="check" size={13} className="tsp-rp-check" />}
              </button>
            ))
          ) : (
            <button type="button" className={`tsp-rp-model${view === tool && !modelId ? " on" : ""}`} onClick={() => pick({ tool: view })}>
              <span className="tsp-rp-text">
                <span className="tsp-rp-name">Its default model</span>
                <span className="tsp-rp-sub">{ENGINE_NAMES[view]} picks the model</span>
              </span>
              {view === tool && !modelId && <Icon name="check" size={13} className="tsp-rp-check" />}
            </button>
          )}
        </div>
      </div>
      {accounts.length > 1 && (
        <div className="tsp-rp-foot">
          <span className="tsp-rp-k">Account</span>
          <div className="tsp-rp-seg" role="radiogroup" aria-label="Account">
            {accounts.map((a) => (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={accountOn(a)}
                className={accountOn(a) ? "on" : ""}
                title={a.email ?? a.label}
                onClick={() => onSet(view === tool ? { ...(t.tool || t.model ? { tool, ...(t.model ? { model: t.model } : {}) } : {}), account: a.label } : { tool: view, account: a.label })}
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
