import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { sameFile } from "./focusDiff.js";
import { repoLabel } from "./repo-label.js";
import { ContextMenu } from "./ui.js";
import { TreeView, type TreeNode } from "@/components/affect/tree-view";
import type { DiffFile } from "../types.js";
import { Icon } from "./icons.js";

/**
 * The Changes panel's files as a folder tree over one diff (Arun, 2026-12-05: "rework the side panels too to use the affectUI
 * components", mock Q3gqzArAzw9fwjF6SjZtQ8, board Changes). Each changed file sits under its folder with its lines added and taken
 * out and a letter for what happened to it; the one picked shows its diff under its own row, where it is read, commented on and
 * ticked off as before, and a press on it again shuts it. It was drawn under the whole tree, which 168 files put a long scroll away
 * (Arun, 2026-12-10: "when I click on the agent changes files nothing is appearing, it only appears at the bottom"). A row's menu
 * opens the file in the tree and copies its path. Everyone's changes in several folders are grouped by folder first, with who
 * changed files there.
 */

/** With nothing picked yet the first file's diff is open, while the list is short enough to still be seen past it. */
const OPEN_FIRST = 12;

/** The tree with `below` under the row `id`: only that row and the folders over it are new objects. */
function withBelow(list: TreeNode[], id: string, below: ReactNode): TreeNode[] {
  let hit = false;
  const out = list.map((n) => {
    if (n.id === id) return (hit = true), { ...n, below };
    if (!n.children) return n;
    const kids = withBelow(n.children, id, below);
    return kids === n.children ? n : ((hit = true), { ...n, children: kids });
  });
  return hit ? out : list;
}

const LETTER: Record<DiffFile["status"], string> = { added: "A", modified: "M", deleted: "D", renamed: "R" };
const keyOf = (f: DiffFile) => `${f.repo ?? ""}\0${f.path}`;
const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const repoName = (r: string) => (r ? repoLabel(r) : "");

function meta(f: DiffFile): ReactNode {
  return (
    <span className="chx-meta">
      <span className="diff-add">+{f.additions}</span>
      <span className="diff-del">−{f.deletions}</span>
      <span className={`chx-st ${LETTER[f.status].toLowerCase()}`} title={f.status}>
        {LETTER[f.status]}
      </span>
    </span>
  );
}

const folder = <Icon name="folder" size={14} />;
const folderOpen = <Icon name="folderOpen" size={14} />;

/** A folder's files under it, the folder named by its whole path ("src/backtest"), files at the top first. */
function byFolder(files: DiffFile[], prefix: string): TreeNode[] {
  const dirs = new Map<string, DiffFile[]>();
  for (const f of files) {
    const d = dirOf(f.path);
    dirs.set(d, [...(dirs.get(d) ?? []), f]);
  }
  const leaf = (f: DiffFile): TreeNode => ({ id: keyOf(f), label: base(f.path), meta: meta(f) });
  const top = dirs.get("") ?? [];
  return [
    ...[...dirs.keys()]
      .filter((d) => d)
      .sort()
      .map((d) => ({ id: `${prefix}\0dir\0${d}`, label: d, icon: folder, openIcon: folderOpen, children: dirs.get(d)!.map(leaf) })),
    ...top.map(leaf),
  ];
}

// One agent's changes in several repositories: each its own Commit beside its name, which opens the Git view on that one
// (Arun, 2026-11-30, mock 3; GitPanel.tsx and Workbench.tsx listen for it). Everyone's changes name who changed files there instead.
const commit = (r: string): ReactNode => (
  <button type="button" className="ch-who-name diff-repo-commit" title={`Commit the changes in ${repoName(r) || "this folder"}`} onClick={(ev) => (ev.stopPropagation(), dispatchEvent(new CustomEvent("friday:commit-in", { detail: { dir: r } })))}>
    Commit
  </button>
);

