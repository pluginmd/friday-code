import { type Attribution, byHand, handWord } from "../../attribution.js";
import { repoLabel } from "../repo-label.js";
import { Avatar, Icon } from "../icons.js";
import { CLASS_LABEL, headlineClass, mayApprove } from "../../command-class.js";
import { type DiffFile, type EngineMode, MAIN_LANE, type Member, liveMachine } from "../../types.js";
import { type DiffLine, type DiffMode, DiffView } from "../DiffView.js";
import { type LineComment, reviewText } from "../review.js";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type Send } from "../useSession.js";
import { type SessionState, type Thread, canDriveLane, driverOf } from "../../session/projection.js";
import { SkeletonRows, useConfirm } from "../ui.js";
import { cn } from "@/lib/utils";
import { isLocal } from "../edition.js";
import { patchLines } from "../patchLines.js";
import { reviewOrder } from "../../code-review.js";
import { showDiff } from "../focusDiff.js";
import { useFocus } from "../focusStore.js";
import { useFullFiles } from "../patchSource.js";
import { DIFF_MODE_KEY, Note, ReviewVia, contendedPaths, openDiffs, readMode, useViewed, viewedSig } from "./run-block.js";
import { Ctx, NoteDraft, NotesBar, ThreadView } from "./fold.js";

/** How to leave a note on a line, said once for both places it shows, shorter than the 93 characters it was. */
const NOTE_HINT = "Press + on a line to leave a note for the agent; shift-click another line for a block.";

