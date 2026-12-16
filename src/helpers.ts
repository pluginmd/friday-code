import type http from "node:http";
import { randomBytes } from "node:crypto";
import type { Bus } from "./bus.js";
import { json, readJson } from "./http-util.js";
import type { MeshResult } from "./agent-mesh.js";
import { CHEAP_MODELS, capBack, helperBrief, helperSystem, helperVerdict, HELPERS_AT_ONCE, HELPERS_PER_TURN, pickHelper, type HelperKind } from "./orchestration.js";
import { runOf, type SessionState } from "./session/projection.js";
import type { SessionStore } from "./session/store.js";
import { ENGINE_NAMES, MAIN_LANE, type ActorRef, type EngineTool, type SessionEvent } from "./types.js";

/**
 * Helpers (spec 31 section 3): another agent called for one job, read only, in the driver's folder: a second opinion (ask), a
 * review of the diff against the task and nothing else (review), or research (research). The driver calls one with ask_helper and
 * gets its answer back capped (orchestration.ts BACK_CHARS); the person starts one from a card's "Ask a follow-up". Either way it
 * is one card in the chat (helper.started, helper.done), never a voice of its own, and it ends when its job does: nothing stays on
 * standby. It runs on another provider's tool where one is here, on its cheapest model, through the runner's one-shot ask (askCli:
 * plan mode, never kept as a conversation). In its own file, so app.ts needs one line for the tool and one for the route.
 */

/** The machine a session's owner runs tools on: the runner's "tools" list and its one-shot "ask" (app.ts diveHost). */
export type HelperHost = (method: string, params: Record<string, unknown>, ms: number) => Promise<unknown>;

export interface HelperDeps {
  store: SessionStore;
  bus: Pick<Bus, "wake">;
  host: (ownerId: string) => HelperHost;
  /** Whether a tool is out of usage on every account here, so it isn't picked. */
  outOf?: (tool: EngineTool) => boolean;
  /**
   * The lane's change as it stands now, in its folder (a review mid-turn reads what the driver has written so far, not the last
   * turn's change set). Null when it can't be read; the last change set is used then.
   */
  liveDiff?: (sid: string, lane: string) => Promise<{ path: string; patch: string }[] | null>;
}

/** `git diff` output (and new files diffed against nothing) as files, each with its patch. */
export function diffFiles(out: string): { path: string; patch: string }[] {
  const files: { path: string; patch: string }[] = [];
  for (const part of out.split(/^(?=diff --git )/m)) {
    const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(part);
    if (!m) continue;
    const at = part.indexOf("\n@@");
    files.push({ path: m[2]!.trim(), patch: at < 0 ? "" : part.slice(at + 1).replace(/\n\(exited \d+\)\s*$/, "").trimEnd() });
  }
  return files.filter((f) => f.patch);
}

/** What reads the change now: tracked changes against HEAD, and new files (a few) against nothing. Read only. */
export const LIVE_DIFF = "git diff HEAD --no-color; for f in $(git ls-files --others --exclude-standard | head -20); do git diff --no-color --no-index /dev/null \"$f\"; done; true";

/** How long a helper may take. A review of a big diff reads for a while; past this it is cut, and said so on its card. */
export const HELPER_MS = Number(process.env.FRIDAY_HELPER_MS) || 4 * 60_000;
const HELPER: ActorRef = { id: "helper", name: "Helper", kind: "system" };
const KINDS: HelperKind[] = ["ask", "review", "research"];
const WORD: Record<HelperKind, string> = { ask: "Second opinion", review: "Review", research: "Research" };

/** The helpers running now in this session (started, not done), and the ones its lane's current run has called. */
export function helperCounts(events: readonly SessionEvent[], lane: string, runFrom: number): { running: number; thisTurn: number } {
  const done = new Set(events.flatMap((e) => (e.body.type === "helper.done" ? [e.body.id] : [])));
  let running = 0;
  let thisTurn = 0;
  for (const e of events) {
    if (e.body.type !== "helper.started") continue;
    if (!done.has(e.body.id)) running++;
    if (e.body.by === "driver" && (e.lane ?? MAIN_LANE) === lane && e.seq > runFrom) thisTurn++;
  }
  return { running, thisTurn };
}

