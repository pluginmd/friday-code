import type { Redis } from "ioredis";
import { leadOf } from "./orchestration.js";
import type { CiStore, CiWatch } from "./ci-fixer.js";
import { commitPaths } from "./commit-paths.js";
import { detectStyle, plainMessage } from "./commit-text.js";
import { canStart, canUpdate, cleanMode, deployState, guardOf, isActive, isProduction, sessionBranch, shipNext, type ShipChecks, type ShipDeploy, type ShipMode, type ShipNeeds, type ShipRecord } from "./ship.js";
import type { SessionCore } from "./session/core.js";
import { runOf, type SessionState } from "./session/projection.js";
import { shipPlan } from "./ship-plan.js";
import type { SessionStore } from "./session/store.js";
import { MAIN_LANE, type DiffFile, type EngineTool, type Member, type RepoCall, type SessionEvent } from "./types.js";

/**
 * Ship, carried out (ship.ts says what each step means). A press of Ship brings every finished agent's work into the session's
 * folder (folder.apply, as Bring in does), commits only what the agents changed onto the session's one branch, and opens the pull
 * request with its proof (folder.commit with pr, as the review card's Commit and open a pull request does), or pushes straight to
 * main where the project chose that. From then on the watcher looks at the pull request while Friday runs: its checks (the CI fixer,
 * ci-fixer.ts, re-runs a flaky one and fixes what the change broke), a merge when the project merges on green, the deploys GitHub
 * reports for what shipped. Merge, Undo and Release are the person's presses. Every move is one `ship` event with the whole record.
 */

export interface ShipRunDeps {
  redis: Redis;
  prefix: string;
  store: SessionStore;
  core: SessionCore;
  host: <T>(method: string, params: Record<string, unknown>) => Promise<T>;
  openFolder: (sid: string, req: RepoCall, lane?: string) => Promise<{ output: string; where?: { cwd: string } }>;
  /** The CI fixer's watch of a pull request (ship-loop.ts watch), so a failing check is re-run or fixed. */
  ci: { watch(p: { repo: string; pr: number; url: string; branch: string; base: string; title?: string; origin: "friday" | "mine"; sid?: string; invite?: string; tool?: EngineTool }): Promise<CiWatch>; store: CiStore } | null;
  invite: (sid: string) => string;
}

const FRIDAY = { id: "friday", name: "Friday", kind: "system" as const };
/** How long deploys are looked for after a merge before the ship stops watching: a project with none never reports any. */
const DEPLOY_WAIT_MS = () => (Number(process.env.FRIDAY_SHIP_DEPLOY_MS) > 0 ? Number(process.env.FRIDAY_SHIP_DEPLOY_MS) : 20 * 60_000);
const parse = <T>(s: string): T | null => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
};
const prNumber = (url: string) => Number(/\/pull\/(\d+)/.exec(url)?.[1] ?? 0);
const repoOf = (url: string) => /github\.com\/([\w.-]+\/[\w.-]+)\/pull\//.exec(url)?.[1] ?? "";

export type ShipRun = ReturnType<typeof shipRun>;

