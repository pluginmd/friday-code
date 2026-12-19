import { FolderGit2Icon } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { repoLabel } from "./repo-label.js";
import { Icon } from "./icons.js";
import type { Identity } from "./storage.js";
import { WorkspaceCard } from "./Workspace.js";
import { placeCard, useDismiss } from "./ui.js";
import "./repo-chips.css";

/**
 * More than one repo, easy to see and easy to change (Arun, 2026-12-17: "make multiple repo so easy and better design for
 * accessibility and use"): each repo a thread works in is a chip of its own with a named remove button, and "Add repo" opens the
 * same search the first folder is picked with (recent repos, search, a GitHub link, or a path), never a bare path field. Used under
 * the new-thread box (FolderMenu.tsx) and in Details' Repos row (ThreadCard.tsx).
 */

/** One repo it also works in: its name, its path on hover, and a remove button that says which. */
export function RepoChip({ path, onRemove, busy = false }: { path: string; onRemove?: () => void; busy?: boolean }) {
  const name = repoLabel(path);
  return (
    <span className="repo-chip" title={`${path}\nOn the same branch as the thread`}>
      <FolderGit2Icon className="repo-chip-ic" aria-hidden="true" />
      <span className="repo-chip-name">{name}</span>
      {onRemove && (
        <button type="button" className="repo-chip-x" aria-label={`Remove ${name}`} title={`Stop working in ${name}`} disabled={busy} onClick={onRemove}>
          <Icon name="x" size={11} />
        </button>
      )}
    </span>
  );
}

/** "Add repo": the button and the repo search it opens. `onAdd` gets the folder picked; true when it was added. */
export function AddRepo({ identity, onAdd, prefer = "below", label = "Add repo", className = "" }: { identity: Identity; onAdd: (path: string) => Promise<boolean | void> | boolean | void; prefer?: "above" | "below"; label?: string; className?: string }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={btn} type="button" className={`repo-add ${className}`} aria-haspopup="dialog" aria-expanded={open} aria-label="Add another repo for it to work in" onClick={() => setOpen((v) => !v)}>
        <Icon name="plus" size={13} />
        <span>{label}</span>
      </button>
      {open && <RepoSearch identity={identity} trigger={btn.current} prefer={prefer} onAdd={onAdd} onClose={() => (setOpen(false), btn.current?.focus())} />}
    </>
  );
}

/** The repo search on its own, for a menu row that opens it ("Add a repo…"). */
export function RepoSearch({ identity, trigger, prefer = "below", onAdd, onClose }: { identity: Identity; trigger: HTMLElement | null; prefer?: "above" | "below"; onAdd: (path: string) => Promise<boolean | void> | boolean | void; onClose: () => void }) {
  return (
    <WorkspaceCard
      identity={identity}
      tool="claude"
      trigger={trigger}
      only="repos" keepRecent={false}
      prefer={prefer}
      onPick={(p) => {
        if (p) void Promise.resolve(onAdd(p.folder.path)).finally(onClose);
        else onClose();
      }}
      onClose={onClose}
    />
  );
}

/** Where a repo is, short: the folder it sits in, its last two parts ("…/code/acme"), the whole path on hover. */
export function whereIs(dir: string): string {
  const parts = dir.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean).slice(0, -1);
  return parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : `/${parts.join("/")}`;
}

/** Past this many other repos the bar shows the first ones and "+N more" (2026-12-17: one line however many repos there are). */
export const INLINE_REPOS = 2;

/**
 * "+N more": the repos past the first ones under the box, and a list of every one of them, each with its path and remove, and Add
 * repo at its foot. Arrow keys move through it, Escape closes it and gives the focus back.
 */
export function MoreRepos({ identity, dirs, hidden, onRemove, onAdd }: { identity: Identity; /** Every other repo, in order. */ dirs: string[]; /** How many of them aren't shown as chips. */ hidden: number; onRemove: (d: string) => void; onAdd: (path: string) => Promise<boolean | void> | boolean | void }) {
  const btn = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const close = () => (setOpen(false), btn.current?.focus());
  return (
    <>
      <button ref={btn} type="button" className="repo-more" aria-haspopup="dialog" aria-expanded={open} aria-label={`${hidden} more repo${hidden === 1 ? "" : "s"}, show all`} title={dirs.slice(-hidden).map(repoLabel).join(", ")} onClick={() => setOpen((v) => !v)}>
        +{hidden} more
      </button>
      {open && <MoreList identity={identity} card={card} trigger={btn.current} dirs={dirs} onRemove={onRemove} onAdd={() => (setOpen(false), setAdding(true))} onClose={close} />}
      {adding && <RepoSearch identity={identity} trigger={btn.current} onAdd={onAdd} onClose={() => (setAdding(false), btn.current?.focus())} />}
    </>
  );
}

function MoreList({ card, trigger, dirs, onRemove, onAdd, onClose }: { identity: Identity; card: React.RefObject<HTMLDivElement | null>; trigger: HTMLElement | null; dirs: string[]; onRemove: (d: string) => void; onAdd: () => void; onClose: () => void }) {
  useDismiss(card, onClose, trigger);
  const place = placeCard(trigger?.getBoundingClientRect(), 320, { want: 360, min: 160, prefer: "below" });
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") return void (e.stopPropagation(), onClose());
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = [...(card.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
  };
  return createPortal(
    <div ref={card} className="repo-list surface" role="dialog" aria-label={`Repos it works in: ${dirs.length + 1}`} style={{ ...place, position: "fixed", right: "auto" }} onKeyDown={keys}>
      <p className="repo-list-head">Also works in</p>
      <ul>
        {dirs.map((d) => (
          <li key={d} className="repo-list-row" title={d}>
            <FolderGit2Icon className="repo-chip-ic" aria-hidden="true" />
            <span className="repo-list-text">
              <span className="repo-list-name">{repoLabel(d)}</span>
              <span className="repo-list-path">{whereIs(d)}</span>
            </span>
            <button type="button" className="repo-chip-x" aria-label={`Remove ${repoLabel(d)}`} onClick={() => onRemove(d)} autoFocus={d === dirs[0]}>
              <Icon name="x" size={11} />
            </button>
          </li>
        ))}
      </ul>
      {dirs.length < 8 && (
        <button type="button" className="repo-list-add" onClick={onAdd}>
          <Icon name="plus" size={13} />
          Add repo
        </button>
      )}
    </div>,
    document.body,
  );
}
