import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { access, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { SETTLE_WORDS, conflictExcerpt, hunkKey, joinSettled, keepSide, parseConflicts, settledHunks, settleFile, type Conflicted } from "./merge-settle.js";
import { git } from "./runner/git-exec.js";
import { dropWorktree, inWorktreeLine, worktreeRoot } from "./runner/git.js";
import { runStep, type StepRun } from "./runner/step-run.js";
import { testCounts } from "./test-proof.js";
import { heavySlot } from "./check-queue.js";
import { affectedTests } from "./affected-tests.js";
import {
  commitMessage,
  conflictLines,
  firstConflict,
  hasMarkers,
  numstat,
  relabel,
  settledLines,
  took,
  type CombineConflict,
  type CombineStep,
  type CombineView,
  type CombineState,
} from "./thread-split.js";

/**
 * Threads brought together as one commit (Arun, 2026-12-12, mock thread-mock's conflict, ready and done; what folded in Land it's
 * page). Each thread's work, committed in its own copy if it wasn't, is merged in the order given in a fresh worktree off the
 * opener's branch, so the person's own folder is never touched until they say Commit. A conflict a rule can't settle (merge-settle.ts
 * settleFile: both added imports, both raised a budget) goes to the opener's agent, which answers with the settled file; the card
 * shows where, why, and each side's lines by the thread they came from. Then the project's checks run there; a failure stops it
 * and asks, since merges land only when checks pass. Ready, it waits for the person: Commit squashes the merges into one commit
 * on the opener's branch (a fast-forward of what they have checked out), with a line per thread, and Undo takes it back. One Friday
 * starts by itself (auto: linked threads, the opener's agent's bring_together) runs no checks or review and commits once merged; the
 * opener's agent checks what landed (Arun, 2026-12-16).
 */

export interface CombineThread {
  sid: string;
  title: string;
  does?: string;
  /** The thread's own copy of the repository. */
  cwd: string;
}

export interface CombineDeps {
  /** The card as it stands now, kept on the opener's session (split.combine). */
  show(sid: string, view: CombineView): Promise<void>;
  /** A conflict no rule settles, put to the opener's agent: it answers with combine.settle (manage_threads settle). */
  ask(sid: string, q: { id: string; file: string; text: string; ours: string; theirs: string; path: string; hunks: number }): Promise<void>;
  /** Push the branch and open a pull request: its link. */
  openPr?(cwd: string, title: string, body: string): Promise<string | undefined>;
  /**
   * One review of the whole merged change, by another coding tool on a cheap model (the checks research, recommendation 8): null when
   * it isn't worth one (small, nothing risky) or none could; else the must-fix issues it found, each checked against the diff.
   */
  review?(sid: string, dir: string, base: string): Promise<{ name: string; mustFix: string[] } | null>;
  /** The card as last shown in this session, kept in its log: what's left of a combine this run of Friday never started. */
  last?(sid: string): Promise<CombineView | null>;
  /**
   * A combine Friday started by itself (auto) that can't land as it is: checks failed, the review found must-fixes, a hook refused it.
   * Told to the opener's agent, which carries it on (hands the fix to a thread and brings them together again), never left on the person.
   */
  stuck?(sid: string, text: string): Promise<void>;
  /**
   * A combine Friday started by itself (auto) committed: Friday runs no checks or review on it, the opener's agent checks what came in
   * and fixes what fails, or hands it to the thread whose work it is (Arun, 2026-12-16: "the stuff being brought is checked by the
   * parent thread").
   */
  landed?(sid: string, a: { sha: string; branch: string; titles: string[]; files: number }): Promise<void>;
  /**
   * Ship when green, this project's switch (Arun, 2026-12-16): a combine Friday started by itself opens a pull request once the checks
   * pass, and the pull request is handed to Friday to see through (shepherd.ts: failing CI fixed and pushed). Merging stays the person's.
   */
  ship?(sid: string): Promise<boolean>;
  /** A pull request Ship when green opened: Friday watches it (pr.shepherd on). False when it couldn't. */
  watch?(sid: string, prUrl: string): Promise<boolean>;
}

/** Files never committed on a thread's behalf without the person adding them: keys, tokens, environment files. */
const SECRET_SHAPED = [".env", ".env.*", "*.pem", "*.key", "*.p12", "*.pfx", "id_rsa", "id_rsa*", "id_ed25519*", ".npmrc", ".netrc", "*.keystore", "credentials.json"];
const notSecret = SECRET_SHAPED.flatMap((g) => [`:(exclude,glob)${g}`, `:(exclude,glob)**/${g}`]);
const FINAL = ["done", "stopped", "undone", "error", "empty"];
/** A combine's own copy, by its id (start below). */
const ownDir = (name: string, id?: string) => /^combine-.*-[0-9a-f]{8}$/.test(name) && (!id || name.endsWith(`-${id}`));

type Settled = { content: string; why: string };
interface Job {
  sid: string;
  view: CombineView;
  target: string;
  base: string;
  dir: string;
  threads: (CombineThread & { ref: string; branch: string; files: string[] })[];
  waitSettle?: { file: string; conflicted: Conflicted | null; ours: string; theirs: string; resolve: (s: Settled | null) => void };
  /** How each clash was settled in this Bring together, by what both sides said: one met again is settled the same way, not asked. */
  settledBefore: Map<string, { lines: string[]; why: string }>;
  waitPerson?: (a: { action: "commit" | "pr" | "recheck" | "stop"; message?: string }) => void;
  run?: StepRun;
  stopped: boolean;
  /**
   * Brought together by Friday, not a person's press: it commits as soon as the merges are in, with no checks or review, and the
   * opener's agent checks it (Arun, 2026-12-15, 2026-12-16).
   */
  auto?: boolean;
}

const exists = (p: string) => access(p).then(() => true, () => false);
const line = (cwd: string, args: string[]) => git(cwd, args).then((s) => s.trim());
const QUICK = 30_000;

/** Git needs a name to commit with; a repository without one gets Friday's, for this commit only. */
async function who(cwd: string): Promise<string[]> {
  const name = await line(cwd, ["config", "user.name"]).catch(() => "");
  return name ? [] : ["-c", "user.name=Friday", "-c", "user.email=friday@localhost"];
}

export class ThreadCombine {
  private jobs = new Map<string, Job>();
  constructor(private deps: CombineDeps) {}

  /** The combine going on in this session, if one is. */
  current(sid: string): CombineView | null {
    const j = this.jobs.get(sid);
    return j ? structuredClone(j.view) : null;
  }

  /**
   * Where this session's merge stands right now, for the group's header (Arun, 2026-12-15: "needs to be dynamic and accurate"): its
   * state and how many threads are in, or null when none is going. A card a restart left mid-way is said to have ended the first
   * time it is asked (forgotten), so the header never reads "Bringing together…" for a merge no Friday is running.
   */
  async live(sid: string): Promise<{ state: CombineState; merged: number; of: number } | null> {
    const j = this.jobs.get(sid);
    if (!j) {
      if (!this.looked.has(sid)) {
        this.looked.add(sid);
        await this.forgotten(sid).catch(() => false);
      }
      return null;
    }
    if (FINAL.includes(j.view.state)) return null;
    // A thread with no changes is skipped, never merged: not counted, as the card counts it (group-strip.tsx mergeNow). Counted, five
    // threads with two empty ones read "Merging 3 of 5" at the end.
    const merges = j.view.steps.filter((s) => s.kind === "merge" && s.mark !== "skip");
    return { state: j.view.state, merged: merges.filter((s) => s.mark === "done").length, of: merges.length };
  }
  private looked = new Set<string>();

  /** Start bringing these threads together onto the opener's own folder. Errors are said in a sentence. */
  async start(sid: string, p: { target: string; title: string; threads: CombineThread[]; split?: string; auto?: boolean }): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    const was = this.jobs.get(sid);
    if (was && !FINAL.includes(was.view.state)) return { ok: false, error: "Threads are already being brought together here." };
    if (!p.threads.length) return { ok: false, error: "There are no threads to bring together." };
    const top = await line(p.target, ["rev-parse", "--show-toplevel"]).catch(() => "");
    if (!top) return { ok: false, error: "This session's folder isn't a git repository, so there's nothing to merge into." };
    const branch = await line(top, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "HEAD");
    if (branch === "HEAD") return { ok: false, error: "This session's folder isn't on a branch. Make one first." };
    const base = await line(top, ["rev-parse", "HEAD"]);
    for (const t of p.threads) if ((await line(t.cwd, ["rev-parse", "--show-toplevel"]).catch(() => "")) === top) return { ok: false, error: `"${t.title}" works in this session's own folder, so it has no work of its own to bring in.` };
    const id = randomBytes(4).toString("hex");
    const view: CombineView = {
      id,
      ...(p.split ? { split: p.split } : {}),
      state: "merging",
      steps: [
        ...p.threads.map((t): CombineStep => ({ kind: "merge", mark: "wait", thread: { sid: t.sid, title: t.title, branch: "" } })),
        // Friday's own (auto) has no checks row: the opener's agent checks what lands (landed).
        ...(p.auto ? [] : [{ kind: "checks", mark: "wait" } as CombineStep]),
        { kind: "commit", mark: "wait" },
      ],
      conflicts: [],
      message: commitMessage(p.title, p.threads),
      branch,
    };
    const job: Job = { sid, view, target: top, base, dir: path.join(worktreeRoot(), `combine-${path.basename(top).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 24) || "repo"}-${id}`), threads: [], settledBefore: new Map(), stopped: false, ...(p.auto ? { auto: true } : {}) };
    this.jobs.set(sid, job);
    await this.show(job);
    void this.run(job, p.threads).catch(async (e: Error) => {
      if (job.stopped) return;
      job.view.state = "error";
      job.view.error = e.message.slice(0, 400);
      for (const s of job.view.steps) if (s.mark === "run") s.mark = "fail";
      await this.show(job);
      await this.cleanup(job);
      if (job.auto) await this.deps.stuck?.(sid, `It stopped: ${job.view.error}`).catch(() => {});
    });
    return { ok: true, id };
  }

  /**
   * The opener's agent's settled file, for the conflict it was asked about; or the person's pick of a side from the card over the box
   * (`by` person, Arun 2026-12-16: "Keep ours", "Keep theirs", "Both"), `at` the clash they saw (its place in the card's conflicts).
   * Whichever comes first is used: the other is told the clash is already settled, and how.
   */
  settle(sid: string, file: string, content: string, why: string, keep?: "ours" | "theirs" | "both", by: "agent" | "person" = "agent", at?: number): { ok: true } | { ok: false; error: string } {
    const j = this.jobs.get(sid);
    const w = j?.waitSettle;
    const same = (a: string, b: string) => path.normalize(a) === path.normalize(b);
    // Settled already (by the other, a moment before): said as such, with how, never "nothing is waiting".
    const was = j?.view.conflicts.findLast((c, i) => c.settled && same(c.file, file) && (at === undefined || i === at));
    if (j && was && (!w || (at !== undefined && at !== j.view.conflicts.length - 1) || !same(file, w.file))) return { ok: false, error: `That clash in ${was.file} is already settled: ${was.why}` };
    if (!j || !w) return { ok: false, error: "Nothing here is waiting on a settled file." };
    if (!same(file, w.file)) return { ok: false, error: `The conflict waiting is in ${w.file}, not ${file}.` };
    if (at !== undefined && at !== j.view.conflicts.length - 1) return { ok: false, error: "That clash is already settled." };
    if (by === "person") {
      if (!keep) return { ok: false, error: "Pick a side to keep, or both." };
      if (!w.conflicted) return { ok: false, error: `${w.file}'s clash can't be settled by picking a side. The agent is settling it.` };
      content = "";
      why = keep === "both" ? `You kept both: ${w.ours}'s lines, then ${w.theirs}'s.` : `You kept ${keep === "ours" ? w.ours : w.theirs}'s side.`;
    }
    // One side kept (or both) in every conflict: no file to send back.
    if (keep && !content) {
      if (!w.conflicted) return { ok: false, error: "That file's conflicts can't be kept by side: send the whole settled file as content." };
      content = keepSide(w.conflicted, keep);
    }
    if (!content) return { ok: false, error: "Say keep (ours, theirs or both), or send the whole settled file as content." };
    if (hasMarkers(content)) return { ok: false, error: "That still has conflict markers in it (<<<<<<<, =======, >>>>>>>). Send the whole file as it should be." };
    j.waitSettle = undefined;
    why = why.replace(/\s+/g, " ").trim().slice(0, 240);
    // Marked at once, not when the file is written: a second settle a moment later is told it's settled, and how.
    Object.assign(j.view.conflicts.at(-1) ?? {}, { settled: true, ...(why ? { why } : {}) });
    w.resolve({ content, why });
    return { ok: true };
  }

  /** The person's say: commit (or commit and open a pull request) with this message, run the checks again, stop, or undo the commit. */
  async act(sid: string, action: "commit" | "pr" | "recheck" | "stop" | "undo", message?: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const j = this.jobs.get(sid);
    if (!j) return (await this.forgotten(sid)) ? { ok: true } : { ok: false, error: "There's nothing being brought together here." };
    if (action === "undo") return this.undo(j);
    if (action === "stop") {
      if (FINAL.includes(j.view.state)) return { ok: false, error: "It has already finished." };
      j.stopped = true;
      j.run?.stop();
      j.waitSettle?.resolve(null);
      j.waitPerson?.({ action: "stop" });
      j.view.state = "stopped";
      for (const s of j.view.steps) if (s.mark === "run" || s.mark === "ask") s.mark = "wait";
      await this.show(j);
      await this.cleanup(j);
      return { ok: true };
    }
    if (!j.waitPerson) return { ok: false, error: action === "recheck" ? "The checks aren't waiting to run again." : "It isn't ready to commit yet." };
    if (action === "recheck" && j.view.state !== "failed") return { ok: false, error: "The checks aren't waiting to run again." };
    if ((action === "commit" || action === "pr") && j.view.state !== "ready") return { ok: false, error: "It isn't ready to commit yet." };
    const f = j.waitPerson;
    j.waitPerson = undefined;
    f({ action, ...(message?.trim() ? { message: message.trim().slice(0, 4000) } : {}) });
    return { ok: true };
  }

  /**
   * A card left mid-way by a Friday that quit or crashed: the job lived only in that run, so it is said to have ended, with
   * nothing committed, and its copy goes (audit 2026-12-13, P1-5). Before, the card read "Merging" for good and its copy stayed.
   */
  private async forgotten(sid: string): Promise<boolean> {
    const view = await this.deps.last?.(sid).catch(() => null);
    if (!view || FINAL.includes(view.state)) return false;
    view.state = "error";
    view.error = "Friday was restarted while this ran, so nothing was committed. Bring the threads together again.";
    for (const s of view.steps) if (s.mark === "run" || s.mark === "ask") s.mark = "fail";
    await this.deps.show(sid, view);
    await ThreadCombine.sweep(0, view.id);
    return true;
  }

  /**
   * Takes away combine copies no running combine holds: at start, the ones older than `olderThanMs` (another Friday on this
   * computer may still be using a newer one); `id`, that one combine's.
   */
  static async sweep(olderThanMs = 6 * 60 * 60_000, id?: string): Promise<number> {
    const root = worktreeRoot();
    let gone = 0;
    for (const name of await readdir(root).catch(() => [] as string[])) {
      if (!ownDir(name, id)) continue;
      const dir = path.join(root, name);
      const st = await stat(dir).catch(() => null);
      if (!st?.isDirectory() || Date.now() - st.mtimeMs < olderThanMs) continue;
      if (await dropWorktree(dir, true, { save: false }).catch(() => false)) gone++;
    }
    return gone;
  }

  private async show(j: Job) {
    await this.deps.show(j.sid, structuredClone(j.view));
  }

  private person(j: Job) {
    return new Promise<{ action: "commit" | "pr" | "recheck" | "stop"; message?: string }>((resolve) => (j.waitPerson = resolve));
  }

  private async run(j: Job, threads: CombineThread[]) {
    const skipped: string[] = [];
    // Each thread's work as a commit on its own branch: what an agent left uncommitted is committed there first.
    for (const [i, t] of threads.entries()) {
      const top = await line(t.cwd, ["rev-parse", "--show-toplevel"]).catch(() => "");
      if (!top) throw new Error(`${t.title}'s folder isn't there any more.`);
      const dirty = (await git(top, ["status", "--porcelain"])).trim();
      if (dirty) {
        // What the agent left, as its commit, but never a key or an environment file it happened to make: those stay in its
        // copy, untracked, and the card says so (audit 2026-12-13, P1-5).
        await git(top, ["add", "-A", "--", ".", ...notSecret]);
        const left = (await git(top, ["status", "--porcelain", "--untracked-files=all"]).catch(() => "")).split("\n").filter((l) => l.startsWith("??")).map((l) => l.slice(3).trim());
        const kept = left.filter((f) => SECRET_SHAPED.some((g) => path.matchesGlob(path.basename(f), g)));
        if (kept.length) skipped.push(...kept.map((f) => `${t.title}: ${f}`));
        if ((await git(top, ["diff", "--cached", "--name-only"])).trim()) await git(top, [...(await who(top)), "commit", "-q", "-m", `${t.title}`]);
      }
      const ref = await line(top, ["rev-parse", "HEAD"]);
      const branch = await line(top, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "HEAD");
      const files = (await git(j.target, ["diff", "--name-only", `${j.base}...${ref}`]).catch(() => "")).split("\n").filter(Boolean);
      const n = numstat(await git(j.target, ["diff", "--numstat", `${j.base}...${ref}`]).catch(() => ""));
      j.threads.push({ ...t, ref, branch: branch === "HEAD" ? ref.slice(0, 7) : branch, files });
      const s = j.view.steps[i]!;
      s.thread = { sid: t.sid, title: t.title, branch: branch === "HEAD" ? ref.slice(0, 7) : branch };
      Object.assign(s, n);
    }
    if (skipped.length) j.view.skipped = skipped.slice(0, 20);
    // A thread that changed nothing has nothing to merge (Arun, 2026-12-16, of "Merged Pi monitor · 0 files", then checks and a
    // commit for none: "everything needs to be actually correct"): its row says so and it is left out. None changed anything: the
    // card says there's nothing to bring in, and nothing is merged, checked or committed.
    for (const [i, t] of [...j.threads.entries()].reverse())
      if (!t.files.length) {
        const s = j.view.steps[i]!;
        s.mark = "skip";
        delete s.files;
        delete s.add;
        delete s.del;
        j.threads.splice(i, 1);
      }
    if (!j.threads.length) {
      j.view.state = "empty";
      for (const s of j.view.steps) s.mark = "skip";
      await this.show(j);
      return;
    }
    await this.show(j);
    await inWorktreeLine(j.target, () => git(j.target, ["worktree", "add", "-q", "--detach", j.dir, j.base], { timeout: 300_000 }));
    const modules = path.join(j.target, "node_modules");
    if (await exists(modules)) await symlink(await realpath(modules).catch(() => modules), path.join(j.dir, "node_modules"), "junction").catch(() => {});
    const id = await who(j.dir);
    for (const [i, t] of j.threads.entries()) {
      if (j.stopped) return;
      // Its own row, by thread: rows of threads with no changes stay in the list, skipped.
      const s = j.view.steps.find((x) => x.kind === "merge" && x.thread?.sid === t.sid)!;
      s.mark = "run";
      await this.show(j);
      // As whoever commits it: git merge wants a name even with --no-commit, and a computer with none set (a fresh CI runner) refused.
      await git(j.dir, [...id, "merge", "--no-ff", "--no-commit", t.ref], { ok: [1] });
      const conflicted = (await git(j.dir, ["diff", "--name-only", "--diff-filter=U"])).split("\n").filter(Boolean);
      for (const file of conflicted) {
        if (j.stopped) return;
        const full = path.join(j.dir, file);
        const text = await readFile(full, "utf8");
        const fc = firstConflict(text);
        const oursFrom = j.threads.slice(0, i).filter((x) => x.files.includes(file)).at(-1)?.title ?? "Already in";
        const rule = settleFile(text, file);
        let settled: Settled | null = rule && !hasMarkers(rule.text) ? { content: rule.text, why: `Both sides kept: ${rule.why.map((w) => SETTLE_WORDS[w]).join(", ")}.` } : null;
        const conflict: CombineConflict = { file, line: fc?.line ?? 1, why: "Both threads changed these lines.", lines: [], settled: false };
        if (fc) conflict.lines = conflictLines(fc, [], oursFrom, t.title).filter((l) => l.sign === "-");
        // The same clash settled earlier in this Bring together (several threads carrying one change): settled as it was then.
        const parsed = parseConflicts(text);
        const before = !settled && parsed ? parsed.hunks.map((h) => j.settledBefore.get(hunkKey(h))) : [];
        if (parsed && before.length && before.every(Boolean)) settled = { content: joinSettled(parsed, before.map((b) => b!.lines)), why: before[0]!.why };
        if (!settled) {
          // The clash as the card over the box puts it to the person (Arun, 2026-12-16): how many places, and whose sides.
          Object.assign(conflict, { places: parsed?.hunks.length ?? 0, ours: oursFrom, theirs: t.title });
          j.view.conflicts.push(conflict);
          j.view.state = "settling";
          s.note = `Conflict in ${path.basename(file)} · fixing`;
          await this.show(j);
          settled = await new Promise<Settled | null>((resolve) => {
            j.waitSettle = { file, conflicted: parsed, ours: oursFrom, theirs: t.title, resolve };
            void this.deps.ask(j.sid, { id: j.view.id, file, text: conflictExcerpt(relabel(text, oursFrom, t.title)), ours: oursFrom, theirs: t.title, path: full, hunks: parsed?.hunks.length ?? 0 });
          });
          if (!settled || j.stopped) return;
          const each = parsed ? settledHunks(parsed, settled.content) : null;
          if (parsed && each) parsed.hunks.forEach((h, k) => j.settledBefore.set(hunkKey(h), { lines: each[k]!, why: settled!.why }));
        } else j.view.conflicts.push(conflict);
        await writeFile(full, settled.content, "utf8");
        await git(j.dir, ["add", "--", file]);
        conflict.settled = true;
        conflict.why = settled.why || conflict.why;
        if (fc) conflict.lines = conflictLines(fc, settledLines(settled.content, fc), oursFrom, t.title);
      }
      await git(j.dir, [...id, "commit", "-q", "--no-verify", "--allow-empty", "-m", `Merge ${t.title}`]);
      s.mark = "done";
      delete s.note;
      j.view.state = "merging";
      await this.show(j);
    }
    // The project's checks, where the merges are: a failure stops it, and asks. Friday's own (auto) has none: the opener's agent
    // checks what lands (landed below).
    const checks = j.view.steps.find((x) => x.kind === "checks");
    // The merged tree already checked as the threads finished (rehearse): its pass stands, and nothing runs again here. Check again
    // always runs.
    // One going for these same threads: waited for (a few seconds at most, usually), not run again beside it.
    if (checks) await Promise.race([rehearsalGoing(j.target), new Promise((r) => setTimeout(r, 120_000))]);
    let rehearsed = checks ? combinedVerdict(j.target, await line(j.dir, ["rev-parse", "HEAD^{tree}"]).catch(() => "")) : null;
    while (checks) {
      if (j.stopped) return;
      j.view.state = "checking";
      checks.mark = "run";
      delete checks.note;
      delete j.view.out;
      await this.show(j);
      const r = rehearsed?.ok ? { ok: true, note: `${rehearsed.note} · as they finished` } : await this.checks(j);
      rehearsed = null;
      if (j.stopped) return;
      if (r.ok) {
        checks.mark = r.none ? "skip" : "done";
        checks.note = r.note;
        break;
      }
      checks.mark = "fail";
      checks.note = r.note;
      j.view.state = "failed";
      j.view.out = r.out;
      j.view.error = "The checks failed on the merged work, so nothing is committed.";
      await this.show(j);
      if (j.auto) await this.deps.stuck?.(j.sid, `The checks failed on the merged work (${r.note}), so nothing is committed.${r.out ? `\n\n\`\`\`\n${r.out.slice(-3000)}\n\`\`\`` : ""}`).catch(() => {});
      const a = await this.person(j);
      if (a.action === "stop" || j.stopped) return;
      delete j.view.error;
    }
    // One review of the merged change, not one per thread (the checks research, recommendation 8): only where it pays (big or
    // risky), its must-fix issues on the card. A row only when one ran.
    if (this.deps.review && !j.auto && !j.stopped) {
      const at = j.view.steps.findIndex((x) => x.kind === "commit");
      const step: CombineStep = { kind: "review", mark: "run" };
      const got = await this.deps.review(j.sid, j.dir, j.base).catch(() => null);
      if (got && !j.stopped) {
        step.mark = got.mustFix.length ? "fail" : "done";
        step.note = got.mustFix.length ? `${got.name} · ${got.mustFix.length} to fix` : got.name;
        j.view.steps.splice(at, 0, step);
        if (got.mustFix.length) j.view.out = got.mustFix.map((x) => `• ${x}`).join("\n");
      }
    }
    // Ready: one commit. Friday's own commits now (Arun, 2026-12-15: "you will handle bringing them automatically no longer waiting on
    // user"), unless the review found something to fix first; a person's press waits on them, as before.
    const mustFix = j.view.steps.some((x) => x.kind === "review" && x.mark === "fail");
    let auto = !!j.auto && !mustFix;
    if (j.auto && mustFix) await this.deps.stuck?.(j.sid, `The review of the merged work found things to fix before it lands, so nothing is committed:\n${j.view.out ?? ""}`).catch(() => {});
    const commit = j.view.steps.find((x) => x.kind === "commit")!;
    commit.mark = auto ? "run" : "ask";
    if (!auto) commit.note = "Waiting on you";
    j.view.state = "ready";
    j.view.files = numstat(await git(j.dir, ["diff", "--numstat", j.base, "HEAD"])).files;
    await this.show(j);
    let a: { action: "commit" | "pr" | "recheck" | "stop"; message?: string };
    let sha = "";
    // Friday's own commit, in a project shipping when green: committed and opened as a pull request in one go.
    const ship = auto && !!(await this.deps.ship?.(j.sid).catch(() => false));
    // The one commit that lands runs the repository's own hooks (the merges before it are squashed into it, so theirs skip
    // them); a hook that refuses it says why and the card waits again (audit 2026-12-13, P1-5).
    for (;;) {
      a = auto ? { action: ship ? "pr" : "commit" } : await this.person(j);
      auto = false;
      if (a.action === "stop" || j.stopped) return;
      if (a.message) j.view.message = a.message;
      j.view.state = "committing";
      commit.mark = "run";
      delete commit.note;
      delete j.view.error;
      await this.show(j);
      const now = await line(j.target, ["rev-parse", "HEAD"]);
      if (now !== j.base) throw new Error(`${j.view.branch} moved on while this ran, so the commit wasn't put on it. Bring the threads together again.`);
      await git(j.dir, ["reset", "-q", "--soft", j.base]);
      const msgFile = path.join(path.dirname(j.dir), `.${path.basename(j.dir)}-msg`);
      await writeFile(msgFile, j.view.message, "utf8");
      const made = await git(j.dir, [...id, "commit", "-q", "-F", msgFile]).then(
        () => "",
        (e: Error) => e.message,
      );
      await rm(msgFile, { force: true }).catch(() => {});
      if (!made) {
        sha = await line(j.dir, ["rev-parse", "HEAD"]);
        break;
      }
      j.view.state = "ready";
      commit.mark = "ask";
      commit.note = "Waiting on you";
      j.view.error = `The repository's commit hook stopped it: ${made.replace(/\s+/g, " ").trim().slice(0, 300)}`;
      await this.show(j);
      if (j.auto) await this.deps.stuck?.(j.sid, j.view.error).catch(() => {});
    }
    await git(j.target, ["merge", "-q", "--ff-only", sha]);
    j.view.sha = sha;
    j.view.state = "done";
    commit.mark = "done";
    const files = j.view.files ?? 0;
    await this.cleanup(j);
    if (j.auto) await this.deps.landed?.(j.sid, { sha, branch: j.view.branch, titles: j.threads.map((t) => t.title), files }).catch(() => {});
    if (a.action === "pr" && this.deps.openPr) {
      const [title = "", ...rest] = j.view.message.split("\n");
      const url = await this.deps.openPr(j.target, title, rest.join("\n").trim()).catch((e: Error) => {
        j.view.error = `Committed, but the pull request didn't open: ${e.message.slice(0, 240)}`;
        return undefined;
      });
      if (url) j.view.prUrl = url;
      // Opened by itself: Friday sees its checks through. GitHub's compare page (gh couldn't open it) is no pull request to watch.
      // Shown first: the session knows the pull request as its own from the done card (sessionPr), which the watch looks it up by.
      if (ship && url && /\/pull\/\d+/.test(url)) {
        await this.show(j);
        if (await this.deps.watch?.(j.sid, url).catch(() => false)) j.view.shipping = true;
      }
    }
    await this.show(j);
  }

  private async checks(j: Job): Promise<{ ok: boolean; note: string; out?: string; none?: boolean }> {
    // In the machine-wide queue, and its result kept for the merged tree, so a second Bring together of the same work doesn't run it.
    const tree = await line(j.dir, ["rev-parse", "HEAD^{tree}"]).catch(() => "");
    const r = await heavySlot(() => projectChecks(j.dir, (x) => (j.run = x)));
    if (tree && !r.none && r.note !== "Stopped") verifiedTrees.set(treeKey(j.target, tree), { ok: r.ok, note: r.note, ...(r.command ? { command: r.command } : {}), ...(r.out ? { out: r.out } : {}), at: Date.now() });
    return r;
  }

  private async undo(j: Job): Promise<{ ok: true } | { ok: false; error: string }> {
    if (j.view.state !== "done" || !j.view.sha) return { ok: false, error: "There's no commit to undo." };
    if (j.view.prUrl) return { ok: false, error: "Its pull request is open, so close that first." };
    const now = await line(j.target, ["rev-parse", "HEAD"]);
    if (now !== j.view.sha) return { ok: false, error: `${j.view.branch} has moved on since, so the commit can't be taken back from here.` };
    await git(j.target, ["reset", "-q", "--keep", j.base]);
    j.view.state = "undone";
    await this.show(j);
    return { ok: true };
  }

  private async cleanup(j: Job) {
    if (await exists(j.dir)) await inWorktreeLine(j.target, () => git(j.target, ["worktree", "remove", "--force", j.dir], { timeout: QUICK })).catch(() => {});
  }
}

