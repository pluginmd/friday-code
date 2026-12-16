// Threads an agent runs for the person, and their work brought together as one commit (Arun, 2026-12-12: "give as much like
// visual and confirmation stuff to the user so they are not lost"; the approved mock, thread-mock 9958d3a1a). Server side:
// thread-split.ts (what is pure), thread-combine.ts (the merging), app.ts (start_session, manage_threads, split.act).
//   SplitCard: a split.proposed event: the threads put to you (Start / Edit / Do it here), then the same card live as they work,
//     with the lines for each thread opened, folded once they're all done, and Bring together.
//   CombineCard: a split.combine event: which threads to tick, then the steps as they go, a conflict and how it was settled, the
//     commit message to commit with, and what landed.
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
  TextArea,
  TextField,
} from "@/components/affect";
import { ENGINE_MODEL_INFO, ENGINE_NAMES, MAIN_LANE, type EngineInfo, type EngineTool, type SessionEvent } from "../types.js";
import { modelNamed, toolNamed, toolOfModel } from "../thread-run.js";
import { placeCard, useDismiss } from "./ui.js";
import { EngineMark } from "./BrandMarks.js";
import { useMachine } from "./local.js";
import type { Identity } from "./storage.js";
import type {
  CombineStep,
  CombineView,
  SplitThread,
  StepMark,
} from "../thread-split.js";
import { Icon } from "./icons.js";
import { showPr } from "./pr-pick.js";
import { StatusMark, type Mark } from "./status-mark.js";
import { ThreadsCtx, type ThreadsData } from "./threads-data.js";
import { isTeamSid } from "./Teammates.js";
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

/** Where a thread stands, as its tab's ring has it (threads.tsx standing): the card and the tab never disagree. */
function standing(
  d: ThreadsData | null,
  sid: string,
): "needs" | "working" | "idle" {
  if (!d) return "idle";
  const a = d.attention;
  const needs = a.items.some((i) => i.sid === sid);
  const working = a.working.has(sid);
  return needs || (a.needSids.has(sid) && !working)
    ? "needs"
    : working
      ? "working"
      : "idle";
}
const STAND: Record<
  "needs" | "working" | "idle",
  { mark: Mark; words: string }
> = {
  needs: { mark: "needs", words: "Waits on you" },
  working: { mark: "working", words: "Working" },
  idle: { mark: "done", words: "Done" },
};

/** The person's threads in this project (threads.tsx's own list): what Bring together can tick. */
function projectThreads(d: ThreadsData | null, sid: string) {
  const here = d?.recents.find((r) => r.sid === sid);
  const name = here?.repos?.[0]?.name;
  if (!d || !name) return [];
  return d.recents.filter(
    (r) => r.sid !== sid && r.repos?.[0]?.name === name && !isTeamSid(r.sid),
  );
}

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
  if (said.auto)
    return (
      <Line icon="moon" time={answer!.ts}>
        Friday started {b.threads.length === 1 ? "the thread" : `${b.threads.length} threads`} while you were away
      </Line>
    );
  // One live card for the split's threads (group-strip.tsx SplitLive), in place of a card per start and per update.
  void started;
  void Live;
  return (
    <Suspense fallback={null}>
      <SplitLiveCard id={b.id} titles={(said.threads ?? b.threads).map((t) => t.title)} ctx={ctx} />
    </Suspense>
  );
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

