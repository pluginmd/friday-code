import { runOf, type SessionState } from "../session/projection.js";
import { drivingLane } from "./group-data.js";
import { hostApi } from "./local.js";
import { sameLaneBody } from "./switch-in-place.js";
import type { Identity } from "./storage.js";

/**
 * Friday Code in place of a Code thread's one agent (spec 31 rule 1): the driver's runner started again on the same folder and lane
 * with no coding tool, as the composer's tool picker switches. A lane beside it is refused ("One agent per thread"), so every "Friday
 * Code" entry in a one-agent thread comes here. Null when it went, else what to say.
 */
export async function switchToFriday(identity: Identity, state: SessionState, invite: string): Promise<string | null> {
  const lane = drivingLane(state);
  const e = state.engines[lane];
  if (!e) return "This thread has no folder to work in yet.";
  if (runOf(state, lane).status === "running") return "Let the current run finish, or pause it, before switching.";
  try {
    await hostApi(identity, "/api/runner/start", { method: "POST", body: sameLaneBody({ sid: state.id, invite, lane, e, tool: "" }) });
    return null;
  } catch (x) {
    return `Couldn't switch: ${(x as Error).message}`;
  }
}