// ── Rolling merge check (the checks research, 2026-12-14, recommendation 2: "make the merged check rolling, like a merge queue, so
// Bring together is close to instant") ─────────────────────────────────────────────────────────────────────────────────────────────

/** What the project's checks came to on a merged tree, by its folder and the tree's hash: Bring together reuses a pass. */
const verifiedTrees = new Map<string, { ok: boolean; note: string; command?: string; out?: string; at: number }>();
/** By the folder's real path: git's top (/private/var) and the folder as given (/var) are one folder. */
const treeKey = (target: string, tree: string) => `${((p) => { try { return realpathSync.native(p); } catch { return p; } })(path.resolve(target))}\n${tree}`;
/** A rehearsal per target at a time: the next waits for the one going, then runs on what is finished by then. */
const rehearsing = new Map<string, Promise<unknown>>();
/** The newest rehearsal asked for, per target: an older one still waiting its turn steps aside. */
const latest = new Map<string, number>();

/** The rehearsal going on for `target`'s folder, if one is: Bring together waits for it rather than run the same checks beside it. */
export async function rehearsalGoing(target: string): Promise<void> {
  const top = await line(target, ["rev-parse", "--show-toplevel"]).catch(() => "");
  await (rehearsing.get(top) ?? Promise.resolve()).catch(() => {});
}

