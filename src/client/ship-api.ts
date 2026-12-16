import { api } from "./api.js";
import type { ShipMode, ShipRecord } from "../ship.js";

/** Ship's one route (app.ts /api/sessions/:sid/ship): an action, or the session's ship and its project's mode. */
export type ShipAction = { action: "start"; ready?: boolean; force?: boolean } | { action: "merge" | "undo" | "dismiss" | "ask" | "cancel" } | { action: "release"; tag?: string } | { action: "mode"; mode: ShipMode };

const route = (sid: string, invite: string) => `/api/sessions/${encodeURIComponent(sid)}/ship?invite=${encodeURIComponent(invite)}`;
// Nobody's identity rides in the argument (api.ts): the session cookie says who is pressing.
const ME = {} as Parameters<typeof api>[0];

export async function shipAct(sid: string, invite: string, a: ShipAction): Promise<{ ship?: ShipRecord; mode?: ShipMode }> {
  // A start commits, pushes and opens the pull request with its proof: a few minutes on a slow network, not the usual thirty seconds.
  return api(ME, route(sid, invite), { method: "POST", body: JSON.stringify(a), timeout: 240_000 });
}

export async function shipRead(sid: string, invite: string): Promise<{ ship: ShipRecord | null; mode: ShipMode; repo: string }> {
  return api(ME, route(sid, invite));
}

/** Said in the app's one notice place (App.tsx friday:notice), as every other quiet answer is. */
export const shipNotice = (text: string) => dispatchEvent(new CustomEvent("friday:notice", { detail: text }));

/** How a project ships, in the words the card and the Ship menu use. */
export const MODE_WORDS: Record<ShipMode, string> = { pr: "Pull request, you merge", green: "Merge when checks pass", main: "Straight to main" };
/** The same, as the card's chip says it: a few words, the whole of it in the chip's tooltip. */
export const MODE_CHIP: Record<ShipMode, string> = { pr: "You merge", green: "Merges on green", main: "Straight to main" };