export function DiffCard({
  files: given,
  compact = false,
  panel = false,
  hideTitle = false,
  onUndo,
  review,
  attribution,
  threads = [],
  me = "",
  contendedPaths = {},
  repoNote,
}: {
  files: DiffFile[];
  compact?: boolean;
  /**
   * The Diff panel's own: a toolbar to filter the files, hide the reviewed ones, read old and new side by side and open or fold
   * them all; review progress with a jump to the next unread file; and j/k to move between files, v to tick one off.
   */
  panel?: boolean;
  /** The "Changed N files" line is drawn elsewhere, beside the buttons that act on them. */
  hideTitle?: boolean;
  onUndo?: () => void;
  /** Let people comment on lines and send the comments to the agent. */
  review?: { send: Send; via: ReviewVia; lane?: string; notify?: (m: string) => void; /** Whose work a comment sent from here becomes. */ agent?: string };
  /** Files another lane has also changed, path → the sentence to show. */
  contendedPaths?: Record<string, string>;
  /**
   * Threads already in the session, so a comment is something the room has
   * rather than something one browser is holding.
   */
  threads?: Thread[];
  /** Who wrote each added line (attribution.ts): a pencil on the lines a person wrote by hand, and a word in the file's header. */
  attribution?: Attribution;
  me?: string;
  /** Beside each folder's name, who changed files there (the Changes panel's Everyone); folders are named even when only one. */
  repoNote?: (repo: string) => ReactNode;
}) {
  const [ask, confirmUI] = useConfirm();
  // On its own in the chat, the list is one line until opened; in the Diff panel, or under a review card (which folds itself), it
  // is always open.
  const folds = !panel && !hideTitle;
  const diffKey = given.map((f) => `${f.path}:${f.additions}:${f.deletions}`).join("|");
  const [shut, setShut] = useState(() => folds && !openDiffs.has(diffKey));
  // An older change set's patches are fetched as it is opened (session/patches.ts): the page was sent its files by name.
  const { files, loading } = useFullFiles(given, !shut);
  const toggleShut = () =>
    setShut((s) => {
      if (s) openDiffs.add(diffKey);
      else openDiffs.delete(diffKey);
      return !s;
    });
  // Who is reading which line, for a mark on that line: focus is already shared, and the diff draws it.
  const { others } = useFocus();
  const readers = useMemo(() => Object.entries(others).flatMap(([id, o]) => (o.at.path && o.at.line ? [{ id, name: o.name, path: o.at.path, line: o.at.line }] : [])), [others]);
  // Keyed by file and line. Drafts and saved comments share the map; `editing` tells them apart.
  const [notes, setNotes] = useState<Record<string, Note>>({});
  const viewed = useViewed();
  const [filter, setFilter] = useState("");
  const [hideViewed, setHideViewed] = useState(false);
  const [mode, setModeState] = useState<DiffMode>(readMode);
  const setMode = (m: DiffMode) => {
    setModeState(m);
    try {
      localStorage.setItem(DIFF_MODE_KEY, m);
    } catch {
      // Private mode: it holds until the panel closes.
    }
  };
  const [expand, setExpand] = useState({ open: false, n: 0 });
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  // Worked out once per change set, not on every draw: an 80-file diff took ~12ms a card, and the feed draws on every event.
  const { ordered, linesOf } = useMemo(() => ({ ordered: reviewOrder(files), linesOf: new Map(files.map((f) => [f, patchLines(f.patch)])) }), [files]);
  const adds = files.reduce((n, f) => n + f.additions, 0);
  const dels = files.reduce((n, f) => n + f.deletions, 0);
  if (!files.length) return <div className="diff-card empty">No changes in the folder.</div>;
  const reviewedCount = files.filter((f) => viewed.seen.has(viewedSig(f))).length;
  const nextUnread = ordered.find((r) => !viewed.seen.has(viewedSig(r.file)))?.file;
  const q = filter.trim().toLowerCase();
  const shows = (f: DiffFile) => (!q || f.path.toLowerCase().includes(q)) && !(hideViewed && viewed.seen.has(viewedSig(f)));
  const hidden = files.filter((f) => !shows(f)).length;
  // j and k between files, v to tick the one in focus: forty files is a lot of reaching for a mouse.
  const onKeys = (e: React.KeyboardEvent) => {
    if (!panel || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input, textarea, [contenteditable]")) return;
    const heads = [...(list.current?.querySelectorAll<HTMLButtonElement>(".rsp-diff-head") ?? [])];
    const at = heads.findIndex((h) => h === document.activeElement);
    if (e.key === "j" || e.key === "k") {
      e.preventDefault();
      const next = heads[Math.min(heads.length - 1, Math.max(0, at + (e.key === "j" ? 1 : -1)))];
      next?.focus();
      next?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "v" && at >= 0) {
      e.preventDefault();
      heads[at]!.closest(".rsp-diff-top")?.querySelector<HTMLElement>(".rsp-viewed")?.click();
    }
  };

  const via = review?.via ?? null;
  const saved = Object.values(notes).filter((n) => !n.editing && n.comment.text.trim());
  const keyOf = (path: string, lineId: string) => JSON.stringify([path, lineId]);
  const put = (key: string, v: Note | null) =>
    setNotes((cur) => {
      const next = { ...cur };
      if (v) next[key] = v;
      else delete next[key];
      return next;
    });
  /**
   * Post the comment the moment it is written.
   *
   * It used to sit in this browser until the whole review was sent, so the
   * room could not see it, a refresh lost it, and nobody could answer one
   * remark without answering all of them.
   */
  const postComment = async (c: LineComment, text: string, ask = false, now = false) => {
    if (!review) return;
    const r = await review.send({
      ...(now ? { send: true, ...(review.lane ? { lane: review.lane } : {}) } : {}),
      type: "thread.open",
      path: c.path,
      line: c.line,
      ...(c.endLine ? { endLine: c.endLine } : {}),
      code: c.code,
      ...(c.removed ? { removed: true } : {}),
      ...(ask ? { ask: true } : {}),
      text,
    });
    if (!r.ok) review.notify?.(r.error || "Could not post that note");
    else if (now) review.notify?.(`Sent to ${review.agent ?? "the agent"}`);
  };
  /** The rows a note's lines are, for marking them: by number on the side the note is about. */
  const rowsOf = (lines: DiffLine[], c: { line: number; endLine?: number | undefined; removed: boolean }) =>
    c.endLine ? lines.filter((l) => (c.removed ? l.type === "removed" && l.oldLine !== undefined && l.oldLine >= c.line && l.oldLine <= c.endLine! : l.type !== "removed" && l.newLine !== undefined && l.newLine >= c.line && l.newLine <= c.endLine!)).map((l) => l.id) : [];

  /** Threads on these files that are still open, oldest first; and among them, your own notes not yet with an agent. */
  const paths = new Set(files.map((f) => f.path));
  const live = threads.filter((t) => !t.resolved && paths.has(t.path));
  const pending = live.filter((t) => !t.sent && t.by.id === me && !t.ask);

  // Your notes, together, as one instruction (threads.send marks each as with the agent); a suggester's go to the driver as words.
  const sendReview = async () => {
    if (!review || !via || !pending.length) return;
    setSending(true);
    const r =
      via === "instruct"
        ? await review.send({ type: "threads.send", ids: pending.map((t) => t.id), ...(review.lane ? { lane: review.lane } : {}) })
        : await review.send({ type: "suggest", text: reviewText(pending.map((t) => ({ path: t.path, line: t.line, ...(t.endLine ? { endLine: t.endLine } : {}), removed: t.removed, code: t.code, text: t.text }))), ...(review.lane && review.lane !== MAIN_LANE ? { lane: review.lane } : {}) });
    setSending(false);
    if (r.ok) review.notify?.(via === "instruct" ? `${pending.length === 1 ? "Note" : `${pending.length} notes`} sent to ${review.agent ?? "the agent"}` : "Notes suggested to the driver");
    else review.notify?.(r.error ?? "The notes didn't go through.");
  };

  return (
    <div className={cn("diff-card", compact && "compact", panel && "dp-card")} ref={list} onKeyDown={onKeys}>
      {confirmUI}
      {panel && (
        <div className="dp-tools" role="toolbar" aria-label="Diff tools">
          <label className="dp-filter">
            <Icon name="search" size={13} />
            <input value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setFilter("")} placeholder={`Filter ${files.length} file${files.length === 1 ? "" : "s"}`} aria-label="Filter files by path" spellCheck={false} />
            {filter && (
              <button type="button" className="dp-filter-x" aria-label="Clear the filter" onClick={() => setFilter("")}>
                <Icon name="x" size={12} />
              </button>
            )}
          </label>
          {/* No marking files reviewed in the open-source edition (Arun, 2026-11-16: "get rid of the review thing for the changes"). */}
          {!isLocal() && (
            <button type="button" className={cn("dp-tool", hideViewed && "on")} aria-pressed={hideViewed} title={hideViewed ? "Show reviewed files" : "Hide reviewed files"} onClick={() => setHideViewed((v) => !v)}>
              <Icon name="eye" size={14} />
            </button>
          )}
          <span className="dp-seg" role="radiogroup" aria-label="Diff layout">
            <button type="button" role="radio" aria-checked={mode === "unified"} className={cn("dp-tool", mode === "unified" && "on")} title="Unified: one column" onClick={() => setMode("unified")}>
              <Icon name="list" size={14} />
            </button>
            <button type="button" role="radio" aria-checked={mode === "split"} className={cn("dp-tool", mode === "split" && "on")} title="Split: old and new side by side" onClick={() => setMode("split")}>
              <Icon name="columns" size={14} />
            </button>
          </span>
          <button type="button" className="dp-tool" title={expand.open ? "Collapse every file" : "Expand every file"} aria-label={expand.open ? "Collapse every file" : "Expand every file"} onClick={() => setExpand((x) => ({ open: !x.open, n: x.n + 1 }))}>
            <Icon name={expand.open ? "collapseAll" : "chevronDown"} size={14} />
          </button>
        </div>
      )}
      {panel && files.length > 1 && !isLocal() && (
        <div className="dp-progress">
          <div className="dp-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={files.length} aria-valuenow={reviewedCount} aria-label="Files reviewed">
            <div className="dp-progress-fill" style={{ width: `${(reviewedCount / files.length) * 100}%` }} />
          </div>
          <span className="dp-progress-text" title="j and k move between files; v marks one reviewed">
            {reviewedCount === files.length ? "All reviewed" : `${reviewedCount} of ${files.length} reviewed`}
            {hidden > 0 && <span className="dp-hidden"> · {hidden} hidden</span>}
          </span>
          {nextUnread && reviewedCount < files.length && (
            <button
              type="button"
              className="dp-next"
              title={`Open ${nextUnread.path}, the next file to read`}
              onClick={() => {
                if (!shows(nextUnread)) (setFilter(""), setHideViewed(false));
                requestAnimationFrame(() => showDiff(nextUnread.path));
              }}
            >
              Next unreviewed <Icon name="arrowDown" size={11} />
            </button>
          )}
        </div>
      )}
      {!panel && <div className="diff-head">
        {/* Under a review card the title is the card's, so the hint shares this row with the count instead of a row of its own. */}
        {hideTitle && via && !compact && <span className="diff-review-hint">{NOTE_HINT}</span>}
        {!hideTitle && (
          <button type="button" className={cn("diff-toggle", !shut && "open")} aria-expanded={!shut} title={shut ? "Show the files" : "Hide the files"} onClick={toggleShut}>
            <Icon name="chevronDown" size={14} className="diff-caret" />
            <span>
              Changed {files.length} file{files.length === 1 ? "" : "s"}
            </span>
            <span className="diff-add">+{adds}</span>
            <span className="diff-del">−{dels}</span>
          </button>
        )}
        {files.length > 1 && !isLocal() && (
          <span className="diff-progress" title="Files you have marked as reviewed">
            {files.filter((f) => viewed.seen.has(viewedSig(f))).length} of {files.length} reviewed
          </span>
        )}
        {onUndo && (
          <button
            type="button"
            className="diff-undo"
            title="Put every file back the way it was before this run"
            onClick={() =>
              ask({
                title: "Undo this run?",
                body: "Every file goes back to before this run, later changes too. Files git ignores stay as they are. You can redo it from the feed.",
                action: "Undo run",
                danger: false,
                onConfirm: onUndo,
              })
            }
          >
            Undo run
          </button>
        )}
      </div>}
      {/* Rows shaped like the file list it is fetching, filled in place, not a line of words (spec 13, "Where it sits still" 5). */}
      {!shut && loading && (
        <div className="diff-loading" role="status" aria-label="Fetching the changes">
          <SkeletonRows rows={Math.max(1, Math.min(files.length || 3, 5))} />
        </div>
      )}
      {!shut && via && !compact && !panel && !hideTitle && <p className="diff-review-hint">{NOTE_HINT}</p>}
      {/* Notes kept for later, sent together as one message, above the files (the approved mock, Arun 2026-12-11). One sends from its own card. */}
      {!shut && via && pending.length > 1 && (
        <NotesBar count={pending.length} agent={review?.agent ?? "the agent"} instruct={via === "instruct"} sending={sending} onSend={() => void sendReview()} />
      )}
      {!shut && (() => {
        // Riskiest first, formatting-only folded at the end (reviewOrder): where a careful reader would start.
        const risky = ordered.filter((r) => r.risks.length).length;
        const fold = files.length > 2 ? ordered.filter((r) => r.mechanical && shows(r.file)) : [];
        const shown = ordered.filter((r) => !fold.includes(r) && shows(r.file));
        const fileView = ({ file: f, risks }: (typeof ordered)[number]) => {
        const annotations: Record<string, ReactNode> = {};
        // The lines notes are about (drafts and open threads on a block), marked along their edge.
        const marked = new Set<string>();
        const lines = linesOf.get(f) ?? patchLines(f.patch);

        // A thread knows its file and line, not the row id the diff gave that
        // line — ids are positions in the patch text and change whenever the
        // patch is regenerated. Matching on the number survives that.
        for (const t of threads.filter((x) => x.path === f.path)) {
          // A note on a block sits under the block's last line.
          const want = t.endLine ?? t.line;
          const row = lines.find((l) => (t.removed ? l.type === "removed" && l.oldLine === want : l.newLine === want));
          if (!row) continue;
          if (!t.resolved) for (const id of rowsOf(lines, t)) marked.add(id);
          annotations[row.id] = (
            <ThreadView
              key={t.id}
              thread={t}
              me={me}
              {...(review ? { send: review.send, agent: review.agent ?? "the agent", canSend: review.via === "instruct", ...(review.lane ? { lane: review.lane } : {}) } : {})}
            />
          );
        }

        // Where other people are reading, as a mark on that line, like cursors in a shared document.
        for (const r of readers.filter((x) => x.path === f.path || x.path.endsWith(`/${f.path}`) || f.path.endsWith(`/${x.path}`))) {
          const row = lines.find((l) => l.newLine === r.line) ?? lines.find((l) => l.oldLine === r.line);
          if (!row) continue;
          const had = annotations[row.id];
          annotations[row.id] = (
            <>
              <span className="diff-here">
                <Avatar name={r.name} id={r.id} size={16} /> {r.name.split(/\s+/)[0]} is reading here
              </span>
              {had}
            </>
          );
        }

        // Drafts stay here, because you are still typing them.
        for (const [key, n] of Object.entries(notes)) {
          const [path, lineId] = JSON.parse(key) as [string, string];
          if (path !== f.path || !n.editing) continue;
          for (const id of rowsOf(lines, n.comment)) marked.add(id);
          annotations[lineId] = (
            <NoteDraft
              initial={n.comment.text}
              where={n.comment.endLine ? `on lines ${n.comment.line}–${n.comment.endLine}` : `on line ${n.comment.line}`}
              {...(via === "instruct" ? { agent: review?.agent ?? "the agent" } : {})}
              onCancel={() => put(key, null)}
              onSave={(text, now) => {
                put(key, null);
                if (text.trim()) void postComment(n.comment, text.trim(), false, now);
              }}
            />
          );
        }

        return (
          <DiffView
            key={f.path}
            path={f.path}
            change={f.status}
            {...(f.truncated ? { status: "cut short" } : {})}
            {...(contendedPaths[f.path] ? { contended: contendedPaths[f.path] } : {})}
            risks={risks}
            lines={lines}
            total={f}
            // The panel opens a short change set whole; the chat card keeps every file folded, a line each, until it is opened.
            defaultOpen={panel ? files.length <= 3 : false}
            maxHeight={panel ? 640 : 420}
            mode={panel ? mode : "unified"}
            {...(panel ? { expand } : {})}
            copyText={f.patch}
            viewed={!isLocal() && viewed.seen.has(viewedSig(f))}
            {...(files.length > 1 && !isLocal() ? { onViewed: (on: boolean) => viewed.set(viewedSig(f), on) } : {})}
            marked={marked}
            {...(attribution && attribution.has(f.path)
              ? { by: (l: DiffLine) => (l.type === "added" && byHand(attribution, f.path, l.content) ? (attribution.get(f.path)?.by ?? "hand") : null), note: handWord(attribution, f.path) }
              : {})}
            {...(via
              ? {
                  onComment: (line: DiffLine, range?: DiffLine[]) => {
                    const key = keyOf(f.path, line.id);
                    const had = notes[key];
                    if (range && range.length > 1) {
                      // The note started on one line and was stretched to another: what was typed at the first comes along.
                      const first = range[0]!;
                      const removed = range.every((r) => r.type === "removed");
                      const ids = new Set(range.map((r) => r.id));
                      const typed = Object.entries(notes).find(([k, x]) => x.editing && (JSON.parse(k) as [string, string])[0] === f.path && ids.has((JSON.parse(k) as [string, string])[1]));
                      if (typed) put(typed[0], null);
                      const num = (r: DiffLine) => (removed ? r.oldLine : (r.newLine ?? r.oldLine)) ?? 0;
                      put(key, { comment: { path: f.path, line: num(first), endLine: num(line), removed, code: range.map((r) => r.content).join("\n").slice(0, 1600), text: typed?.[1].comment.text ?? "" }, editing: true });
                      return;
                    }
                    put(key, had ? { ...had, editing: true } : { comment: { path: f.path, line: line.newLine ?? line.oldLine ?? 0, removed: line.type === "removed", code: line.content, text: "" }, editing: true });
                  },
                  annotations,
                }
              : {})}
          />
        );
        };
        // Files from the folders the agent also works in, under that folder's name, after this folder's own.
        const byRepo = new Map<string, typeof shown>();
        for (const r of shown) {
          const k = r.file.repo ?? "";
          byRepo.set(k, [...(byRepo.get(k) ?? []), r]);
        }
        const repos = [...byRepo.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
        return (
          <>
            {repos.length <= 1 && !repoNote
              ? shown.map(fileView)
              : repos.map((repo) => (
                  <div key={repo || "own"} className="diff-repo">
                    <h4 className="diff-repo-head" title={repo || "The agent's own folder"}>
                      <Icon name="folder" size={12} /> {repo ? repoLabel(repo) : "This folder"} <span className="muted">{byRepo.get(repo)!.length}</span>
                      {repoNote?.(repo)}
                      {/* Each repository its own commit and pull request (Arun, 2026-11-30, mock 3): the Git view, on this one. */}
                      {panel && !repoNote && repos.length > 1 && (
                        <button type="button" className="btn ghost small diff-repo-commit" onClick={() => dispatchEvent(new CustomEvent("friday:commit-in", { detail: { dir: repo } }))}>
                          Commit
                        </button>
                      )}
                    </h4>
                    {byRepo.get(repo)!.map(fileView)}
                  </div>
                ))}
            {panel && !shown.length && !fold.length && (
              <p className="dp-none">
                {q ? `No changed file matches “${filter.trim()}”.` : "Every file is reviewed."}{" "}
                <button type="button" className="link-btn" onClick={() => (setFilter(""), setHideViewed(false))}>
                  Show all
                </button>
              </p>
            )}
            {fold.length > 0 && (
              <details className="diff-mechanical">
                <summary>
                  {fold.length} file{fold.length === 1 ? "" : "s"} with only formatting, moved lines or imports
                </summary>
                {fold.map(fileView)}
              </details>
            )}
          </>
        );
      })()}
    </div>
  );
}

/**
 * "I'd do this differently", raised at one step of a run.
 *
 * A viewer watching a run can say so at the step itself, and it lands as a suggestion the driver sees right there,
 * under that step, with one press to send it on or put it aside. The same suggestion is in the driver's pile too; this
 * is the place it is about.
 */
export function StepRaise({ ctx, lane, call, step, via }: { ctx: Ctx; lane: string; call: string; step: string; via: ReviewVia }) {
  const [open, setOpen] = useState(false);
  const { state, me, send } = ctx;
  const raised = state.suggestions.filter((s) => s.at?.call === call && !s.dismissed);
  const driving = driverOf(state, lane)?.id === me.id;
  if (!raised.length && via !== "suggest") return null;
  const run = async (cmd: Record<string, unknown>) => {
    const r = await send({ ...cmd, quiet: true });
    if (!r.ok) ctx.notify(r.error ?? "That didn't go through.");
    return r.ok;
  };
  return (
    <div className="rsp-raise">
      {raised.map((s) => (
        <div key={s.seq} className={`rsp-raised ${s.promoted ? "sent" : ""}`}>
          <Avatar name={s.from.name} id={s.from.id} size={18} />
          <span className="rsp-raised-text">
            <b>{s.from.id === me.id ? "You" : s.from.name.split(/\s+/)[0]}</b> {s.text}
          </span>
          {s.promoted ? (
            <span className="rsp-raised-state">sent</span>
          ) : driving ? (
            <span className="rsp-raised-actions">
              <button type="button" className="btn small primary" onClick={() => void run({ type: "promote", seq: s.seq })}>
                Send
              </button>
              <button type="button" className="icon-btn tiny" aria-label="Put aside" title="Put aside" onClick={() => void run({ type: "suggestion.dismiss", seq: s.seq })}>
                <Icon name="x" size={12} />
              </button>
            </span>
          ) : (
            <span className="rsp-raised-state">for the driver</span>
          )}
        </div>
      ))}
      {via === "suggest" &&
        (open ? (
          <CommentBox
            initial=""
            placeholder="What would you do here instead?"
            save="Raise it"
            onCancel={() => setOpen(false)}
            onSave={(text) => {
              setOpen(false);
              if (text.trim()) void run({ type: "suggest", text: text.trim(), at: { call, step }, ...(lane !== MAIN_LANE ? { lane } : {}) });
            }}
          />
        ) : (
          <button type="button" className="rsp-raise-btn" onClick={() => setOpen(true)}>
            <Icon name="hand" size={12} /> I'd do this differently
          </button>
        ))}
    </div>
  );
}

export function CommentBox({
  initial,
  onSave,
  onCancel,
  onAsk,
  placeholder = "What should change here?",
  save = "Comment",
  label,
}: {
  initial: string;
  onSave: (text: string) => void;
  onCancel: () => void;
  /** A second way out: the words are a question for the agent, not a change to make. */
  onAsk?: (text: string) => void;
  placeholder?: string;
  save?: string;
  /** What the note is about, when it is more than the line it sits under ("Lines 12–20"). */
  label?: string;
}) {
  const [text, setText] = useState(initial);
  return (
    <div className="diff-comment-box">
      {label && <div className="diff-comment-label">{label}</div>}
      <textarea
        aria-label="Reply"
        autoFocus
        rows={2}
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) onSave(text);
          if (e.key === "Escape") onCancel();
        }}
      />
      <div className="diff-comment-actions">
        <span className="muted small">Ctrl+Enter</span>
        <button type="button" className="btn ghost small" onClick={onCancel}>
          Cancel
        </button>
        {onAsk && (
          <button type="button" className="btn ghost small" disabled={!text.trim()} title="Ask the agent to explain this code; it changes nothing" onClick={() => onAsk(text)}>
            Ask the agent
          </button>
        )}
        <button type="button" className="btn small" disabled={!text.trim()} onClick={() => onSave(text)}>
          {save}
        </button>
      </div>
    </div>
  );
}

