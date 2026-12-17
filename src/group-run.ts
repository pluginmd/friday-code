import { randomBytes } from "node:crypto";
import { cpus, totalmem } from "node:os";
import { capBack } from "./orchestration.js";
import { failureOf, lastLine, overlaps, runningCount, stallWords, type StallWhy } from "./groups.js";

/** How many times a stalled linked thread is told to carry on before its parent's agent finishes the task. */
const CARRY_ON_MAX = 3;
import { budgetState, CLAIM_WAIT_MS, claimText, clashes, settleText, type Clash, editedPaths, relTo, childBrief, endCheckOf, finishedState, groupOf, isGroup, ladder, lastSaid, mergeOrder, wakeNeeded, parentAskText, retryText, runningRoom, startable, waitingWord, wakeText, watchChild, WAKE_BATCH_MS, type ChildFacts, type EndRow, type Group, type GroupTask } from "./groups.js";
import { codeThread, driverLane, leadOf, taskState, type TaskState } from "./orchestration.js";
import { laneName } from "./session/core.js";
import type { SessionState } from "./session/projection.js";
import { spendOf } from "./spend.js";
import { toolNamed, toolOfModel } from "./thread-run.js";
import { checkingNow, type CheckingNow } from "./checking-now.js";
import { leavesMore } from "./keep-going.js";
import type { Rehearsal } from "./thread-combine.js";
import type { CombineState } from "./thread-split.js";
import { MAIN_LANE, type EngineTool, type EventBody, type SessionEvent } from "./types.js";

/** Linked threads one group runs at once on this computer (groups.ts runningRoom): from its memory and cores, read once. */
const ROOM = runningRoom(totalmem() / 2 ** 30, cpus().length);

/**
 * Spec 31 phase 3, the running part: Friday's watcher over each group of linked threads, with no model calls (section 4, jobs 4 to 7).
 * Woken by the threads' own events (hear) and on a slow tick, it reads the record and:
 *
 * - starts each waiting task once the threads it waits on are done, three at most at once, never past the budget's pause;
 * - pauses new starts at 80% of the group's budget, and asks the person;
 * - notes each child's end once and wakes the parent's driver once per end, batched within fifteen seconds;
 * - runs the project's checks itself, once, on a child that said done with nothing behind it;
 * - climbs the escalation ladder on a failed check: the child retries once, then the parent's driver, then the person;
 * - raises a child quiet past fifteen minutes, or running with no file change past forty, once, to the person's Needs you;
 * - notes a file one child changed that another owns, once, as a quiet line; wakes the parent's driver (batched) only when the owner
 *   changed it too and one of the two still works;
 * - once every task is done, keeps the end check: each thread's check as it actually ran, and the order to merge them in.
 *
 * It never sends a finished task on (job 7): only its end is ever noted. What it opens, where, and on which machine is GroupDeps.open's.
 */

export interface GroupDeps {
  state(sid: string): Promise<SessionState>;
  events(sid: string): Promise<SessionEvent[]>;
  /**
   * The thread was deleted (or closed some way that didn't unlink it): its state reads back blank, so without this it stayed in its
   * parent's group as "Working" for good and still owned its files (Arun, 2026-12-15, the edai400 fork). Absent in tests.
   */
  gone?(sid: string): Promise<boolean>;
  /** Kept in `sid`'s log as Friday. */
  append(sid: string, body: EventBody, lane?: string): Promise<{ ok: boolean }>;
  /** A Friday instruction to `lane` of `sid`, and its agent woken. */
  instruct(sid: string, lane: string, text: string): Promise<boolean>;
  /**
   * Opens a task's thread under `parent`: a new session filed under it (options.parent), its own copy of the code, its one agent on
   * `tool` (the split's, else the parent driver's), its brief as given, and thread.started kept in the parent. Returns the new sid.
   * Spec 32 seam: where the thread runs is this call's to decide.
   */
  open(parent: string, task: GroupTask, o: { brief: string; tool?: EngineTool }): Promise<string>;
  /** Stops a thread's running turn, as its own Stop does. */
  stop(sid: string): Promise<void>;
  /** Whether the person is Away now, and whether this parent's project lets splits start on their own then. */
  away(): Promise<boolean>;
  autoOn(parent: string): Promise<boolean>;
  /** The project's Ship when green (thread-combine.ts ship): Friday's own Bring together opens a pull request and sees its CI through. */
  shipOn?(parent: string): Promise<boolean>;
  setShip?(parent: string, on: boolean): Promise<void>;
  /** Starts a proposed split, as the person's Start does (app.ts split.act). */
  startSplit(parent: string, id: string): Promise<void>;
  /**
   * The finished threads merged in a hidden copy off the parent's folder and checked there in the background (thread-combine.ts
   * rehearse): Bring together then finds them checked. Absent in tests.
   */
  rehearse?(parent: string, threads: { title: string; cwd: string }[]): Promise<Rehearsal>;
  /**
   * Brings these finished threads together onto the parent's branch, as Bring together does, committed by itself once merged (the parent's agent checks it)
   * (app.ts split.act bring, auto). Absent in tests.
   */
  bring?(parent: string, sids: string[], split?: string): Promise<unknown>;
  /** The project's check commands in the parent's folder (thread-combine.ts checkCommands), named in each thread's brief. */
  checkCommands?(parent: string): Promise<string[]>;
  /** A coding tool that is here and isn't `not`, for Try another tool; null when there is none. */
  otherTool(parent: string, not: EngineTool | undefined): Promise<EngineTool | null>;
  /** Turns the project's "start splits on their own while Away" on or off. */
  setAuto(parent: string, on: boolean): Promise<void>;
  /**
   * The parents with a group, kept across restarts: the watcher knew them only in memory, so after Friday restarted a thread gone quiet
   * (no events of its own to wake it) was never raised until someone opened its parent (the review walk). Absent in tests.
   */
  keep?: { add(sid: string): Promise<void>; drop(sid: string): Promise<void>; all(): Promise<string[]> };
  /**
   * This computer is overloaded now (load above its cores; check-queue.ts overloaded): a group with a thread running starts no more
   * until it eases. Absent in tests.
   */
  busy?(): boolean;
  /** Shorter waits for the e2e walk (FRIDAY_GROUP_QUIET_MS and so on): the spec's own otherwise. */
  waits?: { quiet?: number; noChange?: number; batch?: number; tick?: number; claim?: number; /** After a start, before the kept groups are looked at. */ recall?: number };
}

