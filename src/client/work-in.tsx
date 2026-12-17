/**
 * Spec 32 section 5.1: one "Work in" picker under the new-thread box, in place of the Sandbox pill, Runs on and the New branch switch:
 * This folder, New worktree, Container, or Another computer (a paired one, started from a bundle of this folder, so nothing is pushed).
 * affectUI's DropdownMenu, its trigger the box's own rounded-square pill. Kept as the last choice on this computer.
 */

export type WorkIn = { kind: "folder" } | { kind: "worktree" } | { kind: "container"; network: boolean } | { kind: "machine"; id: string; name: string };

const KEY = "friday.newThread.workIn";

/** The last choice, or This folder (a thread you start works in your folder unless you say otherwise: Arun, 2026-10-24). */
export function keptWorkIn(): WorkIn {
  try {
    const w = JSON.parse(localStorage.getItem(KEY) ?? "null") as WorkIn | null;
    // From before: the Sandbox pill's choice comes across as Container.
    if (!w) {
      const old = JSON.parse(localStorage.getItem("friday.newSession.where") ?? "null") as { sandbox?: boolean; network?: boolean } | null;
      return old?.sandbox ? { kind: "container", network: old.network !== false } : { kind: "folder" };
    }
    // New worktree had no pill of its own once the Sandbox pill came back (Arun, 2026-12-16): the folder, as Sandbox off says.
    if (w.kind === "folder" || w.kind === "worktree") return { kind: "folder" };
    if (w.kind === "container") return { kind: "container", network: w.network !== false };
    if (w.kind === "machine" && typeof w.id === "string" && /^[0-9a-f]{16}$/.test(w.id)) return { kind: "machine", id: w.id, name: String(w.name ?? "Another computer").slice(0, 60) };
  } catch {
    // Blocked storage: the default.
  }
  return { kind: "folder" };
}
export function keepWorkIn(w: WorkIn): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(w));
  } catch {
    // Remembering is a courtesy.
  }
}

/** What the start sends for it (local-api start): a worktree of its own, boxed, or placed on another computer. Nothing for This folder. */
export function workInParams(w: WorkIn, tool: string, repo = true): Record<string, unknown> {
  if (w.kind === "folder") return {};
  // A folder that isn't a git repository: boxed where it is (a worktree would make it a repository first).
  if (!repo) return w.kind === "container" ? { sandbox: { network: w.network } } : {};
  const own = { worktree: "lane", copyName: tool || "friday" };
  if (w.kind === "worktree") return own;
  if (w.kind === "container") return { ...own, sandbox: { network: w.network } };
  return { ...own, placeOn: w.id };
}
