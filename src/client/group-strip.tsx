// Spec 31 phase 3 on the page: linked threads as a group (Arun, 2026-12-14: "make me proud and go all out"; "keep it one agent per
// thread"). The server's side is groups.ts and group-run.ts.
//   GroupDetails Details' Linked threads: grouped by where each stands, live like a working clock, what waits on the person, Bring
//                together. "Captain" is only the name on its menu: no page, no face, no settings.
//   LinkedCrumb  at the top of a linked thread: the thread it is filed under, one press back.
//   EndCheckCard a group.ended event in the parent's chat: each thread's check as it actually ran, in merge order, and Bring together.
//   LinkedRows   the Details panel's linked threads, under the thread's one agent.
//   OldLaneMove  an old thread's extra agent, typed to: Move to its own thread.
import { lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Badge, Button, Card, CardContent, CardFooter, CardHeader, ToolCallCard } from "@/components/affect";
import { ThreadsCtx } from "./threads-data.js";
import type { GroupView, StripTask } from "../group-run.js";
import { checkingWord } from "../checking-words.js";
import { endWords, nothingIn, rowNote, stallActs, usdWords, type EndRow } from "../groups.js";
import { runWords } from "../thread-run.js";
import type { EngineTool, SessionEvent } from "../types.js";
import type { Ctx } from "./activity/fold.js";
import { EngineMark } from "./BrandMarks.js";
import { Icon } from "./icons.js";
import { useLogFold } from "./log-memo.js";
import { useNow } from "./presence.js";
import { openSession } from "./projects-api.js";
import { StatusMark, type Mark } from "./status-mark.js";
import { MenuButton, type MenuItem } from "./ui.js";
import { bucketOf, groupCounts, type Bucket } from "./group-counts.js";
import "./group-strip.css";

const Together = lazy(() => import("./ThreadSplit.js").then((m) => ({ default: m.Together })));

/** One read of a thread's group at a time, shared by the strip, the crumb and the Details panel. */
// With its text, worked out once for every card reading it (seven call this per thread, each compared the view by its JSON).
// Shared only as of the same newest event: a read sent before an event landed said what was so before it ("Done" after a restart).
const reading = new Map<string, { at: number; last: number; p: Promise<{ v: GroupView; text: string } | null> }>();
function readGroup(sid: string, invite: string, last: number): Promise<{ v: GroupView; text: string } | null> {
  const was = reading.get(sid);
  if (was && was.last === last && Date.now() - was.at < 400) return was.p;
  const p = fetch(`/api/sessions/${encodeURIComponent(sid)}/group?invite=${encodeURIComponent(invite)}`, { credentials: "same-origin" })
    .then((r) => (r.ok ? (r.json() as Promise<GroupView>) : null))
    .then((v) => (v ? { v, text: JSON.stringify(v) } : null));
  reading.set(sid, { at: Date.now(), last, p });
  return p;
}

/**
 * The group this thread leads, or the parent it is a linked thread of (the server's GroupWatch.view, GET /api/sessions/:sid/group):
 * read again as the thread's own log moves and, while a linked thread works, every few seconds, so states and clocks are live.
 */
const EMPTY: GroupView = { tasks: [], budget: null, spent: 0, paused: false, auto: false, open: [], ended: null, order: [], sharing: [] };

/** The group this thread leads, or the parent it is a linked thread of; refreshed as `events` grow and while work goes on. */
export function useGroup(sid: string, invite: string, events: readonly SessionEvent[], on = true): GroupView {
  const threads = useContext(ThreadsCtx);
  const [view, setView] = useState<GroupView>(EMPTY);
  const last = events.at(-1)?.seq ?? 0;
  // Only a thread that is or may be in a group asks: one that split, opened a linked thread, or is one.
  // Folded as events come (log-memo.ts), not the whole log read again: eight cards call this on every draw of a session.
  const inGroup = useLogFold(events, () => false, (was, e) => was || e.body.type === "thread.started" || e.body.type === "split.answered" || (e.body.type === "session.created" && !!e.body.options?.parent));
  const grouped = on && inGroup;
  // Read again while anything in the family may still move: its own tasks, the threads sharing its worktree, or (a linked thread) its
  // siblings' group not ended. A linked thread page that stopped reading missed a sibling starting after it finished.
  const moving = (s: string | undefined) => s === "running" || s === "waiting" || s === "idle" || s === undefined;
  const live = !!view.bringing || view.tasks.some((t) => moving(t.state) || !!t.checking) || view.sharing.some((t) => t.sid !== sid && (t.state === "running" || t.state === "waiting")) || !!view.family?.open;
  const seq = useRef(0);
  const shown = useRef("");
  useEffect(() => {
    if (!grouped) return void ((shown.current = ""), setView(EMPTY));
    let gone = false;
    const read = () => {
      const n = ++seq.current;
      void readGroup(sid, invite, last)
        .then((got) => {
          if (gone || !got || n !== seq.current) return;
          const { v, text } = got;
          // The same group read again (most reads, every 4 s while a thread works) keeps the object it was: every card using it
          // redrew on each read.
          if (text === shown.current) return;
          shown.current = text;
          setView(v);
          // A linked thread the sidebar hasn't filed yet (started while this page wasn't showing it): the list is read again.
          const have = new Set(threads?.recents.map((r) => r.sid) ?? []);
          if (threads && [...v.tasks.map((t) => t.sid), ...v.sharing.map((t) => t.sid), ...(v.family?.sids ?? [])].some((x) => x && !have.has(x))) dispatchEvent(new Event("friday:mine-stale"));
        })
        .catch(() => {});
    };
    const soon = setTimeout(read, 250);
    // Not on its own while the window is hidden: its log moving still reads it, and coming back does at once.
    const every = live ? setInterval(() => document.visibilityState !== "hidden" && read(), 4000) : null;
    const back = () => document.visibilityState === "visible" && live && read();
    document.addEventListener("visibilitychange", back);
    return () => {
      gone = true;
      clearTimeout(soon);
      if (every) clearInterval(every);
      document.removeEventListener("visibilitychange", back);
    };
  }, [sid, invite, last, grouped, live]);
  return view;
}