/** The files a thread changed itself, by its own edits (projection.ts wrote), among what its folder has changed now, relative to it. */
export function ownFiles(s: SessionState, lane: string): string[] {
  const e = s.engines[lane];
  const root = [e?.cwd ?? "", ...(e?.root && e.root !== e.cwd ? [e.root] : [])];
  const wrote = new Set((s.wrote?.[lane] ?? []).map((p) => relTo(root, p)));
  return (s.diffs[lane]?.files ?? []).map((f) => relTo(root, f.path)).filter((p) => wrote.has(p));
}

/** A child's facts for the watcher, from its own record. */
export function factsOf(sid: string, title: string, state: SessionState, events: readonly SessionEvent[]): ChildFacts & { lane: string; size: number } {
  const lane = driverLane(state);
  const on = (e: SessionEvent) => (e.lane ?? MAIN_LANE) === lane;
  // A linked thread's turn that ended as done, its last words leaving nothing more and asking nothing, is finished, whatever words it
  // used: one that described its work ("The actions row is rendered by…") read Idle here while the sidebar ticked it done, and then
  // "quiet for 15 minutes without finishing" (Arun, 2026-12-14: "the linked threads and stuff are bugged ... idk what this means").
  const t = ((r) => {
    if (r.state !== "idle" || r.endSeq === undefined) return r;
    const end = events.find((e) => e.seq === r.endSeq);
    if (end?.body.type !== "run.ended" || end.body.outcome !== "done") return r;
    const start = events.findLast((e) => e.seq < end.seq && on(e) && e.body.type === "run.started")?.seq ?? 0;
    const said = events.findLast((e) => e.seq > start && e.seq < end.seq && on(e) && e.body.type === "agent.message" && !!e.body.text.trim());
    const text = said?.body.type === "agent.message" ? said.body.text : "";
    return text && !leavesMore(text) ? { state: "done-unchecked" as TaskState, endSeq: r.endSeq } : r;
  })(((r) => {
    // Its own suite still running in the background since its turn ended ("Now waiting on the suite; I'll be woken"): still at work,
    // so the group neither counts it finished nor calls it quiet until the suite is heard to end (Arun, 2026-12-14).
    const c = r.state !== "running" ? checkingNow(events, lane) : null;
    return c?.by === "agent" ? { state: "running" as TaskState } : r;
  })(taskState(state, events, lane)));
  const run = events.findLast((e) => on(e) && e.body.type === "run.started");
  const change = events.findLast((e) => on(e) && e.body.type === "agent.diff" && e.body.files.length > 0);
  const files = state.diffs[lane]?.files ?? [];
  return {
    sid,
    title,
    lane,
    state: t.state,
    ...(t.endSeq !== undefined ? { endSeq: t.endSeq } : {}),
    lastAt: events.at(-1)?.ts ?? 0,
    ...(t.state === "running" && run ? { runAt: run.ts } : {}),
    ...(change ? { changeAt: change.ts } : {}),
    changed: files.map((f) => f.path),
    size: files.reduce((n, f) => n + (f.additions || 0) + (f.deletions || 0), 0),
  };
}

/** One task as the strip shows it (routes/group.ts GET). */
export interface StripTask {
  title: string;
  does: string;
  after: string[];
  owns: string[];
  sid?: string;
  invite?: string;
  tool?: string;
  /** Where it stands: a TaskState, or "waiting" for a task not started yet. */
  state: TaskState | "waiting";
  /** For a waiting task, why: "After Rates", "Queued", "Paused". */
  waits?: string;
  /** When its running turn began, for the live clock. */
  since?: number;
  spent: number;
  files: number;
  /** Its branch, and the lines its change adds and takes out (Orca's card: branch and changes on each workspace). */
  branch?: string;
  add?: number;
  del?: number;
  /** In the parent's own worktree. */
  shared?: boolean;
  /** It has ended a turn (so idle means quiet, not starting). */
  ended?: boolean;
  /** Its work being checked now, its turn over (checking-now.ts): by Friday or by its own suite, since when. */
  checking?: CheckingNow;
}

export interface GroupView {
  /** This thread leads a group (it started linked threads). */
  tasks: StripTask[];
  budget: number | null;
  spent: number;
  paused: boolean;
  auto: boolean;
  /** Ship when green is on for its project. */
  ship?: boolean;
  open: Group["open"];
  ended: Group["ended"];
  /** The merge order as it stands, by sid (job 5). */
  order: string[];
  /** This thread is a linked thread: its parent, to name in its header. */
  parent?: { sid: string; title: string; invite?: string };
  /**
   * The threads working in this thread's own worktree with it (a shared linked thread and its parent, or the parent's shared children):
   * Details' Workspace lists them, each with where it stands (Arun's go, 2026-12-14: shared worktrees).
   */
  sharing: { sid: string; title: string; invite?: string; state: TaskState | "waiting"; /** Something of it waits on the person. */ needs?: boolean }[];
  /**
   * A linked thread's view: its siblings' sids, and whether their group is still going (a task waiting to start, or not every task
   * finished). The page keeps reading while it is, and a sibling the sidebar hasn't filed yet is filed: a thread that waits on
   * another started while the person looked at a finished sibling, and never reached the sidebar (phase 3's failing shared step).
   */
  family?: { sids: string[]; open: boolean };
  /**
   * The merge bringing this thread's linked threads together, as it is now (thread-combine.ts live): its state and how many threads are
   * in; null when none is going. Absent where the server doesn't say, and the page reads the chat's last merge card instead.
   */
  bringing?: { state: CombineState; merged: number; of: number } | null;
}

/**
 * The threads Friday brings together by itself once a group ends, in merge order: each with work of its own (it changed files), never
 * one that works in the parent's own folder (shared), which has nothing of its own to merge.
 */
export function toBring(tasks: readonly { sid?: string; shared?: boolean }[], rows: readonly { sid: string; files: number }[], order: readonly string[]): string[] {
  const own = new Set(tasks.filter((t) => t.sid && !t.shared).map((t) => t.sid));
  return order.filter((sid) => own.has(sid) && (rows.find((r) => r.sid === sid)?.files ?? 0) > 0);
}

export class GroupWatch {
  private soon = new Map<string, NodeJS.Timeout>();
  /** When each pending look is due: a sooner one replaces a later (a check that landed waited out the grace timer). */
  private due = new Map<string, number>();
  private busy = new Set<string>();
  private again = new Set<string>();
  /** Parents with a group, for the tick. */
  private known = new Set<string>();
  /** Children's ends waiting to wake their parent's driver, batched. */
  private ends = new Map<string, { list: Parameters<typeof wakeText>[0][number][]; timer: NodeJS.Timeout }>();
  private settles = new Map<string, { list: Clash[]; timer: NodeJS.Timeout }>();
  private parentOf = new Map<string, string | null>();
  private tick: NodeJS.Timeout | null = null;