/** Which threads go in: the split's own ticked, since you started them together; any other of the project's for you to tick. */
function Picker({
  ctx,
  split,
  preset,
  onDone,
}: {
  ctx: Ctx;
  split?: string;
  preset: string[];
  onDone?: () => void;
}) {
  const d = useContext(ThreadsCtx);
  const { busy, act, said } = useAct(ctx);
  const all = projectThreads(d, ctx.sid);
  const order = [...all].sort(
    (a, b) =>
      (preset.includes(a.sid) ? preset.indexOf(a.sid) : 99) -
        (preset.includes(b.sid) ? preset.indexOf(b.sid) : 99) ||
      a.openedAt - b.openedAt,
  );
  const [ticked, setTicked] = useState<string[]>(
    preset.filter((s) => all.some((r) => r.sid === s)),
  );
  const flip = (sid: string) =>
    setTicked((t) =>
      t.includes(sid) ? t.filter((x) => x !== sid) : [...t, sid],
    );
  const sids = order.map((r) => r.sid).filter((s) => ticked.includes(s));
  if (!all.length)
    return <p className="tsp-empty">This project has no other threads.</p>;
  return (
    <div
      className={onDone ? "tsp-pick" : "tsp-pick is-bare"}
      role="group"
      aria-label="Threads to bring together"
    >
      <ul className="tsp-pick-rows">
        {order.map((r) => {
          const st = standing(d, r.sid);
          return (
            <li key={r.sid}>
              <Checkbox
                checked={ticked.includes(r.sid)}
                onChange={() => flip(r.sid)}
                disabled={st === "working"}
                label={
                  <span className="tsp-name">
                    {r.alias || r.title || "Untitled"}
                  </span>
                }
              />
              <span className={`tsp-state${st === "needs" ? " is-needs" : ""}`}>
                {STAND[st].words}
              </span>
            </li>
          );
        })}
      </ul>
      {said}
      <div className="tsp-acts tsp-pick-acts">
        {onDone && (
          <Button variant="ghost" size="sm" onClick={onDone}>
            Cancel
          </Button>
        )}
        <Button
          size="sm"
          disabled={!sids.length || !!busy}
          onClick={() =>
            act({ action: "bring", sids, ...(split ? { id: split } : {}) })
          }
        >
          {busy
            ? "Starting…"
            : sids.length
              ? `Bring ${sids.length} together`
              : "Bring together"}
        </Button>
      </div>
    </div>
  );
}

// ── Bringing them together ─────────────────────────────────────────────────────────────────────────────────────────────────

const MARK: Record<StepMark, Mark> = {
  wait: "queued",
  run: "working",
  done: "done",
  fail: "failed",
  ask: "needs",
  skip: "skipped",
};

function StepRow({ s, view }: { s: CombineStep; view: CombineView }) {
  let words: ReactNode;
  let right: ReactNode = s.note ? (
    <span className={s.note.startsWith("Conflict") ? "tsp-warn" : "tsp-muted"}>
      {s.note}
    </span>
  ) : null;
  if (s.kind === "merge") {
    const t = s.thread!;
    words =
      s.mark === "skip" ? (
        // A thread that changed nothing: left out, not "Merged · 0 files" (thread-combine.ts).
        <>
          <b>{t.title}</b> changed nothing
        </>
      ) : s.mark === "done" ? (
        <>
          Merged <b>{t.title}</b>{" "}
          {t.branch ? <code className="tsp-branch">{t.branch}</code> : null}
        </>
      ) : (
        <>
          {s.mark === "run" ? "Merging" : "Merge"} <b>{t.title}</b>
        </>
      );
    if (!s.note && s.files !== undefined)
      right = (
        <span className="tsp-counts">
          <span>
            {s.files} file{s.files === 1 ? "" : "s"}
          </span>
          <span className="tsp-add">+{s.add}</span>
          <span className="tsp-del">−{s.del}</span>
        </span>
      );
  } else if (s.kind === "review")
    words = s.mark === "fail" ? "Review found issues" : s.mark === "run" ? "Reviewing" : "Reviewed";
  else if (s.kind === "checks")
    words =
      s.mark === "done"
        ? "Checks pass"
        : s.mark === "skip"
          ? "No checks to run"
          : s.mark === "fail"
          ? "Checks failed"
          : s.mark === "run"
            ? "Running checks"
            : "Run checks";
  else
    words =
      s.mark === "done" && view.sha ? (
        <>
          Committed <code className="tsp-sha">{view.sha.slice(0, 7)}</code> on{" "}
          <code className="tsp-branch">{view.branch}</code>
        </>
      ) : (
        "Commit"
      );
  if (s.kind === "commit" && s.mark === "done" && view.files)
    right = (
      <span className="tsp-muted">
        {view.files} file{view.files === 1 ? "" : "s"}
      </span>
    );
  return (
    <li>
      <StatusMark state={MARK[s.mark]} size="sm" />
      <span className="tsp-w">{words}</span>
      {right}
    </li>
  );
}