/** A running clock: 42s, 3:07, 1:02:11. */
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : m ? `${m}:${r}` : `${s % 60}s`;
};

/** A linked thread's state as one mark and a word; running ones carry their clock. */
export function taskLook(t: StripTask, now: number): { mark: Mark; word: string } {
  // Its work being checked now, its turn over (checking-now.ts): Checking with a clock, as everywhere else.
  if (t.checking && t.state !== "running") return { mark: "checking", word: checkingWord(t.checking, now) };
  switch (t.state) {
    case "running":
      return { mark: "working", word: t.since ? `Working · ${clock(now - t.since)}` : "Working" };
    case "done":
      return { mark: "done", word: "Done" };
    case "done-unchecked":
      // Checks run once, on the merged work at Bring together (2026-12-15), so a finished thread is just Done: "not checked" beside
      // some rows and not others read as a fault.
      return { mark: "done", word: "Done" };
    case "failed-check":
      return { mark: "failed", word: "Checks failed" };
    case "blocked":
      return { mark: "needs", word: "Needs you" };
    case "cut":
      return { mark: "skipped", word: "Stopped" };
    case "waiting":
      return { mark: "queued", word: t.waits ?? "Waiting" };
    default:
      // Opened and not yet ended a turn, or ended one without saying it was done.
      // A thread that ended a turn without finishing stopped short (it asked something or left work): said so, amber, not "Idle".
      // One that has started and not ended a turn is at work: "Working", as the header counts it, never "Starting" beside "4 working".
      return t.ended ? { mark: "needs", word: "Stopped short" } : { mark: t.files || t.spent ? "queued" : "working", word: t.files || t.spent ? "Idle" : "Working" };
  }
}

const open = (t: { sid?: string; invite?: string }) => t.sid && openSession(t.sid, t.invite ?? "");

/** Sends one of the group's commands; what failed goes to `setErr`, a thread it opened opens. */
const groupAct = (ctx: Ctx, setErr: (e: string) => void) => (cmd: Record<string, unknown>) =>
  void ctx.send(cmd).then((r) => {
    setErr(r.ok ? "" : (r.error ?? "That didn't go through."));
    if (r.ok && r.sid) openSession(r.sid, r.invite ?? "");
  });

/**
 * The group's ⋯ menu ("Captain" is only its name): start splits while Away, and stop what is working, each thread by its name as it
 * works now, and all of them at once when more than one does (it read "Stop split 1…5", one per split ever started, for four threads).
 */
export function captainMenu(ctx: Ctx, view: GroupView, act: (cmd: Record<string, unknown>) => void): MenuItem[] {
  const working = view.tasks.filter((t) => t.sid && t.state === "running");
  return [
    { heading: "Captain" },
    ...(ctx.me.role !== "viewer"
      ? [
          { label: "Start splits on their own while Away", checked: view.auto, multi: true, onSelect: () => act({ type: "group.act", action: "auto", on: !view.auto }) },
          // Ship when green (Arun, 2026-12-16): brought together and checked, a pull request opens and Friday fixes its CI; merging is yours.
          { label: "Ship when green: open a PR, fix its CI", checked: !!view.ship, multi: true, onSelect: () => act({ type: "group.act", action: "ship", on: !view.ship }) },
          ...(working.length ? [{ heading: "Working now" }] : []),
          ...working.map((t) => ({ label: `Stop ${t.title}`, icon: "stop" as const, onSelect: () => act({ type: "split.act", action: "stopall", sid: t.sid }) })),
          ...(working.length > 1 ? [{ label: `Stop all ${working.length}`, icon: "stop" as const, onSelect: () => act({ type: "split.act", action: "stopall" }) }] : []),
        ]
      : []),
  ];
}

/** What the group put to the person, each with its two answers: over the strip and over Details' list alike. */
function GroupAsks({ view, may, act: send }: { view: GroupView; may: boolean; act: (cmd: Record<string, unknown>) => void }) {
  // One answer an ask: pressed twice quickly, Try another tool opened two threads. Free again after a while, should it not land.
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const act = (cmd: Record<string, unknown> & { id: string }) => {
    if (sent.has(cmd.id)) return;
    setSent((s) => new Set(s).add(cmd.id));
    setTimeout(() => setSent((s) => ((n) => (n.delete(cmd.id), n))(new Set(s))), 8000);
    send(cmd);
  };
  return (
    <>
      {view.open.map((o) => (
        <div key={o.id} className="grp-ask" role="group" aria-label={o.what}>
          <StatusMark state="needs" label="" />
          <span className="grp-ask-w">{o.what}</span>
          {may && (
            <span className="grp-ask-acts">
              {o.kind === "budget" ? (
                <>
                  <Button size="sm" variant="ghost" disabled={sent.has(o.id)} onClick={() => act({ type: "group.act", action: "answer", id: o.id, choice: "stop" })}>
                    Keep paused
                  </Button>
                  <Button size="sm" disabled={sent.has(o.id)} onClick={() => act({ type: "group.act", action: "answer", id: o.id, choice: "raise" })}>
                    Raise to {usdWords((view.budget ?? 0) * 2)}
                  </Button>
                </>
              ) : (
                <>
                  {stallActs(o.why).map((x, i) => (
                    <Button key={x.choice} size="sm" {...(i === 0 ? { variant: "ghost" as const } : {})} disabled={sent.has(o.id)} onClick={() => act({ type: "group.act", action: "answer", id: o.id, choice: x.choice })}>
                      {x.label}
                    </Button>
                  ))}
                </>
              )}
            </span>
          )}
        </div>
      ))}
    </>
  );
}

/** A linked thread's way back to the thread it is filed under, at the top of its chat. */
export function LinkedCrumb({ sid, invite, events }: { sid: string; invite: string; events: readonly SessionEvent[] }) {
  const view = useGroup(sid, invite, events);
  return <Crumb view={view} />;
}
function Crumb({ view }: { view: GroupView }) {
  if (!view.parent) return null;
  const p = view.parent;
  return (
    <button type="button" className="grp-crumb" onClick={() => p.invite && openSession(p.sid, p.invite)} disabled={!p.invite} title={p.invite ? `Open ${p.title}` : undefined}>
      <Icon name="navBack" size={13} />
      <span>Linked thread of</span>
      <b>{p.title}</b>
    </button>
  );
}