  constructor(private d: GroupDeps) {}

  /** The slow tick (60 s, section 4 job 4): quiet and stuck threads are noticed even when nothing happens in them. */
  start(): void {
    if (this.tick) return;
    // The groups known before a restart: each looked at once, a little after the start (the lanes that were going come back first).
    void this.d.keep
      ?.all()
      .then((list) => list.forEach((p, i) => (this.track(p), this.schedule(p, (this.d.waits?.recall ?? 10_000) + i * 500))))
      .catch(() => {});
    this.tick = setInterval(() => {
      for (const p of this.known) this.schedule(p, 0);
    }, this.d.waits?.tick ?? 60_000);
    this.tick.unref?.();
  }

  stopAll(): void {
    if (this.tick) clearInterval(this.tick);
    for (const t of this.soon.values()) clearTimeout(t);
    for (const e of this.ends.values()) clearTimeout(e.timer);
  }

  /** A parent with a group: watched on the tick, and remembered for after a restart. */
  private track(parent: string): void {
    if (this.known.has(parent)) return;
    this.known.add(parent);
    void this.d.keep?.add(parent).catch(() => {});
  }

  /** Every event this node wrote: a child's or a parent's that can change its group. */
  hear(sid: string, ev: { body: EventBody }): void {
    const t = ev.body.type;
    if (t === "session.updated") this.parentOf.delete(sid);
    if (t === "split.proposed") return void this.auto(sid, ev.body.type === "split.proposed" ? ev.body.id : "").catch(() => {});
    if (t === "split.answered" || t === "thread.started" || t === "group.budget" || t === "group.resumed") {
      this.track(sid);
      return this.schedule(sid);
    }
    if (t === "agent.message") return void this.claim(sid, ev as { body: Extract<EventBody, { type: "agent.message" }>; lane?: string }).catch((e) => console.error("[groups] claim", e));
    if (t !== "run.ended" && t !== "run.started" && t !== "proof.verdict" && t !== "repo.checked" && t !== "agent.diff" && t !== "engine.approval" && t !== "session.created") return;
    void this.parent(sid).then((p) => p && (this.track(p), this.schedule(p, t === "agent.diff" ? 3000 : 1200)));
  }

  /** Claims told, by thread, file and the thread holding it: how many times, so a second is the person's. */
  private claimed = new Map<string, number>();

  /**
   * File claims in a shared worktree: an edit step by a thread on a file another live thread of its group, in the same worktree, has
   * changed and not committed. After a moment (it may have only read it), if the other's change is still there, its agent is told to
   * wait or work elsewhere; a second time on the same file, the person is asked. Nothing is overwritten unseen.
   */
  /**
   * Before a write (Claude Code's PreToolUse hook, runner/tool-hooks.ts guardSettings): the thread of this group, sharing this worktree,
   * that has `path` changed and not committed, or null. The write is then refused before it happens, with that thread named.
   */
  async claimHolder(sid: string, path: string): Promise<string | null> {
    const root = (await this.parent(sid)) ?? sid;
    const g = groupOf(await this.d.events(root).catch(() => [] as SessionEvent[]));
    const shared = g.tasks.filter((t) => t.shared && t.sid).map((t) => ({ sid: t.sid!, title: t.title }));
    if (!shared.length) return null;
    const members = [{ sid: root, title: (await this.d.state(root)).title }, ...shared];
    if (!members.some((m) => m.sid === sid)) return null;
    const me = await this.d.state(sid);
    const e = me.engines[driverLane(me)];
    const file = relTo([e?.cwd ?? "", ...(e?.root && e.root !== e.cwd ? [e.root] : [])], path);
    for (const m of members) {
      if (m.sid === sid) continue;
      const st = await this.d.state(m.sid).catch(() => null);
      if (st && ownFiles(st, driverLane(st)).includes(file)) {
        // Refused with the reason already: the edit step's note after it would say it twice.
        this.denied.set(`${sid}|${file}`, Date.now());
        return m.title;
      }
    }
    return null;
  }
  /** Writes the guard refused, by "sid|file", when: the edit step's claim note skips them for two minutes. */
  private denied = new Map<string, number>();

  private async claim(sid: string, ev: { body: Extract<EventBody, { type: "agent.message" }>; lane?: string }): Promise<void> {
    if (!ev.body.toolCalls?.length) return;
    const root = (await this.parent(sid)) ?? sid;
    const rootEvents = await this.d.events(root).catch(() => [] as SessionEvent[]);
    const g = groupOf(rootEvents);
    const shared = g.tasks.filter((t) => t.shared && t.sid).map((t) => ({ sid: t.sid!, title: t.title }));
    if (!shared.length) return;
    const rootState = await this.d.state(root);
    const members = [{ sid: root, title: rootState.title }, ...shared];
    if (!members.some((m) => m.sid === sid)) return;
    const me = await this.d.state(sid);
    const lane = driverLane(me);
    if ((ev.lane ?? MAIN_LANE) !== lane) return;
    const e = me.engines[lane];
    const files = editedPaths(ev.body.toolCalls, [e?.cwd ?? "", ...(e?.root && e.root !== e.cwd ? [e.root] : [])]);
    if (!files.length) return;
    const holder = async (file: string) => {
      for (const m of members) {
        if (m.sid === sid) continue;
        const st = await this.d.state(m.sid).catch(() => null);
        if (st && ownFiles(st, driverLane(st)).includes(file)) return m;
      }
      return null;
    };
    for (const file of files) {
      if (Date.now() - (this.denied.get(`${sid}|${file}`) ?? 0) < 120_000) continue;
      const other = await holder(file);
      if (!other) continue;
      await new Promise((r) => setTimeout(r, this.d.waits?.claim ?? CLAIM_WAIT_MS));
      if (!(await holder(file))) continue;
      const key = `${sid}|${file}|${other.sid}`;
      const n = (this.claimed.get(key) ?? 0) + 1;
      this.claimed.set(key, n);
      await this.d.append(root, { type: "group.watch", sid, title: members.find((m) => m.sid === sid)!.title, kind: "claim", detail: `${file} · ${other.title}` });
      if (n === 1) await this.d.instruct(sid, lane, claimText(file, other.title));
      // Again: told plainly to leave it to the thread that has it, never put to the person (Arun, 2026-12-14: fully autonomous).
      else if (n === 2) await this.d.instruct(sid, lane, `${claimText(file, other.title)} Leave ${file} to "${other.title}" and finish the rest of your task; say in your last message what you needed changed there.`);
    }
  }

