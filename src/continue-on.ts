import { repoKey, type MachineFacts } from "./placement.js";
import { repoOn } from "./machine-pool.js";

/**
 * Continue on… (spec 21, Arun 2026-12-06: "adding a continue work on another machine"): a session's coding agent moved to another of
 * your computers, its work carried (runner/move.ts), its record handed to the tool there, its old copy stopped and marked.
 *
 * The parts here are the ones with no computer behind them, so they are tested on their own: where the work goes on the other
 * computer, why it can't, and what the agent there is told.
 */

/** Where the repo is cloned on the computer it moves to, from that computer's facts and the remote the work came from. */
export function cloneOn(facts: MachineFacts | null | undefined, remote: string, folder: string): string | null {
  if (!remote) return null;
  return repoOn(facts, repoKey(remote, folder));
}

/** The remote as the clone call takes it: a folder on disk (a remote that is a path) as a file:// URL, anything else as it is. */
export const cloneable = (remote: string): string =>
  /^[A-Za-z]:[\\/]/.test(remote) ? `file:///${encodeURI(remote.replace(/\\/g, "/"))}` : remote.startsWith("/") ? `file://${encodeURI(remote)}` : remote;

/** Why it can't move there, in a line, or null when it can. */
export function cantMove(o: { from: string; to: string; toName: string; connected: boolean; tool?: string; toolThere: boolean; remote: string; clone: string | null; folder: string }): string | null {
  if (o.from === o.to) return `It's already on ${o.toName}.`;
  if (!o.connected) return `${o.toName} isn't connected now. Open Friday there, then try again.`;
  if (!o.tool) return "Only a coding agent's work moves to another computer.";
  if (!o.toolThere) return `${o.tool} isn't set up on ${o.toName}. Install it and sign in there, then try again.`;
  if (!o.remote) return `${o.folder} has no git remote, so ${o.toName} has nothing to build it on. Push it to GitHub (or any remote) first.`;
  if (!o.clone) return `${o.folder} isn't cloned on ${o.toName}. Clone it there first, then try again.`;
  return null;
}

/** What the agent on the other computer is told: where it is, what came with it, and whether to carry on or wait. */
export function moveTask(o: { fromName: string; toName: string; branch: string; changed: number; unpushed: number; working: boolean; brief: string; resumed?: boolean; /** The other repos it works in, moved with it: each one's new folder here. */ repos?: { name: string; path: string; changed: number }[]; /** Moved by Friday because its computer went away (`gone`: "went offline", "is out of its plan"), from the work saved at its last turn end, or null when none was. Absent: moved by hand, from the folder as it was. */ saved?: { at: number; /** A later turn end wasn't saved: this is an earlier one's. */ stale?: boolean; /** Only the work it was started with (its parent's), no turn of its own saved. */ first?: boolean } | null; gone?: string }): string {
  const carried = [o.changed ? `${o.changed} changed file${o.changed === 1 ? "" : "s"} (uncommitted, as they were)` : "", o.unpushed ? `${o.unpushed} commit${o.unpushed === 1 ? "" : "s"} not yet pushed` : ""].filter(Boolean);
  const away = o.saved !== undefined;
  const lines = [
    away
      ? o.saved?.first
        ? `${o.fromName} ${o.gone ?? "went away"}, so this session moved to ${o.toName}. None of its own turns was saved before it went: this new folder${o.branch ? ` (${o.branch})` : ""} has the work it was started with, and what it changed since is still on ${o.fromName}, so check what is done before you carry on.`
        : o.saved
        ? `${o.fromName} ${o.gone ?? "went away"}, so this session moved to ${o.toName} from ${o.saved.stale ? "an earlier turn end (the last one couldn't be saved)" : "its last turn end"}, the work saved then. You're the same agent's work carried on here, in a new folder on ${o.branch ? `branch ${o.branch}` : "a branch of its own"}${carried.length ? `, with ${carried.join(" and ")}` : ""}. Anything done after that is still on ${o.fromName}.`
        : `${o.fromName} ${o.gone ?? "went away"}, so this session moved to ${o.toName}. Nothing of its work was saved before it went: what it changed there is still on ${o.fromName}, so start from the branch as you find it in this new folder${o.branch ? ` (${o.branch})` : ""}.`
      : `This session moved from ${o.fromName} to ${o.toName}. You're the same agent's work carried on here, in a new folder on ${o.branch ? `branch ${o.branch}` : "a branch of its own"}${carried.length ? `, with ${carried.join(" and ")}` : ""}.`,
    ...(o.repos?.length ? [`The other repos you work in came too, each with its uncommitted work: ${o.repos.map((r) => `${r.name} at ${r.path}`).join(", ")}.`] : []),
    o.resumed ? "Your own conversation came with you: you remember everything so far. Only the computer and the folder changed, so use paths in this folder from here on." : "Your own conversation history didn't come with you (coding tools keep it on the computer they ran on), so read this record of the session first.",
    o.working ? "It was in the middle of a task: carry on from where it got to; don't start over." : "Nothing was running when it moved: say in one line where things stand, then wait for the next message. Don't change anything yet.",
    ...(o.resumed ? [] : ["", o.brief]),
  ];
  return lines.join("\n").slice(0, 8000);
}

/** The old lane's new name: what it was, and where it went. */
/** A lane's name is kept to 40 characters (session/core.ts lane.rename). */
const LANE_NAME_MAX = 40;
// The computer's name whole, the agent's shortened to make room: cut at 60 here and at 40 by the rename, a long computer name lost
// its end ("Claude Code · moved to Aruns-Mac-Studio-"), so the lane didn't say where it went (the 2026-12-10 sweep).
export const movedName = (name: string, toName: string): string => {
  const base = name.replace(/ · moved to .*$/, "");
  const tail = ` · moved to ${toName}`;
  const room = LANE_NAME_MAX - tail.length;
  if (base.length <= room) return base + tail;
  return room >= 4 ? `${base.slice(0, room - 1).trimEnd()}…${tail}` : `Moved to ${toName}`.slice(0, LANE_NAME_MAX);
};
