import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDownIcon, CloudUploadIcon, RefreshCwIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Popover } from "@/components/affect/popover";
import { IconButton } from "@/components/affect/icon-button";
import { TextArea } from "@/components/affect/text-area";
import { StatusMark } from "./status-mark.js";
import { PR_CHANGED, usePrNow } from "./changes-pr.js";
import { checksLine, primaryOf } from "./changes-step.js";
import { shipNotice } from "./ship-api.js";
import { driverOf, type SessionState } from "../session/projection.js";
import { ENGINE_NAMES, MAIN_LANE, type Member, type SessionEvent } from "../types.js";
import { commitPaths } from "../commit-paths.js";
import { reviewVia } from "./Activity.js";
import { EngineMark } from "./BrandMarks.js";
import { act, DEFAULT_BRANCH, FLOW_OPEN, keyOf, midwayLabel, nextStep, openFlow, putAway, refreshRepo, snapOf, STEP_CMD, takeOpen, useFlowDir, useRepo, type Act, type FlowOpen, type Snap, type Step, type Where } from "./git-flow.js";
import { Icon } from "./icons.js";
import { MenuButton, useConfirm, type MenuItem } from "./ui.js";
import type { Send } from "./useSession.js";
import "./git-flow.css";
import { readPushFindings, PushHints, PushStop, usePushHints } from "./eng/PushHint.js";
import { pushStops, type PushFinding } from "../prepush.js";
import { readyForReview, type CheckRun } from "../pr-craft.js";
import { wordsOf } from "../forge/detect.js";
import type { EngWays } from "../runner/eng.js";
import { eng } from "./eng/eng-api.js";
import { isLocal } from "./edition.js";
import { SegmentedControl } from "./components/affect/segmented-control.js";
import { reposChanged } from "./repo-label.js";
import { ONE_STEP_PR, oneStepPrOn } from "./prefs.js";

/**
 * The Changes tab's git flow, drawn (Arun, 2026-12-05: "1-5", then "ok looks good", on the approved git-c mocks): the commit box at
 * the tab's foot with one button that knows the next step and a ▾ for the rest, the note that says why a commit or push stopped
 * with Fix it, the conflicts bar, and the thread card's row saying the same next step. The PR form is its own chunk (PrForm.tsx).
 */

const PrForm = lazy(() => import("./PrForm.js").then((m) => ({ default: m.PrForm })));

export interface FlowProps {
  state: SessionState;
  sid: string;
  invite: string;
  send: Send;
  me: Member;
  lane?: string;
  events: SessionEvent[];
}

/** Everything the box, the bar and the row share: where the folder is, how it stands, the next step and the moves. */
export function useFlow({ state, sid, invite, send, me, lane, events }: FlowProps, o: { poll?: boolean; full?: boolean } = {}) {
  const laneId = lane ?? MAIN_LANE;
  const engine = state.engines[laneId] ?? state.engines[MAIN_LANE];
  const live = !!engine?.online;
  const [dir] = useFlowDir(sid, laneId);
  const where: Where | null = live && engine?.cwd ? { sid, invite, lane: laneId, dir } : null;
  const runsEnded = Object.values(state.laneRuns).filter((r) => r.status !== "running").length + (state.run.status !== "running" ? 1 : 0);
  // A commit read again too, not only a run's end: the thread card's row said "Commit 1 file" beside "All committed" after the commit
  // dialog's commit, until the next run (Arun, 2026-12-09; the audit's fix 9, the stale row).
  const commits = events.reduce((n, e) => (e.body.type === "folder.committed" ? n + 1 : n), 0);
  const snap = useRepo(where, { poll: !!o.poll, full: !!o.full, runsEnded: runsEnded * 1000 + commits });
  const s = snap.status;
  const changed = s ? s.staged.length + s.unstaged.length + s.untracked.length + s.conflicted.length : 0;
  // The agent's files that git still has changed: its diff is read after each turn, so a file committed since is still in it.
  // Paths are the repository's in git's status and the agent's folder's in its diff, the same file when one ends with the other.
  const now = s ? [...s.staged, ...s.unstaged].map((e) => e.path).concat(s.untracked) : [];
  const agent = (state.diffs[laneId]?.files ?? []).filter((f) => (dir ? f.repo === dir : !f.repo) && now.some((p) => p === f.path || p.endsWith(`/${f.path}`)));
  const running = state.run.status === "running" || Object.values(state.laneRuns).some((r) => r.status === "running");
  // The driver or an owner, as the server holds it (core.ts folder.git and folder.commit), on a machine that isn't look-only.
  const may = (me.role === "owner" || driverOf(state, laneId)?.id === me.id) && live && engine?.mode !== "plan";
  // The session's pull request stands for the branch it was opened from, not for every branch after it: once the first one merged
  // on GitHub, or the folder moved to a new branch, a pushed branch with no pull request never got "Create pull request" again, only
  // a "Commit" that was off (the 2026-12-10 sweep). Offering it once too often is safe: gh answers with the one already open.
  let prBranch = "";
  for (let i = events.length - 1; i >= 0 && !prBranch; i--) {
    const b = events[i]!.body;
    if (b.type === "folder.committed" && b.prCreated && b.branch) prBranch = b.branch;
  }
  const step: Step | null = s
    ? nextStep({ staged: s.staged.length, agentFiles: agent.length, changed, upstream: !!s.upstream, ahead: s.ahead, behind: s.behind, origin: s.origin, github: !!(s.github || s.forge), ...(s.forge ? { forge: s.forge.kind } : {}), onDefault: DEFAULT_BRANCH.test(s.branch), prOpen: !!state.pr && !state.pr.merged && (!prBranch || prBranch === s.branch), conflicted: s.conflicted.length, base: s.base ?? null, unmerged: s.unmerged ?? null })
    : null;
  const a: Act | null = where ? { where, send } : null;
  // The newest run's checkpoint on this lane, while nothing has undone or committed it since: "Undo this turn's changes".
  const undo = (() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if ((e.lane ?? MAIN_LANE) !== laneId) continue;
      if (e.body.type === "folder.restored" || e.body.type === "folder.committed") return null;
      if (e.body.type === "run.checkpoint") return e.body.checkpoint;
    }
    return null;
  })();
  const agentName = engine?.tool ? ENGINE_NAMES[engine.tool] : "the agent";
  /** Something handed to this lane's agent, as a person's message (or a suggestion to whoever drives). */
  const tell = async (text: string) => {
    const via = reviewVia(state, me, laneId);
    if (!via) return dispatchEvent(new CustomEvent("friday:notice", { detail: "Only the driver can hand this to the agent." }));
    const r = await send({ type: via, text, ...(laneId !== MAIN_LANE ? { lane: laneId } : {}) });
    dispatchEvent(new CustomEvent("friday:notice", { detail: r.ok ? `With ${agentName}.` : (r.error ?? `Couldn't hand that to ${agentName}.`) }));
    return r.ok;
  };
  const prOpen = !!s && !!state.pr && !state.pr.merged && (!prBranch || prBranch === s.branch);
  return { laneId, engine, where, snap, s, agent, changed, running, may, step, a, undo, agentName, tell, dir, prOpen };
}