  /** The parent of a linked thread, kept once read. */
  private async parent(sid: string): Promise<string | null> {
    if (this.parentOf.has(sid)) return this.parentOf.get(sid)!;
    const p = (await this.d.state(sid).catch(() => null))?.options.parent ?? null;
    this.parentOf.set(sid, p);
    return p;
  }

  /** A pass over this parent's group soon; passes asked for while one runs come after it, once. */
  schedule(parent: string, ms = 1200): void {
    const at = Date.now() + ms;
    if (this.soon.has(parent)) {
      if ((this.due.get(parent) ?? 0) <= at) return;
      clearTimeout(this.soon.get(parent)!);
    }
    this.due.set(parent, at);
    const t = setTimeout(() => {
      this.soon.delete(parent);
      this.due.delete(parent);
      void this.pass(parent).catch((e) => console.error("[groups]", e));
    }, ms);
    t.unref?.();
    this.soon.set(parent, t);
  }

  /**
   * A split proposed while the person is Away, in a project set to start splits on their own: started, unless its group is paused.
   * Linked threads have no budget since 504f5e8f5 (Arun, 2026-12-14), so one is no longer waited on: none ever was set, and no split
   * started while Away (e2e/local-orchestration-away.spec.ts).
   */
  private async auto(parent: string, id: string): Promise<void> {
    if (!id || !(await this.d.away()) || !(await this.d.autoOn(parent))) return;
    const g = groupOf(await this.d.events(parent));
    if (g.paused) return;
    await this.d.startSplit(parent, id);
  }

  /** The group's view, for the strip (routes/group.ts): each task's state, budget and spend, and what waits on the person. */
  async view(sid: string): Promise<GroupView> {
    const [state, events] = await Promise.all([this.d.state(sid), this.d.events(sid)]);
    const g = await this.heal(sid, groupOf(events));
    const out: GroupView = { tasks: [], budget: g.budget, spent: 0, paused: !!g.paused, auto: await this.d.autoOn(sid).catch(() => false), ship: (await this.d.shipOn?.(sid).catch(() => false)) ?? false, open: g.open, ended: g.ended, order: [], sharing: [] };
    if (state.options.parent) {
      const [p, pEvents] = await Promise.all([this.d.state(state.options.parent).catch(() => null), this.d.events(state.options.parent).catch(() => [] as SessionEvent[])]);
      if (p) {
        out.parent = { sid: p.id, title: p.title };
        // Shared with its parent: the parent and its other shared children, each where it stands.
        const pg = groupOf(pEvents);
        out.family = { sids: pg.tasks.flatMap((t) => (t.sid && t.sid !== sid ? [t.sid] : [])), open: isGroup(pg) && (pg.tasks.some((t) => !t.sid) || !pg.ended) };
        if (pg.tasks.some((t) => t.sid === sid && t.shared)) {
          out.sharing.push({ sid: p.id, title: p.title, state: taskState(p, pEvents, driverLane(p)).state, ...(Object.keys(p.groupAsks ?? {}).length ? { needs: true } : {}) });
          for (const t of pg.tasks) {
            if (!t.shared || !t.sid || t.sid === sid) continue;
            const [ts, te] = await Promise.all([this.d.state(t.sid).catch(() => null), this.d.events(t.sid).catch(() => [] as SessionEvent[])]);
            if (ts) out.sharing.push({ sid: t.sid, title: t.title, ...(t.invite ? { invite: t.invite } : {}), state: taskState(ts, te, driverLane(ts)).state });
          }
        }
      }
    }
    if (!isGroup(g)) return out;
    this.track(sid);
    const kids = await this.children(g);
    const stateOf = (s: string) => kids.get(s)?.facts.state;
    const ended = (s: string) => kids.get(s)?.facts.endSeq !== undefined;
    const busy = this.d.busy?.() === true && runningCount(g, stateOf, ended) > 0;
    for (const t of g.tasks) {
      const k = t.sid ? kids.get(t.sid) : undefined;
      // What the record says, with Friday's own check of its last end over a "done" with nothing behind it (group.checked): one state
      // for the strip and for Details' Workspace, which read "Done" beside the strip's "Checks failed".
      const st: StripTask["state"] = k ? (k.facts.state === "done-unchecked" && g.checked.findLast((c) => c.sid === t.sid && c.endSeq === k.facts.endSeq)?.ok === false ? "failed-check" : k.facts.state) : "waiting";
      out.tasks.push({
        title: t.title,
        does: t.does,
        after: t.after,
        owns: t.owns,
        ...(t.sid ? { sid: t.sid } : {}),
        ...(t.invite ? { invite: t.invite } : {}),
        // Not started yet: the tool it will start on (what it asked for, else this thread's own), so a queued row shows its tool's mark.
        ...((x) => (x ? { tool: x } : {}))(t.tool || toolNamed(t.ask?.tool) || toolOfModel(t.ask?.model) || state.engines[driverLane(state)]?.tool),
        state: st,
        ...(!k ? { waits: ((w) => (busy && w.startsWith("Queued") ? "Queued · this computer is busy" : w))(waitingWord(g, t, stateOf, ROOM, ended)) } : {}),
        // It has ended a turn: "Idle", never "Starting", when it went quiet without saying it was done.
        ...(k?.facts.endSeq ? { ended: true } : {}),
        ...((c) => (c ? { checking: c } : {}))(k ? checkingNow(k.events, k.facts.lane) : null),
        ...(k?.facts.runAt ? { since: k.facts.runAt } : {}),
        spent: k?.spent ?? 0,
        files: k?.facts.changed.length ?? 0,
        ...(k?.state.engines[k.facts.lane]?.branch ? { branch: k.state.engines[k.facts.lane]!.branch! } : {}),
        ...(k ? lines(k.state.diffs[k.facts.lane]?.files) : {}),
        ...(t.shared ? { shared: true } : {}),
      });
      if (t.shared && t.sid) out.sharing.push({ sid: t.sid, title: t.title, ...(t.invite ? { invite: t.invite } : {}), state: st });
    }
    out.spent = [...kids.values()].reduce((n, k) => n + k.spent, 0);
    out.order = mergeOrder(g.tasks.flatMap((t) => (t.sid && kids.get(t.sid) ? [{ sid: t.sid, title: t.title, after: t.after, size: kids.get(t.sid)!.facts.size }] : [])));
    return out;
  }