/** The Details panel's linked threads, each a row under the thread's one agent. */
export function LinkedRows({ sid, invite, events }: { sid: string; invite: string; events: readonly SessionEvent[] }) {
  const view = useGroup(sid, invite, events);
  const now = useNow(view.tasks.some((t) => t.state === "running") ? 1000 : 20_000);
  if (!view.tasks.length && !view.parent) return null;
  return (
    <div className="grp-linked" role="group" aria-label="Linked threads">
      {view.parent && <Crumb view={view} />}
      {view.tasks.map((t, i) => {
        const look = taskLook(t, now);
        return (
          <button key={t.sid ?? `w${i}`} type="button" className="grp-lrow" disabled={!t.sid} onClick={() => open(t)}>
            <span className="grp-elbow" aria-hidden="true" />
            <StatusMark state={look.mark} size="sm" label="" />
            <span className="grp-title">{t.title}</span>
            <span className={`grp-word${look.mark === "needs" ? " is-needs" : ""}`}>{look.word}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Where bringing the group together stands, from the newest Bring together card: going (merging, settling, checking, ready or failed,
 * the card has its actions), landed (its commit made), or none (never started, stopped, undone). It said "Bringing together" for good
 * after the commit had landed (the review walk).
 */
export function combineStage(events: readonly SessionEvent[]): "none" | "going" | "landed" {
  const last = events.findLast((e) => e.body.type === "split.combine");
  if (last?.body.type !== "split.combine") return "none";
  const st = last.body.view.state;
  // "Nothing to bring in" is an end, not a merge going: read as going, the end check said "Merged in this order" with nothing merged.
  return st === "done" ? "landed" : st === "stopped" || st === "error" || st === "undone" || st === "picking" || st === "empty" ? "none" : "going";
}

/** Where the group's Bring together stands, from the newest end check on: a merge before a later end check (a thread redone) is past. */
export function bringStage(events: readonly SessionEvent[]): "none" | "going" | "landed" {
  const end = events.findLast((e) => e.body.type === "group.ended");
  return combineStage(end ? events.filter((e) => e.seq > end.seq) : events);
}

type MergeNow = NonNullable<GroupView["bringing"]>;

/**
 * The merge as it is now: the server's word when it gives one (it knows whether a merge is really running), else the chat's newest
 * merge card while it is going. Null when nothing is being brought together.
 */
export function mergeNow(view: GroupView, events: readonly SessionEvent[]): MergeNow | null {
  if (view.bringing !== undefined) return view.bringing && view.bringing.state !== "picking" ? view.bringing : null;
  if (bringStage(events) !== "going") return null;
  const last = events.findLast((e) => e.body.type === "split.combine");
  if (last?.body.type !== "split.combine") return null;
  // A thread with no changes isn't merged, so it isn't counted (thread-combine.ts).
  const merges = last.body.view.steps.filter((s) => s.kind === "merge" && s.mark !== "skip");
  return { state: last.body.view.state, merged: merges.filter((s) => s.mark === "done").length, of: merges.length };
}

/** Each step of a merge in the group's header: its words, its tone, and what the card in the chat has. */
export const MERGE_WORDS: Record<MergeNow["state"], (merged: number, of: number) => { text: string; tone: "info" | "warning" | "danger" | "success"; title: string }> = {
  picking: () => ({ text: "Picking threads", tone: "info", title: "Picking which threads to bring together" }),
  merging: (m, of) => ({ text: of > 1 ? `Merging ${Math.min(m + 1, of)} of ${of}…` : "Merging…", tone: "info", title: "Merging the threads in order: the card in the chat has each one" }),
  settling: () => ({ text: "Settling a conflict…", tone: "info", title: "Two threads changed the same lines: this thread's agent is settling them" }),
  checking: () => ({ text: "Checking…", tone: "info", title: "Running the project's checks on the merged work" }),
  committing: () => ({ text: "Committing…", tone: "info", title: "Committing the merged work as one commit" }),
  ready: () => ({ text: "Ready to commit", tone: "warning", title: "Merged and checked: commit it from the card in the chat" }),
  failed: () => ({ text: "Checks failed", tone: "danger", title: "The merged work failed its checks: the card in the chat has what failed" }),
  done: () => ({ text: "Brought together", tone: "success", title: "Merged into this thread as one commit" }),
  stopped: () => ({ text: "Stopped", tone: "info", title: "" }),
  undone: () => ({ text: "Undone", tone: "info", title: "" }),
  error: () => ({ text: "Couldn't merge", tone: "danger", title: "" }),
  empty: () => ({ text: "Nothing to bring in", tone: "info", title: "None of the threads changed a file" }),
};

/**
 * The group's one way in (Arun, 2026-12-14: three ways to bring linked work in were one too many): the same button in the end check,
 * the strip and Details, the same label and the same states. Hidden until every linked thread is done, then Bring together; while the
 * merge runs, Bringing together…; once its commit lands, Brought together in green. The threads go in the end check's merge order.
 */
export function BringTogether({ ctx, view, onError }: { ctx: Ctx; view: GroupView; onError?: (e: string) => void }) {
  const [busy, setBusy] = useState(false);
  const stage = bringStage(ctx.events);
  const now = mergeNow(view, ctx.events);
  // Pressed and not yet heard back as a Bring together card: said as going, never pressable twice.
  useEffect(() => {
    if (stage !== "none" || now) setBusy(false);
  }, [stage, now]);
  const ready = view.tasks.length > 0 && groupCounts(view.tasks, view.open).done === view.tasks.length;
  // Where the merge is, as it is (Arun, 2026-12-15: "needs to be dynamic and accurate"): read from the running merge, never a card a
  // restart left mid-way; its own words for each step, and what waits on the person said as such.
  if (now) {
    const w = MERGE_WORDS[now.state](now.merged, now.of);
    return (
      <span className="grp-bring" title={w.title}>
        <Badge tone={w.tone} live={w.tone === "info"}>
          {w.text}
        </Badge>
      </span>
    );
  }
  if (busy)
    return (
      <span className="grp-bring" title="Starting the merge">
        <Badge tone="info" live>
          Starting…
        </Badge>
      </span>
    );
  if (stage === "landed")
    return (
      <span className="grp-bring" title="Merged into this thread as one commit">
        <Badge tone="success">Brought together</Badge>
      </span>
    );
  if (!ready || ctx.me.role === "viewer") return null;
  // None changed a file of its own: nothing to merge, so no button to press for "Nothing to bring in" (the merge skips each one).
  if (view.tasks.every((t) => t.shared || !t.files))
    return (
      <span className="grp-bring" title="None of the threads changed a file">
        <Badge tone="info">Nothing to bring in</Badge>
      </span>
    );
  const splits = [...new Set(ctx.events.flatMap((e) => (e.body.type === "split.answered" && e.body.answer === "start" ? [e.body.id] : [])))];
  const sids = view.order.length ? view.order : view.tasks.flatMap((t) => (t.sid ? [t.sid] : []));
  const bring = () => {
    setBusy(true);
    void ctx.send({ type: "split.act", action: "bring", sids, ...(splits.length === 1 ? { id: splits[0] } : {}) }).then((r) => {
      if (!r.ok) setBusy(false);
      onError?.(r.ok ? "" : (r.error ?? "That didn't go through."));
    });
  };
  return (
    <span className="grp-bring" title="Merge them, in order, into one commit">
      <Button size="sm" variant="primary" onClick={bring}>
        Bring together
      </Button>
    </span>
  );
}

const END_MARK: Record<"pass" | "fail" | "none", Mark> = { pass: "done", fail: "failed", none: "queued" };

/** The end check: once every linked thread is done, each one's check as it actually ran, in the order they will be merged. */
export function EndCheckCard({ ev, ctx }: { ev: SessionEvent; ctx: Ctx }) {
  const [how, setHow] = useState(false);
  const [err, setErr] = useState("");
  const view = useGroup(ctx.sid, ctx.invite, ctx.events, !ctx.replaying);
  const b = ev.body.type === "group.ended" ? ev.body : null;
  // Only the newest end check: a later one (after a retry) replaces it.
  const newest = !ctx.events.some((e) => e.seq > ev.seq && e.body.type === "group.ended");
  if (!b || !newest) return null;
  const rows = b.order.map((sid) => b.rows.find((r) => r.sid === sid)).filter((r): r is EndRow => !!r);
  const w = endWords(rows);
  const combined = bringStage(ctx.events) !== "none";
  const notes = ctx.events.filter((e) => e.seq < ev.seq && e.body.type === "group.watch" && ["crossover", "settle", "retried", "replaced", "failed", "woke"].includes(e.body.kind) && (e.body.kind !== "woke" || !!e.body.detail?.startsWith("finish")));
  const openThread = (sid: string) => {
    const t = ctx.events.findLast((e) => e.body.type === "thread.started" && e.body.sid === sid);
    if (t?.body.type === "thread.started") openSession(sid, t.body.invite);
  };
  // Which thread's plan owns a file, for "How they worked it out": the split's own list of what each thread owns.
  const ownerOf = (file: string): string => {
    for (const e of ctx.events) {
      const list = e.body.type === "split.answered" ? e.body.threads : e.body.type === "split.proposed" ? e.body.threads : undefined;
      const t = list?.find((x) => x.owns?.some((o) => o === file || file.startsWith(o.endsWith("/") ? o : `${o}/`)));
      if (t) return t.title;
    }
    return "";
  };
  const by = (r: EndRow): ReactNode => (r.check.by === "agent" ? "its own run" : r.check.by === "friday" ? "Friday ran it" : null);
  const howList = how && (
    <ul className="grp-how">
      <li>{combined ? "Merged" : "Merges"} in this order: what others wait on first, then the smallest change.</li>
      {notes.map((e) =>
        e.body.type === "group.watch" ? (
          <li key={e.seq}>
            <b>{e.body.title}</b> {e.body.kind === "crossover" ? `changed ${e.body.detail}, which ${ownerOf(e.body.detail ?? "") ? `"${ownerOf(e.body.detail ?? "")}"` : "another thread"} owns` : e.body.kind === "settle" ? `changed ${e.body.detail}, which another thread changed too` : e.body.kind === "retried" ? (e.body.detail?.startsWith("carry on") ? "was told to carry on" : "was sent its failed check once to fix") : e.body.kind === "woke" ? "was finished by its parent's agent" : e.body.kind === "replaced" ? `was handed to another tool (${e.body.detail})` : e.body.kind === "failed" ? `failed ${e.body.detail ?? "its checks"}` : (e.body.detail ?? e.body.kind)}
          </li>
        ) : null,
      )}
    </ul>
  );
  const howButton = (
    <Button variant="ghost" size="sm" aria-expanded={how} onClick={() => setHow(!how)}>
      How they worked it out
    </Button>
  );
  // One card (Arun, 2026-12-15): once Bring together is pressed, this card turns into the merge as it goes, then the commit. Stopped
  // or undone, it is the end check again with its Bring together.
  const merge = ctx.events.findLast((e) => e.seq > ev.seq && e.body.type === "split.combine" && e.body.view.state !== "picking");
  const mv = merge?.body.type === "split.combine" ? merge.body.view : null;
  if (mv && mv.state !== "stopped" && mv.state !== "undone")
    return (
      <Suspense fallback={null}>
        <Together
          v={mv}
          ctx={ctx}
          label="End check"
          extra={
            <>
              {howList}
              {err && (
                <p className="tsp-err" role="alert">
                  {err}
                </p>
              )}
            </>
          }
          lead={
            <>
              {howButton}
              {mv.state === "error" && <BringTogether ctx={ctx} view={view} onError={setErr} />}
            </>
          }
        />
      </Suspense>
    );
  return (
    <Card as="section" className="tsp-card grp-end-card" aria-label="End check">
      <CardHeader
        icon={<StatusMark state={END_MARK[w.tone]} />}
        titleAs="h4"
        title={
          <span className="tsp-head">
            End check<span className="tsp-of">{w.text}</span>
          </span>
        }
      />
      <CardContent>
        <ol className="tsp-rows grp-end-rows">
          {rows.map((r, i) => (
            <li key={r.sid} className="is-link" role="button" tabIndex={0} aria-label={`Open ${r.title}`} onClick={() => openThread(r.sid)} onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              // Space would scroll the chat under it too.
              e.preventDefault();
              openThread(r.sid);
            }}>
              <span className="tsp-n">{i + 1}</span>
              <StatusMark state={r.check.ok === true ? "done" : r.check.ok === false ? "failed" : nothingIn(r) ? "skipped" : "queued"} size="sm" label="" />
              <span className="tsp-name">{r.title}</span>
              <span className="tsp-does">
                {rowNote(r)}
                {by(r) && <span className="grp-dim"> · {by(r)}</span>}
              </span>
              <span className="tsp-muted">
                {r.files} file{r.files === 1 ? "" : "s"}
              </span>
            </li>
          ))}
        </ol>
        {howList}
        {mv && (
          <p className="tsp-empty">{mv.state === "undone" ? "The commit is taken back. The threads still have their work." : "Stopped. Nothing was committed, and your folder is as it was."}</p>
        )}
        {err && (
          <p className="tsp-err" role="alert">
            {err}
          </p>
        )}
      </CardContent>
      <CardFooter className="tsp-acts">
        {howButton}
        <BringTogether ctx={ctx} view={view} onError={setErr} />
      </CardFooter>
    </Card>
  );
}

/** An old thread's other agent, about to be typed to: one agent per thread now, so it can move out to a linked thread of its own. */
export function OldLaneMove({ ctx, lane, name }: { ctx: Ctx; lane: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <div className="grp-move" role="group" aria-label={`${name} is from before`}>
      <Icon name="gitBranch" size={13} />
      <span className="grp-move-w">
        <b>{name}</b> is from before one agent per thread. It can carry on in a linked thread of its own.
      </span>
      <Button
        size="sm"
        variant="secondary"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void ctx.send({ type: "group.act", action: "move", lane }).then((r) => {
            setBusy(false);
            if (!r.ok) return setErr(r.error ?? "It didn't move.");
            if (r.sid) openSession(r.sid, r.invite ?? "");
          });
        }}
      >
        {busy ? "Moving…" : "Move to its own thread"}
      </Button>
      {err && (
        <span className="grp-err" role="alert">
          {err}
        </span>
      )}
    </div>
  );
}

// ── The link, from both ends (Orca's "Started worker ↗", "Update from worker ↗", "Task from coordinator ↗") ─────────────────

const at = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/**
 * One link card, as affectUI's tool-call card (Orca's "Started worker ↗"): what it is in words, the thread's name (UI font), the time
 * and Open ↗ at its end, the rest a press away.
 */
function LinkCard({ mark, what, name, sid, invite, ts, body, children, tone }: { mark: ReactNode; what: string; name: string; sid: string; invite?: string | undefined; ts: number; body?: ReactNode; children?: ReactNode; tone?: "needs" | "failed" }) {
  return (
    <section className={`grp-link${tone ? ` is-${tone}` : ""}`} aria-label={`${what} ${name}`}>
      <ToolCallCard
        name={name}
        summary={what}
        // Wrapped, so the card's outline style for its own glyphs (stroked, unfilled) never draws over a coding tool's filled mark:
        // it smeared Claude's into a grey blob (Arun, 2026-12-14: "icon is bugged").
        icon={<span className="grp-link-mark">{mark}</span>}
        status={tone === "failed" ? "error" : "success"}
        {...(body ? { body } : {})}
        side={
          <span className="grp-link-side">
            <span className="grp-link-time">{at(ts)}</span>
            <Button
              size="sm"
              variant="ghost"
              iconRight={<Icon name="arrowUpRight" size={12} />}
              onClick={(e) => (e.stopPropagation(), openSession(sid, invite ?? ""))}
              aria-label={`Open ${name}`}
            >
              Open
            </Button>
          </span>
        }
      />
      {children}
    </section>
  );
}

/** A linked thread's name as it is now: its last rename (thread.renamed), else the one the card was written with. */
const nameNow = (ctx: Ctx, sid: string, was: string) => ((e) => (e?.body.type === "thread.renamed" ? e.body.title : was))(ctx.events.findLast((x) => x.body.type === "thread.renamed" && x.body.sid === sid));

/**
 * A split's threads in the parent's chat, as one card that follows them live (Arun, 2026-12-14: "make the thread setup faster too and
 * cleaner and less secondary text keep it nice and simple and easy and also advanced at the same time"): a row each, its mark, its
 * name, what it runs on, where it stands with its clock, Open. In place of a Started card and an Update card per thread and Friday's
 * "told it the linked threads started" line. The end check follows it once they're all done.
 */
export function SplitLive({ id, titles, ctx }: { id: string; titles: string[]; ctx: Ctx }) {
  const view = useGroup(ctx.sid, ctx.invite, ctx.events, !ctx.replaying);
  const now = useNow(view.tasks.some((t) => t.state === "running") ? 1000 : 30_000);
  const started = ctx.events.flatMap((e) => (e.body.type === "thread.started" && e.body.split === id ? [e.body] : []));
  // Its newest start: a thread handed to another tool (Try another tool) is started again under a new sid, and the row follows that one.
  const startedOf = (title: string) => started.findLast((b) => b.title === title);
  const closed = (sid: string) => ctx.events.some((e) => e.body.type === "thread.unlinked" && e.body.sid === sid);
  // The group's view where it has the thread; the started record while it is read (a fresh card, a replay). One closed since is out of
  // the group's view for good: it read "Working" here, counted in the head, for as long as the card was up.
  const rows = titles.map((title) => {
    const b = startedOf(title);
    const task = b ? view.tasks.find((t) => t.sid === b.sid) : view.tasks.find((t) => t.title === title && !t.sid);
    const look: { mark: Mark; word: string } = task ? taskLook(task, now) : b ? (closed(b.sid) ? { mark: "skipped", word: "Closed" } : { mark: "working", word: "Working" }) : { mark: "queued", word: "Waiting" };
    return { title: b ? nameNow(ctx, b.sid, b.title) : title, sid: b?.sid ?? task?.sid, invite: b?.invite ?? task?.invite, tool: b?.tool ?? task?.tool, model: b?.model, account: b?.account, note: b?.note, look };
  });
  const done = rows.filter((r) => r.look.mark === "done").length;
  const working = rows.filter((r) => r.look.mark === "working").length;
  const head = done === rows.length ? "all done" : [working && `${working} working`, done && `${done} done`].filter(Boolean).join(" · ");
  const go = (r: (typeof rows)[number]) => r.sid && openSession(r.sid, r.invite ?? "");
  return (
    <Card as="section" className="tsp-card grp-live-card" aria-label="This split's threads">
      <CardHeader
        icon={<Icon name="gitBranch" size={15} />}
        titleAs="h4"
        title={
          <span className="tsp-head">
            {rows.length} linked {rows.length === 1 ? "thread" : "threads"}
            {head && <span className="tsp-of">{head}</span>}
          </span>
        }
      />
      <CardContent>
        <ul className="tsp-rows grp-live-rows">
          {rows.map((r) => (
            <li key={r.title} className={r.sid ? "is-link" : undefined} {...(r.sid ? { role: "button", tabIndex: 0, "aria-label": `${r.title}: ${r.look.word}`, onClick: () => go(r), onKeyDown: (e: React.KeyboardEvent) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              go(r);
            } } : { "aria-label": `${r.title}: ${r.look.word}` })}>
              <StatusMark state={r.look.mark} size="sm" label="" />
              <span className="tsp-name">{r.title}</span>
              <span className="grp-live-on">
                {r.tool && <EngineMark tool={r.tool as EngineTool} size={12} />}
                {r.model || r.account ? <span>{runWords(r.tool, r.model, r.account).split(" · ").slice(1).join(" · ")}</span> : null}
              </span>
              <span className={`grp-live-word${r.look.mark === "needs" ? " is-needs" : r.look.mark === "failed" ? " is-failed" : ""}`}>{r.look.word}</span>
              {r.sid && <Icon name="arrowUpRight" size={13} />}
            </li>
          ))}
        </ul>
        {/* What couldn't be had, one line each (a tool or model not here): the only words under the rows. */}
        {rows.filter((r) => r.note).map((r) => (
          <p key={`n${r.title}`} className="grp-link-note">
            {r.note}
          </p>
        ))}
      </CardContent>
    </Card>
  );
}

const inviteOf = (ctx: Ctx, sid: string) => ((e) => (e?.body.type === "thread.started" ? e.body.invite : undefined))(ctx.events.findLast((x) => x.body.type === "thread.started" && x.body.sid === sid));

/** A linked thread started from this one. */
export function LinkStartedCard({ ev, ctx }: { ev: SessionEvent; ctx: Ctx }) {
  if (ev.body.type !== "thread.started") return null;
  const b = ev.body;
  // What it was asked: the split's task for it, when it was one.
  const task = ((p) => (p?.body.type === "split.proposed" ? p.body.threads.find((t) => t.title === b.title)?.task : undefined))(b.split ? ctx.events.find((e) => e.body.type === "split.proposed" && e.body.id === b.split) : undefined);
  // What it runs on, once a model or account was set for it (thread-run.ts); what couldn't be had, said under the card in one line.
  const on = b.model || b.account ? runWords(b.tool, b.model, b.account) : "";
  return (
    <LinkCard mark={b.tool ? <EngineMark tool={b.tool as EngineTool} size={14} /> : <Icon name="gitBranch" size={13} />} what={on ? `Started linked thread · ${on}` : "Started linked thread"} name={nameNow(ctx, b.sid, b.title)} sid={b.sid} invite={b.invite} ts={ev.ts} body={task ? <p>{task.replace(/\s*TOKENS|\s*TWRITE \S+ \S+/g, "")}</p> : undefined}>
      {b.note && <p className="grp-link-note">{b.note}</p>}
    </LinkCard>
  );
}

const UPDATE_MARK: Partial<Record<string, Mark>> = { done: "done", "done-unchecked": "done", "failed-check": "failed", blocked: "needs", cut: "skipped" };

/**
 * A linked thread reporting back: its short result, open by default, and Open. Its work goes in with the group's Bring together (the end
 * check, the strip, Details), so the card has no way in of its own; only a thread no longer in the group (unlinked) keeps a Bring in.
 * One in the parent's own worktree commits its own files there instead.
 */
export function LinkUpdateCard({ ev, ctx }: { ev: SessionEvent; ctx: Ctx }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (ev.body.type !== "group.update") return null;
  const b = ev.body;
  const done = b.state === "done" || b.state === "done-unchecked";
  // Only the newest from this thread offers anything, and not once it's being brought together.
  const newest = !ctx.events.some((e) => e.seq > ev.seq && e.body.type === "group.update" && e.body.sid === b.sid);
  const brought = ctx.events.some((e) => e.seq > ev.seq && e.body.type === "split.combine" && e.body.view.steps.some((s) => s.thread?.sid === b.sid) && !["stopped", "error", "undone"].includes(e.body.view.state));
  const linked = ((x) => x?.body.type === "thread.started")(ctx.events.findLast((e) => (e.body.type === "thread.started" || e.body.type === "thread.unlinked") && e.body.sid === b.sid));
  const own = b.shared ? "commit" : linked ? "" : "bring";
  const first = b.text.split(/\n\s*\n/)[0] ?? b.text;
  return (
    <LinkCard
      mark={<StatusMark state={UPDATE_MARK[b.state] ?? "done"} label="" />}
      what={`Update · ${first.length > 120 ? `${first.slice(0, 119)}…` : first}`}
      name={nameNow(ctx, b.sid, b.title)}
      sid={b.sid}
      invite={b.invite ?? inviteOf(ctx, b.sid)}
      ts={ev.ts}
      tone={b.state === "blocked" ? "needs" : b.state === "failed-check" ? "failed" : undefined}
      body={<p className="grp-pre">{b.text}</p>}
    >
      {done && newest && !brought && own && b.files > 0 && ctx.me.role !== "viewer" && (
        <div className="grp-link-acts">
          <span className="grp-dim">{`${b.files} file${b.files === 1 ? "" : "s"}`}</span>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void ctx.send(own === "commit" ? { type: "group.act", action: "commit", sid: b.sid } : { type: "split.act", action: "bring", sids: [b.sid] }).then((r) => (setBusy(false), setErr(r.ok ? "" : (r.error ?? "That didn't go through."))));
            }}
          >
            {busy ? "Working…" : own === "commit" ? "Commit its files" : "Bring in"}
          </Button>
        </div>
      )}
      {err && (
        <p className="tsp-err" role="alert">
          {err}
        </p>
      )}
    </LinkCard>
  );
}

