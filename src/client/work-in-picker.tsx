/**
 * Runs on, above the new-thread box, loaded after the first screen: affectUI's DropdownMenu. The box's Sandbox pill (Code.tsx) and
 * this line share one choice, work-in.tsx's WorkIn, and what a start sends for it.
 */
import { useEffect, useState } from "react";
import { DropdownMenu, type DropdownMenuItem } from "@/components/affect/dropdown-menu";
import { Icon } from "./icons.js";
import { isLocal } from "./edition.js";
import { call, type LinkedComputer } from "./Computers.js";
import { pollWhileShown } from "./app-push.js";
import { cn } from "@/lib/utils";
import { keepWorkIn, type WorkIn } from "./work-in.js";

/** This computer in words: "This Mac", "This PC" on Windows (HostSwitcher.tsx says it the same way). */
const hereName = (): string => (/Mac/i.test(navigator.platform) ? "This Mac" : /Win/i.test(navigator.platform) ? "This PC" : "This computer");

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

/** Your paired computers, read while the box is shown and again when one links or goes (app-push.ts). */
function useComputers(): LinkedComputer[] {
  const [computers, setComputers] = useState<LinkedComputer[]>([]);
  useEffect(() => {
    if (!isLocal()) return;
    let gone = false;
    const read = () => void call<{ computers: LinkedComputer[] }>("/api/computers").then((r) => !gone && setComputers(r.computers ?? []), () => {});
    const stop = pollWhileShown(read, { every: 15_000, on: ["computers"] });
    return () => ((gone = true), stop());
  }, []);
  return computers;
}

/**
 * Runs on, on its own line above the box (Arun, 2026-11-07 "Move the machine selector to above the input chat", brought back
 * 2026-12-16 "bring back runs on this (machine) thing we had above the input chat"): This Mac, or one of your paired computers,
 * which starts from a bundle of this folder there (Work in's machine choice, work-in.tsx). Another computer needs a git repository.
 */
export function RunsOnLine({ value, onChange, onAdd, disabled, repo = true }: { value: WorkIn; onChange: (w: WorkIn) => void; onAdd: () => void; disabled?: boolean; repo?: boolean }) {
  const computers = useComputers();
  // A computer picked last time that isn't paired now: back to This folder rather than a start that can't go there.
  useEffect(() => {
    if (value.kind === "machine" && computers.length && !computers.some((c) => c.id === value.id)) onChange({ kind: "folder" });
  }, [computers]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (w: WorkIn) => (keepWorkIn(w), onChange(w));
  const here = hereName();
  const away = value.kind === "machine" && repo;
  const on = away ? value.name : here;
  const items: DropdownMenuItem[] = [
    { label: here, description: "Your own computer", icon: <Icon name="monitor" size={16} />, checked: !away, onSelect: () => away && pick({ kind: "folder" }) },
    ...computers.map((c) => ({
      label: c.name,
      description: !repo ? "Needs a git repository" : c.connected ? `${c.free ?? 0} free · ${c.tools.filter((t) => t.loggedIn !== false).map((t) => t.name).slice(0, 2).join(", ") || "no tools signed in"}` : "Not connected",
      icon: <Icon name="server" size={16} />,
      checked: away && value.id === c.id,
      disabled: !c.connected || !repo,
      onSelect: () => pick({ kind: "machine", id: c.id, name: c.name }),
    })),
    { label: "Add a computer…", description: "Nearby, over SSH, a command or a link", icon: <Icon name="plus" size={16} />, divider: true, onSelect: onAdd },
  ];
  return (
    <div className="cw-runs-on">
      <span className="cw-runs-label">Runs on</span>
      <DropdownMenu
        title="Runs on"
        align="start"
        side="bottom"
        items={items}
        trigger={({ triggerProps }) => (
          <button type="button" {...triggerProps} disabled={disabled} className={cn("cw-drop cw-computer", away && "on")} aria-label={`Runs on ${on}. Choose another computer`} title={`Runs on ${on}`}>
            <Icon name={away ? "server" : "monitor"} size={13} />
            <span>{on}</span>
            <Icon name="chevronDown" size={12} className="menu-pill-caret" />
          </button>
        )}
      />
    </div>
  );
}
