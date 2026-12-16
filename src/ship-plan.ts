import { runOf, type SessionState } from "./session/projection.js";
import { canStart, canUpdate, type ShipMode } from "./ship.js";
import { ENGINE_NAMES, MAIN_LANE } from "./types.js";

/**
 * What a press of Ship would do now, read from the session alone, so the button says it before it is pressed and the server does
 * exactly what it said (ship-run.ts start). Shared by both: the agents with changes, the ones still at work, and the one word the
 * button carries.
 */
export type ShipPlan = {
  /** Agents (lane ids) whose work would go in, and the ones still working. */
  changed: string[];
  busy: string[];
  ready: string[];
  files: number;
  /** Names, for the button's tip and the queued card. */
  names: Record<string, string>;
};

export function shipPlan(s: SessionState): ShipPlan {
  const ids = [MAIN_LANE, ...s.lanes.map((l) => l.id)];
  const names: Record<string, string> = {};
  for (const id of ids) {
    const tool = s.engines[id]?.tool;
    names[id] = (id !== MAIN_LANE ? s.lanes.find((l) => l.id === id)?.name : undefined) || (tool ? ENGINE_NAMES[tool] : undefined) || "the agent";
  }
  // Only what no ship took yet: a turn's change stays in the session after it is committed (projection.ts keeps diffs).
  const done = s.ship?.shipped ?? {};
  const changed = ids.filter((l) => (s.diffs[l]?.files.length ?? 0) > 0 && s.diffs[l]!.seq > (done[l] ?? 0));
  // An agent at work counts whether or not it has changed a file yet: its turn may be about to.
  const busy = ids.filter((l) => runOf(s, l).status === "running");
  const ready = changed.filter((l) => !busy.includes(l));
  const files = new Set(changed.flatMap((l) => s.diffs[l]!.files.map((f) => f.path))).size;
  return { changed, busy, ready, files, names };
}

export type ShipButton = {
  /** Ship · Update PR · Ship when done · Update when done; null: no Ship button now (it is merging, say). */
  label: "Ship" | "Update PR" | "Ship when done" | "Update when done" | null;
  /** What it will do, in one line, for its tooltip. */
  tip: string;
  /** Ship what's ready is worth offering: some agents are done and some are still at work. */
  partial: boolean;
};

const WAY: Record<ShipMode, string> = { pr: "as a pull request", green: "as a pull request that merges when checks pass", main: "straight to main" };
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function shipButton(s: SessionState, mode: ShipMode): ShipButton {
  const r = s.ship;
  const p = shipPlan(s);
  const update = canUpdate(r);
  if (r?.phase === "queued") return { label: null, tip: "", partial: false };
  if (!update && !canStart(r)) return { label: null, tip: "", partial: false };
  const agents = p.changed.length > 1 ? ` from ${plural(p.changed.length, "agent")}` : "";
  const what = p.files ? `${plural(p.files, "file")}${agents}` : "the agents' work";
  if (p.busy.length) {
    const who = p.busy.map((l) => p.names[l]).join(", ");
    return { label: update ? "Update when done" : "Ship when done", tip: `Waits for ${who}, then ${update ? "adds the work to the pull request" : `ships ${WAY[mode]}`}`, partial: p.ready.length > 0 };
  }
  if (!p.changed.length) return { label: null, tip: "", partial: false };
  return { label: update ? "Update PR" : "Ship", tip: update ? `Adds ${what} to the open pull request` : `Ships ${what} ${WAY[mode]}`, partial: false };
}
