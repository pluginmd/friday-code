import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import "./git-panel.css";
import type { RepoStatus, StatusEntry } from "../runner/git.js";
import type { SessionState } from "../session/projection.js";
import { MAIN_LANE, type DiffFile, type Member } from "../types.js";
import { BranchButton } from "./Branches.js";
import { DiffView } from "./DiffView.js";
import { hunksOf } from "./git-hunks.js";
import { repoLabel } from "./repo-label.js";
import { act, DEFAULT_BRANCH, readRepo, refreshRepo, useFlowDir, useRepo, type Where } from "./git-flow.js";
import { Icon } from "./icons.js";
import { patchLines } from "./patchLines.js";
import { Picker, Skeleton, SkeletonCode, relTime, useConfirm } from "./ui.js";
import { CircleAlertIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/affect/checkbox";
import { commitSet, tick } from "./changes-step.js";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/dass/EmptyState";
import type { Send } from "./useSession.js";

/**
 * The folder's git, worked by hand (Arun, 2026-10-25, after the other tools' git panels): what is staged, what isn't and what
 * is new, each file openable to its hunks, any file or hunk staged, unstaged or thrown away; the branch, how it stands to its
 * upstream and to main; and the branch's history, each commit openable to its changes. Reads come straight from the folder (the
 * repo route, through git-flow.ts's store, which the commit box and the thread card read too); moves go through the session
 * (folder.git), so a change by hand is seen like an agent's.
 *
 * Laid out as the approved mock git-c1 has it (Arun, 2026-12-05: "1-5", "ok looks good"): the branch and what it goes into on one
 * line with the lines changed, then Staged and Changes as one-line rows with no hint under them, a row's stage and throw-away
 * buttons over its counts while it is pointed at. The commit is the tab's foot (GitFlow.tsx CommitBox), no longer a dialog.
 */

type Key = `staged:${string}` | `unstaged:${string}` | `untracked:${string}` | `commit:${string}`;

const LETTER: Record<StatusEntry["status"], string> = { added: "A", modified: "M", deleted: "D", renamed: "R" };

/** Which files were read through, per session: a tick in an open file, kept while the window is. */
const viewedIn = new Map<string, Set<string>>();
type Source = "turn" | "uncommitted" | "branch";

/** The last repository a Commit asked the Git view for (Activity.tsx DiffCard), for a panel drawn just after it was asked. */
let commitIn: { dir: string; at: number } | null = null;
if (typeof addEventListener === "function") addEventListener("friday:commit-in", (e) => void (commitIn = { dir: (e as CustomEvent<{ dir?: string }>).detail?.dir ?? "", at: Date.now() }));

export function GitPanel({ state, sid, invite, send, me, lane }: { state: SessionState; sid: string; invite: string; send: Send; me: Member; lane?: string }) {
  const laneId = lane ?? MAIN_LANE;
  const engine = state.engines[laneId] ?? state.engines[MAIN_LANE];
  const live = !!engine?.online;
  const mayWork = live && engine.mode !== "plan";
  const [open, setOpen] = useState<Key | null>(null);
  const [picked, setSource] = useState<Source | null>(null);
  const [, bumpViewed] = useState(0);
  const [patches, setPatches] = useState<Record<string, DiffFile[] | "loading" | "none" | "failed">>({});
  const openRef = useRef(open);
  openRef.current = open;
  const patchesRef = useRef(patches);
  patchesRef.current = patches;
  // The folders the agent also works in (multi-repo): the latest change set names them; the panel reads and acts in the one picked.
  // Every one it works in, changed or not, so a clean repo can still be picked to pull, branch or look back over (2026-12-17).
  const others = [...new Set([...(state.engines[laneId]?.dirs ?? []), ...(state.diffs[laneId]?.files ?? []).map((f) => f.repo).filter((r): r is string => !!r)])];
  // The folder picked is shared with the commit box (git-flow.ts), so a commit goes where the panel is looking.
  const [dir, setDir] = useFlowDir(sid, laneId);
  // Asked for by a repository's Commit just before this panel was first drawn (the Git view is drawn when first shown).
  useEffect(() => {
    if (commitIn && Date.now() - commitIn.at < 5_000 && others.includes(commitIn.dir)) setDir(commitIn.dir);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (dir && !others.includes(dir)) setDir("");
  }, [others.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  // A repository's Commit in the agents' changes (Activity.tsx DiffCard): this panel, on that repository ("" is its own folder).
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ dir?: string }>).detail?.dir ?? "";
      setDir(d && others.includes(d) ? d : "");
    };
    addEventListener("friday:commit-in", on);
    return () => removeEventListener("friday:commit-in", on);
  }, [others.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const [ask, confirmUI] = useConfirm();
  const alive = useRef(true);
  // Set again on mounting: React's development double mount ran the clean-up once and left every read dropped.
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const where: Where | null = live ? { sid, invite, lane: laneId, dir } : null;
  // On opening, after every run ends, and now and then while the panel is up: a terminal or an agent may have moved things.
  const runsEnded = Object.values(state.laneRuns).filter((r) => r.status !== "running").length + (state.run.status !== "running" ? 1 : 0);
  const snap = useRepo(where, { full: true, poll: true, runsEnded });
  const { status, log, compare, unread, busy } = snap;
  const error = snap.error;
  const read = useCallback(<T,>(op: string, extra = ""): Promise<T | null> => (where ? readRepo<T>(where, op, extra) : Promise.resolve(null)), [sid, invite, laneId, dir, live]); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = useCallback(() => (where ? refreshRepo(where, true) : Promise.resolve()), [sid, invite, laneId, dir, live]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Bumped by each fresh look and each Try again, so the row that is open reads its changes again (below). */
  const [again, setAgain] = useState(0);
  const looked = `${snap.at}:${again}`;
  // What is open may have changed under it: the rest are forgotten, and the open one keeps what it showed until it has been read
  // again. Clearing it too left an open row on "Reading…" for good (2026-10-28 QA; Arun: "TEST EVERYTHING… EVERY INTERACTION").
  useEffect(() => {
    setPatches((p) => Object.fromEntries(Object.entries(p).filter(([k, v]) => k === openRef.current && v !== "loading")));
  }, [snap.at]);

  /** One move through the session, then a fresh look (git-flow.ts act): its failure, if any, is the foot's note. */
  const move = (label: string, cmd: Record<string, unknown>) => (where ? act({ where, send }, label, { type: "folder.git", ...cmd }, { title: "That didn't work", stage: "" }) : Promise.resolve(false));
  const discard = (paths: string[], untracked: boolean) =>
    ask({
      title: untracked ? `Delete ${paths.length === 1 ? paths[0] : `${paths.length} untracked files`}?` : `Throw away the changes to ${paths.length === 1 ? paths[0] : `${paths.length} files`}?`,
      body: untracked ? "They aren't in git, so nothing keeps a copy." : "Staged or not, the files go back to the last commit. There is no undo for this.",
      action: untracked ? "Delete" : "Throw away",
      onConfirm: () => void move("discard", { action: "discard", paths, untracked }),
    });

  /** The file's hunks, or a commit's changes, fetched when its row opens, and again after each fresh look while it is open. */
  const toggle = (key: Key) => setOpen(open === key ? null : key);
  /** A change that couldn't be read, read again: forgotten, and looked at afresh. */
  const readAgain = (key: Key) => {
    setPatches((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== key)));
    setAgain((n) => n + 1);
  };
  const failedRead = (key: Key, what: string) => (
    <p className="gx-failed" role="alert">
      Couldn't read {what}.{" "}
      <button type="button" className="link-btn" onClick={() => readAgain(key)}>
        Try again
      </button>
    </p>
  );
  const readFor = useRef({ open, looked });
  useEffect(() => {
    if (!open) return;
    // Opened again with nothing newer to show: what it read is still right.
    const was = readFor.current;
    readFor.current = { open, looked };
    const have = patchesRef.current[open];
    if (have && have !== "loading" && was.looked === looked && was.open !== open) return;
    if (!have) setPatches((p) => ({ ...p, [open]: "loading" }));
    let stale = false;
    const [kind, ...rest] = open.split(":");
    const ref = rest.join(":");
    void (kind === "commit"
      ? read<{ files: DiffFile[] }>("show", `&ref=${encodeURIComponent(ref)}`)
      : read<{ files: DiffFile[] }>("gitdiff", `&staged=${kind === "staged" ? 1 : 0}&path=${encodeURIComponent(ref)}`)
    ).then((got) => {
      // Nothing came back is not "nothing changed": said as a read that failed, with Try again (below).
      if (!stale && alive.current) setPatches((p) => ({ ...p, [open]: got === null ? (Array.isArray(p[open]) ? p[open] : "failed") : got.files?.length ? got.files : "none" }));
    });
    return () => void (stale = true);
  }, [open, looked, read]);

  const changed = status ? status.staged.length + status.unstaged.length + status.untracked.length + status.conflicted.length : 0;
  const branch = status?.branch ?? engine?.branch ?? "";
  // The agents' own files that git still has changed (as GitFlow.tsx's useFlow reads them): "This turn".
  const nowPaths = status ? [...status.staged, ...status.unstaged].map((e) => e.path).concat(status.untracked) : [];
  const turn = (state.diffs[laneId]?.files ?? []).filter((f) => (dir ? f.repo === dir : !f.repo) && nowPaths.some((p) => p === f.path || p.endsWith(`/${f.path}`))).map((f) => f.path);
  // With nothing left to commit there is no picker to come back with, so no branch view either.
  const source: Source = !changed ? "uncommitted" : (picked ?? (turn.length ? "turn" : "uncommitted"));
  const inTurn = (p: string) => turn.some((a) => a === p || p.endsWith(`/${a}`));
  const chosen = status ? commitSet({ staged: status.staged.map((e) => e.path), unstaged: status.unstaged.map((e) => e.path), untracked: status.untracked, conflicted: status.conflicted.length }, turn) : null;
  const viewed = viewedIn.get(sid) ?? new Set<string>();
  const setViewed = (path: string, on: boolean) => {
    const v = new Set(viewed);
    if (on) v.add(path);
    else v.delete(path);
    viewedIn.set(sid, v);
    if (on) setOpen(null);
    bumpViewed((n) => n + 1);
  };
  /** A row's tick: staged or not, or one more or fewer in what the commit takes (changes-step.ts tick). */
  const toggleTick = (path: string, on: boolean) => {
    if (!chosen) return;
    const t = tick(chosen, path, on);
    if (t.stage.length) void move("stage", { action: "stage", paths: t.stage });
    if (t.unstage.length) void move("unstage", { action: "unstage", paths: t.unstage });
  };

  if (!live) {
    return (
      <div className="gitp gitp-empty">
        <p className="muted">No computer is working in this session right now, so its git can't be read.</p>
      </div>
    );
  }

  /** A file's size as the mock has it: +adds −dels, quiet when nothing is known (a new file not read yet). */
  const sizeOf = (kind: "staged" | "unstaged" | "untracked", path: string) => status?.counts?.[`${kind === "untracked" ? "unstaged" : kind}:${path}`];

  const fileRow = (kind: "staged" | "unstaged" | "untracked", path: string, entry?: StatusEntry) => {
    const key: Key = `${kind}:${path}`;
    const on = open === key;
    const got = patches[key];
    const name = path.split("/").pop() ?? path;
    const folder = path.slice(0, path.length - name.length).replace(/\/$/, "");
    const letter = entry ? LETTER[entry.status] : "A";
    const tone = entry?.status ?? "added";
    const size = sizeOf(kind, path);
    return (
      <li key={key} className={`gitp-file gx-file${on ? " on" : ""}`}>
        <div className="gx-row">
          {mayWork && chosen && <Checkbox className="gx-check" aria-label={`Include ${path}`} checked={chosen.paths.has(path)} disabled={!!busy} onChange={(e) => toggleTick(path, e.target.checked)} />}
          <button type="button" className={`gx-main${viewed.has(path) ? " viewed" : ""}`} aria-expanded={on} onClick={() => toggle(key)} title={entry?.from ? `${entry.from} → ${path}` : path}>
            <span className="gx-name">{name}</span>
            {folder && <span className="gx-dir">{folder}</span>}
            {entry?.from && <span className="gx-dir">from {entry.from.split("/").pop()}</span>}
          </button>
          {/* A binary file has no lines to count: git says 0 and 0, which reads as "nothing changed". */}
          {size && (size[0] > 0 || size[1] > 0) && (
            <span className="gx-nums" aria-hidden={mayWork ? "true" : undefined}>
              <span className="diff-add">+{size[0]}</span>
              <span className="diff-del">−{size[1]}</span>
            </span>
          )}
          {mayWork && (
            <span className="gx-acts">
              {kind !== "staged" && (
                <button type="button" className="gx-icon" title={kind === "untracked" ? "Delete this file" : "Throw the changes away"} aria-label={kind === "untracked" ? `Delete ${path}` : `Throw away the changes to ${path}`} disabled={!!busy} onClick={() => discard([path], kind === "untracked")}>
                  <Icon name={kind === "untracked" ? "trash" : "rewind"} size={14} />
                </button>
              )}
            </span>
          )}
          <span className={`gx-letter is-${tone}`} title={entry ? entry.status : "new, not in git yet"}>
            {letter}
          </span>
        </div>
        {on && (
          <div className="gitp-hunks">
            <Checkbox className="gx-viewed" label="Viewed" checked={viewed.has(path)} onChange={(e) => setViewed(path, e.target.checked)} />
            {got === "loading" || !got ? (
              <SkeletonCode lines={6} label="Reading the change" />
            ) : got === "failed" ? (
              failedRead(key, "this change")
            ) : got === "none" ? (
              <p className="muted small">{kind === "untracked" ? "An empty file." : entry?.status === "deleted" ? "The whole file was deleted." : "Nothing to show."}</p>
            ) : (
              got.flatMap((f) =>
                hunksOf(f).map((h, i) => (
                  <div key={`${f.path}:${i}`} className="gitp-hunk">
                    <DiffView path={f.path} lines={patchLines(h.patch)} defaultOpen maxHeight={300} />
                    {/* Not on a diff cut short for its size: its last hunk ends mid-line, and staging it put a line in the index that is
                        in no file (the 2026-12-10 sweep). The file is still staged or thrown away whole from its row. */}
                    {mayWork && !f.truncated && (
                      <div className="gitp-hunk-acts">
                        <span className="muted small">
                          Hunk {i + 1} of {hunksOf(f).length} · <b className="diff-add">+{h.additions}</b> <b className="diff-del">−{h.deletions}</b>
                        </span>
                        {kind === "staged" ? (
                          <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => void move("hunk", { action: "hunk", patch: h.patch, cached: true, reverse: true })}>
                            Unstage hunk
                          </button>
                        ) : kind === "unstaged" ? (
                          <>
                            <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => void move("hunk", { action: "hunk", patch: h.patch, cached: true })}>
                              Stage hunk
                            </button>
                            <button
                              type="button"
                              className="btn ghost small gitp-danger"
                              disabled={!!busy}
                              onClick={() => ask({ title: `Throw away hunk ${i + 1} of ${f.path}?`, body: "Those lines go back to how the last commit has them.", action: "Throw away", onConfirm: () => void move("hunk", { action: "hunk", patch: h.patch, reverse: true }) })}
                            >
                              Throw away
                            </button>
                          </>
                        ) : null}
                      </div>
                    )}
                  </div>
                )),
              )
            )}
          </div>
        )}
      </li>
    );
  };

  /** A group of files: its name and count, its actions at the end, its rows. No line of hint under it (Arun, 2026-11-28: "hardly any grey"). */
  const section = (title: string, count: number, actions: ReactNode, children: ReactNode, tone = "") =>
    count > 0 ? (
      <section className={`gx-sec${tone ? ` ${tone}` : ""}`} aria-label={title}>
        <header className="gx-sec-head">
          <h3>
            {title} <span className="gx-count">{count}</span>
          </h3>
          {mayWork && <span className="gx-sec-acts">{actions}</span>}
        </header>
        <ul className="gx-list">{children}</ul>
      </section>
    ) : null;

  const unpushed = log?.filter((c) => c.pushed === false).length ?? 0;
  const lines = status ? Object.values(status.counts ?? {}).reduce((t, [a, d]) => [t[0] + a, t[1] + d], [0, 0]) : [0, 0];
  // On a branch, what it has that its base hasn't: the commits that would go into the pull request (mock p04). On main, the history.
  const onBranch = !!compare && compare.ahead > 0 && !!status && !DEFAULT_BRANCH.test(status.branch);
  const commits = log && onBranch ? log.slice(0, compare!.ahead) : log;
  const into = compare?.base ?? (status && !DEFAULT_BRANCH.test(status.branch) ? "main" : "");

  return (
    <div className="gitp gx">
      {confirmUI}
      {/* The branch, what it goes into, and the lines changed here, on one line (mock git-c1). */}
      <header className="gx-head">
        <div className="gx-branch">
          {others.length > 0 && (
            <label className="gitp-dir" title="Which folder: the agent's own, or one it also works in">
              <Picker value={dir} label="Which folder" onChange={setDir} options={[{ value: "", label: engine?.cwd ? repoLabel(engine.home || engine.copyOf || engine.cwd) : "This folder" }, ...others.map((d) => ({ value: d, label: repoLabel(d) }))]} />
            </label>
          )}
          <BranchButton sid={sid} invite={invite} send={send} lane={laneId} branch={branch} idle={state.run.status !== "running"} />
          {into && <span className="gx-into">→ {into}</span>}
          <span className="gx-grow" />
          {changed > 0 || (compare && compare.files > 0) ? (
            <span className="gx-nums gx-total" title="Lines changed on this branch, committed and not">
              <span className="diff-add">+{lines[0] + (compare?.additions ?? 0)}</span>
              <span className="diff-del">−{lines[1] + (compare?.deletions ?? 0)}</span>
            </span>
          ) : null}
        </div>
      </header>
      {error && !(unread && !status) && <p className="form-error gitp-error">{error}</p>}
      <div className="gx-body">
        {!status ? (
          unread ? (
            <EmptyState small className="gx-unread" tone="bad" icon={<CircleAlertIcon />} title="Couldn't read the folder's git" action={<Button variant="outline" size="sm" onClick={() => void refresh()}>Try again</Button>}>
              <span role="alert">{snap.error || "Friday didn't answer. The computer may be busy or offline."}</span>
            </EmptyState>
          ) : (
            // The changes in their shape while git is read: a heading and a few file rows.
            <div className="gx-skel" role="status" aria-label="Reading the folder's git">
              <Skeleton w={92} h={12} />
              {[52, 38, 60].map((w, i) => (
                <div key={i} className="gx-skel-file">
                  <Skeleton w={14} h={14} r={4} />
                  <Skeleton w={`${w}%`} h={11} />
                </div>
              ))}
            </div>
          )
        ) : changed === 0 ? (
          // A branch with commits shows them (below), not a card saying there is nothing to commit (mock p04, p06).
          onBranch ? null : (
          <div className="gx-clean">
            <span className="gx-clean-mark" aria-hidden="true">
              <Icon name="check" size={14} />
            </span>
            <b>Nothing to commit</b>
          </div>
          )
        ) : (
          <>
            {/* Each clashing file says how, and Mark resolved stages it as it now stands (Arun, 2026-12-05, item 5). */}
            {status.conflicted.length > 0 &&
              section(
                "Conflicts",
                status.conflicted.length,
                null,
                status.conflicted.map((p) => (
                  <li key={p} className="gitp-file gx-file gx-clash">
                    <div className="gx-row">
                      <span className="gx-main">
                        <span className="gx-name">{p.split("/").pop()}</span>
                        <span className="gx-dir">{p.slice(0, Math.max(0, p.lastIndexOf("/")))}</span>
                      </span>
                      <Badge className="gf-red">{status.clash?.[p] ?? "both changed"}</Badge>
                      {mayWork && (
                        <Button type="button" variant="outline" size="xs" className="gx-resolve" disabled={!!busy} onClick={() => void move("stage", { action: "stage", paths: [p] })}>
                          Mark resolved
                        </Button>
                      )}
                      <span className="gx-letter is-conflict">U</span>
                    </div>
                  </li>
                )),
                "bad",
              )}
            {/* One list, a tick on each row: ticked goes in the commit (mock p01). The source picks which files: this turn's, or all. */}
            {(() => {
              const rows: [("staged" | "unstaged" | "untracked"), string, StatusEntry | undefined][] = [
                ...status.unstaged.map((e) => ["unstaged", e.path, e] as [("staged" | "unstaged" | "untracked"), string, StatusEntry]),
                ...status.untracked.map((p) => ["untracked", p, undefined] as [("staged" | "unstaged" | "untracked"), string, undefined]),
                ...status.staged.filter((e) => !status.unstaged.some((u) => u.path === e.path)).map((e) => ["staged", e.path, e] as [("staged" | "unstaged" | "untracked"), string, StatusEntry]),
              ].filter(([, p]) => source === "uncommitted" || inTurn(p) || (chosen?.paths.has(p) ?? false));
              // Branch against its base: the commits below are the answer, so no rows here, and the count is the files they changed.
              const list = source === "branch" ? [] : rows;
              const shown = source === "branch" ? (compare?.files ?? 0) : rows.length;
              const ticked = rows.filter(([, p]) => chosen?.paths.has(p)).length;
              return (
                <section className="gx-sec" aria-label="Changes">
                  <header className="gx-sec-head">
                    <h3>
                      <Picker<Source>
                        className="gx-source"
                        value={source}
                        label="Which changes"
                        onChange={setSource}
                        options={[
                          { value: "turn", label: "This turn", disabled: !turn.length },
                          { value: "uncommitted", label: "Uncommitted" },
                          ...(compare && compare.ahead > 0 ? [{ value: "branch" as Source, label: `Branch vs ${compare.base}` }] : []),
                        ]}
                      />{" "}
                      <span className="gx-count">{shown}</span>
                    </h3>
                    {mayWork && (
                      <span className="gx-sec-acts">
                        {source !== "branch" && status.staged.length > 0 && (
                          <Button type="button" variant="ghost" size="xs" disabled={!!busy} onClick={() => void move("unstage", { action: "unstage", paths: status.staged.map((e) => e.path) })}>
                            Unstage all
                          </Button>
                        )}
                        {source !== "branch" && ticked < shown && (
                          <Button type="button" variant="ghost" size="xs" disabled={!!busy} onClick={() => void move("stage", { action: "stage", paths: rows.map(([, p]) => p) })}>
                            Stage all
                          </Button>
                        )}
                      </span>
                    )}
                  </header>
                  {list.length > 0 && <ul className="gx-list">{list.map(([k, p, e]) => fileRow(k, p, e))}</ul>}
                </section>
              );
            })()}
          </>
        )}
        {/* The branch's commits, newest first, a line each: hollow ones are only on this computer. */}
        <section className="gx-sec gx-history" aria-label="History">
          <header className="gx-sec-head">
            <h3>
              {onBranch ? "Committed on branch" : "History"} {commits && commits.length > 0 && <span className="gx-count">{commits.length}</span>}
            </h3>
            {unpushed > 0 && <span className="gx-unpushed">{unpushed} not pushed</span>}
          </header>
          {!log ? (
            // The commits' rows in grey: a dot and a subject.
            <div className="gx-skel-log" role="status" aria-label="Reading the history">
              {[64, 48, 72, 40, 56].map((w, i) => (
                <div key={i} className="gx-skel-commit">
                  <Skeleton w={9} h={9} r={5} />
                  <div className="gx-skel-text">
                    <Skeleton w={`${w}%`} h={11} />
                  </div>
                </div>
              ))}
            </div>
          ) : !commits || commits.length === 0 ? (
            <p className="gx-quiet">No commits yet.</p>
          ) : (
            <ol className="gx-log">
              {commits.map((c) => {
                const key: Key = `commit:${c.sha}`;
                const on = open === key;
                const got = patches[key];
                return (
                  <li key={c.sha} className={`gx-commit${c.pushed === false ? " local" : ""}${on ? " on" : ""}`}>
                    <button type="button" className="gx-commit-main" aria-expanded={on} onClick={() => toggle(key)} title={`${c.author} · ${new Date(c.at).toLocaleString()} · ${c.sha.slice(0, 7)}${c.pushed === false ? " · not pushed" : ""}`}>
                      <span className="gx-dot" aria-hidden="true" />
                      <span className="gx-subject">{c.subject}</span>
                      <span className="gx-when">{relTime(c.at)}</span>
                    </button>
                    {on && (
                      <div className="gitp-hunks gx-hunks">
                        {got === "loading" || !got ? (
                          <SkeletonCode lines={6} label="Reading the commit" />
                        ) : got === "failed" ? (
                          failedRead(key, "this commit")
                        ) : got === "none" ? (
                          <p className="muted small">No file changes in this commit.</p>
                        ) : (
                          // Closed until asked for (Arun, 2026-12-11: "make them be closed by default too"): the list of files is the answer first.
                          got.map((f) => <DiffView key={f.path} path={f.path} status={f.status} lines={patchLines(f.patch)} defaultOpen={false} maxHeight={320} />)
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
        {me.role === "viewer" && <p className="gx-quiet">You're watching: only the driver or an owner can stage, commit or pull.</p>}
      </div>
    </div>
  );
}

/** Whether the Git panel has anything new for its tab's dot: staged or unstaged changes. Exported for the Workbench's tab row. */
export function gitDirty(status: Pick<RepoStatus, "staged" | "unstaged" | "untracked"> | null): boolean {
  return !!status && status.staged.length + status.unstaged.length + status.untracked.length > 0;
}