export const MODE_LABEL: Record<EngineMode, string> = { plan: "plan", edits: "manual", full: "full access" };

// ── notices ───────────────────────────────────────────────────────────

/**
 * An agent on a Manual machine asking before it acts: the commands it wants to run, or what it was stopped from doing.
 * The driver of that lane answers; everyone else can see what was asked.
 */
/**
 * Who may answer a permission card, and how. The driver answers by writing to the lane; an editor the owner allowed, an owner,
 * and the host of the Manual machine it would run on answer with approval.answer. On a Manual machine somebody attached, a yes
 * is its host's alone (the server refuses anyone else's), so everyone else is offered only No and told to wait for the host.
 */
export function answerRights(state: SessionState, me: { id: string; role: Member["role"] }, lane: string, b: { id: string; scope: string; items: string[] }) {
  const waiting = state.approvals[lane]?.id === b.id;
  const machine = liveMachine(state, lane) ?? state.engines[lane];
  const manual = machine?.mode === "edits" ? machine : undefined;
  const host = waiting && !!manual && manual.hostId === me.id;
  const mayDrive = waiting && canDriveLane(state, me.id, lane);
  // An editor the owner allowed to approve this kind of command: decided here for the buttons, and again on the server for the answer.
  const allowedKinds = me.role === "editor" ? (state.options.approve?.editor ?? []) : [];
  const delegated = waiting && !mayDrive && b.scope === "commands" && b.items.length > 0 && allowedKinds.length > 0 && b.items.every((i) => mayApprove(allowedKinds, i));
  const driver = driverOf(state, lane);
  // The driver answers by writing to the lane; everyone else, including anyone who could drive when nobody does, answers directly,
  // so pressing a card never takes the wheel.
  const viaInstruct = mayDrive && driver?.id === me.id;
  return {
    waiting,
    mayDrive,
    allowedKinds,
    may: mayDrive || delegated || host,
    viaInstruct,
    /** Null when this viewer's yes counts; otherwise the host whose yes it is. */
    hostWait: manual && !host ? manual.hostName : null,
  };
}