/** At the top of a linked thread: the task its parent gave it, one press back to the parent. */
export function TaskFromCard({ ev, ctx }: { ev: SessionEvent; ctx: Ctx }) {
  const view = useGroup(ctx.sid, ctx.invite, ctx.events);
  if (ev.body.type !== "instruction") return null;
  const parent = view.parent;
  const text = ev.body.text.replace(/\n\n\(Started by [\s\S]*$/, "").replace(/\s*TOKENS|\s*TWRITE \S+ \S+/g, "").trim();
  return <LinkCard mark={<Icon name="navBack" size={13} />} what="Task from its parent" name={parent?.title ?? "the thread it came from"} sid={parent?.sid ?? ""} invite={parent?.invite} ts={ev.ts} body={<p className="grp-pre">{text}</p>} />;
}

/** What the group put to the person (failed twice past its retries, quiet or stuck, the budget's pause): its two answers, in the parent's chat. */
export function EscalationCard({ ev, ctx }: { ev: SessionEvent; ctx: Ctx }) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  if (ev.body.type !== "group.escalated") return null;
  const b = ev.body;
  const answer = ctx.events.find((e) => e.seq > ev.seq && e.body.type === "group.answered" && e.body.id === b.id);
  const budget = groupBudget(ctx);
  const act = (choice: string) => {
    setBusy(choice);
    void ctx.send({ type: "group.act", action: "answer", id: b.id, choice }).then((r) => {
      setBusy("");
      setErr(r.ok ? "" : (r.error ?? "That didn't go through."));
      if (r.ok && r.sid) openSession(r.sid, r.invite ?? "");
    });
  };
  const WORD: Record<string, string> = { tool: "Tried another tool", takeover: "Opened", decide: "Told to decide and carry on", go: "Told to keep going", raise: "Budget raised", stop: "Kept paused", dismiss: "Put aside", moved: "It went on by itself" };
  if (answer?.body.type === "group.answered")
    return (
      <div className="tsp-line">
        <Icon name="check" size={14} />
        <span className="tsp-line-w">
          {b.kind === "budget" ? "Budget" : <b>{b.title}</b>}: {WORD[answer.body.choice] ?? "answered"}
        </span>
        <span className="tsp-time">{at(answer.ts)}</span>
      </div>
    );
  return (
    <Card as="section" className="tsp-card grp-esc" aria-label={b.what}>
      <CardHeader icon={<StatusMark state="needs" label="" />} titleAs="h4" title={b.what} {...(b.tried ? { description: b.tried } : {})} />
      {ctx.me.role !== "viewer" && (
        <CardFooter className="tsp-acts">
          {b.kind === "budget" ? (
            <>
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => act("stop")}>
                Keep paused
              </Button>
              <Button size="sm" disabled={!!busy} onClick={() => act("raise")}>
                Raise to {usdWords((budget ?? 0) * 2)}
              </Button>
            </>
          ) : (
            <>
              {stallActs(b.why).map((x, i) => (
                <Button key={x.choice} size="sm" {...(i === 0 ? { variant: "ghost" as const } : {})} disabled={!!busy} loading={busy === x.choice} onClick={() => act(x.choice)}>
                  {x.label}
                </Button>
              ))}
            </>
          )}
        </CardFooter>
      )}
      {err && (
        <p className="tsp-err" role="alert">
          {err}
        </p>
      )}
    </Card>
  );
}

