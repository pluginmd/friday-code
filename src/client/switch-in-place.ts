import { ENGINE_NAMES, type EngineInfo, type EngineTool } from "../types.js";
import type { SessionState } from "../session/projection.js";
import { hostApi } from "./local.js";
import type { Identity } from "./storage.js";
import type { Send } from "./useSession.js";

/**
 * A one-agent thread's agent onto another coding tool, in place (Arun, 2026-12-16: "the threads dont need to be confined to one
 * tool"): the lane's runner started again as `tool` on the same folder, and the work carried on there. The tool coming in is told
 * what the one before it did with that turn (handoff.ts toolTakeover). Bringing it in on a lane of its own left the old tool in the
 * thread, reading. Null when it went, else what to say.
 */
/**
 * What starts a lane's runner again on the same lane and folder, as another tool or model: what the lane already is goes with it (its
 * copy's source, so Apply still knows where to bring work back; sharing the folder; how it asks), its account only on the same tool,
 * since one tool's sign-in isn't another's. The tool and model pickers, Switch to Friday Code and a hand-on all start from here.
 */
export function sameLaneBody(o: { sid: string; invite: string; lane: string; e: EngineInfo; tool: EngineTool | ""; model?: string }): string {
  const { e } = o;
  const same = (o.tool || undefined) === e.tool;
  return JSON.stringify({ sid: o.sid, invite: o.invite, ...(o.tool ? { tool: o.tool } : {}), cwd: e.cwd, mode: e.mode, ...(e.handMode ? { handMode: e.handMode } : {}), lane: o.lane, ...(o.model ? { model: o.model } : {}), ...(same && e.account ? { account: e.account.id } : {}), ...(e.copyOf ? { copyOf: e.copyOf } : {}), ...(e.shared ? { share: true } : {}) });
}

export async function switchInPlace(o: { identity: Identity; state: SessionState; invite: string; lane: string; tool: EngineTool; model?: string; send: Send; task: string }): Promise<string | null> {
  const e = o.state.engines[o.lane];
  if (!e?.cwd) return "This thread has no folder to work in yet.";
  try {
    await hostApi(o.identity, "/api/runner/start", { method: "POST", body: sameLaneBody({ sid: o.state.id, invite: o.invite, lane: o.lane, e, tool: o.tool, ...(o.model ? { model: o.model } : {}) }) });
  } catch (x) {
    return `${ENGINE_NAMES[o.tool]} didn't start: ${(x as Error).message}`;
  }
  const r = await o.send({ type: "instruct", lane: o.lane, text: o.task, quiet: true });
  return r.ok ? null : (r.error ?? `Couldn't hand that to ${ENGINE_NAMES[o.tool]}.`);
}