export type Rehearsal = ({ ok: true; tree: string; note: string; cached?: true } | { ok: false; tree?: string; note: string; out?: string; command?: string; conflict?: string; culprit?: string }) & {
  /** The branch the merged threads are kept on (togetherBranch), when it was written. */
  branch?: string;
};

/**
 * The branch a parent's finished threads are kept on, merged, as they finish: `friday/<its branch>-together`, off the parent's own HEAD.
 * Never the person's branch (Arun, 2026-12-15: "Keep a running merged branch of finished threads ... never touch yours"): bringing
 * nine threads in is one merge of it, not nine. Null off a branch.
 */
export const togetherBranch = (head: string): string | null => (head && head !== "HEAD" ? `friday/${head.replace(/^friday\//, "")}-together` : null);

/** A thread's work as a commit, without touching its copy: what it left uncommitted is written through a throwaway index. */
async function workCommit(cwd: string, skip: readonly string[] = []): Promise<string> {
  const top = await line(cwd, ["rev-parse", "--show-toplevel"]);
  const head = await line(top, ["rev-parse", "HEAD"]);
  if (!(await git(top, ["status", "--porcelain"])).trim()) return head;
  const gitDir = await line(top, ["rev-parse", "--absolute-git-dir"]);
  const idx = path.join(gitDir, `friday-rehearse-${randomBytes(4).toString("hex")}`);
  const env = { GIT_INDEX_FILE: idx };
  try {
    await git(top, ["read-tree", "HEAD"], { env });
    await git(top, ["add", "-A", "--", ".", ...notSecret, ...skip], { env });
    const tree = (await git(top, ["write-tree"], { env })).trim();
    return (await git(top, [...(await who(top)), "commit-tree", tree, "-p", head, "-m", "Friday rehearsal"])).trim();
  } finally {
    await rm(idx, { force: true }).catch(() => {});
  }
}