type Flow = ReturnType<typeof useFlow>;

const stepIcon = (step: Step, size = 14) =>
  step.icon === "cloud" ? <CloudUploadIcon className="gf-ic" size={size} /> : step.icon === "sync" ? <RefreshCwIcon className="gf-ic" size={size} /> : step.icon ? <Icon name={step.icon} size={size} /> : null;

/** The ▾'s rows, the same in the box and on the thread card's row (Arun, 2026-12-05, item 2; the Changes mock, 2026-12-13: Commit and push, Pull, Sync). */
function flowItems(f: Flow, h: { commit: (then?: "push" | "pr") => void; step: (k: keyof typeof STEP_CMD) => void; force: () => void; undo: () => void; canCommit: boolean; write?: () => void; /** The panel has Force push as a row of its own, only when it is needed. */ noForce?: boolean }): MenuItem[] {
  const s = f.s;
  const off = !f.may || !!f.snap.busy;
  return [
    { label: "Commit", icon: "gitCommit", disabled: off || !h.canCommit || f.running, onSelect: () => h.commit() },
    { label: "Commit and push", icon: "arrowUp", disabled: off || !h.canCommit || f.running || !s?.origin, onSelect: () => h.commit("push") },
    // The form, for whoever wants to write the title and description or pick the base: after a commit when there is one to make.
    { label: h.canCommit ? `Commit and create ${wordsOf(s?.forge?.kind).short}` : `Create ${wordsOf(s?.forge?.kind).short}`, icon: "gitPullRequest", disabled: off || !(s?.github || s?.forge) || (h.canCommit ? f.running : f.step?.kind !== "pr"), onSelect: () => (h.canCommit ? h.commit("pr") : openFlow(f.where!.sid, "pr")) },
    ...(h.write ? [{ label: "Write the message myself", icon: "pencil" as const, disabled: off || !h.canCommit, onSelect: h.write }] : []),
    { heading: "" },
    { label: "Push", icon: "arrowUp", disabled: off || !s?.origin || (!!s.upstream && !s.ahead), onSelect: () => h.step(s?.upstream ? "push" : "publish") },
    { label: "Pull", icon: "arrowDown", disabled: off || !s?.upstream || f.running, onSelect: () => h.step("pull") },
    { label: "Sync", icon: "refresh", disabled: off || !s?.upstream || f.running, onSelect: () => h.step("sync") },
    { label: "Fetch", icon: "refresh", disabled: off || !s?.origin, onSelect: () => h.step("fetch") },
    { heading: "" },
    // "with lease" said in the row itself: the menu puts words that aren't a key on a second, grey line (Arun, 2026-11-28: "hardly any grey").
    ...(h.noForce ? [] : [{ label: "Force push with lease", icon: "arrowUp" as const, disabled: off || !s?.upstream || DEFAULT_BRANCH.test(s.branch), onSelect: h.force }]),
    { label: "Undo this turn's changes", icon: "rewind", disabled: !f.may || !f.undo || f.running, onSelect: h.undo },
  ];
}

/** The ▾ while every repo is picked: commit them all, or ship them all as linked pull requests. */
function acrossItems(n: number, forge: boolean, off: boolean, ship: (pr: boolean) => void): MenuItem[] {
  return [
    { label: `Commit all ${n} repos`, icon: "gitCommit", disabled: off, onSelect: () => ship(false) },
    { label: `Commit and open ${n} linked pull requests`, icon: "gitPullRequest", disabled: off || !forge, onSelect: () => ship(true) },
  ];
}

/** What a commit takes when pressed: what is staged, else the agent's files, else everything changed here. */
const commitKind = (f: Flow): "staged" | "files" | "all" | null => (!f.s ? null : f.s.staged.length ? "staged" : f.agent.length && !f.s.conflicted.length ? "files" : f.changed && !f.s.conflicted.length ? "all" : null);

