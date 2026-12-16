import { laneName } from "./session/core.js";
import type { SessionStore } from "./session/store.js";
import { codeThread, driverLane } from "./orchestration.js";
import { MAIN_LANE, type ActorRef } from "./types.js";

/**
 * Changing a thread's driver is a swap, not an add (spec 31 rule 1, F10): the old agent stops and only reads from then on, the new
 * one writes and gets the hand-off brief, and one quiet line in the chat says so ("Codex took over from Claude Code: usage limit").
 * This covers a usage limit handed to another tool already in an old thread with several. A tool that kept failing (app.ts
 * switchTool) and the person picking another tool (client AgentSwitch) change the tool in place instead, on the same lane
 * (handoff.ts toolTakeover): no swap, the thread keeps its one agent.
 */

const FRIDAY: ActorRef = { id: "friday", name: "Friday", kind: "system" };

/**
 * Record that `to` drives the thread now, where `from` did: in a Code thread only, and only when it changes anything. A crew's room
 * and Work have no single driver. True when it was recorded.
 */
export async function swapDriver(store: SessionStore, sid: string, from: string, to: string, why: "limit" | "switch" | "person" | "signed-out" | "safeguards"): Promise<boolean> {
  const state = await store.state(sid);
  // Only in a one-agent thread (options.oneAgent, or one a swap already named a driver in): a Captain's, a race's, Slack's or an
  // older thread keeps its agents side by side, and naming a driver there held every other one of them to reading.
  if (!codeThread(state) || (!state.options.oneAgent && state.driverLane === undefined) || from === to || driverLane(state) === to) return false;
  const r = await store.append(sid, FRIDAY, { type: "driver.swapped", from, to, fromName: laneName(state, from), toName: laneName(state, to), why });
  // The old agent leaves the thread (Arun, 2026-12-14: "keep it one agent per thread"): an added lane goes; the main lane only reads.
  if (r.ok && from !== MAIN_LANE && state.lanes.some((l) => l.id === from)) await store.append(sid, FRIDAY, { type: "lane.removed", laneId: from });
  return r.ok;
}