const groupBudget = (ctx: Ctx): number | null => {
  let b: number | null = null;
  for (const e of ctx.events) {
    if (e.body.type === "split.answered" && e.body.budget) b = e.body.budget;
    if (e.body.type === "group.budget") b = e.body.usd;
  }
  return b;
};

/**
 * Details' Linked threads section (Arun, 2026-12-14: "So then we should keep the details side panel"): a parent's linked threads, live,
 * with the budget and Bring together (the group strip, in the panel's width); a linked thread's parent, one press back.
 */
export function GroupDetails({ sid, invite, events, send, me }: { sid: string; invite: string; events: SessionEvent[]; send: Ctx["send"]; me: Ctx["me"] }) {
  const view = useGroup(sid, invite, events);
  const ctx = { sid, invite, events, send, me } as unknown as Ctx;
  if (!view.tasks.length && !view.parent) return null;
  if (view.tasks.length) return <GroupByState ctx={ctx} view={view} />;
  return (
    <div className="tc-sec grp-details">
      <div className="tc-cap">Linked threads</div>
      <Crumb view={view} />
    </div>
  );
}

/** Details' groups, in the order they want the eye: what needs the person, then what works, what went quiet, what is done. */
const GROUPS: { b: Bucket; word: string; mark: Mark }[] = [
  { b: "needs", word: "Needs you", mark: "needs" },
  { b: "working", word: "Working", mark: "working" },
  { b: "idle", word: "Stopped short", mark: "skipped" },
  { b: "done", word: "Done", mark: "done" },
];
/** The most faces the folded queued line shows before "+N". */
const QUEUED_FACES = 5;