/** The moves the box and the row make, with the confirmations they need. */
function useMoves(f: Flow, p: FlowProps, o: { message: string; setMessage: (m: string) => void; focus: () => void; draft: () => Promise<string> | void; /** Read what would go up first (spec 26, item 7): false holds it, `go` carries on when the person says so. */ guard?: (go: () => void) => Promise<boolean> }) {
  const [ask, confirmUI] = useConfirm();
  const [checking, setChecking] = useState(false);
  const kind = commitKind(f);
  const commit = async (then?: "push" | "pr" | "pr-now", checked = false, written?: string) => {
    if (!f.a || !kind) return false;
    if (then && !checked && o.guard && !(await o.guard(() => void commit(then, true, written)))) return false;
    // A second line straight under the first is the body, as the mock writes it: git wants a blank line between, or both are the subject.
    const message = (written ?? o.message).trim().replace(/^([^\n]+)\n(?!\n)/, "$1\n\n");
    if (!message) {
      // Nothing written: the message written for you, then the commit (Arun, 2026-12-11: "very simple and easy").
      const d = await o.draft();
      if (d?.trim()) return commit(then, true, d);
      o.focus();
      return false;
    }
    // A pull request needs a branch of its own: from main, the commit goes on a new one named for it, as the commit dialog did.
    if ((then === "pr" || then === "pr-now") && f.s && DEFAULT_BRANCH.test(f.s.branch)) {
      const name = `friday/${message.split("\n")[0]!.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "changes"}`;
      if (!(await act(f.a, "commit", { type: "folder.switch", branch: name, create: true }, { title: "Commit stopped", stage: "branch" }))) return false;
    }
    const ok = await act(
      f.a,
      "commit",
      { type: "folder.commit", message, ...(kind === "staged" ? { staged: true } : kind === "files" ? { only: commitPaths(f.agent, p.state.diffs[f.laneId]?.more) } : {}) },
      { title: "Commit stopped", stage: "commit" },
    );
    if (!ok) return false;
    o.setMessage("");
    if (then === "push") await act(f.a, "push", { type: "folder.git", action: f.s?.upstream ? "push" : STEP_CMD.publish.action }, f.s?.upstream ? STEP_CMD.push : STEP_CMD.publish);
    if (then === "pr") openFlow(p.sid, "pr");
    // Whether the pull request opened too: false when it stopped, or went to the form to be written by hand.
    if (then === "pr-now") return openPr();
    return true;
  };
  /**
   * The pull request in one press (Arun, 2026-12-11: "a better one click commit and open PR"): its title, description and base from
   * the session (pr-draft, as the form fills itself), pushed and opened. The form is still in the ▾ for whoever wants to change them.
   */
  const openPr = async () => {
    if (!f.a) return false;
    // The repo's own checks first, as the form runs them: failing, it goes up as a draft.
    const cwd = f.dir || f.engine?.cwd;
    let draft = false;
    if (cwd && isLocal()) {
      setChecking(true);
      const w = await eng<EngWays>("eng.ways", { cwd }).catch(() => null);
      const has = !!w && !!(w.commands.test || w.commands.lint || w.commands.typecheck);
      const checks = has ? await eng<{ checks: CheckRun[] }>("eng.checks", { cwd }).then((x) => x.checks).catch(() => null) : null;
      setChecking(false);
      draft = !readyForReview(has, checks);
    }
    const dirQ = f.dir ? `&dir=${encodeURIComponent(f.dir)}` : "";
    const d = (await fetch(`/api/sessions/${encodeURIComponent(p.sid)}/pr-draft?invite=${encodeURIComponent(p.invite)}&lane=${encodeURIComponent(f.laneId)}${dirQ}`)
      .then((r) => r.json())
      .catch(() => null)) as { title?: string; body?: string; base?: string; error?: string } | null;
    if (!d?.title) {
      // Nothing to fill it from: the form, so it can be written by hand.
      openFlow(p.sid, "pr");
      return false;
    }
    const ok = await act(f.a, "pr", { type: "folder.pr", title: d.title, body: d.body ?? "", ...(d.base ? { base: d.base } : {}), ...(draft ? { draft: true } : {}) }, { title: `${wordsOf(f.s?.forge?.kind).Change} stopped`, stage: "push" });
    if (ok) dispatchEvent(new CustomEvent("friday:notice", { detail: draft ? "Opened as a draft: the repo's checks didn't pass." : `${wordsOf(f.s?.forge?.kind).Change} opened.` }));
    return ok;
  };
  const step = (k: keyof typeof STEP_CMD, checked = false) => {
    if (!f.a) return;
    if ((k === "push" || k === "publish") && !checked && o.guard) {
      void o.guard(() => step(k, true)).then((go) => go && step(k, true));
      return;
    }
    void act(f.a, k, { type: "folder.git", action: STEP_CMD[k].action }, STEP_CMD[k]);
  };
  const force = () =>
    ask({
      title: `Force push ${f.s?.branch ?? "this branch"}?`,
      body: "It replaces what the remote has with this folder's commits, only if nobody pushed since this folder last fetched.",
      action: "Force push",
      onConfirm: () => step("force"),
    });
  const undo = () =>
    ask({
      title: "Undo this turn's changes?",
      body: "The files it changed go back to how they were before it started. You can redo it from the activity feed.",
      action: "Undo",
      danger: false,
      onConfirm: () => {
        if (f.undo) void p.send({ type: "folder.restore", sha: f.undo, lane: f.laneId }).then(() => (f.where ? refreshRepo(f.where, true) : undefined));
      },
    });
  /** The main button: the next step. */
  const go = () => {
    const st = f.step;
    if (!st || !f.a) return;
    if (st.kind.startsWith("commit")) return void commit();
    if (st.kind === "pr") return void openPr();
    if (st.kind === "publish" || st.kind === "merge" || st.kind === "push" || st.kind === "pull" || st.kind === "sync") step(st.kind);
  };
  return { commit, step, force, undo, go, confirmUI, kind, openPr, checking };
}

/** A push from outside the commit box: `go` when nothing in what would go up stops it, else `hold` (the box, which says what). */
async function pushChecked(f: Flow, p: FlowProps, go: () => void, hold: () => void): Promise<void> {
  const stops = pushStops(await readPushFindings(f.dir || f.engine?.cwd, (p.state.diffs[f.laneId]?.files ?? []).map((x) => x.path)));
  if (stops.length) hold();
  else go();
}

