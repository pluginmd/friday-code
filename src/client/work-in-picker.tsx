/**
 * The Work in picker itself (spec 32 section 5.1), loaded after the first screen: affectUI's DropdownMenu, its trigger the box's own
 * rounded-square pill. Its choice and what a start sends for it are work-in.tsx's.
 */
import { useEffect, useState } from "react";
import { DropdownMenu, type DropdownMenuItem } from "@/components/affect/dropdown-menu";
import { Icon } from "./icons.js";
import { isLocal } from "./edition.js";
import { call, type LinkedComputer } from "./Computers.js";
import { pollWhileShown } from "./app-push.js";
import { cn } from "@/lib/utils";
import { keepWorkIn, type WorkIn } from "./work-in.js";

const LABEL: Record<WorkIn["kind"], string> = { folder: "This folder", worktree: "New worktree", container: "Container", machine: "Another computer" };
const ICON = { folder: "folderOpen", worktree: "gitBranch", container: "box", machine: "server" } as const;

/**
 * The choice as it will start. A folder that isn't a repository has no worktree or other computer to work in: this folder, or boxed
 * where it is. A tool the sandbox can't run (a custom ACP agent) starts in this folder unboxed (Code.tsx's `sandboxed`), so the pill
 * says so: it said "Container" over a start that wasn't boxed.
 */
export function workInShown(given: WorkIn, repo: boolean, sandboxable: boolean): WorkIn {
  if (!repo && (given.kind === "worktree" || given.kind === "machine")) return { kind: "folder" };
  if (!sandboxable && given.kind === "container") return { kind: "folder" };
  return given;
}

/** The picker. `sandboxable`: the picked tool runs in Friday's sandbox image. `onAdd`: Add a computer… (Runs on's dialog). */
export default function WorkInPicker({ value: given, onChange, sandboxable, onAdd, disabled, repo = true }: { value: WorkIn; onChange: (w: WorkIn) => void; sandboxable: boolean; onAdd: () => void; disabled?: boolean; /** A git repository: a worktree and another computer need one. */ repo?: boolean }) {
  const value = workInShown(given, repo, sandboxable);
  const [computers, setComputers] = useState<LinkedComputer[]>([]);
  useEffect(() => {
    if (!isLocal()) return;
    let gone = false;
    const read = () => void call<{ computers: LinkedComputer[] }>("/api/computers").then((r) => !gone && setComputers(r.computers ?? []), () => {});
    const stop = pollWhileShown(read, { every: 15_000, on: ["computers"] });
    return () => ((gone = true), stop());
  }, []);
  // A computer picked last time that isn't paired now: back to This folder rather than a start that can't go there.
  useEffect(() => {
    if (value.kind === "machine" && computers.length && !computers.some((c) => c.id === value.id)) onChange({ kind: "folder" });
  }, [computers]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (w: WorkIn) => (keepWorkIn(w), onChange(w));
  const items: DropdownMenuItem[] = [
    { label: "This folder", description: "Your folder, on the branch you pick", icon: <Icon name="folderOpen" size={16} />, checked: value.kind === "folder", onSelect: () => pick({ kind: "folder" }) },
    ...(repo ? [{ label: "New worktree", description: "Own branch and ports, named for the thread", icon: <Icon name="gitBranch" size={16} />, checked: value.kind === "worktree", onSelect: () => pick({ kind: "worktree" }) } as DropdownMenuItem] : []),
    ...(sandboxable
      ? [
          { label: "Container", description: repo ? "A worktree in Friday's Docker sandbox" : "This folder in Friday's Docker sandbox", icon: <Icon name="box" size={16} />, checked: value.kind === "container", onSelect: () => pick({ kind: "container", network: value.kind === "container" ? value.network : true }) } as DropdownMenuItem,
          ...(value.kind === "container" ? [{ label: "Internet access", description: value.network ? "It can install packages and call APIs" : "Cut off: only its worktree", type: "checkbox", checked: value.network, keepOpen: true, icon: <Icon name="globe" size={16} />, onSelect: () => pick({ kind: "container", network: !value.network }) } as DropdownMenuItem] : []),
        ]
      : []),
    ...(!repo ? [] : [{
      label: "Another computer",
      description: computers.some((c) => c.connected) ? "Starts from this folder as it is; nothing is pushed" : "Pair one first",
      icon: <Icon name="server" size={16} />,
      divider: true,
      checked: value.kind === "machine",
      submenu: [
        ...computers.map((c) => ({ label: c.name, description: c.connected ? `${c.free ?? 0} free · ${c.tools.filter((t) => t.loggedIn !== false).map((t) => t.name).slice(0, 2).join(", ") || "no tools signed in"}` : "Not connected", icon: <Icon name="server" size={16} />, checked: value.kind === "machine" && value.id === c.id, disabled: !c.connected, onSelect: () => pick({ kind: "machine", id: c.id, name: c.name }) })),
        { label: "Add a computer…", description: "Nearby, over SSH, a command or a link", icon: <Icon name="plus" size={16} />, divider: computers.length > 0, onSelect: onAdd },
      ],
    } as DropdownMenuItem]),
  ];
  const text = value.kind === "machine" ? value.name : value.kind === "container" && !value.network ? "Container · offline" : LABEL[value.kind];
  return (
    <DropdownMenu
      title="Work in"
      align="end"
      side="top"
      items={items}
      trigger={({ triggerProps }) => (
        <button type="button" {...triggerProps} disabled={disabled} className={cn("where-pill work-in-pill", value.kind !== "folder" && "on")} aria-label={`Work in: ${text}`} title="Where this thread works">
          <Icon name={ICON[value.kind]} size={15} />
          <span>{text}</span>
          <Icon name="chevronDown" size={12} className="menu-pill-caret" />
        </button>
      )}
    />
  );
}