/** Why the queued ones wait, said once for all of them (groups.ts waitingWord gives each its own: "Queued · 4 of 9 running", "After Rates"). */
export function queuedWhy(waits: readonly (string | undefined)[]): string {
  const all = (re: RegExp) => waits.length > 0 && waits.every((w) => re.test(w ?? ""));
  if (all(/^Paused/)) return "Paused";
  if (all(/^Queued/)) return "Start as soon as one ends";
  if (all(/^After /)) return "Start once what they wait on is done";
  return "Start as the others end";
}

/**
 * Details' Linked threads, grouped by where each stands (design B, Arun 2026-12-14: "grouped by state"): no face row. Its caption
 * line carries the count, Bring together and the ⋯ menu, never wrapped. Under it the groups (Needs you, Working with live clocks,
 * Stopped short, Done), and the queued ones folded into one line, their tools' faces and why they wait, a press to list them.
 */
function GroupByState({ ctx, view }: { ctx: Ctx; view: GroupView }) {
  const [err, setErr] = useState("");
  const [showQueued, setShowQueued] = useState(false);
  const now = useNow(view.tasks.some((t) => t.state === "running" || !!t.checking) ? 1000 : 20_000);
  const asked = new Set(view.open.flatMap((o) => (o.sid ? [o.sid] : [])));
  const rows = view.tasks.map((t) => ({ t, b: bucketOf(t, asked), look: taskLook(t, now) }));
  const queued = rows.filter((r) => r.b === "queued");
  const may = ctx.me.role !== "viewer";
  const act = groupAct(ctx, setErr);
  const row = (r: (typeof rows)[number], i: number) => {
    // In the Working group the word is its clock alone: the group's name already says Working.
    const word = r.b === "working" ? r.look.word.replace(/^Working · /, "") : r.b === "queued" ? (r.t.waits ?? "Queued") : r.look.word;
    return (
      <button key={r.t.sid ?? `w${r.t.title}`} type="button" className="grs-row" style={{ animationDelay: `${i * 30}ms` }} disabled={!r.t.sid} onClick={() => open(r.t)} aria-label={`${r.t.title}: ${r.look.word}`}>
        <span className="grs-tool" aria-hidden="true">
          {r.t.tool ? <EngineMark tool={r.t.tool as EngineTool} size={13} /> : <Icon name="gitBranch" size={12} />}
        </span>
        <span className="grs-title">{r.t.title}</span>
        <span className={`grs-word${r.b === "working" ? " is-live" : ""}${r.b === "needs" ? " is-needs" : ""}`}>{word}</span>
      </button>
    );
  };
  return (
    <section className="tc-sec grp-details grs" aria-label="Linked threads">
      <div className="tc-cap grs-cap">
        <span>Linked threads</span>
        <span className="grs-n">{view.tasks.length}</span>
        <span className="grs-sp" />
        {may && <BringTogether ctx={ctx} view={view} onError={setErr} />}
        <MenuButton label="Captain: this group's rules" items={() => captainMenu(ctx, view, act)} width={300} compact />
      </div>
      {view.open.length > 0 && (
        <div className="grp grs-asks">
          <GroupAsks view={view} may={may} act={act} />
        </div>
      )}
      <div className="grs-card">
        {GROUPS.map((g) => {
          const these = rows.filter((r) => r.b === g.b);
          if (!these.length) return null;
          return (
            <div key={g.b} className="grs-group" role="group" aria-label={`${g.word}: ${these.length}`}>
              <div className="grs-head" aria-hidden="true">
                <StatusMark state={g.mark} size="sm" label="" />
                <span>{g.word}</span>
                <span className="grs-count">{these.length}</span>
              </div>
              {these.map(row)}
            </div>
          );
        })}
        {queued.length > 0 && (
          <div className="grs-group" role="group" aria-label={`Queued: ${queued.length}`}>
            <div className="grs-head" aria-hidden="true">
              <StatusMark state="queued" size="sm" label="" />
              <span>Queued</span>
              <span className="grs-count">{queued.length}</span>
            </div>
            {/* Folded only when there are several: one or two read better as their own rows than as a line that hides them. */}
            {queued.length <= 2 ? queued.map(row) : (
            <>
            <button type="button" className="grs-qline" aria-expanded={showQueued} onClick={() => setShowQueued(!showQueued)}>
              <span className="grs-faces" aria-hidden="true">
                {queued.slice(0, QUEUED_FACES).map((r, i) => (
                  <span key={r.t.sid ?? `q${i}`} className="grs-face">
                    {r.t.tool ? <EngineMark tool={r.t.tool as EngineTool} size={11} /> : <Icon name="gitBranch" size={10} />}
                  </span>
                ))}
                {queued.length > QUEUED_FACES && <span className="grs-face grs-more">+{queued.length - QUEUED_FACES}</span>}
              </span>
              <span className="grs-why">{queuedWhy(queued.map((r) => r.t.waits))}</span>
              <Icon name={showQueued ? "chevronDown" : "chevronRight"} size={12} />
            </button>
            {showQueued && queued.map(row)}
            </>
            )}
          </div>
        )}
      </div>
      {err && (
        <p className="grp-err" role="alert">
          {err}
        </p>
      )}
    </section>
  );
}

/** Details' Workspace: the threads working in this worktree with this one, each with where it stands, a press to open. */
export function SharedRows({ sid, invite, events }: { sid: string; invite: string; events: SessionEvent[] }) {
  const view = useGroup(sid, invite, events);
  const now = useNow(30_000);
  if (!view.sharing.length) return null;
  return (
    <div className="grp-shared" role="group" aria-label="Sharing this worktree">
      <span className="grp-shared-cap">Sharing this worktree</span>
      {view.sharing.map((t) => {
        const look = t.needs ? { mark: "needs" as Mark, word: "Needs you" } : t.state === "idle" ? { mark: "queued" as Mark, word: "Idle" } : taskLook({ title: t.title, does: "", after: [], owns: [], state: t.state, spent: 0, files: 0 }, now);
        return (
          <button key={t.sid} type="button" className="grp-lrow" onClick={() => openSession(t.sid, t.invite ?? "")}>
            <StatusMark state={look.mark} size="sm" label="" />
            <span className="grp-title">{t.title}</span>
            <span className={`grp-word${look.mark === "needs" ? " is-needs" : ""}`}>{look.word}</span>
          </button>
        );
      })}
    </div>
  );
}