export function ChangedFiles({ files, repoNote, diff, dir }: { files: DiffFile[]; /** Who changed files in each folder, beside its name (Everyone). */ repoNote?: ((repo: string) => ReactNode) | undefined; /** The picked file's diff. */ diff: (f: DiffFile) => ReactNode; /** The folder the files are in, for those that name none of their own: a row's whole path. */ dir?: string | undefined }) {
  const repos = useMemo(() => [...new Set(files.map((f) => f.repo ?? ""))], [files]);
  const grouped = !!repoNote || repos.length > 1;
  const items = useMemo<TreeNode[]>(
    () =>
      grouped
        ? repos.map((r) => ({ id: `repo\0${r}`, label: repoName(r) || (dir ? repoLabel(dir) : "This folder"), icon: folder, openIcon: folderOpen, meta: repoNote ? repoNote(r) : commit(r), children: byFolder(files.filter((f) => (f.repo ?? "") === r), r) }))
        : byFolder(files, ""),
    [files, grouped, repos, repoNote],
  );
  const branches = useMemo(() => {
    const out: string[] = [];
    const walk = (l: TreeNode[]) => l.forEach((n) => n.children && (out.push(n.id), walk(n.children)));
    walk(items);
    return out;
  }, [items]);
  // The folders over each row, for opening the way to a file asked for from elsewhere.
  const over = useMemo(() => {
    const out = new Map<string, string[]>();
    const walk = (l: TreeNode[], up: string[]) => l.forEach((n) => (out.set(n.id, up), n.children && walk(n.children, [...up, n.id])));
    walk(items, []);
    return out;
  }, [items]);
  const [open, setOpen] = useState<string[] | null>(null);
  // The picked file; "" once its diff was pressed shut.
  const [picked, setPicked] = useState<string | null>(null);
  const byKey = useMemo(() => new Map(files.map((f) => [keyOf(f), f])), [files]);
  const shown = picked === "" ? undefined : (picked && byKey.get(picked)) || (files.length <= OPEN_FIRST ? files[0] : undefined);
  const [menu, setMenu] = useState<{ x: number; y: number; key: string } | null>(null);
  // A pressed row's diff is brought into view when it opens past the panel's foot.
  const [bring, setBring] = useState<string | null>(null);
  // "Show me that file's diff" (focusDiff.ts) for a file that isn't the one open: it is picked here, and its diff, drawn open,
  // is brought into view. The one already open answers for itself (DiffView).
  const root = useRef<HTMLDivElement>(null);
  const [reveal, setReveal] = useState(0);
  useEffect(() => {
    const on = (e: Event) => {
      const want = (e as CustomEvent<{ path: string }>).detail?.path;
      if (e.defaultPrevented || !want || !root.current?.closest(".bench-body")) return;
      if (shown && sameFile(want, shown.path)) return;
      const f = files.find((x) => sameFile(want, x.path));
      if (!f) return;
      e.preventDefault();
      setPicked(keyOf(f));
      // Its folders opened, when they were shut.
      const up = over.get(keyOf(f)) ?? [];
      setOpen((now) => (now && up.some((id) => !now.includes(id)) ? [...new Set([...now, ...up])] : now));
      setReveal(Date.now());
    };
    addEventListener("friday:show-diff", on);
    return () => removeEventListener("friday:show-diff", on);
  }, [files, shown, over]);
  useEffect(() => {
    if (reveal) root.current?.querySelector(".chx-diff")?.closest("[role=treeitem]")?.scrollIntoView({ block: "start" });
  }, [reveal]);
  useLayoutEffect(() => {
    if (!bring) return;
    setBring(null);
    root.current?.querySelector(".chx-diff")?.closest("[role=treeitem]")?.scrollIntoView({ block: "nearest" });
  }, [bring]);
  const shownKey = shown ? keyOf(shown) : null;
  const drawn = shown && shownKey ? withBelow(items, shownKey, <div className="chx-diff">{diff(shown)}</div>) : items;
  const copy = (text: string) => void navigator.clipboard.writeText(text).catch(() => {});
  const menuFile = menu ? byKey.get(menu.key) : undefined;
  const whole = (f: DiffFile) => {
    const at = (f.repo || dir || "").replace(/[\\/]+$/, "");
    if (!at) return "";
    // In the machine's own separator, so it pastes into its own terminal (as the Tree's menu does).
    const sep = at.includes("\\") ? "\\" : "/";
    return `${at}${sep}${sep === "/" ? f.path : f.path.split("/").join(sep)}`;
  };
  return (
    <div ref={root} className="chx">
      <div
        className="chx-tree"
        // A file row's menu; the diff under it keeps the app's own.
        onContextMenu={(e) => {
          const row = (e.target as HTMLElement).closest?.(".ui-tvc__row");
          const key = row?.closest<HTMLElement>("[role=treeitem]")?.dataset.id;
          if (!key || !byKey.has(key)) return;
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY, key });
        }}
      >
        <TreeView
          items={drawn}
          aria-label="Changed files"
          expanded={open ?? branches}
          onExpandedChange={setOpen}
          selected={shownKey}
          onSelect={(id) => {
            if (!byKey.has(id)) return;
            if (id === shownKey) return setPicked("");
            setPicked(id);
            setBring(id);
          }}
          guides={false}
        />
      </div>
      {menu && menuFile && (
        <ContextMenu
          at={menu}
          onClose={() => setMenu(null)}
          items={() => [
            menu.key === shownKey ? { label: "Hide diff", icon: "chevronDown", onSelect: () => setPicked("") } : { label: "Show diff", icon: "chevronRight", onSelect: () => (setPicked(menu.key), setBring(menu.key)) },
            // By its whole path when its folder is known, so it opens in the agent's own folder (SessionView's friday:open-file).
            menuFile.status !== "deleted" && { label: "Open in the tree", icon: "folderOpen", onSelect: () => void window.dispatchEvent(new CustomEvent("friday:open-file", { detail: { path: whole(menuFile) || menuFile.path }, cancelable: true })) },
            { label: "Copy path", icon: "copy", onSelect: () => copy(menuFile.path) },
            !!whole(menuFile) && { label: "Copy full path", icon: "copy", onSelect: () => copy(whole(menuFile)) },
            { label: "Copy name", icon: "copy", onSelect: () => copy(base(menuFile.path)) },
          ]}
        />
      )}
    </div>
  );
}
