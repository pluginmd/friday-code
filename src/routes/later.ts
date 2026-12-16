/**
 * Run later and Today (/api/later, /api/today): tasks kept to start at a time, and the day's list of them.
 * Moved out of app.ts whole (audit 2026-12-13, P2-1): what they use of the app comes in LaterDeps.
 */
import type http from "node:http";
import type { FoundSize } from "../found-work.js";
import type { FoundWork } from "../runner/found-work.js";
import { LANDED_MS, type LandedRow, QUEUED_AHEAD_MS, TONIGHT_MS, type Today, landedRow, minutesFor, sortLanded } from "../today.js";
import { LATER_MAX, cleanLater } from "../later.js";
import { MAIN_LANE } from "../types.js";
import { callHost } from "../runner/local-api.js";
import { hasUiChange } from "../preview-check.js";
import { localEdition } from "../local-edition.js";
import type { Account } from "../identity-types.js";
import type { AppOptions } from "../app.js";
import type { ClipMode } from "../client/proof-clips.js";
import type { HostContext } from "../runner/local-api.js";
import type { LaterStore } from "../later-store.js";
import type { LaterTask } from "../later.js";
import type { Redis } from "ioredis";
import type { SessionStore } from "../session/store.js";
import { json, readJson } from "../http-util.js";

export interface LaterDeps {
  o: Pick<AppOptions, "local" | "prefix">;
  clipKey: (sid: string) => string;
  computerHere: (ownerId: string) => boolean;
  hostCtx: (user: { id: string; name: string }) => HostContext;
  identity: (req: http.IncomingMessage) => Promise<Account | null>;
  later: LaterStore | null;
  links: { tokenFor(userId: string): string | null; call<T = unknown>(token: string, method: string, params: Record<string, unknown>, ms?: number): Promise<T> };
  proofModeOf: (sid: string) => Promise<ClipMode>;
  redis: Redis;
  runLater: (t: LaterTask) => Promise<LaterTask>;
  store: SessionStore;
}