/** The message box and the button under it, the note over it when something stopped, at the Changes tab's foot (mock git-c1). */
export function CommitBox(p: FlowProps) {
  const f = useFlow(p, { poll: true, full: true });
  const [message, setMessage] = useState("");
  const [drafting, setDrafting] = useState(false);
  // Changes in several repos (the lane's own and those it works in beside it): one message commits them all, and Ship opens a pull
  // request in each, linked (across-repos.ts). A repo picked here, or by its Commit in the tree, is committed on its own as before.
  const [, setDir] = useFlowDir(p.sid, f.laneId);
  const diff = p.state.diffs[f.laneId];
  const since = p.events.flatMap((e) => (e.seq > (diff?.seq ?? 0) && e.body.type === "folder.committed" && !e.body.prOnly ? [{ ...(e.body.repo ? { repo: e.body.repo } : {}), paths: e.body.paths ?? [] }] : []));
  const repos = reposChanged(diff?.files ?? [], f.engine?.home || f.engine?.copyOf || f.engine?.cwd || "", since);
  const many = repos.length > 1;
  const [one, setOne] = useState(false);
  const all = many && !one;
  const latest = useRef(p.state);
  latest.current = p.state;
  const [across, setAcross] = useState<string | null>(null);
  useEffect(() => {
    const on = () => setOne(true);
    addEventListener("friday:commit-in", on);
    return () => removeEventListener("friday:commit-in", on);
  }, []);
  const box = useRef<HTMLTextAreaElement>(null);
  const focus = () => requestAnimationFrame(() => box.current?.focus());
  /** ✦: the message written from what goes in, by the commit-message route (a model where the plan has one). */
  const draft = async (): Promise<string> => {
    if (!f.where || drafting) return "";
    const kind = commitKind(f);
    setDrafting(true);
    const q = kind === "staged" ? "&staged=1" : kind === "all" ? "&work=1" : "";
    const d = (await fetch(`/api/sessions/${encodeURIComponent(p.sid)}/commit-message?invite=${encodeURIComponent(p.invite)}&lane=${encodeURIComponent(f.laneId)}${q}`)
      .then((r) => r.json())
      .catch(() => null)) as { message?: string } | null;
    setDrafting(false);
    if (d?.message) setMessage(d.message);
    return d?.message ?? "";
  };
  // The box shows when asked for (the ▾'s "Write the message myself", or the thread card's row), or once something is written in it.
  const [writing, setWriting] = useState(false);
  // What would go up, read before it goes (spec 26, item 7): quiet hints over the button, a key or a conflict marker holds the push.
  const hints = usePushHints(f.dir || f.engine?.cwd, `${f.s?.branch}|${f.s?.ahead}|${f.changed}|${f.s?.upstream ?? ""}`, (p.state.diffs[f.laneId]?.files ?? []).map((x) => x.path));
  const [held, setHeld] = useState<{ stops: PushFinding[]; go: () => void } | null>(null);
  const guard = async (go: () => void) => {
    const stops = pushStops(await hints.read());
    if (!stops.length) return true;
    setHeld({ stops, go });
    return false;
  };
  const m = useMoves(f, p, { message, setMessage, focus, draft, guard });
  // The thread card's row asked for the box (its next step is a commit): the box takes the keyboard.
  useEffect(() => {
    if (takeOpen(p.sid, "commit")) (setWriting(true), focus());
    const on = (e: Event) => (e as CustomEvent<FlowOpen>).detail.sid === p.sid && (e as CustomEvent<FlowOpen>).detail.what === "commit" && (takeOpen(p.sid, "commit"), setWriting(true), focus());
    addEventListener(FLOW_OPEN, on);
    return () => removeEventListener(FLOW_OPEN, on);
  }, [p.sid]);
  const prUrl = f.prOpen && p.state.pr?.url ? p.state.pr.url : "";
  const prNow = usePrNow(p.sid, p.invite, prUrl);
  const [forcing, setForcing] = useState(false);
  const [merging, setMerging] = useState(false);
  if (!f.where || !f.s) return null;
  const s = f.s;
  const busy = f.snap.busy;
  const committing = !!m.kind;
  // This computer's GitHub login merges it (runner pr.act, as Code Review's Merge does); the hosted edition has no such login, so it opens GitHub.
  const mergeHere = isLocal();
  const prim = primaryOf({ staged: s.staged.length, agentFiles: f.agent.length, changed: f.changed, upstream: !!s.upstream, ahead: s.ahead, behind: s.behind, origin: s.origin, github: !!(s.github || s.forge), ...(s.forge ? { forge: s.forge.kind } : {}), onDefault: DEFAULT_BRANCH.test(s.branch), prOpen: f.prOpen, conflicted: s.conflicted.length, base: s.base ?? null, unmerged: s.unmerged ?? null, pr: prNow?.view ?? null, mergeHere });
  const blocked = !f.may ? "Only the driver or an owner can commit or push." : committing && f.running ? "Wait for the run to finish." : "";
  const once = async (then?: "push" | "pr") => {
    // The message written for you when you didn't write one.
    const written = message.trim() || (await draft());
    if (!written) return (setWriting(true), focus());
    if (all) return void shipAcross(then === "pr", written);
    await m.commit(then, false, written);
  };
  /** Every repo with changes, one message; with `pr`, a pull request in each, the thread's own linking the rest. */
  const shipAcross = async (pr: boolean, written?: string) => {
    const msg = written ?? (message.trim() || (await draft()));
    if (!msg) return (setWriting(true), focus());
    if (pr && !(await guard(() => void shipAcross(pr, msg)))) return;
    setAcross("Committing…");
    const { acrossRepos } = await import("./across-repos.js");
    const r = await acrossRepos({
      sid: p.sid,
      invite: p.invite,
      lane: f.laneId,
      send: p.send,
      repos,
      message: msg,
      pr,
      prOf: (repo) => (repo ? (latest.current.repoPrs?.[repo] ?? "") : (latest.current.pr?.url ?? "")),
      step: setAcross,
    });
    setAcross(null);
    if (r.ok) setMessage("");
    shipNotice(r.ok ? (pr ? `${r.prs.length} pull requests opened, linked to each other.` : `Committed in ${r.committed.join(" and ")}.`) : (r.error ?? "That stopped."));
  };
  const merge = async () => {
    setMerging(true);
    try {
      const r = await eng<{ note?: string }>("pr.act", { url: prUrl, action: "merge", method: "squash", ...(prNow?.head ? { head: prNow.head } : {}) });
      shipNotice(r.note ?? "Merged.");
      dispatchEvent(new CustomEvent(PR_CHANGED));
    } catch (e) {
      shipNotice((e as Error).message);
    } finally {
      setMerging(false);
    }
  };
  const press = () => {
    switch (prim.kind) {
      case "commit-staged":
      case "commit-files":
      case "commit-all":
        return void once();
      case "pr":
        return openFlow(p.sid, "pr");
      case "fix-checks":
        return void p.send({ type: "pr.checks", lane: f.laneId, prUrl }).then((r) => shipNotice(r.ok ? "The failing checks are with the agent." : (r.error ?? "Couldn't hand the checks to the agent.")));
      case "merge-pr":
        return void merge();
      case "open-pr":
        return void window.open(prUrl, "_blank", "noopener");
      case "checks":
      case "merged":
        return;
      default:
        return m.go();
    }
  };
  const filesAll = repos.reduce((n, r) => n + r.files.length, 0);
  const label = across ? across : all ? `Commit ${filesAll} files in ${repos.length} repos` : busy === "commit" ? "Committing…" : busy === "push" || busy === "publish" ? "Pushing…" : busy === "pr" ? `Opening the ${wordsOf(s.forge?.kind).short}…` : busy === "pull" ? "Pulling…" : busy === "sync" ? "Syncing…" : busy === "fetch" ? "Fetching…" : busy === "merge" ? "Merging…" : merging ? "Merging…" : drafting ? "Writing the message…" : prim.label;
  const prNum = /\/pull\/(\d+)/.exec(prUrl)?.[1];
  const line = prNow ? checksLine(prNow.done, prNow.total, prNow.view.checks, prNow.failed) : "";
  // Two sides of a branch that went different ways (a rebase or an amend, or a teammate): a plain push would be refused, a force
  // push replaces the remote's commits, so it is a row of its own, asked about first (the Changes mock, p09, p10).
  const diverged = f.may && !!s.upstream && s.ahead > 0 && s.behind > 0 && !DEFAULT_BRANCH.test(s.branch);
  return (
    <footer className="gf-foot" aria-label="Commit">
      {m.confirmUI}
      {f.snap.failure && <FailNote f={f} message={message} />}
      {held && <PushStop stops={held.stops} onCancel={() => setHeld(null)} onPush={() => (setHeld(null), held.go())} />}
      {f.may && !held && <PushHints hints={hints.shown} onAway={hints.away} />}
      {prUrl && (
        <div className="gf-prline">
          <a className="gf-prnum" href={prUrl} target="_blank" rel="noreferrer" title={`Open the ${wordsOf(s.forge?.kind).change}`}>
            <Icon name="gitPullRequest" size={13} />#{prNum ?? ""}
            <Icon name="external" size={12} />
          </a>
          {prNow && prNow.view.state === "open" && prNow.view.checks !== "none" && (
            <span className="gf-checks">
              <StatusMark state={prNow.view.checks === "pending" ? "working" : prNow.view.checks === "failing" ? "failed" : "done"} size="sm" label="" />
              {line}
            </span>
          )}
        </div>
      )}
      {diverged && (
        <div className="gf-force">
          <span className="gf-force-label">{`Replace ${s.behind} ${s.behind === 1 ? "commit" : "commits"} on origin/${s.branch}`}</span>
          <span className="gf-force-pop">
            <Button type="button" variant="outline" size="sm" disabled={!!busy || f.running} onClick={() => setForcing((v) => !v)} aria-expanded={forcing}>
              Force push
            </Button>
            <Popover open={forcing} onClose={() => setForcing(false)} side="top" align="end" width={290} title={`Replace ${s.behind} ${s.behind === 1 ? "commit" : "commits"} on origin/${s.branch}?`} description="Uses force-with-lease, so it stops if someone else pushed.">
              <div className="gf-force-acts">
                <Button type="button" variant="outline" size="sm" onClick={() => setForcing(false)}>
                  Cancel
                </Button>
                <Button type="button" size="sm" onClick={() => (setForcing(false), m.step("force"))}>
                  Force push with lease
                </Button>
              </div>
            </Popover>
          </span>
        </div>
      )}
      {f.may && many && (
        <SegmentedControl<string>
          aria-label="Which repos to commit"
          className="gf-scope"
          variant="tray"
          size="sm"
          fullWidth
          value={all ? "\0all" : f.dir}
          onChange={(v) => (v === "\0all" ? setOne(false) : (setOne(true), setDir(v)))}
          options={[{ value: "\0all", label: "All repos", count: repos.length }, ...repos.map((r) => ({ value: r.repo, label: r.name, count: r.files.length }))]}
        />
      )}
      {/* The message, whenever there is something to commit (mock p01): Generate writes it from what goes in. */}
      {f.may && (committing || all) && (
        <div className="gf-box">
          <div className="gf-box-head">
            <label htmlFor="gf-message">Message</label>
            <Button type="button" variant="ghost" size="xs" className="gf-spark" aria-label="Write it" title="Write the message from the changes" disabled={drafting || !(committing || all)} onClick={() => void draft()}>
              {drafting ? <span className="spinner tiny" /> : <Icon name="agent" size={14} />}
              Generate
            </Button>
          </div>
          <TextArea
            ref={box}
            id="gf-message"
            className="gf-msg"
            minRows={2}
            maxRows={8}
            value={message}
            aria-label="Commit message"
            placeholder={drafting ? "Writing it…" : "Message"}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              // ⌘↵ commits, from the box (Arun, 2026-12-05, item 3).
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                if (!busy && !f.running) void once();
              }
            }}
          />
        </div>
      )}
      {/* One big button that follows where the work stands, its ▾ beside it (mock p01 to p07). */}
      <div className="gf-actions">
        <Button type="button" className="gf-go" disabled={!f.may || !!busy || !!across || drafting || merging || (!all && prim.waiting) || (committing && f.running)} title={blocked || undefined} onClick={all ? () => void once() : press} data-testid="gf-go">
          {busy || merging || drafting || across ? <span className="spinner tiny" /> : prim.kind === "checks" ? <StatusMark state="working" size="sm" label="" /> : stepIcon({ kind: "none", label: "", icon: prim.icon } as Step)}
          {label}
          {(committing || all) && !busy && !across && <kbd className="gf-kbd">⌘↵</kbd>}
        </Button>
        <MenuButton label="More git actions" className={cn(buttonVariants({ variant: "default", size: "icon" }), "gf-caret")} end above items={() => (all ? acrossItems(repos.length, !!(s.github || s.forge), !!f.running || !!across, shipAcross) : flowItems(f, { ...m, canCommit: committing, noForce: true }))}>
          <ChevronDownIcon size={14} />
        </MenuButton>
      </div>
      <PrSheet {...p} />
    </footer>
  );
}

