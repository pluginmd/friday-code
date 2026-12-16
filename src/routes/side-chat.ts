/**
 * Side chat (cite.ts; /api/sessions/:sid/side-chat): a quick question about picked words, answered on the session coding tool's
 * own small model (deep-dive.ts diveModel: Haiku, GPT-6-Luna), lean, from the question alone. Nothing is written to the session's
 * log and the agent is not told: the answer goes back to the page, and reaches the agent only if the person sends it back as a
 * note. In its own file, so app.ts needs one line to serve it (see SideChatDeps).
 */
import type http from "node:http";
import { cleanSideChat, sideChatPrompt } from "../cite.js";
import { diveModel } from "../deep-dive.js";
import { json, readJson } from "../http-util.js";
import type { EngineTool } from "../types.js";
import { MAIN_LANE } from "../types.js";

export interface SideChatDeps {
  /** The session's member for this request, or null after the answer (401, 403) is written: app.ts's memberOnly. */
  memberOnly: (req: http.IncomingMessage, res: http.ServerResponse, sid: string) => Promise<{ id: string; name: string } | null>;
  /** The session's state: who may ask, and which coding tool each lane runs. */
  state: (sid: string) => Promise<{ members: Record<string, { role?: string } | undefined>; engines: Record<string, { tool?: EngineTool | undefined } | undefined> }>;
  /** One lean turn of a coding tool on a model, on the asker's computer: callHost("ask", params, hostCtx(me)). */
  ask: (me: { id: string; name: string }, params: { tool: EngineTool; system: string; prompt: string; lean: true; model?: string }) => Promise<{ text: string }>;
}

/** At most this many questions from one person in one session in a window: a side chat is quick, not a way to run a model all day. */
export const SIDE_LIMIT = 24;
export const SIDE_WINDOW_MS = 10 * 60_000;
const asked = new Map<string, number[]>();
/** Whether this person may ask now, and if so, counts it. */
export function sideAllowed(key: string, now = Date.now()): boolean {
  const recent = (asked.get(key) ?? []).filter((t) => now - t < SIDE_WINDOW_MS);
  if (recent.length >= SIDE_LIMIT) {
    asked.set(key, recent);
    return false;
  }
  asked.set(key, [...recent, now]);
  if (asked.size > 500) for (const [k, v] of asked) if (!v.some((t) => now - t < SIDE_WINDOW_MS)) asked.delete(k);
  return true;
}

/** Answers POST /api/sessions/:sid/side-chat; false when the request isn't that. */
export async function sideChatRoutes(d: SideChatDeps, req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  const m = url.pathname.match(/^\/api\/sessions\/([\w-]+)\/side-chat$/);
  if (!m || req.method !== "POST") return false;
  const sid = m[1]!;
  const me = await d.memberOnly(req, res, sid);
  if (!me) return true;
  const body = await readJson(req);
  const clean = cleanSideChat(body);
  if (!clean.ok) return void json(res, 400, { error: clean.error }), true;
  const state = await d.state(sid);
  // It runs a model, and spends on it: someone working in the session asks. A viewer only watches.
  if (state.members[me.id]?.role === "viewer") return void json(res, 403, { error: "Viewers can watch this session, not ask in it." }), true;
  const lane = typeof body.lane === "string" && state.engines[body.lane] ? body.lane : MAIN_LANE;
  const tool = state.engines[lane]?.tool ?? Object.values(state.engines).find((e) => e?.tool)?.tool;
  if (!tool) return void json(res, 409, { error: "There's no coding tool in this session to ask." }), true;
  if (!sideAllowed(`${sid}|${me.id}`)) return void json(res, 429, { error: "That's a lot of side questions. Give it a few minutes." }), true;
  const { system, prompt } = sideChatPrompt(clean.input);
  const go = (model?: string) => d.ask(me, { tool, system, prompt, lean: true, ...(model ? { model } : {}) });
  const model = diveModel(tool);
  try {
    let text = "";
    try {
      text = (await go(model)).text.trim();
    } catch (e) {
      // A tool that turns the small model down (an older Codex, an account without it) is asked again on its own default.
      if (!model || !/model|not (?:found|supported|available)|unknown|invalid|access/i.test((e as Error).message)) throw e;
      text = (await go()).text.trim();
    }
    if (!text) return void json(res, 502, { error: "It answered with nothing. Try asking again." }), true;
    return void json(res, 200, { text }), true;
  } catch (e) {
    console.warn("[side-chat]", e instanceof Error ? e.message : e);
    return void json(res, 502, { error: "The side question couldn't be answered this time." }), true;
  }
}