export function shipRun(d: ShipRunDeps) {
  const modes = `${d.prefix}ship:modes`;
  const active = `${d.prefix}ship:active`;
  const seen = `${d.prefix}ship:sessions`;

  const save = async (sid: string, r: ShipRecord, who: { id: string; name: string; kind: "human" | "system" } = FRIDAY): Promise<ShipRecord> => {
    await d.store.append(sid, who, { type: "ship", ship: r }, { lane: MAIN_LANE });
    await d.redis.sadd(seen, sid);
    if (isActive(r)) await d.redis.sadd(active, sid);
    else await d.redis.srem(active, sid);
    return r;
  };
  const human = (m: Member) => ({ id: m.id, name: m.name, kind: "human" as const });

  /** The session's repository: its GitHub name when it has one, the folder on this computer, and the key its ship mode is kept by. */
  async function repoOfSession(sid: string): Promise<{ repo: string; cwd: string; key: string }> {
    const r = await d.openFolder(sid, { op: "remote" }, MAIN_LANE).catch(() => null);
    const v = parse<{ url?: string; github?: string | null }>(r?.output ?? "") ?? {};
    const cwd = r?.where?.cwd ?? "";
    const repo = typeof v.github === "string" ? v.github : "";
    return { repo, cwd, key: repo || cwd || sid };
  }

  async function modeOf(key: string): Promise<ShipMode> {
    return cleanMode(await d.redis.hget(modes, key)) ?? "pr";
  }

  async function setMode(sid: string, mode: ShipMode): Promise<ShipMode> {
    const { key } = await repoOfSession(sid);
    await d.redis.hset(modes, key, mode);
    return mode;
  }

  async function sessionMode(sid: string): Promise<{ mode: ShipMode; repo: string }> {
    const r = await repoOfSession(sid);
    return { mode: await modeOf(r.key), repo: r.repo };
  }

  /** Each agent's own files, as the review card would commit them, put together once. */
  function filesOf(s: SessionState, lanes: string[]): { files: DiffFile[]; paths: string[] } {
    const byPath = new Map<string, DiffFile>();
    const more: string[] = [];
    for (const l of lanes) {
      for (const f of s.diffs[l]?.files ?? []) byPath.set(f.path, f);
      more.push(...(s.diffs[l]?.more ?? []));
    }
    const files = [...byPath.values()];
    return { files, paths: [...new Set(commitPaths(files, more))] };
  }

  function needs(base: ShipRecord, n: ShipNeeds): ShipRecord {
    return { ...base, phase: "needs", at: Date.now(), needs: n };
  }

  /** What each included agent's change was, so the next ship offers only what came after it. */
  const shippedOf = (s: SessionState, lanes: string[], was?: Record<string, number>): Record<string, number> => ({ ...(was ?? {}), ...Object.fromEntries(lanes.filter((l) => s.diffs[l]).map((l) => [l, s.diffs[l]!.seq])) });

  type Out = { ok: true; ship: ShipRecord } | { ok: false; error: string };

  /**
   * One press of Ship. With agents still at work it waits for them (Ship when done) and ships once they finish; `ready` (Ship
   * what's ready) sends the finished work now and leaves the rest for the next ship. With the pull request still open it adds the
   * new work to it (Update PR) rather than opening another. `force`: Ship anyway, past a proof that failed.
   */
  async function start(sid: string, m: Member, o: { ready?: boolean; force?: boolean; fromQueue?: boolean } = {}): Promise<Out> {
    const s = await d.store.state(sid);
    const was = s.ship;
    const queued = was?.phase === "queued";
    const update = canUpdate(was) || (queued && !!was?.update);
    if (!update && !queued && !canStart(was)) return { ok: false, error: "It's already shipping." };
    const plan = shipPlan(s);
    const busy = plan.busy;
    // A queued ship pressed again with nothing ready yet stays queued; pressed with Ship what's ready, it goes now.
    if (busy.length && !o.ready) {
      if (queued) return { ok: true, ship: was! };
      const who = busy.map((l) => plan.names[l]!);
      const q: ShipRecord = update
        ? { ...was!, phase: "queued", at: Date.now(), update: true, who, waiting: busy }
        : { id: Date.now().toString(36), mode: (await sessionMode(sid)).mode, phase: "queued", at: Date.now(), by: { id: m.id, name: m.name }, lanes: [], files: plan.files, who, waiting: busy, ...(was?.shipped ? { shipped: was.shipped } : {}) };
      return { ok: true, ship: await save(sid, q, human(m)) };
    }
    const lanes = o.ready ? plan.ready : plan.changed;
    // An agent asked to sort out a clash may have committed its merge itself: nothing new in the folder, but the branch is ahead.
    if (!lanes.length && !(update && was?.asked)) {
      if (queued) return { ok: true, ship: await save(sid, needs(was!, { kind: "nothing", text: `${was!.who?.join(", ") || "The agents"} finished without changing anything new.` })) };
      return { ok: false, error: busy.length ? "Every agent with changes is still working." : "There's nothing new to ship: no agent has changed a file since the last ship." };
    }
    const { mode, repo } = await sessionMode(sid);
    const { files, paths } = filesOf(s, lanes);
    const waiting = o.ready && busy.length ? { waiting: busy } : {};
    let r: ShipRecord = update
      ? (() => {
          const { needs: _n, asked: _a, who: _w, update: _u, waiting: _wt, fixing: _f, ...rest } = was!;
          return { ...rest, phase: "combining" as const, at: Date.now(), lanes: [...new Set([...was!.lanes, ...lanes])], ...waiting, files: Math.max(was!.files, plan.files) };
        })()
      : { id: Date.now().toString(36), mode, phase: "combining", at: Date.now(), by: { id: m.id, name: m.name }, lanes, ...waiting, files: files.length, ...(was?.shipped ? { shipped: was.shipped } : {}) };
    const guard = [...new Set([...(update ? (was!.guard ?? []) : []), ...guardOf(files)])];
    if (guard.length) r.guard = guard;

    // Proof first: an agent whose last turn failed its checks, or claimed what it didn't run, isn't shipped without the person.
    if (!o.force && lanes.length) {
      const events = await d.store.events(sid);
      const latest = (l: string) => events.findLast((e) => e.body.type === "proof.verdict" && (e.lane ?? MAIN_LANE) === l && e.body.phase !== "checking");
      const bad = lanes.map((l) => ({ l, v: latest(l)?.body })).filter((x) => x.v?.type === "proof.verdict" && (x.v.phase === "failed" || x.v.phase === "needs"));
      if (bad.length) {
        const who = bad.map((b) => plan.names[b.l] ?? "The agent").join(", ");
        return { ok: true, ship: await save(sid, needs(r, { kind: "proof", text: `${who}'s checks didn't pass. Ship anyway, or ask for a fix first.` }), human(m)) };
      }
    }
    r = await save(sid, r, human(m));

    // Every agent working in a copy of its own has its work brought into the session's folder first.
    for (const l of lanes) {
      if (l === MAIN_LANE || !s.engines[l]?.copyOf) continue;
      const res = await d.core.handle(sid, m, { type: "folder.apply", lane: l });
      if (!res.ok && !/nothing new/i.test(res.error)) return { ok: true, ship: await save(sid, needs(r, { kind: "error", text: res.error })) };
      if (res.ok) {
        const ev = (await d.store.events(sid)).find((e) => e.seq === res.seq);
        const conflicts = ev?.body.type === "folder.applied" ? (ev.body.conflicts ?? []) : [];
        if (conflicts.length) return { ok: true, ship: await save(sid, needs(r, { kind: "conflict", text: `Two agents changed the same lines in ${conflicts.length} file${conflicts.length === 1 ? "" : "s"}.`, files: conflicts.slice(0, 10) })) };
      }
    }

    // The message, in the repo's own voice, from the ask behind the change.
    const events = await d.store.events(sid);
    const asked = events.findLast((e: SessionEvent) => e.body.type === "instruction" && e.actor.kind === "human")?.body;
    const style = detectStyle(parse<{ commits?: { subject: string }[] }>((await d.openFolder(sid, { op: "log", limit: 30 }, MAIN_LANE).catch(() => ({ output: "" }))).output)?.commits ?? []);
    const message = files.length ? plainMessage(files, asked?.type === "instruction" ? asked.text : s.title, style) : (r.message ?? s.title);
    const shipped = shippedOf(s, lanes, r.shipped);

    // ── Update PR: the new work committed onto the pull request's own branch and pushed; its checks start again. ──
    if (update && r.prUrl && r.branch) {
      r = await save(sid, { ...r, phase: "committing", at: Date.now() });
      let sha = r.sha;
      if (paths.length) {
        const c = await d.core.handle(sid, m, { type: "folder.commit", message, lane: MAIN_LANE, only: paths, branch: r.branch, push: true });
        if (!c.ok) return { ok: true, ship: await save(sid, needs(r, { kind: "error", text: c.error })) };
        const ev = (await d.store.events(sid)).find((e) => e.seq === c.seq);
        const b = ev?.body.type === "folder.committed" ? ev.body : null;
        if (!b?.pushed) return { ok: true, ship: await save(sid, needs({ ...r, ...(b?.sha ? { sha: b.sha } : {}) }, { kind: "error", text: b?.error ?? "Committed, but it couldn't be pushed to the pull request." })) };
        sha = b.sha;
      } else {
        const p = await d.core.handle(sid, m, { type: "folder.git", action: "push" });
        if (!p.ok) return { ok: true, ship: await save(sid, needs(r, { kind: "error", text: p.error })) };
      }
      const { checks: _c, ...rest } = r;
      return { ok: true, ship: await save(sid, { ...rest, phase: "checks", at: Date.now(), ...(sha ? { sha } : {}), shipped, updates: (r.updates ?? 0) + 1 }) };
    }

    const branches = parse<{ current?: string }>((await d.openFolder(sid, { op: "branches" }, MAIN_LANE).catch(() => ({ output: "" }))).output) ?? {};
    const current = branches.current ?? "";
    const def = repo ? ((await d.host<{ branch: string }>("gh.ship", { do: "default", repo }).catch(() => ({ branch: "" }))).branch || "main") : "main";
    let how = mode;
    let note: string | undefined;
    if (how === "main" && guard.length) (how = "pr"), (note = "It changes something that always waits for you, so it went up as a pull request.");
    else if (how === "main" && current && current !== def) (how = "pr"), (note = `The folder is on ${current}, not ${def}, so it went up as a pull request.`);
    if (!repo && how !== "main") {
      // No GitHub remote: committed here, and said plainly.
      const c = await d.core.handle(sid, m, { type: "folder.commit", message, lane: MAIN_LANE, only: paths });
      if (!c.ok) return { ok: true, ship: await save(sid, needs(r, { kind: "error", text: c.error })) };
      const ev = (await d.store.events(sid)).find((e) => e.seq === c.seq);
      const sha = ev?.body.type === "folder.committed" ? ev.body.sha : "";
      return { ok: true, ship: await save(sid, { ...r, phase: "merged", at: Date.now(), message, sha, shipped, merged: { sha, at: Date.now(), by: m.name }, note: "This folder has no GitHub remote, so it was committed here and not pushed." }) };
    }
    r = await save(sid, { ...r, phase: "committing", at: Date.now(), message, ...(note ? { note } : {}) });

    if (how === "main") {
      const c = await d.core.handle(sid, m, { type: "folder.commit", message, lane: MAIN_LANE, only: paths, push: true });
      if (!c.ok) return { ok: true, ship: await save(sid, needs(r, { kind: "error", text: c.error })) };
      const ev = (await d.store.events(sid)).find((e) => e.seq === c.seq);
      const b = ev?.body.type === "folder.committed" ? ev.body : null;
      if (!b?.pushed) return { ok: true, ship: await save(sid, needs({ ...r, ...(b?.sha ? { sha: b.sha } : {}) }, { kind: "error", text: b?.error ?? "Committed, but it couldn't be pushed." })) };
      return { ok: true, ship: await save(sid, { ...r, phase: "merged", at: Date.now(), sha: b.sha, branch: b.branch, shipped, merged: { sha: b.sha, at: Date.now(), by: m.name } }) };
    }

    const branch = current && current !== def && current !== "HEAD" ? current : sessionBranch(s.title || message.split("\n")[0]!, sid);
    const c = await d.core.handle(sid, m, { type: "folder.commit", message, lane: MAIN_LANE, only: paths, branch, pr: true });
    if (!c.ok) return { ok: true, ship: await save(sid, needs(r, { kind: "error", text: c.error })) };
    const ev = (await d.store.events(sid)).find((e) => e.seq === c.seq);
    const b = ev?.body.type === "folder.committed" ? ev.body : null;
    if (!b?.prUrl || !b.prCreated) return { ok: true, ship: await save(sid, needs({ ...r, ...(b?.sha ? { sha: b.sha } : {}), branch }, { kind: "error", text: b?.error ?? "Committed, but the pull request couldn't be opened." })) };
    r = await save(sid, { ...r, phase: "checks", at: Date.now(), sha: b.sha, branch: b.branch || branch, base: b.base ?? def, prUrl: b.prUrl, shipped, ...(how !== mode ? { mode: how } : {}) });
    if (d.ci) await d.ci.watch({ repo: repoOf(b.prUrl) || repo, pr: prNumber(b.prUrl), url: b.prUrl, branch: r.branch!, base: r.base!, title: message.split("\n")[0]!, origin: "friday", sid, invite: d.invite(sid) }).catch(() => null);
    return { ok: true, ship: r };
  }

  /**
   * Ask the agent: checks the CI fixer couldn't fix, or a clash with main, handed to the agent that made the change with what is
   * wrong; once its turn ends the pull request is updated by itself (the queue), its checks start again.
   */
  async function askAgent(sid: string, m: Member): Promise<Out> {
    const s = await d.store.state(sid);
    const r = s.ship;
    const why = r?.needs?.kind === "conflict" && r.prUrl ? "conflict" : r?.needs?.kind === "checks" ? "checks" : null;
    if (!r || !why) return { ok: false, error: "There's nothing to ask the agent about." };
    // The thread's agent first: its driver in a thread switched the old way, where the main lane only reads.
    const lane = [leadOf(s, MAIN_LANE), MAIN_LANE, ...r.lanes].find((l) => s.engines[l]?.tool || s.engines[l]?.online) ?? MAIN_LANE;
    const failing = r.checks?.failing.length ? r.checks.failing.join(", ") : "";
    const text =
      why === "conflict"
        ? `This branch clashes with ${r.base ?? "main"} now. Merge origin/${r.base ?? "main"} into it, resolve the conflicts keeping both sides' intent, run the tests, and commit the merge. Friday pushes it to the pull request when you finish.`
        : `The pull request's checks are failing${failing ? `: ${failing}` : ""}. Find out why (gh pr checks, the CI logs), fix it here, and run the same checks locally. Friday pushes the fix to the pull request when you finish.`;
    const sent = await d.core.handle(sid, m, { type: "instruct", text, lane });
    if (!sent.ok) return { ok: false, error: sent.error };
    const name = shipPlan(s).names[lane] ?? "The agent";
    const { needs: _n, ...rest } = r;
    return { ok: true, ship: await save(sid, { ...rest, phase: "queued", at: Date.now(), update: true, who: [name], asked: { lane, seq: sent.seq, why } }, human(m)) };
  }

  /** Stop waiting: a queued ship given up (its first press), or a queued update left as the pull request was. */
  async function cancel(sid: string, m: Member): Promise<Out> {
    const r = (await d.store.state(sid)).ship;
    if (!r || r.phase !== "queued") return { ok: false, error: "Nothing is waiting to ship." };
    const { update: _u, who: _w, asked: _a, waiting: _wt, ...rest } = r;
    return { ok: true, ship: await save(sid, r.update && r.prUrl ? { ...rest, phase: r.checks && !r.checks.fail && !r.checks.pending ? "ready" : "checks", at: Date.now() } : { ...rest, phase: "closed", at: Date.now() }, human(m)) };
  }

  /** The person's Merge: a squash, as Code Review's Merge does. */
  async function merge(sid: string, m: Member): Promise<{ ok: true; ship: ShipRecord } | { ok: false; error: string }> {
    const s = await d.store.state(sid);
    const r = s.ship;
    if (!r?.prUrl || !["ready", "needs", "checks"].includes(r.phase)) return { ok: false, error: "There's no pull request waiting to merge." };
    const repo = repoOf(r.prUrl);
    const n = prNumber(r.prUrl);
    await save(sid, { ...r, phase: "merging", at: Date.now() }, human(m));
    try {
      await d.host("gh.ship", { do: "merge", repo, number: n });
    } catch (e) {
      return { ok: true, ship: await save(sid, needs(r, { kind: "error", text: `GitHub wouldn't merge it: ${(e as Error).message.split("\n")[0]}` })) };
    }
    const pr = await d.host<{ merge?: string }>("gh.ship", { do: "pr", repo, number: n }).catch(() => ({}) as { merge?: string });
    return { ok: true, ship: await save(sid, { ...r, phase: "merged", at: Date.now(), merged: { ...(pr.merge ? { sha: pr.merge } : {}), at: Date.now(), by: m.name } }) };
  }

  /** Undo: what shipped, reverted. Straight to main pushes the revert to main; otherwise a revert pull request is opened and merged. */
  async function undo(sid: string, m: Member): Promise<{ ok: true; ship: ShipRecord } | { ok: false; error: string }> {
    const s = await d.store.state(sid);
    const r = s.ship;
    const sha = r?.merged?.sha;
    if (!r || !sha || !["merged", "live", "needs"].includes(r.phase)) return { ok: false, error: "Nothing shipped to undo yet." };
    const { repo, cwd } = await repoOfSession(sid);
    if (!cwd) return { ok: false, error: "The session's folder isn't on this computer." };
    const toMain = r.mode === "main" && !r.prUrl;
    await save(sid, { ...r, phase: "undoing", at: Date.now() }, human(m));
    try {
      const v = await d.host<{ sha?: string; prUrl?: string }>("gh.ship", { do: "revert", repo: repo || "local/repo", cwd, sha, toMain, title: `Undo: ${(r.message ?? "the shipped change").split("\n")[0]}` });
      if (v.prUrl) {
        const n = prNumber(v.prUrl);
        const merged = await d.host("gh.ship", { do: "merge", repo: repoOf(v.prUrl) || repo, number: n }).then(() => true, () => false);
        if (merged) await pullBase(sid, r.base ?? "main");
        return { ok: true, ship: await save(sid, merged ? { ...r, phase: "undone", at: Date.now(), undo: { prUrl: v.prUrl } } : needs({ ...r, undo: { prUrl: v.prUrl } }, { kind: "error", text: "The revert pull request is open, but GitHub wouldn't merge it from here. Merge it on GitHub." })) };
      }
      await pullBase(sid, r.base ?? "main");
      return { ok: true, ship: await save(sid, { ...r, phase: "undone", at: Date.now(), undo: { ...(v.sha ? { sha: v.sha } : {}) } }) };
    } catch (e) {
      return { ok: true, ship: await save(sid, needs(r, { kind: "error", text: (e as Error).message.split("\n")[0]! })) };
    }
  }

  /** Release: the default branch tagged and released on GitHub with its generated notes, after a ship merged. */
  async function release(sid: string, m: Member, tag?: string): Promise<{ ok: true; ship: ShipRecord } | { ok: false; error: string }> {
    const s = await d.store.state(sid);
    const r = s.ship;
    if (!r?.merged || !["merged", "live"].includes(r.phase)) return { ok: false, error: "Ship and merge first, then release." };
    const { repo, cwd } = await repoOfSession(sid);
    if (!repo) return { ok: false, error: "This folder has no GitHub repository to release on." };
    if (!cwd) return { ok: false, error: "The session's folder isn't on this computer." };
    try {
      const v = await d.host<{ tag: string; url: string }>("gh.ship", { do: "release", repo, cwd, ...(tag ? { tag } : {}) });
      return { ok: true, ship: await save(sid, { ...r, at: Date.now(), release: { tag: v.tag, ...(v.url ? { url: v.url } : {}) } }, human(m)) };
    } catch (e) {
      return { ok: false, error: (e as Error).message.split("\n")[0]! };
    }
  }

  /** Close the card's Needs you without shipping: the change stays in the folder as it is. */
  async function dismiss(sid: string, m: Member): Promise<{ ok: true; ship: ShipRecord } | { ok: false; error: string }> {
    const r = (await d.store.state(sid)).ship;
    if (!r || r.phase !== "needs") return { ok: false, error: "Nothing to put away." };
    return { ok: true, ship: await save(sid, { ...r, phase: "closed", at: Date.now() }, human(m)) };
  }

  // ── The watcher ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  async function deploysFor(repo: string, sha: string | undefined): Promise<ShipDeploy[]> {
    if (!repo || !sha) return [];
    const v = await d.host<{ deploys: ShipDeploy[] }>("gh.ship", { do: "deploys", repo, sha }).catch(() => ({ deploys: [] }));
    return Array.isArray(v.deploys) ? v.deploys : [];
  }

  // One look at a ship at a time: the route's look straight after a press and the watcher's tick would otherwise both merge.
  const looking = new Map<string, Promise<void>>();
  function tickOne(sid: string): Promise<void> {
    const was = looking.get(sid);
    if (was) return was;
    const p = lookAt(sid).finally(() => looking.delete(sid));
    looking.set(sid, p);
    return p;
  }

  async function lookAt(sid: string): Promise<void> {
    const s = await d.store.state(sid).catch(() => null);
    const r = s?.ship;
    if (!r || !isActive(r)) return void (await d.redis.srem(active, sid));
    const now = Date.now();
    if (r.phase === "queued") {
      // Waiting on agents: it goes once none is at work, and an agent asked for a fix has taken its turn and finished it.
      const plan = shipPlan(s!);
      if (plan.busy.length) return;
      if (r.asked) {
        const events = await d.store.events(sid);
        const answered = events.some((e) => e.seq > r.asked!.seq && e.body.type === "run.ended" && (e.lane ?? MAIN_LANE) === r.asked!.lane);
        if (!answered) return;
      }
      const role = s!.members[r.by.id]?.role;
      const by: Member = { id: r.by.id, name: r.by.name, role: role ?? "owner" };
      const out = await start(sid, by, { fromQueue: true });
      if (!out.ok) await save(sid, needs(r, { kind: "error", text: out.error }));
      return;
    }
    // The folder tidied first, on its own look: the deploys are read on the next one, from the record it saved.
    if (r.phase === "merged" && r.prUrl && r.branch && !r.folder) return void (await tidyAfterMerge(sid, r));
    if (r.phase === "merged") {
      const repo = r.prUrl ? repoOf(r.prUrl) : (await repoOfSession(sid)).repo;
      const deploys = await deploysFor(repo, r.merged?.sha);
      const st = deployState(deploys);
      const prod = deploys.some((x) => isProduction(x.env) && x.state === "success");
      const same = JSON.stringify(deploys) === JSON.stringify(r.deploys ?? []);
      if (st === "failure") return void (await save(sid, needs({ ...r, deploys }, { kind: "deploy", text: "The deploy failed. Undo takes the change back out." })));
      if (st === "success" && (prod || deploys.length)) return void (await save(sid, { ...r, phase: prod ? "live" : "merged", at: now, deploys }));
      if (!same) return void (await save(sid, { ...r, at: now, deploys }));
      // Nothing reported a deploy in the time a deploy takes: it is merged, and that is where it ends.
      if (st === "none" && now - (r.merged?.at ?? r.at) > DEPLOY_WAIT_MS()) await d.redis.srem(active, sid);
      return;
    }
    if (r.phase === "checks" || r.phase === "ready") {
      if (!r.prUrl) return;
      const repo = repoOf(r.prUrl);
      const n = prNumber(r.prUrl);
      const pr = await d.host<{ state: "open" | "merged" | "closed"; draft?: boolean; head?: string; merge?: string; mergeable?: string }>("gh.ship", { do: "pr", repo, number: n }).catch(() => null);
      if (!pr) return;
      const ck = pr.state === "open" ? await d.host<{ total: number; counts?: { pass: number; fail: number; pending: number }; failing: { name: string }[] }>("gh.ship", { do: "checks", repo, number: n }).catch(() => null) : null;
      if (pr.state === "open" && !ck) return;
      const checks: ShipChecks = { pass: ck?.counts?.pass ?? 0, fail: ck?.counts?.fail ?? 0, pending: ck?.counts?.pending ?? 0, total: ck?.total ?? 0, failing: (ck?.failing ?? []).map((f) => f.name).slice(0, 10) };
      const w = d.ci ? await d.ci.store.get(`${repo}#${n}`).catch(() => null) : null;
      const step = shipNext(r, { pr: pr.state, checks, ci: w ? { state: w.state, line: w.line } : null, ...(pr.draft ? { draft: true } : {}), ...(pr.mergeable ? { mergeable: pr.mergeable } : {}) });
      // A preview the host built for the pull request's head (Vercel, Netlify): shown on the card while it waits.
      const previews = pr.state === "open" && pr.head ? (await deploysFor(repo, pr.head)).filter((x) => !isProduction(x.env)) : [];
      const withPreviews = (x: ShipRecord): ShipRecord => (previews.length ? { ...x, deploys: previews } : x);
      switch (step.kind) {
        case "wait":
          if (previews.length && JSON.stringify(previews) !== JSON.stringify(r.deploys ?? [])) await save(sid, withPreviews({ ...r, at: now }));
          return;
        case "update": {
          const { fixing: _was, ...rest } = r;
          return void (await save(sid, withPreviews({ ...rest, phase: "checks", at: now, checks: step.checks, ...(step.fixing ? { fixing: step.fixing } : {}) })));
        }
        case "ready": {
          const { fixing: _was, ...rest } = r;
          return void (await save(sid, withPreviews({ ...rest, phase: "ready", at: now, checks: step.checks })));
        }
        case "needs":
          return void (await save(sid, withPreviews(needs({ ...r, checks: step.checks }, step.needs))));
        case "closed":
          return void (await save(sid, { ...r, phase: "closed", at: now }));
        case "merged":
          return void (await save(sid, { ...r, phase: "merged", at: now, merged: { ...(pr.merge ? { sha: pr.merge } : {}), at: now, by: "GitHub" } }));
        case "merge": {
          // Merge when checks pass: the project chose it, the change isn't guarded, every check passed.
          const ok = await d.host("gh.ship", { do: "merge", repo, number: n }).then(() => true, (e: Error) => e);
          if (ok !== true) return void (await save(sid, needs({ ...r, checks: step.checks }, { kind: "error", text: `Checks passed, but GitHub wouldn't merge it: ${String((ok as Error).message).split("\n")[0]}` })));
          const after = await d.host<{ merge?: string }>("gh.ship", { do: "pr", repo, number: n }).catch(() => ({}) as { merge?: string });
          const { fixing: _was, ...rest } = r;
          return void (await save(sid, { ...rest, phase: "merged", at: now, checks: step.checks, merged: { ...(after.merge ? { sha: after.merge } : {}), at: now, by: "Friday" } }));
        }
      }
    }
  }

  /**
   * After the pull request merged: the session's folder back on the default branch with the merge in it, so the next change starts
   * from what shipped and not from the merged branch. Only when the folder is still on the ship's branch with nothing unshipped in
   * it, and no agent is at work there; otherwise it is left as it is and the card's Details say why.
   */
  async function tidyAfterMerge(sid: string, r: ShipRecord): Promise<void> {
    const s = await d.store.state(sid);
    if (shipPlan(s).busy.length) return;
    const st = parse<{ branch?: string; staged?: unknown[]; unstaged?: unknown[]; untracked?: unknown[] }>((await d.openFolder(sid, { op: "status" }, MAIN_LANE).catch(() => ({ output: "" }))).output);
    const base = r.base ?? "main";
    const leave = async (text: string) => void (await save(sid, { ...r, folder: { back: false, text } }));
    if (!st?.branch) return leave("");
    if (st.branch !== r.branch) return leave(st.branch === base ? "" : `Left on ${st.branch}`);
    if ((st.staged?.length ?? 0) + (st.unstaged?.length ?? 0) + (st.untracked?.length ?? 0) > 0) return leave(`Left on ${r.branch}: it has changes not shipped yet`);
    const owner = Object.entries(s.members).find(([, x]) => x.role === "owner" && !x.removed)?.[0];
    if (!owner) return leave("");
    const me: Member = { id: owner, name: s.members[owner]!.name ?? "Friday", role: "owner" };
    const sw = await d.core.handle(sid, me, { type: "folder.switch", branch: base });
    if (!sw.ok) return leave(`Left on ${r.branch}: ${sw.error}`);
    const pull = await d.core.handle(sid, me, { type: "folder.git", action: "pull" });
    await save(sid, { ...r, folder: { back: true, text: pull.ok ? `Back on ${base}, up to date` : `Back on ${base}; pull it to get the merge` } });
  }

  /** The revert, brought into the folder when it sits on the default branch with nothing unshipped: what is there is what shipped. */
  async function pullBase(sid: string, base: string): Promise<void> {
    const s = await d.store.state(sid);
    if (shipPlan(s).busy.length) return;
    const st = parse<{ branch?: string; staged?: unknown[]; unstaged?: unknown[]; untracked?: unknown[] }>((await d.openFolder(sid, { op: "status" }, MAIN_LANE).catch(() => ({ output: "" }))).output);
    if (st?.branch !== base || (st.staged?.length ?? 0) + (st.unstaged?.length ?? 0) > 0) return;
    const owner = Object.entries(s.members).find(([, x]) => x.role === "owner" && !x.removed)?.[0];
    if (owner) await d.core.handle(sid, { id: owner, name: s.members[owner]!.name ?? "Friday" }, { type: "folder.git", action: "pull" }).catch(() => null);
  }

  let ticking = false;
  /** Every ship still under way, looked at once. Nothing runs when nothing is shipping. */
  async function tick(): Promise<void> {
    if (ticking) return;
    ticking = true;
    try {
      for (const sid of await d.redis.smembers(active)) await tickOne(sid).catch((e) => console.warn(`[ship] ${sid}: ${(e as Error).message}`));
    } finally {
      ticking = false;
    }
  }

  /** Ready for you: every session whose ship waits on the person or is under way, newest first. */
  async function queue(): Promise<{ sid: string; title: string; ship: ShipRecord }[]> {
    const out: { sid: string; title: string; ship: ShipRecord }[] = [];
    for (const sid of await d.redis.smembers(seen)) {
      const s = await d.store.state(sid).catch(() => null);
      if (!s) {
        await d.redis.srem(seen, sid);
        continue;
      }
      const r = s.ship;
      if (r && ["needs", "ready", "queued", "checks", "combining", "committing", "merging", "undoing"].includes(r.phase)) out.push({ sid, title: s.title, ship: r });
    }
    return out.sort((a, b) => b.ship.at - a.ship.at).slice(0, 50);
  }

  /** The session's owner, who answers from the Inbox (needs-you.ts) for a ship of theirs. */
  async function ownerOf(sid: string): Promise<Member | null> {
    const s = await d.store.state(sid);
    const [id] = Object.entries(s.members).find(([, m]) => m.role === "owner" && !m.removed) ?? [];
    return id ? { id, name: s.members[id]!.name ?? "You", role: "owner" } : null;
  }

  /** Ships waiting on the person, as Inbox rows (needs-you.ts shipNeed): Ready to merge, and every Needs you with its one answer. */
  async function asks(): Promise<{ id: string; kind: "ship"; title: string; text: string; detail: string; at: number; sid: string; url?: string; choices: { label: string; value: "yes" | "no" }[] }[]> {
    const out = [];
    for (const it of await queue()) {
      const r = it.ship;
      if (r.phase !== "ready" && r.phase !== "needs") continue;
      const k = r.needs?.kind;
      const first = r.phase === "ready" ? "Merge" : k === "proof" ? "Ship anyway" : (k === "checks" || k === "conflict") && r.prUrl ? "Ask the agent" : k === "deploy" || r.merged ? "Undo" : "Try again";
      const choices: { label: string; value: "yes" | "no" }[] = [{ label: first, value: "yes" }];
      if (r.phase === "needs" && !r.merged && k !== "deploy") choices.push({ label: "Leave it", value: "no" });
      out.push({ id: `run:${it.sid}:${r.id}`, kind: "ship" as const, title: it.title, text: r.phase === "ready" ? "Ready to merge" : (r.needs?.text ?? "Needs you"), detail: r.message?.split("\n")[0] ?? "", at: r.at, sid: it.sid, ...(r.prUrl ? { url: r.prUrl } : {}), choices });
    }
    return out;
  }

  /** The Inbox's answer to one of those: its first choice, or Leave it (put away). */
  async function answer(id: string, ok: boolean): Promise<unknown> {
    const [, sid, rid] = id.split(":");
    const r = sid ? (await d.store.state(sid)).ship : null;
    if (!sid || !r || r.id !== rid) throw new Error("That ship has moved on.");
    const m = await ownerOf(sid);
    if (!m) throw new Error("Nobody owns that session.");
    if (!ok) return dismiss(sid, m);
    const k = r.needs?.kind;
    const out = r.phase === "ready" ? await merge(sid, m) : (k === "checks" || k === "conflict") && r.prUrl ? await askAgent(sid, m) : k === "proof" ? await start(sid, m, { force: true }) : k === "deploy" || r.merged ? await undo(sid, m) : await start(sid, m);
    if (!out.ok) throw new Error(out.error);
    void tickOne(sid).catch(() => {});
    return out;
  }

  return { start, merge, undo, release, dismiss, askAgent, cancel, tick, tickOne, queue, asks, answer, setMode, sessionMode };
}