/** Why a commit or a push stopped, git's words under it, and Fix it, which hands them to the agent (mock git-c5). */
function FailNote({ f, message = "" }: { f: Flow; /** What was written for the commit that stopped. */ message?: string }) {
  const [all, setAll] = useState(false);
  const fail = f.snap.failure!;
  const gist = (fail.output || fail.error)
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() && !/^(hint:|error: |fatal: )?(Aborting|Please|husky)/i.test(l.trim()))
    .slice(-3)
    .join("\n");
  // "and stage the fix" only where what's staged is what was being committed: asked after "Commit 5 files" (nothing staged), the one
  // staged fix became the whole next commit, "Commit 1 staged", and the other four stayed behind (the 2026-12-10 sweep).
  // Fix with AI: the hook's words, the message and the staged files go to the agent, who is told to fix what it reports and not to get
  // round the hook (the Changes mock, p08).
  const staged = f.s?.staged.map((e) => e.path) ?? [];
  const fix = () =>
    void f
      .tell(
        `${fail.title}${fail.stage ? ` at the ${fail.stage}` : ""}. Fix what it reports${/hook/.test(fail.stage) && staged.length ? " and stage the fix" : ""}. Don't skip or bypass the hook (no --no-verify, no turning it off); don't commit or push, I'll do that.${message.trim() ? `\n\nThe commit message:\n${message.trim()}` : ""}${staged.length ? `\n\nStaged files:\n${staged.map((x) => `- ${x}`).join("\n")}` : ""}\n\nWhat git said:\n\`\`\`\n${(fail.output || fail.error).slice(-4000)}\n\`\`\``,
      )
      // Handed over, the note goes: it stayed over the box with its Fix with AI, and a second press sent the agent the same words again.
      .then((ok) => (ok && f.where ? (putAway(f.where), refreshRepo(f.where)) : undefined));
  return (
    <section className="gf-fail" role="alert" aria-label={fail.title}>
      <div className="gf-line">
        <b>{fail.title}</b>
        {fail.stage && <span>{fail.stage}</span>}
      </div>
      {fail.output ? <pre className={cn("gf-out", all && "all")}>{all ? fail.output : gist}</pre> : <p className="gf-why">{fail.error}</p>}
      {fail.output && (
        <div className="gf-line">
          {f.may && (
            <Button type="button" size="sm" onClick={fix}>
              <AgentMark f={f} />
              Fix with AI
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            {all ? "Hide output" : "Show output"}
          </Button>
        </div>
      )}
    </section>
  );
}

const AgentMark = ({ f }: { f: Flow }) => (f.engine?.tool ? <EngineMark tool={f.engine.tool} size={14} className="gf-mark" /> : <Icon name="agent" size={14} />);

/**
 * A merge, rebase or cherry-pick that stopped on clashing files (mock git-c5): what is under way, how many clash, and Resolve with
 * the agent, Abort, and Continue once nothing clashes. Over the Changes tab's views.
 */
export function ConflictBar(p: FlowProps) {
  const f = useFlow(p);
  const s = f.s;
  if (!f.a || !s || (!s.midway && !s.conflicted.length)) return null;
  const n = s.conflicted.length;
  const resolve = () =>
    void f.tell(
      `${s.midway ? midwayLabel(s.midway) : "A merge"} left ${n === 1 ? "a file" : `${n} files`} clashing: ${s.conflicted.join(", ")}. Settle each clash keeping what both sides meant, take the markers out, and stage each file (git add). Don't commit or continue the merge; I'll do that.`,
    );
  return (
    <section className="gf-clash" aria-label={s.midway ? midwayLabel(s.midway) : "Clashing files"}>
      <div className="gf-line">
        {s.midway && <Badge className="gf-amber">{midwayLabel(s.midway)}</Badge>}
        <b>{n ? `${n} ${n === 1 ? "file clashes" : "files clash"}` : "Nothing clashes now"}</b>
      </div>
      {f.may && (
        <div className="gf-line">
          {n > 0 && (
            <Button type="button" size="sm" onClick={resolve}>
              <AgentMark f={f} />
              Resolve with {f.agentName}
            </Button>
          )}
          {s.midway && (
            <Button type="button" size="sm" variant="outline" disabled={!!f.snap.busy || f.running} onClick={() => void act(f.a!, "abort", { type: "folder.git", action: "abort" }, { title: "Abort stopped", stage: s.midway!.kind })}>
              Abort
            </Button>
          )}
          {s.midway && (
            <Button type="button" size="sm" variant="outline" disabled={n > 0 || !!f.snap.busy || f.running} title={n ? "Mark each file resolved first" : undefined} onClick={() => void act(f.a!, "continue", { type: "folder.git", action: "continue" }, { title: "Continue stopped", stage: s.midway!.kind })}>
              Continue
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

/** The PR form over the Changes tab, open while asked for (the button's "Create pull request", the ▾, the thread card's row). */
function PrSheet(p: FlowProps) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (takeOpen(p.sid, "pr")) setOpen(true);
    const on = (e: Event) => (e as CustomEvent<FlowOpen>).detail.sid === p.sid && (e as CustomEvent<FlowOpen>).detail.what === "pr" && (takeOpen(p.sid, "pr"), setOpen(true));
    addEventListener(FLOW_OPEN, on);
    return () => removeEventListener(FLOW_OPEN, on);
  }, [p.sid]);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <PrForm {...p} onClose={() => setOpen(false)} />
    </Suspense>
  );
}

/**
 * The thread card's "Commit, push & PR" row, saying the same next step as the Changes tab's button (mock git-c2): pressed, it does
 * it (a commit opens the Changes tab's box, a pull request its form); its ▾ holds the rest. A right-click keeps the git menu.
 */
export function FlowRow(p: FlowProps & { onOpen: () => void; menu: (row: ReactNode) => ReactNode }) {
  const f = useFlow(p);
  const m = useMoves(f, p, { message: "", setMessage: () => {}, focus: () => {}, draft: () => {} });
  const st = f.step;
  const busy = f.snap.busy;
  const press = () => {
    if (!st) return p.onOpen();
    if (st.kind.startsWith("commit") || st.kind === "pr") {
      p.onOpen();
      openFlow(p.sid, st.kind === "pr" ? "pr" : "commit");
      return;
    }
    // The same read before a push from this row as the commit box makes (it went up unread from here).
    if (st.kind === "push" || st.kind === "publish") return void pushChecked(f, p, () => m.go(), () => (p.onOpen(), openFlow(p.sid, "commit")));
    m.go();
  };
  const row = (
    <button type="button" className="tc-row gf-row" onClick={press} disabled={!!st && st.kind === "none" ? false : !!busy} title={st && st.kind !== "none" ? st.label : "Open the changes"}>
      <span className="tc-ic">{busy ? <span className="spinner tiny" /> : st && st.kind !== "none" ? (stepIcon(st, 14) ?? <Icon name="gitCommit" size={14} />) : <Icon name="gitPullRequest" size={14} />}</span>
      <span className="tc-text">{st && st.kind !== "none" ? st.label : "Commit, push & PR"}</span>
    </button>
  );
  return (
    <div className="tc-row-wrap gf-row-wrap">
      {m.confirmUI}
      {p.menu(row)}
      {f.may && f.s && (
        <MenuButton label="More git actions" className="tc-end-btn" end items={() => flowItems(f, { commit: () => (p.onOpen(), openFlow(p.sid, "commit")), step: m.step, force: m.force, undo: m.undo, canCommit: !!m.kind })}>
          <Icon name="chevronDown" size={14} />
        </MenuButton>
      )}
    </div>
  );
}

export type { Snap };

/**
 * The one next step after a commit, on the commit's own line in the chat (Arun, 2026-12-09: "I need this product to be so easy to use
 * and navigate"; the audit's fix 13: after a commit nothing said what came next). With no origin, Merge into main (Land it); with one,
 * Publish branch or Push; on GitHub with nothing to push, Create pull request. Nothing while there is more to commit, or nothing to do.
 */
export function CommitNext(p: FlowProps & { onChanges?: () => void }) {
  const f = useFlow(p);
  const m = useMoves(f, p, { message: "", setMessage: () => {}, focus: () => {}, draft: () => {} });
  const st = f.step;
  if (!st || !f.may || !["merge", "publish", "push", "pr"].includes(st.kind)) return null;
  const busy = f.snap.busy;
  const press = () => {
    // Merged here, at once: the folder stays on its branch and main moves to it (runner/git-flow.ts mergeOf).
    if (st.kind === "merge") return m.step("merge");
    // Push and Publish branch do it, here: they opened the Changes tab, where the person pressed Push a second time (the
    // 2026-12-10 sweep). What would go up is read first, as the commit box reads it; a key or a conflict marker in it sends the
    // press to that box, which holds it and says why.
    if (st.kind === "push" || st.kind === "publish") return void pushChecked(f, p, () => m.step(st.kind as "push" | "publish"), () => (p.onChanges?.(), openFlow(p.sid, "commit")));
    p.onChanges?.();
    openFlow(p.sid, st.kind === "pr" ? "pr" : "commit");
  };
  return (
    <>
      {m.confirmUI}
      <button type="button" className="link-btn" onClick={press} disabled={!!busy} title={st.kind === "merge" ? "There is no remote to push to: merge this branch into it here" : undefined}>
        {busy === "merge" ? "Merging…" : st.label}
      </button>
    </>
  );
}

/** The turns whose Commit and open PR was closed with its ×, kept so a reload leaves it closed. */
const FINISH_GONE = "friday.finishBar.dismissed";
const goneList = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(FINISH_GONE) ?? "[]") as string[];
  } catch {
    return [];
  }
};
const putGone = (key: string) => {
  try {
    localStorage.setItem(FINISH_GONE, JSON.stringify([...goneList().filter((k) => k !== key), key].slice(-200)));
  } catch {
    // Blocked storage: closed for as long as the page is open.
  }
};