  /**
   * A linked thread whose session is gone leaves the group, as a close unlinks it: thread.unlinked kept in the parent once, so the
   * group, the panel, the ownership notes and Bring together all stop counting it. Returns the group without it.
   */
  private async heal(parent: string, g: Group): Promise<Group> {
    if (!this.d.gone) return g;
    const gone = (await Promise.all(g.tasks.map(async (t) => (t.sid && (await this.d.gone!(t.sid).catch(() => false)) ? t : null)))).filter((t): t is GroupTask => !!t);
    if (!gone.length) return g;
    for (const t of gone) await this.d.append(parent, { type: "thread.unlinked", sid: t.sid!, title: t.title });
    return { ...g, tasks: g.tasks.filter((t) => !gone.includes(t)) };
  }

  /** Each started child's facts, events and spend. */
  private async children(g: Group): Promise<Map<string, { facts: ReturnType<typeof factsOf>; events: SessionEvent[]; state: SessionState; spent: number }>> {
    const out = new Map<string, { facts: ReturnType<typeof factsOf>; events: SessionEvent[]; state: SessionState; spent: number }>();
    await Promise.all(
      g.tasks.map(async (t) => {
        if (!t.sid) return;
        const [state, events] = await Promise.all([this.d.state(t.sid).catch(() => null), this.d.events(t.sid).catch(() => [] as SessionEvent[])]);
        if (!state) return;
        const lanes = [MAIN_LANE, ...state.lanes.map((l) => l.id)];
        const spent = spendOf([{ sid: t.sid, lanes, events, engines: state.engines }], 0).usd;
        out.set(t.sid, { facts: factsOf(t.sid, t.title, state, events), events, state, spent });
      }),
    );
    return out;
  }

  /** One look at a parent's group: everything the watcher does, in order. */
  async pass(parent: string): Promise<void> {
    if (this.busy.has(parent)) return void this.again.add(parent);
    this.busy.add(parent);
    try {
      await this.look(parent);
    } finally {
      this.busy.delete(parent);
      if (this.again.delete(parent)) this.schedule(parent, 500);
    }
  }