/** The person's last ask on `lane`: what a review reads the change against. */
const taskOf = (events: readonly SessionEvent[], lane: string): string => {
  const e = events.findLast((x) => (x.lane ?? MAIN_LANE) === lane && x.body.type === "instruction" && x.actor.kind === "human" && !x.body.approval);
  return e?.body.type === "instruction" ? e.body.text : "";
};

export function helperRunner(d: HelperDeps) {
  /** One helper, start to end: its card opened, the tool asked (its cheap model first), its card closed. Returns what it said. */
  const run = async (sid: string, lane: string, o: { kind: HelperKind; question: string; tool?: string; by: "driver" | "person"; followOf?: string }, signal?: AbortSignal): Promise<{ ok: true; id: string; tool: EngineTool; answer: string; verdict: string } | { ok: false; error: string }> => {
    const [state, events] = await Promise.all([d.store.state(sid), d.store.events(sid)]);
    const counts = helperCounts(events, lane, runOf(state, lane).sinceSeq);
    if (counts.running >= HELPERS_AT_ONCE) return { ok: false, error: `${HELPERS_AT_ONCE} helpers are already working in this thread. Wait for one to finish.` };
    if (o.by === "driver" && counts.thisTurn >= HELPERS_PER_TURN) return { ok: false, error: `You've called ${HELPERS_PER_TURN} helpers this turn. Decide with what you have.` };
    const engine = state.engines[lane];
    const cwd = engine?.copyOf && !engine.cwd ? engine.copyOf : engine?.cwd;
    if (!cwd) return { ok: false, error: "This thread has no folder for a helper to read." };
    const listed = ((await d.host(state.ownerId)("tools", {}, 30_000).catch(() => null)) as { tools?: { tool: EngineTool; path: string | null; loggedIn: boolean | null; unavailable?: string }[] } | null)?.tools ?? [];
    const pick = pickHelper(listed, engine?.tool, o.tool || undefined, d.outOf);
    if (!pick) return { ok: false, error: o.tool ? `${ENGINE_NAMES[o.tool as EngineTool] ?? o.tool} can't run a helper here: it isn't installed, signed in, or it is out of usage.` : "No coding tool here can run a helper: none is signed in, or all are out of usage." };
    const earlierEv = o.followOf ? events.find((e) => e.body.type === "helper.done" && e.body.id === o.followOf) : undefined;
    const earlierQ = o.followOf ? events.find((e) => e.body.type === "helper.started" && e.body.id === o.followOf) : undefined;
    const earlier = earlierEv?.body.type === "helper.done" && earlierQ?.body.type === "helper.started" ? { question: earlierQ.body.question, answer: earlierEv.body.answer } : undefined;
    const live = o.kind === "review" && d.liveDiff ? await d.liveDiff(sid, lane).catch(() => null) : null;
    const brief = helperBrief({ kind: o.kind, question: o.question, task: taskOf(events, lane), diff: live?.length ? live : (state.diffs[lane]?.files ?? []), ...(earlier ? { earlier } : {}) });
    const id = randomBytes(5).toString("hex");
    const model = CHEAP_MODELS[pick.tool];
    const opened = await d.store.append(sid, HELPER, { type: "helper.started", id, kind: o.kind, question: o.question.slice(0, 2000), tool: pick.tool, ...(model ? { model } : {}), by: o.by, ...(o.followOf ? { followOf: o.followOf } : {}) }, { lane });
    if (!opened.ok) return { ok: false, error: "Couldn't start the helper." };
    const at = Date.now();
    const host = d.host(state.ownerId);
    const ask = (m?: string) => host("ask", { tool: pick.tool, system: helperSystem(o.kind), prompt: brief, cwd, timeoutMs: HELPER_MS, ...(m ? { model: m } : {}) }, HELPER_MS + 30_000) as Promise<{ text?: string }>;
    let answer = "";
    let used = model;
    let error = "";
    try {
      if (signal?.aborted) throw new Error("Stopped before it started.");
      try {
        answer = ((await ask(model)).text ?? "").trim();
      } catch (e) {
        // A tool that turns the small model down (an older Codex, an account without it) is asked again on its own default.
        if (!model || !/model|not (?:found|supported|available)|unknown|invalid|access/i.test((e as Error).message)) throw e;
        used = undefined;
        answer = ((await ask()).text ?? "").trim();
      }
      if (!answer) error = "It answered with nothing.";
    } catch (e) {
      error = /time|SIGTERM|killed/i.test((e as Error).message) ? "It ran out of time." : (e as Error).message.slice(0, 200);
    }
    const verdict = error ? "Cut" : helperVerdict(o.kind, answer);
    await d.store.append(sid, HELPER, { type: "helper.done", id, ok: !error, answer: answer.slice(0, 20_000), verdict, ms: Date.now() - at, ...(error ? { error } : {}), ...(used !== model ? { model: "default" } : {}) }, { lane });
    return error ? { ok: false, error: `The helper on ${ENGINE_NAMES[pick.tool]} stopped short: ${error}` } : { ok: true, id, tool: pick.tool, answer, verdict };
  };

  return {
    run,
    /** ask_helper, as the driver calls it: its answer back, capped, the whole of it on the card. */
    async call(sid: string, lane: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<MeshResult> {
      const kind = KINDS.find((k) => k === args.kind);
      if (!kind) return { output: "Say which kind: ask, review or research.", isError: true };
      const question = typeof args.question === "string" ? args.question.trim() : "";
      if (kind !== "review" && !question) return { output: "Say what you want from the helper in question.", isError: true };
      const r = await run(sid, lane, { kind, question, tool: typeof args.tool === "string" ? args.tool.trim().toLowerCase() : "", by: "driver" }, signal);
      if (!r.ok) return { output: r.error, isError: true };
      return { output: `${WORD[kind]} by ${ENGINE_NAMES[r.tool]}: ${r.verdict}\n\n${capBack(r.answer)}` };
    },
  };
}

export type Helpers = ReturnType<typeof helperRunner>;

/**
 * POST /api/sessions/:sid/helpers {kind, question, followOf?, lane?}: the person starts a helper, a card's "Ask a follow-up" among
 * them (spec 31 rule 2: a helper is never messaged; a follow-up is a new helper with the old one's answer in its brief). Its answer
 * stays on its card for the person; the driver isn't told. Answered at once with the helper's id; the card fills in as it runs.
 */
export async function helperRoutes(
  d: { memberOnly: (req: http.IncomingMessage, res: http.ServerResponse, sid: string) => Promise<{ id: string; name: string } | null>; state: (sid: string) => Promise<SessionState>; helpers: Helpers },
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
): Promise<boolean> {
  const m = url.pathname.match(/^\/api\/sessions\/([\w-]+)\/helpers$/);
  if (!m || req.method !== "POST") return false;
  const sid = m[1]!;
  const me = await d.memberOnly(req, res, sid);
  if (!me) return true;
  const state = await d.state(sid);
  if (state.members[me.id]?.role === "viewer") return void json(res, 403, { error: "Viewers can watch this session, not ask in it." }), true;
  const body = await readJson(req);
  const kind = KINDS.find((k) => k === body.kind) ?? "ask";
  const question = typeof body.question === "string" ? body.question.trim().slice(0, 6000) : "";
  if (!question && kind !== "review") return void json(res, 400, { error: "Say what you want to ask." }), true;
  const lane = typeof body.lane === "string" && (body.lane === MAIN_LANE || state.lanes.some((l) => l.id === body.lane)) ? body.lane : (state.driverLane ?? MAIN_LANE);
  const followOf = typeof body.followOf === "string" ? body.followOf.slice(0, 20) : undefined;
  // Answered once it has started, so the page has its id; the card fills in from the log as it runs.
  const started = d.helpers.run(sid, lane, { kind, question, by: "person", ...(followOf ? { followOf } : {}) });
  const first = await Promise.race([started, new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
  if (first && !first.ok) return void json(res, 409, { error: first.error }), true;
  void started.catch((e) => console.warn("[helper]", (e as Error).message));
  return void json(res, 202, { ok: true }), true;
}