/**
 * Always allow on a permission card. What it adds follows from the command (command-allow.ts alwaysAllowEntry), and the allowlist
 * that works that out is 16 KB, loaded with the first card that offers it rather than with every session screen: a session link
 * waited on it (2026-11-13, the Teams port put the session's first load over its budget).
 */
export let allowRules: typeof import("../../command-allow.js") | null = null;

export const loadAllowRules = () => import("../../command-allow.js").then((m) => (allowRules = m));

export function useAllowRules(on: boolean) {
  const [rules, setRules] = useState(allowRules);
  useEffect(() => {
    if (on && !rules) void loadAllowRules().then(setRules);
  }, [on, rules]);
  return rules;
}

/** ⌘↵ on a Mac, Ctrl ↵ elsewhere: Run it's key, said the way the platform writes it. */
export const runKey = () => (typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? "⌘↵" : "Ctrl ↵");

/**
 * The riskiest kind among a card's commands, for its one chip: red for what deletes, amber for what installs, ships or can't be
 * read, plain for the rest (the redesign of 2026-11-27: the colour does the warning a grey tag left to the words).
 */
export const RISK_ORDER = ["destructive", "deploy", "publish", "other", "install", "git", "build", "checks", "read"] as const;

export function riskOf(items: readonly string[]): { label: string; tone: "bad" | "warn" | "" } | null {
  const kinds = new Set(items.map((i) => headlineClass(i)));
  const k = RISK_ORDER.find((x) => kinds.has(x));
  if (!k) return null;
  return { label: CLASS_LABEL[k].chip ?? CLASS_LABEL[k].label, tone: k === "destructive" ? "bad" : CLASS_LABEL[k].careful || k === "install" ? "warn" : "" };
}