  private async look(parent: string): Promise<void> {
    const [pState, pEvents] = await Promise.all([this.d.state(parent), this.d.events(parent)]);
    if (!codeThread(pState)) return;
    let g = groupOf(pEvents);
    if (!isGroup(g)) return;
    g = await this.heal(parent, g);
    // Long finished (its end check kept, nothing asked, nothing new for a week): off the tick and the kept list.
    if (g.ended && !g.open.length && Date.now() - (pEvents.at(-1)?.ts ?? 0) > 7 * 86_400_000) {
      this.known.delete(parent);
      return void this.d.keep?.drop(parent).catch(() => {});
    }
    this.track(parent);
    const kids = await this.children(g);
    const now = Date.now();
    const note = (sid: string, title: string, kind: Parameters<typeof watchNote>[2], extra: { detail?: string; endSeq?: number } = {}) => this.d.append(parent, watchNote(sid, title, kind, extra));

    // The budget: new starts pause at 80% of it, and the person is asked once.
    const spent = [...kids.values()].reduce((n, k) => n + k.spent, 0);
    if (g.budget && !g.paused && budgetState(spent, g.budget).pause) {
      await this.d.append(parent, { type: "group.paused", spent, budget: g.budget });
      await this.d.append(parent, { type: "group.escalated", id: randomBytes(4).toString("hex"), kind: "budget", title: pState.title, what: `${Math.round((spent / g.budget) * 100)}% of the ${usd(g.budget)} budget is spent, so no new linked thread starts. The ones running finish their turn.` });
      g = groupOf(await this.d.events(parent));
    }

    const pLane = driverLane(pState);

    // Waiting tasks whose threads they wait on are done: started, as many at once as this computer has room for (runningRoom).
    // A wait counts done-unchecked as finished, so nothing here needs a check's verdict.
    g = groupOf(await this.d.events(parent));
    const fresh = await this.children(g);
    const stateOf = (s: string) => fresh.get(s)?.facts.state;
    const ended = (s: string) => fresh.get(s)?.facts.endSeq !== undefined;
    const tasksOfSplit = (split: string) => g.tasks.filter((x) => x.split === split);
    // Side by side, not one after another: each one's copy is made while the others' are (git's own adds stay in their per-repository
    // line, and a port block is reserved at once in stack.ts), so a split's threads all run within about a second of Start. Each brief
    // names the project's own check commands (checks-v2: threads prove their own work).
    const commands = (await this.d.checkCommands?.(parent).catch(() => [])) ?? [];
    // An overloaded computer starts no more while one of the group's threads runs (Arun, 2026-12-15: "Hold off heavy work when the
    // machine is overloaded"; the load reached 116 on 2026-12-14): the tick looks again each minute. With none running, one starts anyway.
    const busy = this.d.busy?.() === true && runningCount(g, stateOf, ended) > 0;
    await Promise.all(
      (busy ? [] : startable(g, stateOf, ROOM, ended)).map((t) => {
        const brief = childBrief(t, tasksOfSplit(t.split), { title: pState.title, asker: laneName(pState, pLane), sid: parent }, commands);
        return this.d.open(parent, t, { brief }).catch(async (e: Error) => {
          await note("", t.title, "cut", { detail: `didn't start: ${e.message.slice(0, 160)}` });
        });
      }),
    );

    const waits = { ...(this.d.waits?.quiet ? { quiet: this.d.waits.quiet } : {}), ...(this.d.waits?.noChange ? { noChange: this.d.waits.noChange } : {}) };
    /** A thread finished this pass: the finished ones are merged together in the background (roll). */
    let rolled = false;

    for (const t of g.tasks) {
      const k = t.sid ? kids.get(t.sid) : undefined;
      if (!k) continue;
      for (const act of watchChild(k.facts, g, now, waits)) {
        if (act.kind === "finished") {
          // No check per thread (Arun, 2026-12-15: "get rid of the checks we have in general after each turn and only do one big check
          // when we are bringing everything in"): the whole suite runs once, on the merged work, at Bring together. So one thread's
          // check no longer holds the group's other work (starts, stalls) for as long as the suite takes.
          await note(k.facts.sid, t.title, "finished", { endSeq: act.endSeq });
          await this.d.append(parent, { type: "group.update", sid: k.facts.sid, title: t.title, state: k.facts.state, text: capBack(lastSaid(k.events), 600, "in the thread"), files: k.facts.changed.length, ...(t.tool ? { tool: t.tool } : {}), ...(t.invite ? { invite: t.invite } : {}), ...(t.shared ? { shared: true as const } : {}) });
          this.ended(parent, pLane, { title: t.title, state: k.facts.state, files: k.facts.changed.length, said: lastSaid(k.events), check: endCheckOf(k.events, act.endSeq).note.replace(/^Checked when brought together$/, "") });
          rolled = true;
        } else if (act.kind === "failed") {
          const v = k.events.findLast((e) => e.body.type === "proof.verdict" && e.body.run === act.endSeq);
          // Friday's own check already sent it back to the same agent: that is its retry (step 1). One loop: for a split's thread Friday
          // sends back only that once (verdict.ts decide `group`), and the parent's hint and the person come from here.
          const sent = v?.body.type === "proof.verdict" && !!v.body.sent;
          await this.failed(parent, pLane, g, t, k, act.endSeq, failureOf(k.events, act.endSeq), sent);
        } else if (act.kind === "blocked" || act.kind === "cut") {
          await note(k.facts.sid, t.title, act.kind, { endSeq: act.endSeq });
          await this.d.append(parent, { type: "group.update", sid: k.facts.sid, title: t.title, state: k.facts.state, text: capBack(lastSaid(k.events) || (act.kind === "cut" ? "It stopped short." : "It's waiting on you."), 600, "in the thread"), files: k.facts.changed.length, ...(t.tool ? { tool: t.tool } : {}), ...(t.invite ? { invite: t.invite } : {}), ...(t.shared ? { shared: true as const } : {}) });
          this.ended(parent, pLane, { title: t.title, state: k.facts.state, files: k.facts.changed.length, said: lastSaid(k.events), check: "" });
        } else if (act.kind === "quiet" || act.kind === "stuck") {
          const mins = Math.max(1, Math.round((now - act.since) / 60_000));
          const said = lastSaid(k.events);
          const why: StallWhy = act.kind === "stuck" ? "slow" : k.facts.endSeq === undefined ? "silent" : /\?\s*$/.test(lastLine(said)) ? "asked" : "stopped";
          const what = stallWords(why, t.title, mins, said);
          await note(k.facts.sid, t.title, act.kind, { detail: what });
          // Handled by Friday, never put to the person (Arun, 2026-12-14: "we shouldnt even get these messages everything needs to be
          // fully autonomous and the task fully completed").
          await this.carryOn(parent, pLane, g, t, k, why, what);
        } else if (act.kind === "crossover") {
          // Said as a quiet line in the parent's chat (group.watch), never a wake: the parent's agent is woken only when it must act.
          await note(k.facts.sid, t.title, "crossover", { detail: act.file });
        }
      }
    }

    // A crossed file the owner changed too, while one of them still works: the parent's agent settles how they fit, batched.
    for (const c of clashes(groupOf(await this.d.events(parent)), (s) => kids.get(s)?.facts)) {
      await note(c.by.sid, c.by.title, "settle", { detail: c.file });
      this.toSettle(parent, pLane, c);
    }
    // Two threads that changed the same file, owned by neither: a quiet line always, and the parent's agent woken while one still works.
    const rel = (k: { state: SessionState; facts: ReturnType<typeof factsOf> }) => {
      const e = k.state.engines[k.facts.lane];
      return { state: k.facts.state, changed: k.facts.changed.map((p) => relTo([e?.cwd ?? "", ...(e?.root && e.root !== e.cwd ? [e.root] : [])], p)) };
    };
    for (const c of overlaps(groupOf(await this.d.events(parent)), (s) => ((k) => (k ? rel(k) : undefined))(kids.get(s)))) {
      await note(c.by.sid, c.by.title, "settle", { detail: c.file });
      if (c.working.length) this.toSettle(parent, pLane, c);
    }

    // An ask about a quiet or stuck thread is moot once the thread goes on by itself (it said something, changed a file or ended
    // after the ask): it leaves Needs you, quietly, so the person never answers a question that has gone away.
    {
      const g2 = groupOf(await this.d.events(parent));
      const now2 = await this.children(g2);
      // (Quiet asks are kept as "stuck" too.) Also any whose thread now stands finished or at work: "quiet without finishing" stayed up beside a thread the
      // sidebar ticked done (Arun, 2026-12-14).
      for (const o of g2.open.filter((x) => x.kind === "stuck" && x.sid)) {
        const k = now2.get(o.sid!);
        if (k && (finishedState(k.facts.state) || k.facts.state === "running" || k.events.some((e) => e.ts > o.ts && (e.body.type === "agent.message" || e.body.type === "agent.diff" || e.body.type === "run.ended"))))
          await this.d.append(parent, { type: "group.answered", id: o.id, choice: "moved" });
      }
    }

    // Read again for the end check: the checks above may have kept their verdicts (group.checked) since.
    g = groupOf(await this.d.events(parent));

    if (rolled) void this.roll(parent).catch((e: Error) => console.warn("[group] rehearse:", e.message));

    // Every task done: the end check, from the checks that actually ran, and the merge order. Kept again only after a newer end.
    const all = g.tasks.length > 0 && g.tasks.every((t) => t.sid && finishedState(stateOf(t.sid)));
    const lastEnd = Math.max(0, ...g.watched.filter((w) => w.kind === "finished").map((w) => w.seq));
    if (all && (!g.ended || g.ended.seq < lastEnd)) {
      const rows: EndRow[] = g.tasks.map((t) => {
        const k = fresh.get(t.sid!)!;
        const own = g.checked.findLast((c) => c.sid === t.sid && c.endSeq === k.facts.endSeq);
        return { sid: t.sid!, title: t.title, state: k.facts.state, check: endCheckOf(k.events, k.facts.endSeq, own), files: k.facts.changed.length };
      });
      const order = mergeOrder(g.tasks.map((t) => ({ sid: t.sid!, title: t.title, after: t.after, size: fresh.get(t.sid!)!.facts.size })));
      const splits = [...new Set(g.tasks.map((t) => t.split).filter(Boolean))];
      // Then brought together by Friday, not waiting on the person (Arun, 2026-12-15: "you will handle bringing them automatically no
      // longer waiting on user"): every thread with work of its own, in merge order.
      const sids = toBring(g.tasks, rows, order);
      // The same end check again, with nothing to bring in, is not kept again: a monitor thread that ends a turn every few minutes
      // re-posted the same End check card each time, nine times in one evening (2026-12-16, "Pi monitor" and "Pentest box").
      if (g.ended && !sids.length && sameEnd(g.ended, rows, order)) return;
      await this.d.append(parent, { type: "group.ended", rows, order, ...(splits.length === 1 ? { split: splits[0]! } : {}) });
      if (sids.length && this.d.bring) void this.d.bring(parent, sids, splits.length === 1 ? splits[0] : undefined).catch((e: Error) => console.warn("[group] bring together:", e.message));
    }
  }

