/**
 * A group of linked threads, for the page (spec 31 phase 3; GET /api/sessions/:sid/group): the parent's strip (each thread's state,
 * its live clock, its spend and the group's budget, what waits on the person, the merge order) and, for a linked thread, its parent
 * to name in its header. What the person says back goes as a session command (group.act, split.act). In its own file, so app.ts
 * needs one line to serve it.
 */
import type http from "node:http";
import { signInvite } from "../auth.js";
import type { GroupView, GroupWatch } from "../group-run.js";
import { json, readJson } from "../http-util.js";

export interface GroupRouteDeps {
  memberOnly: (req: http.IncomingMessage, res: http.ServerResponse, sid: string) => Promise<{ id: string; name: string } | null>;
  groups: GroupWatch | null;
  secret: string;
  /** Who owns a session: a parent's way in is given only to its owner (the others open it from their own list). */
  ownerOf: (sid: string) => Promise<string | null>;
  /** A person's say from outside the thread's own screen (the sidebar's row menu, a drag onto a row): a group.act command, as them. */
  act?: (sid: string, me: { id: string; name: string }, body: Record<string, unknown>) => Promise<{ ok: boolean; error?: string; sid?: string; invite?: string }>;
  /** The merge bringing its linked threads together, as it is now (thread-combine.ts live); null when none is going. */
  bringing?: (sid: string) => Promise<GroupView["bringing"]>;
}

export async function groupRoutes(d: GroupRouteDeps, req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  const m = url.pathname.match(/^\/api\/sessions\/([\w-]+)\/group$/);
  if (!m || (req.method !== "GET" && req.method !== "POST")) return false;
  const sid = m[1]!;
  const me = await d.memberOnly(req, res, sid);
  if (!me) return true;
  if (req.method === "POST") {
    if (!d.act) return void json(res, 404, { error: "Linked threads aren't available here." }), true;
    const body = (await readJson(req).catch(() => ({}))) as Record<string, unknown>;
    const r = await d.act(sid, me, body);
    return void json(res, r.ok ? 200 : 400, r), true;
  }
  if (!d.groups) return void json(res, 200, { tasks: [], budget: null, spent: 0, paused: false, auto: false, open: [], ended: null, order: [], sharing: [] }), true;
  const view = await d.groups.view(sid);
  if (view.tasks.length && d.bringing) view.bringing = await d.bringing(sid).catch(() => null);
  if (view.parent && (await d.ownerOf(view.parent.sid)) === me.id) view.parent.invite = signInvite(d.secret, view.parent.sid, "owner");
  return void json(res, 200, view), true;
}