const TITLE: Record<CombineView["state"], string> = {
  picking: "Bring threads together",
  merging: "Bringing threads together",
  settling: "Bringing threads together",
  checking: "Bringing threads together",
  failed: "Checks failed",
  ready: "Ready to commit",
  committing: "Committing",
  done: "Landed as one commit",
  stopped: "Stopped",
  undone: "Commit undone",
  error: "Couldn't bring them together",
  empty: "Nothing to bring in",
};
const HEAD_MARK: Record<CombineView["state"], Mark> = {
  picking: "queued",
  merging: "working",
  settling: "working",
  checking: "working",
  failed: "failed",
  ready: "needs",
  committing: "working",
  done: "done",
  stopped: "skipped",
  undone: "skipped",
  error: "failed",
  empty: "skipped",
};

export function CombineCard({ ev, ctx }: { ev: SessionEvent; ctx: Ctx }) {
  const b = ev.body.type === "split.combine" ? ev.body : null;
  // Only the newest of each: a combine is said again each time it moves.
  const newest = useMemo(
    () =>
      b
        ? !ctx.events.some(
            (e) =>
              e.seq > ev.seq &&
              e.body.type === "split.combine" &&
              (e.body.view.id === b.view.id ||
                (b.view.state === "picking" &&
                  e.body.view.state !== "picking")),
          )
        : false,
    [ctx.events, ev.seq],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  // A merge that follows the newest end check is drawn inside that card (Arun, 2026-12-15: "one card that will change its status"),
  // so the end check and its merge never stand as two cards.
  const inEnd = useMemo(() => {
    if (!b || b.view.state === "picking") return false;
    const end = ctx.events.findLast((e) => e.body.type === "group.ended");
    return !!end && end.seq < ev.seq;
  }, [ctx.events, ev.seq]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!b || !newest || inEnd) return null;
  const v = b.view;
  if (v.state === "picking")
    return (
      <Card as="section" className="tsp-card" aria-label="Bring together">
        <CardHeader
          icon={<Icon name="gitMerge" size={16} />}
          titleAs="h4"
          title={
            <span className="tsp-head">
              Bring threads together<Badge size="md">One commit</Badge>
            </span>
          }
        />
        <CardContent>
          <Picker ctx={ctx} preset={[]} />
        </CardContent>
      </Card>
    );
  return <Together v={v} ctx={ctx} />;
}

/** Where bringing threads together stands, as one card: on its own, or as the end check's card once its Bring together is pressed (label, lead and extra come from there). */
export function Together({ v, ctx, label = "Bring together", lead, extra }: { v: CombineView; ctx: Ctx; label?: string; lead?: ReactNode; extra?: ReactNode }) {
  const { busy, act, said } = useAct(ctx);
  const [msg, setMsg] = useState<string | null>(null);
  const message = msg ?? v.message;
  const [title = "", ...rest] = message.split("\n");
  const lines = rest.map((l) => l.trim()).filter(Boolean);
  // Only the threads with work to merge: one that changed nothing is skipped, not brought together.
  const merged = v.steps.filter((s) => s.kind === "merge" && s.mark !== "skip").length;
  const going = ["merging", "settling", "checking", "committing"].includes(
    v.state,
  );
  return (
    <Card as="section" className="tsp-card" aria-label={label}>
      <CardHeader
        icon={<StatusMark state={HEAD_MARK[v.state]} />}
        titleAs="h4"
        title={
          <span className="tsp-head">
            {going && v.state !== "committing"
              ? `Bringing ${merged} thread${merged === 1 ? "" : "s"} together`
              : TITLE[v.state]}
            {v.state !== "empty" && <Badge size="md">One commit</Badge>}
          </span>
        }
      />
      <CardContent>
        <ul className="tsp-rows tsp-steps">
          {v.steps.map((s, i) => (
            <StepRow key={i} s={s} view={v} />
          ))}
        </ul>
        {v.conflicts.map((c) => (
          <div key={c.file} className="tsp-fix">
            <div className="tsp-fix-head">
              <code>
                {c.file}:{c.line}
              </code>
              <span>
                {c.settled
                  ? c.why
                  : c.places
                    ? "Both threads changed these lines: pick a side over the box, or the agent settles it."
                    : "Both threads changed these lines. The agent is settling it."}
              </span>
            </div>
            {c.lines.length > 0 && (
              <pre className="tsp-diff">
                {c.lines.map((l, i) => (
                  <span key={i} className={l.sign === "+" ? "d-add" : "d-del"}>
                    <span>
                      {l.sign} {l.text}
                    </span>
                    <i>{l.from}</i>
                  </span>
                ))}
              </pre>
            )}
          </div>
        ))}
        {v.state === "failed" && v.out && (
          <pre className="tsp-out">
            {v.out.split("\n").slice(-14).join("\n")}
          </pre>
        )}
        {v.skipped?.length ? <p className="tsp-muted">Kept out of the commit: {v.skipped.join(", ")}</p> : null}
        {(v.state === "error" || ((v.state === "done" || v.state === "ready") && v.error)) && (
          <p className="tsp-err">{v.error}</p>
        )}
        {said}
        {v.state === "empty" && (
          <p className="tsp-empty">
            None of these threads changed a file, so there was nothing to merge, check or commit.
          </p>
        )}
        {v.state === "stopped" && (
          <p className="tsp-empty">
            Stopped. Nothing was committed, and your folder is as it was.
          </p>
        )}
        {v.state === "undone" && (
          <p className="tsp-empty">
            The commit is taken back. The threads still have their work.
          </p>
        )}
        {extra}
        {v.state === "ready" &&
          (msg !== null ? (
            <TextArea
              className="tsp-msg-edit"
              aria-label="Commit message"
              value={msg}
              onChange={(e) => setMsg(e.target.value)}
              autoFocus
            />
          ) : (
            <div className="tsp-msg">
              <div className="tsp-msg-title">{title}</div>
              {lines.length > 0 && (
                <ul>
                  {lines.map((l, i) => {
                    const m = l
                      .replace(/^[-*]\s*/, "")
                      .match(/^([^:]+):\s*(.*)$/);
                    return (
                      <li key={i}>
                        {m ? (
                          <>
                            <b>{m[1]}:</b> {m[2]}
                          </>
                        ) : (
                          l.replace(/^[-*]\s*/, "")
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ))}
      </CardContent>
      {(lead || going || ["failed", "ready", "done"].includes(v.state)) && (
        <CardFooter className="tsp-acts">
          {lead}
          {going && v.state !== "committing" && (
            <Button
              variant="ghost"
              size="sm"
              disabled={!!busy}
              onClick={() => act({ action: "stop" })}
            >
              Stop
            </Button>
          )}
          {v.state === "failed" && (
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={!!busy}
                onClick={() => act({ action: "stop" })}
              >
                Stop
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={!!busy}
                onClick={() => act({ action: "recheck" })}
              >
                Run checks again
              </Button>
            </>
          )}
          {v.state === "ready" && (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setMsg(msg === null ? v.message : null)}
              >
                {msg === null ? "Edit message" : "Done editing"}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={!!busy}
                onClick={() => act({ action: "commit", message })}
              >
                {busy === "commit" ? "Committing…" : "Commit"}
              </Button>
              <Button
                size="sm"
                disabled={!!busy}
                onClick={() => act({ action: "pr", message })}
              >
                {busy === "pr" ? "Committing…" : "Commit and open PR"}
              </Button>
            </>
          )}
          {v.state === "done" && (
            <>
              {!v.prUrl && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!!busy}
                  onClick={() => act({ action: "undo" })}
                >
                  Undo commit
                </Button>
              )}
              {v.prUrl && v.shipping && (
                <span className="combine-ship">
                  Friday fixes its CI · merging is yours
                </span>
              )}
              {v.prUrl && /\/pull\/\d+/.test(v.prUrl) && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Icon name="panelRight" size={12} />}
                  onClick={(e) => showPr(v.prUrl!, e.currentTarget)}
                >
                  {`Open PR #${v.prUrl.match(/\/pull\/(\d+)/)![1]}`}
                </Button>
              )}
              {v.prUrl && (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Icon name="external" size={12} />}
                  onClick={() => window.open(v.prUrl, "_blank", "noopener")}
                >
                  {/\/pull\/\d+/.test(v.prUrl) ? "On GitHub" : "Open PR on GitHub"}
                </Button>
              )}
            </>
          )}
        </CardFooter>
      )}
    </Card>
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
