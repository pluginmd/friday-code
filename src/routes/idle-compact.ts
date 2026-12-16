/**
 * Tidy context while idle (GET/PUT /api/idle-compact; engine/idle-compact.ts): a person's switch for compacting a Claude Code lane
 * just before its prompt cache runs out. On unless turned off; the engine reads the same key.
 */
import type http from "node:http";
import type { Redis } from "ioredis";
import type { Account } from "../identity-types.js";
import { json, readJson } from "../http-util.js";
import { idleCompactOn, setIdleCompact } from "../engine/idle-compact.js";

export interface IdleCompactDeps {
  redis: Pick<Redis, "get" | "set">;
  prefix: string;
  identity: (req: http.IncomingMessage) => Promise<Account | null>;
}

/** Answers /api/idle-compact; false when the request isn't for it. */
export async function idleCompactRoutes(d: IdleCompactDeps, req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  if (url.pathname !== "/api/idle-compact") return false;
  const me = await d.identity(req);
  if (!me) return void json(res, 401, { error: "Not signed in." }), true;
  if (req.method === "GET") return void json(res, 200, { on: await idleCompactOn(d.redis, d.prefix, me.id) }), true;
  if (req.method !== "PUT") return void json(res, 405, { error: "GET or PUT." }), true;
  const b = (await readJson(req).catch(() => ({}))) as { on?: unknown };
  if (typeof b.on !== "boolean") return void json(res, 400, { error: "Say on: true or false." }), true;
  await setIdleCompact(d.redis, d.prefix, me.id, b.on);
  return void json(res, 200, { on: b.on }), true;
}