/**
 * The finished threads merged, in order, in a hidden copy off the target's HEAD, and the project's checks run there in the background
 * (once per merged tree). A conflict or a failure that wasn't there before the last thread came in is pinned on that thread, so it can
 * be sent back by name. Bring together then finds the tree already checked (combinedVerdict) and skips its run.
 */
export async function rehearse(target: string, threads: readonly { title: string; cwd: string }[], /** null: merged only, never checked (the one big check runs at Bring together). */ run: ((dir: string) => ReturnType<typeof projectChecks>) | null = projectChecks): Promise<Rehearsal> {
  const top = await line(target, ["rev-parse", "--show-toplevel"]).catch(() => "");
  if (!top || !threads.length) return { ok: false, note: "Nothing to rehearse" };
  const before = rehearsing.get(top) ?? Promise.resolve();
  // Threads finishing close together: only the newest set is merged and checked once the one going is done; the ones it replaced
  // were a part of it.
  const mine = (latest.get(top) ?? 0) + 1;
  latest.set(top, mine);
  const go = before.catch(() => {}).then(async (): Promise<Rehearsal> => {
    if (latest.get(top) !== mine) return { ok: false, note: "Replaced by a newer one" };
    const base = await line(top, ["rev-parse", "HEAD"]);
    const branch = togetherBranch(await line(top, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => ""));
    /** The merged threads kept on their branch: what merged cleanly, up to a conflict. */
    const keep = async (dir: string): Promise<{ branch?: string }> => {
      if (!branch) return {};
      const ok = await git(dir, ["update-ref", "-m", "Friday: finished threads merged", `refs/heads/${branch}`, "HEAD"]).then(() => true, () => false);
      return ok ? { branch } : {};
    };
    const id = randomBytes(4).toString("hex");
    const dir = path.join(worktreeRoot(), `combine-roll-${path.basename(top).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 20) || "repo"}-${id}`);
    await inWorktreeLine(top, () => git(top, ["worktree", "add", "-q", "--detach", dir, base], { timeout: 300_000 }));
    try {
      const modules = path.join(top, "node_modules");
      if (await exists(modules)) await symlink(await realpath(modules).catch(() => modules), path.join(dir, "node_modules"), "junction").catch(() => {});
      const id2 = await who(dir);
      let lastGood = "";
      for (const [i, t] of threads.entries()) {
        const ref = await workCommit(t.cwd);
        await git(dir, [...id2, "merge", "--no-ff", "--no-commit", ref], { ok: [1] });
        const conflicted = (await git(dir, ["diff", "--name-only", "--diff-filter=U"])).split("\n").filter(Boolean);
        if (conflicted.length) {
          await git(dir, ["merge", "--abort"], { ok: [1, 128] }).catch(() => {});
          return { ok: false, note: `"${t.title}" conflicts in ${conflicted[0]}`, conflict: conflicted[0], culprit: t.title, ...(i > 0 ? await keep(dir) : {}) };
        }
        await git(dir, [...id2, "commit", "-q", "--no-verify", "--allow-empty", "-m", `Merge ${t.title}`]);
        // The tree before the last thread came in: a pass kept for it pins a new failure on that thread.
        if (i === threads.length - 2) lastGood = await line(dir, ["rev-parse", "HEAD^{tree}"]);
      }
      const tree = await line(dir, ["rev-parse", "HEAD^{tree}"]);
      const kept = await keep(dir);
      if (!run) return { ok: true, tree, note: `${threads.length} merged`, ...kept };
      const had = verifiedTrees.get(treeKey(top, tree));
      if (had) return had.ok ? { ok: true, tree, note: had.note, cached: true } : { ok: false, tree, note: had.note, ...(had.out ? { out: had.out } : {}), ...(had.command ? { command: had.command } : {}) };
      const r = await heavySlot(() => run(dir));
      if (r.none) return { ok: false, tree, note: "No checks found" };
      verifiedTrees.set(treeKey(top, tree), { ok: r.ok, note: r.note, ...(r.command ? { command: r.command } : {}), ...(r.out ? { out: r.out } : {}), at: Date.now() });
      if (verifiedTrees.size > 200) verifiedTrees.delete(verifiedTrees.keys().next().value!);
      if (r.ok) return { ok: true, tree, note: r.note };
      // Pinned only where the tree before it passed: a test already failing at the start is nobody's to fix (recommendation 5).
      const before = threads.length > 1 ? verifiedTrees.get(treeKey(top, lastGood)) : undefined;
      return { ok: false, tree, note: r.note, ...(r.out ? { out: r.out } : {}), ...(r.command ? { command: r.command } : {}), ...(threads.length > 1 && before?.ok ? { culprit: threads.at(-1)!.title } : {}) };
    } finally {
      await dropWorktree(dir, true, { save: false }).catch(() => {});
    }
  });
  rehearsing.set(top, go);
  return go.finally(() => {
    if (rehearsing.get(top) === go) rehearsing.delete(top);
  });
}