/**
 * "Commit and open PR" under a finished turn with changes, when Settings › Git offers it (Arun, 2026-12-18: one step to finish, as an
 * option). One press: the message written as the commit box writes it, the commit, the push and the pull request, by the same moves
 * as the box (useMoves "pr-now" for one repo, acrossRepos for a thread in several); its progress in place, then the PR link(s). With
 * no forge it is "Commit" only. Never while the agent works or waits on someone, never with nothing to commit, never on its own.
 */
export function FinishBar(p: FinishProps) {
  const [on, setOn] = useState(oneStepPrOn);
  useEffect(() => {
    const read = () => setOn(oneStepPrOn());
    addEventListener(ONE_STEP_PR, read);
    addEventListener("storage", read);
    return () => (removeEventListener(ONE_STEP_PR, read), removeEventListener("storage", read));
  }, []);
  // Off, the folder isn't read at all.
  return on ? <FinishBarOn {...p} /> : null;
}

type FinishProps = FlowProps & { /** The turn's end (its run.ended seq): a × closes it for this turn only. */ turn: number; onChanges?: () => void };

function FinishBarOn(p: FinishProps) {
  const f = useFlow(p);
  const key = `${p.sid}:${f.laneId}:${p.turn}`;
  const [gone, setGone] = useState(() => goneList().includes(key));
  const [phase, setPhase] = useState<"idle" | "going" | "done" | "stopped">("idle");
  const [words, setWords] = useState("");
  const [prs, setPrs] = useState<{ name: string; url: string }[]>([]);
  const [stopped, setStopped] = useState("");
  const latest = useRef(p.state);
  latest.current = p.state;
  const diff = p.state.diffs[f.laneId];
  const since = p.events.flatMap((e) => (e.seq > (diff?.seq ?? 0) && e.body.type === "folder.committed" && !e.body.prOnly ? [{ ...(e.body.repo ? { repo: e.body.repo } : {}), paths: e.body.paths ?? [] }] : []));
  const repos = reposChanged(diff?.files ?? [], f.engine?.home || f.engine?.copyOf || f.engine?.cwd || "", since);
  const many = repos.length > 1;
  const guard = async () => {
    // What would go up, read first as the commit box reads it: a key or a conflict marker sends the press to that box, which says why.
    const stops = pushStops(await readPushFindings(f.dir || f.engine?.cwd, (diff?.files ?? []).map((x) => x.path)));
    if (!stops.length) return true;
    p.onChanges?.();
    openFlow(p.sid, "commit");
    return false;
  };
  const m = useMoves(f, p, { message: "", setMessage: () => {}, focus: () => {}, draft: () => {} });
  const s = f.s;
  const forge = !!s && !!(s.github || s.forge);
  const short = wordsOf(s?.forge?.kind).short;
  const kind = commitKind(f);
  if (phase === "idle" && (gone || !f.may || f.running || !s || (!many && !kind) || s.conflicted.length)) return null;
  const draft = async (): Promise<string> => {
    const q = kind === "staged" ? "&staged=1" : kind === "all" ? "&work=1" : "";
    const d = (await fetch(`/api/sessions/${encodeURIComponent(p.sid)}/commit-message?invite=${encodeURIComponent(p.invite)}&lane=${encodeURIComponent(f.laneId)}${q}`)
      .then((r) => r.json())
      .catch(() => null)) as { message?: string } | null;
    return d?.message?.trim() ?? "";
  };
  const go = async () => {
    setPhase("going");
    setWords("Writing the message…");
    const message = await draft();
    if (!message) return (setStopped("No message could be written."), setPhase("stopped"));
    if (many) {
      if (forge && !(await guard())) return setPhase("idle");
      setWords("Committing…");
      const { acrossRepos } = await import("./across-repos.js");
      const r = await acrossRepos({ sid: p.sid, invite: p.invite, lane: f.laneId, send: p.send, repos, message, pr: forge, prOf: (repo) => (repo ? (latest.current.repoPrs?.[repo] ?? "") : (latest.current.pr?.url ?? "")), step: setWords });
      if (!r.ok) return (setStopped(r.error ?? "That stopped."), setPhase("stopped"));
      setPrs(r.prs);
      return setPhase("done");
    }
    if (forge && !(await guard())) return setPhase("idle");
    if (f.where) putAway(f.where);
    setWords("Committing…");
    const ok = await m.commit(forge ? "pr-now" : undefined, true, message);
    const fail = f.where ? snapOf(keyOf(f.where)).failure : null;
    if (!ok || fail) return (setStopped(fail?.title ?? (forge ? `Committed, but the ${short} didn't open.` : "That stopped.")), setPhase("stopped"));
    setPhase("done");
  };
  const busy = f.snap.busy;
  const doing = m.checking ? "Running the repo's checks…" : busy === "commit" ? "Committing…" : busy === "pr" ? `Pushing and opening the ${short}…` : words;
  const label = forge ? (many ? `Commit and open ${repos.length} ${short}s` : `Commit and open ${short}`) : "Commit";
  const close = () => (putGone(key), setGone(true), setPhase("idle"));
  // The one pull request a single repo opened: the session's, as the projection has it once the server says so.
  const links = many ? prs : forge && p.state.pr?.url && !p.state.pr.merged ? [{ name: "", url: p.state.pr.url }] : [];
  return (
    <div className={cn("finish-bar", phase === "stopped" && "is-stopped")} role="group" aria-label="Finish this turn">
      {phase === "done" ? (
        <>
          <StatusMark state="done" size="sm" label="" />
          <span className="finish-text">{forge ? (links.length ? (links.length > 1 ? `${links.length} ${short}s opened` : `${wordsOf(s?.forge?.kind).Change} opened`) : `Opening the ${short}…`) : `Committed${s?.branch ? ` on ${s.branch}` : ""}`}</span>
          {links.map((l) => (
            <a key={l.url} className="gf-prnum" href={l.url} target="_blank" rel="noreferrer" title={`Open the ${wordsOf(s?.forge?.kind).change}`}>
              <Icon name="gitPullRequest" size={13} />
              {l.name ? `${l.name} ` : ""}#{/\/(?:pull|merge_requests)\/(\d+)/.exec(l.url)?.[1] ?? ""}
              <Icon name="external" size={12} />
            </a>
          ))}
        </>
      ) : phase === "stopped" ? (
        <>
          <StatusMark state="failed" size="sm" label="" />
          <span className="finish-text">{stopped}</span>
          {p.onChanges && (
            <Button type="button" size="sm" variant="outline" onClick={() => (p.onChanges!(), openFlow(p.sid, "commit"))}>
              Open changes
            </Button>
          )}
        </>
      ) : (
        <Button type="button" size="sm" className="finish-go" disabled={phase === "going"} onClick={() => void go()}>
          {phase === "going" ? <span className="spinner tiny" /> : <Icon name={forge ? "gitPullRequest" : "gitCommit"} size={14} />}
          {phase === "going" ? doing : label}
        </Button>
      )}
      {phase !== "going" && <IconButton size="sm" className="finish-x" icon={<Icon name="x" size={14} />} label="Dismiss" title="" onClick={close} />}
    </div>
  );
}