/** Answers one of these routes; false when the request isn't one of them. */
export async function laterRoutes(d: LaterDeps, req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  const { o, clipKey, computerHere, hostCtx, identity, later, links, proofModeOf, redis, runLater, store } = d;
  const run = async (): Promise<unknown> => {
    if ((url.pathname === "/api/later" || /^\/api\/later\/[0-9a-f]{10}(\/run)?$/.test(url.pathname)) && later && o.local && localEdition()) {
      const me = await identity(req);
      if (!me) return json(res, 401, { error: "Not signed in." });
      if (req.method === "GET" && url.pathname === "/api/later") {
        return json(res, 200, {
          tasks: (await later.list()).map((t) => ({ id: t.id, title: t.title, folder: t.folder, tool: t.tool, mode: t.mode, at: t.at, status: t.status, ...(t.note ? { note: t.note } : {}), ...(t.sid ? { sid: t.sid, invite: t.invite, startedAt: t.startedAt } : {}) })),
        });
      }
      if (req.method === "POST" && url.pathname === "/api/later") {
        const made = cleanLater(await readJson(req));
        if (!made.ok) return json(res, 400, { error: made.error });
        // The folder has to be there now, on the computer it will run on: found out here, not as a failed task in the morning.
        if (computerHere(me.id)) {
          const token = links.tokenFor(me.id);
          const seen = await (token ? links.call(token, "browse", { path: made.task.folder }, 20_000) : callHost("browse", { path: made.task.folder }, hostCtx(me))).then(() => true, () => false);
          if (!seen) return json(res, 400, { error: "There's no folder at that path on this computer." });
        }
        if ((await later.list()).filter((t) => t.status === "queued").length >= LATER_MAX) return json(res, 400, { error: `${LATER_MAX} tasks are already waiting. Cancel one first.` });
        return json(res, 201, { task: await later.add({ id: me.id, name: me.name }, made.task) });
      }
      const one = url.pathname.match(/^\/api\/later\/([0-9a-f]{10})(\/run)?$/);
      const t = one ? await later.get(one[1]!) : null;
      if (!t) return json(res, 404, { error: "That task isn't there any more." });
      if (req.method === "DELETE" && !one![2]) {
        if (!(await later.drop(t.id))) return json(res, 409, { error: "It is starting now, so it can't be cancelled." });
        return json(res, 200, { ok: true });
      }
      if (req.method === "POST" && one![2]) {
        if (t.status === "starting" || t.status === "running") return json(res, 409, { error: "It already started." });
        // Taken from queued, missed or failed in one step: two clicks (or a click and the clock) start it once.
        const mine = await later.claim(t.id, Date.now(), ["queued", "missed", "failed"]);
        if (!mine) return json(res, 409, { error: "It already started." });
        return json(res, 200, { task: await runLater(mine) });
      }
      return json(res, 405, { error: "Not that." });
    }

    // Today (today.ts, found-work.ts; Arun, 2026-11-21: "1. Speed baseline, Today with Tonight, and proof clips."): what landed from
    // last night's queue, the work found in the person's repos, and Tonight, which is Run later's queue for the night. GET reads it all;
    // POST /api/today/skip puts a found row away for good (dismissed, or queued: then with the task it became, for Tonight's estimate).
    if ((url.pathname === "/api/today" || url.pathname === "/api/today/skip") && later && o.local && localEdition()) {
      const me = await identity(req);
      if (!me) return json(res, 401, { error: "Not signed in." });
      const skipKey = `${o.prefix}today:skip:${me.id}`;
      const foundKey = `${o.prefix}today:found:${me.id}`;
      if (url.pathname === "/api/today/skip") {
        if (req.method !== "POST") return json(res, 405, { error: "POST." });
        const b = (await readJson(req).catch(() => ({}))) as { id?: unknown; task?: unknown; size?: unknown };
        const id = typeof b.id === "string" && /^[a-z]+-[0-9a-z]{1,10}$/.test(b.id) ? b.id : "";
        if (!id) return json(res, 400, { error: "Which row?" });
        await redis.sadd(skipKey, id);
        await redis.expire(skipKey, 60 * 24 * 3600);
        if (typeof b.task === "string" && /^[0-9a-f]{10}$/.test(b.task) && (b.size === "XS" || b.size === "S" || b.size === "M")) {
          await redis.hset(foundKey, b.task, b.size);
          await redis.expire(foundKey, 60 * 24 * 3600);
        }
        return json(res, 200, { ok: true });
      }
      if (req.method !== "GET") return json(res, 405, { error: "GET." });
      const now = Date.now();
      const tasks = (await later.list()).filter((t) => t.ownerId === me.id);
      const sizes = (await redis.hgetall(foundKey).catch(() => ({}))) as Record<string, string>;
      const landed = await Promise.all(
        tasks
          // Only what was queued for a time: a task started with Start is a chat the person opened then, not something waiting for them.
          // (FRIDAY_TODAY_AHEAD_MS lets a walk queue one a minute ahead; a person never sets it.)
          .filter((t) => t.at - t.created >= (Number(process.env.FRIDAY_TODAY_AHEAD_MS) || QUEUED_AHEAD_MS))
          .filter((t) => (t.status === "running" && t.startedAt && now - t.startedAt <= LANDED_MS) || ((t.status === "missed" || t.status === "failed") && now - t.at <= LANDED_MS))
          .map(async (t) => {
            const st = t.sid ? await store.state(t.sid).catch(() => null) : null;
            const row = landedRow(t, st);
            const clip = t.sid ? (JSON.parse((await redis.get(clipKey(t.sid)).catch(() => null)) ?? "null") as LandedRow["clip"] | null) : null;
            if (clip && (clip.file || clip.making)) return { ...row, clip };
            // No clip of its change (clips set to When I ask, or one that failed): offered, when the change drew a page.
            const d = st?.diffs?.[MAIN_LANE];
            const clipable = !!d && hasUiChange(d.files) && (st?.clips?.[MAIN_LANE]?.seq ?? 0) < d.seq && (row.state === "ready" || row.state === "pr") && !!t.sid && (await proofModeOf(t.sid)) !== "off";
            return { ...row, ...(clip?.failed ? { clip } : {}), ...(clipable ? { clipable: true as const } : {}) };
          }),
      );
      const tonight = tasks
        .filter((t) => t.status === "queued" && t.at - now <= TONIGHT_MS)
        .sort((a, b) => a.at - b.at)
        .map((t) => ({ id: t.id, title: t.title, folder: t.folder, tool: t.tool, at: t.at, minutes: minutesFor(t, sizes[t.id] ? { size: sizes[t.id] as FoundSize } : null) }));
      // Found work is looked for on the person's own computer; a look takes a few seconds the first time, then an hour's answer is kept there.
      let found: FoundWork = { items: [], looked: [], at: 0 };
      let foundError: string | undefined;
      if (!computerHere(me.id)) foundError = "Your computer isn't connected.";
      else {
        const skip = await redis.smembers(skipKey).catch(() => [] as string[]);
        const params = { skip, fresh: url.searchParams.get("fresh") === "1" };
        const token = links.tokenFor(me.id);
        found = await (token ? links.call(token, "today.find", params, 90_000) : callHost("today.find", params, hostCtx(me))).then(
          (r) => r as FoundWork,
          (e) => ((foundError = (e as Error).message || "Couldn't look through your repos."), found),
        );
      }
      const body: Today = { landed: sortLanded(landed), tonight, found: found.items, looked: found.looked, foundAt: found.at, ...(foundError ? { foundError } : {}) };
      return json(res, 200, body);
    }
    return false;
  };
  return (await run()) !== false;
}