  /**
   * The running merged branch (Arun, 2026-12-15: "Keep a running merged branch of finished threads, so Bring together becomes one
   * step"): the finished threads, in merge order, merged off the parent's own HEAD in a hidden copy as each one finishes, and kept on
   * friday/<its branch>-together (thread-combine.ts togetherBranch). Nothing is checked here: the parent's agent checks what Bring together lands.
   * A conflict is Bring together's to settle, with both sides' intent.
   */
  private async roll(parent: string): Promise<void> {
    if (!this.d.rehearse) return;
    const g = groupOf(await this.d.events(parent));
    const kids = await this.children(g);
    const done = g.tasks.flatMap((t) => {
      const k = t.sid ? kids.get(t.sid) : undefined;
      const cwd = k?.state.engines[k.facts.lane]?.cwd;
      return k && cwd && finishedState(k.facts.state) && !t.shared ? [{ sid: t.sid!, title: t.title, cwd, after: t.after, size: k.facts.size }] : [];
    });
    if (!done.length) return;
    const order = mergeOrder(done.map((x) => ({ sid: x.sid, title: x.title, after: x.after, size: x.size })));
    const threads = order.map((sid) => done.find((x) => x.sid === sid)!).filter(Boolean);
    await this.d.rehearse(parent, threads.map((x) => ({ title: x.title, cwd: x.cwd })));
  }

  /** A failed check, up the ladder: the child once, then the parent's driver, then the person. */
  private async failed(parent: string, pLane: string, g: Group, t: GroupTask, k: { facts: ReturnType<typeof factsOf>; events: SessionEvent[] }, endSeq: number, f: { command: string; tail: string }, sentBack = false): Promise<void> {
    const failures = g.watched.filter((w) => w.sid === k.facts.sid && w.kind === "failed").length + 1;
    await this.d.append(parent, watchNote(k.facts.sid, t.title, "failed", { endSeq, detail: f.command }));
    const step = ladder(failures);
    if (step === "retry") {
      if (!sentBack) {
        await this.d.instruct(k.facts.sid, k.facts.lane, retryText(f.command, f.tail));
        await this.d.append(parent, watchNote(k.facts.sid, t.title, "retried", { endSeq }));
      }
      return;
    }
    if (step === "parent") return void (await this.d.instruct(parent, pLane, parentAskText("failed", { title: t.title, sid: k.facts.sid, detail: `\`${f.command}\`\n${f.tail.split("\n").slice(-12).join("\n")}` })));
    // Past its own retry and the parent's hint: another tool, then the parent's agent finishes it. Never the person.
    await this.carryOn(parent, pLane, g, t, k, "failed", `"${t.title}" failed its checks ${failures} times: ${f.command}.`);
  }

  /**
   * A linked thread that stalled or keeps failing, seen through by Friday alone, on its own tool (Arun, 2026-12-14: "everything needs to
   * be fully autonomous and the task fully completed"; "dont switch to another tool if it stalls"). What it is told fits why it stands
   * still: one that asked something decides for itself, one that stopped with work left finishes it (three times at most), one that never
   * got going is woken, one working long without a file change gets one word (a long read is no stall). Past that, or a check that
   * still fails after the parent's hint, the parent's own agent finishes the task. Each step is a line in "How they worked it out".
   */
  private async carryOn(parent: string, pLane: string, g: Group, t: GroupTask, k: { facts: ReturnType<typeof factsOf>; events: SessionEvent[] }, why: StallWhy | "failed", what: string): Promise<void> {
    const sid = k.facts.sid;
    // Counted since it last finished: a thread that finishes and is woken again (a monitor, one sent more work) starts afresh. Counted
    // over its whole life, a monitor told to carry on three times in an hour, finishing between, had its parent told to finish its task
    // for it (2026-12-15 23:31, "Pi monitor").
    const since = Math.max(0, ...g.watched.filter((w) => w.sid === sid && w.kind === "finished").map((w) => w.seq));
    const tries = g.watched.filter((w) => w.sid === sid && w.seq > since && w.kind === "retried" && w.detail?.startsWith("carry on")).length;
    const most = why === "slow" ? 1 : why === "failed" ? 0 : CARRY_ON_MAX;
    if (tries < most) {
      const text =
        why === "asked" ? "Go with your best judgment on what you asked, and carry on until the task is fully done." :
        why === "slow" ? "You've worked a long while without changing a file. If you're stuck, take another approach; carry on until the task is fully done." :
        why === "silent" ? "Start on your task now and carry on until it is fully done." :
        "Carry on until the task is fully done: finish every part of it, then check your work.";
      if (await this.d.instruct(sid, k.facts.lane, text)) return void (await this.d.append(parent, watchNote(sid, t.title, "retried", { detail: `carry on: ${what}` })));
    }
    if (why === "slow") return; // Still at work: left to it.
    if (g.watched.some((w) => w.sid === sid && w.seq > since && w.kind === "woke" && w.detail?.startsWith("finish"))) return;
    await this.d.append(parent, watchNote(sid, t.title, "woke", { detail: `finish: ${what}` }));
    await this.d.instruct(parent, pLane, `The linked thread "${t.title}" couldn't finish its task (${what}). Finish it yourself here, fully, then check it${t.task ? `: ${t.task}` : "."}`);
  }

  /** The parent's driver now (orchestration.ts leadOf), for a wake held a while: `was` when it can't be read. */
  private async lead(parent: string, was: string): Promise<string> {
    return this.d.state(parent).then((s) => leadOf(s, was), () => was);
  }

  /** A clash for the parent's driver to settle, put toward one wake with any others found within the batch. */
  private toSettle(parent: string, lane: string, c: Clash): void {
    const was = this.settles.get(parent);
    if (was) return void was.list.push(c);
    const timer = setTimeout(() => {
      const b = this.settles.get(parent);
      this.settles.delete(parent);
      // To whoever drives the parent when the batch goes, not when it began: the person may have switched its tool in between.
      if (b?.list.length) void this.lead(parent, lane).then((to) => this.d.instruct(parent, to, settleText(b.list))).catch((x) => console.error("[groups] settle", x));
    }, this.d.waits?.batch ?? WAKE_BATCH_MS);
    timer.unref?.();
    this.settles.set(parent, { list: [c], timer });
  }

  /** A child's end, put toward waking the parent's driver once, with any others ending within the batch. */
  private ended(parent: string, lane: string, e: Parameters<typeof wakeText>[0][number]): void {
    const was = this.ends.get(parent);
    if (was) return void was.list.push(e);
    const timer = setTimeout(() => void this.wake(parent, lane).catch((x) => console.error("[groups] wake", x)), this.d.waits?.batch ?? WAKE_BATCH_MS);
    timer.unref?.();
    this.ends.set(parent, { list: [e], timer });
  }