/** What a test run leaves behind, never a thread's work: not counted when asking whether its work is in. */
const RUN_LEFTOVERS = ["test-results", "playwright-report", "coverage", ".nyc_output"].flatMap((d) => [`:(exclude)${d}`, `:(exclude,glob)**/${d}/**`]);

/**
 * Whether everything a thread did (its commits and what it left uncommitted) is in `target`'s branch already: merging it in would
 * change nothing (git merge-tree). True for a thread that changed nothing, and for one brought together, squashed or not. A thread is
 * closed only then (manage_threads close), so closing never loses work.
 */
export async function workIn(cwd: string, target: string): Promise<{ in: boolean; why?: string }> {
  const top = await line(cwd, ["rev-parse", "--show-toplevel"]).catch(() => "");
  if (!top) return { in: true };
  const ref = await workCommit(top, RUN_LEFTOVERS);
  const head = await line(target, ["rev-parse", "HEAD"]);
  const out = await git(target, ["merge-tree", "--write-tree", head, ref], { ok: [1] }).catch((e: Error) => `error ${e.message}`);
  const tree = out.split("\n")[0]?.trim() ?? "";
  if (!/^[0-9a-f]{40,64}$/.test(tree)) return { in: false, why: "its work couldn't be compared with yours" };
  if (tree === (await line(target, ["rev-parse", "HEAD^{tree}"]))) return { in: true };
  // Brought in squashed and then built on (the same files changed again on yours): merged into today's tip it conflicts, though
  // nothing is missing. In if it was all in one of yours since the thread began, the squashed Bring together commit itself
  // (Arun, 2026-12-15: three threads wouldn't close after the voice change and an overlay fix went on top).
  const base = await line(target, ["merge-base", head, ref]).catch(() => "");
  const since = base ? (await git(target, ["rev-list", "--first-parent", "--max-count=50", `${base}..${head}~1`]).catch(() => "")).split("\n").filter(Boolean) : [];
  for (const c of since) {
    const t = (await git(target, ["merge-tree", "--write-tree", c, ref], { ok: [1] }).catch(() => "")).split("\n")[0]?.trim();
    if (t && t === (await line(target, ["rev-parse", `${c}^{tree}`]))) return { in: true };
  }
  const files = (await git(target, ["diff", "--name-only", "HEAD", tree]).catch(() => "")).split("\n").filter(Boolean);
  return { in: false, why: files.length ? `${files.length} file${files.length === 1 ? "" : "s"} not in yours: ${files.slice(0, 5).join(", ")}${files.length > 5 ? "…" : ""}` : "it conflicts with yours" };
}