  private async wake(parent: string, lane: string): Promise<void> {
    const b = this.ends.get(parent);
    this.ends.delete(parent);
    if (!b?.list.length) return;
    const g = groupOf(await this.d.events(parent));
    const kids = await this.children(g);
    const left = g.tasks.filter((t) => !t.sid || !finishedState(kids.get(t.sid)?.facts.state)).length - b.list.filter((x) => !finishedState(x.state)).length;
    // Only with something to do (groups.ts wakeNeeded): the rest is said by each thread's Update card.
    if (!wakeNeeded(b.list, Math.max(0, left))) return;
    const changes = g.tasks.some((t) => t.sid && !t.shared && (kids.get(t.sid)?.facts.changed.length ?? 0) > 0);
    await this.d.instruct(parent, await this.lead(parent, lane), wakeText(b.list, Math.max(0, left), changes));
    await this.d.append(parent, watchNote("", "", "woke", { detail: b.list.map((x) => x.title).join(", ") }));
  }

  /**
   * The person's answer to an escalation: Try another tool (a fresh thread for the task on another tool, the old one stopped), Take it
   * over (its turn stopped; the page opens it), raise the budget, keep it paused, or put it aside.
   */
  async answer(parent: string, id: string, choice: "tool" | "takeover" | "raise" | "stop" | "dismiss" | "decide" | "go", o: { usd?: number } = {}): Promise<{ ok: true; sid?: string } | { ok: false; error: string }> {
    // Claimed before anything is awaited: two quick presses both found it open, and Try another tool opened two threads.
    const claim = `${parent}:${id}`;
    if (this.answering.has(claim)) return { ok: false, error: "That was already answered." };
    this.answering.add(claim);
    try {
      return await this.answerOnce(parent, id, choice, o);
    } finally {
      this.answering.delete(claim);
    }
  }
  private answering = new Set<string>();

  private async answerOnce(parent: string, id: string, choice: "tool" | "takeover" | "raise" | "stop" | "dismiss" | "decide" | "go", o: { usd?: number }): Promise<{ ok: true; sid?: string } | { ok: false; error: string }> {
    const g = groupOf(await this.d.events(parent));
    const e = g.open.find((x) => x.id === id);
    if (!e) return { ok: false, error: "That was already answered." };
    if (choice === "raise") {
      const usdNow = o.usd && o.usd > 0 ? o.usd : (g.budget ?? 0) * 2;
      if (!usdNow) return { ok: false, error: "Say the new budget." };
      await this.d.append(parent, { type: "group.budget", usd: usdNow });
      await this.d.append(parent, { type: "group.resumed" });
    }
    let opened: string | undefined;
    // Let it decide (it asked) or Keep it going (it stopped short): a word to the thread, which carries on in place.
    if (choice === "decide" || choice === "go") {
      if (!e.sid) return { ok: false, error: "That thread isn't in the group any more." };
      const child = await this.d.state(e.sid);
      const sent = await this.d.instruct(e.sid, driverLane(child), choice === "decide" ? "Go with your best judgment on what you asked, and carry on until the task is done." : "Carry on until the task is done.");
      if (!sent) return { ok: false, error: "It couldn't be reached. Open it to see why." };
    }
    if (choice === "tool" || choice === "takeover") {
      const t = g.tasks.find((x) => x.sid === e.sid);
      if (!t?.sid) return { ok: false, error: "That thread isn't in the group any more." };
      await this.d.stop(t.sid);
      if (choice === "tool") {
        const tool = await this.d.otherTool(parent, t.tool as EngineTool | undefined);
        if (!tool) return { ok: false, error: "No other coding tool is set up on this computer." };
        const pState = await this.d.state(parent);
        const brief = `${childBrief(t, g.tasks.filter((x) => x.split === t.split), { title: pState.title, asker: laneName(pState, driverLane(pState)), sid: parent })}\n\nAn earlier try at this, on another tool, didn't get there: ${e.what}`;
        opened = await this.d.open(parent, { ...t, tool }, { brief, tool });
        await this.d.append(parent, watchNote(t.sid, t.title, "replaced", { detail: `${t.tool ?? "its tool"} → ${tool}` }));
      } else opened = t.sid;
    }
    await this.d.append(parent, { type: "group.answered", id, choice });
    this.schedule(parent, 300);
    return { ok: true, ...(opened ? { sid: opened } : {}) };
  }

  /** The project's "start splits on their own while Away". */
  setAuto(parent: string, on: boolean): Promise<void> {
    return this.d.setAuto(parent, on);
  }

  /** The project's Ship when green, and turning it on or off. */
  async shipOn(parent: string): Promise<boolean> {
    return (await this.d.shipOn?.(parent).catch(() => false)) ?? false;
  }
  async setShip(parent: string, on: boolean): Promise<void> {
    if (!this.d.setShip) throw new Error("Ship when green isn't here.");
    await this.d.setShip(parent, on);
  }

  /** The person changed the group's budget: new starts go again when it is under the pause. */
  async setBudget(parent: string, usd: number): Promise<void> {
    await this.d.append(parent, { type: "group.budget", usd });
    const g = groupOf(await this.d.events(parent));
    const spent = [...(await this.children(g)).values()].reduce((n, k) => n + k.spent, 0);
    if (g.paused && !budgetState(spent, usd).pause) {
      await this.d.append(parent, { type: "group.resumed" });
      for (const o of g.open.filter((x) => x.kind === "budget")) await this.d.append(parent, { type: "group.answered", id: o.id, choice: "raise" });
    }
    this.schedule(parent, 300);
  }
}

/** An end check that says what the kept one says: the same threads, in the same order, each where it stood and with the same check. */
export function sameEnd(was: { rows: readonly EndRow[]; order: readonly string[] }, rows: readonly EndRow[], order: readonly string[]): boolean {
  const key = (r: EndRow) => `${r.sid}|${r.state}|${r.files}|${r.check.ok}|${r.check.note}`;
  return was.order.join() === order.join() && was.rows.length === rows.length && rows.every((r, i) => key(r) === key(was.rows[i]!));
}

const lines = (files: readonly { additions?: number; deletions?: number }[] | undefined) => (files?.length ? { add: files.reduce((n, f) => n + (f.additions || 0), 0), del: files.reduce((n, f) => n + (f.deletions || 0), 0) } : {});
const usd = (n: number) => `$${n % 1 ? n.toFixed(2) : n}`;

function watchNote(sid: string, title: string, kind: Extract<EventBody, { type: "group.watch" }>["kind"], extra: { detail?: string; endSeq?: number } = {}): EventBody {
  return { type: "group.watch", sid, title, kind, ...(extra.detail ? { detail: extra.detail.slice(0, 300) } : {}), ...(extra.endSeq !== undefined ? { endSeq: extra.endSeq } : {}) };
}