/** A merged tree already checked by a rehearsal: what it came to, or null. */
export function combinedVerdict(target: string, tree: string): { ok: boolean; note: string } | null {
  const v = verifiedTrees.get(treeKey(target, tree));
  return v ? { ok: v.ok, note: v.note } : null;
}

/**
 * The project's own checks in `dir`, with no model call: the type check where TypeScript is set up, then `npm test` where there is a
 * test script. Nothing found is said, never read as a pass. Brought together here, and run by the group's end check for a thread
 * that said it was done with nothing behind it (group-run.ts).
 */
/** The project's own check commands in `dir`: the type check where TypeScript is set up, then `npm test` where there is a test script. */
export async function checkCommands(dir: string): Promise<string[]> {
  const cmds: string[] = [];
  let scripts: Record<string, string> = {};
  try {
    scripts = (JSON.parse(await readFile(path.join(dir, "package.json"), "utf8")) as { scripts?: Record<string, string> }).scripts ?? {};
  } catch {
    /* no package.json */
  }
  if ((await exists(path.join(dir, "tsconfig.json"))) && (await exists(path.join(dir, "node_modules", "typescript")))) cmds.push("npx tsc --noEmit -p .");
  if (scripts.test) cmds.push("npm test");
  return cmds;
}

export async function projectChecks(dir: string, running?: (r: StepRun | undefined) => void, /** A thread's changed files: its tests are only those they touch (affected-tests.ts), the whole suite when that can't be told. */ files?: readonly string[]): Promise<{ ok: boolean; note: string; out?: string; none?: boolean; command?: string }> {
  let cmds = await checkCommands(dir);
  if (files?.length && cmds.includes("npm test")) {
    const tree = (await git(dir, ["ls-files", "--cached", "--others", "--exclude-standard"]).catch(() => "")).split("\n").filter(Boolean);
    const some = affectedTests({ command: "npm test", files, tree, pkg: await readFile(path.join(dir, "package.json"), "utf8").catch(() => null) });
    if (some) cmds = cmds.map((c) => (c === "npm test" ? some : c));
  }
  // Nothing ran is not a pass: the row says so (audit 2026-12-13, P1-5; a Python, Go or Rust project read "Checks pass").
  if (!cmds.length) return { ok: true, none: true, note: "None found" };
  // The type check and the tests side by side (the checks research, recommendation 6: "run the parts' checks in parallel"); the first
  // failure in the order given is the one said, as before. Stopping stops both.
  const t0 = Date.now();
  const runs = cmds.map((c) => runStep(dir, c, { CI: "1" }));
  running?.(runs.length === 1 ? runs[0] : { ...runs[0]!, stop: () => runs.forEach((r) => r.stop()) } as StepRun);
  const results = await Promise.all(runs.map((r) => r.done));
  running?.(undefined);
  let out = "";
  for (const [i, r] of results.entries()) {
    const c = cmds[i]!;
    out += r.out;
    if (r.stopped) return { ok: false, note: "Stopped", command: c };
    if (r.code !== 0) return { ok: false, note: `${c} failed`, out: r.out.slice(-3000), command: c };
  }
  const n = testCounts(out);
  return { ok: true, note: `${n.passed !== undefined ? `${n.passed} tests · ` : ""}${took(Date.now() - t0)}`, command: cmds.join(" && ") };
}
