/**
 * Spec 32 section 7: a thread that ran on another of your computers brings its work back here, as a git bundle, so nothing is pushed.
 * Its branch is fetched into this computer's repo and a worktree made on it, recorded on the lane's workspace (`back`), so the
 * result is reviewed, committed and brought together where the conversation is. By itself when such a thread's run ends done, or
 * from the workspace sheet's Bring back here (POST /api/sessions/:sid/workspace { action: "bring", lane }). In its own file, so
 * app.ts needs one line to serve it.
 */
import type http from "node:http";
import { json, readJson } from "../http-util.js";
import { runOf, type SessionState } from "../session/projection.js";
import type { EventBody } from "../types.js";
import type { WorkspaceInfo } from "../workspace-model.js";

export interface WorkspaceRouteDeps {
  memberOnly: (req: http.IncomingMessage, res: http.ServerResponse, sid: string) => Promise<{ id: string; name: string } | null>;
  state: (sid: string) => Promise<SessionState>;
  append: (sid: string, body: EventBody, lane: string) => Promise<unknown>;
  /** The other computer a lane runs on (its id), or "" for this one. */
  laneComputer: (sid: string, lane: string) => Promise<string>;
  /** That computer's name, for the record and the line. */
  computerName: (id: string) => string;
  /** A runner call on another of your computers. */
  callOn: <T>(id: string, method: string, params: Record<string, unknown>, ms: number) => Promise<T>;
  /** A runner call on this computer, as the session's owner. */
  callHere: <T>(method: string, params: Record<string, unknown>, owner: { id: string; name: string }) => Promise<T>;
  /** This computer's folder the lane was sent from (the pool's record), when it was. */
  sentFrom: (sid: string, lane: string) => Promise<string | null>;
}

interface Packed {
  bundle: string;
  ref: string;
  head: string;
  snapshot: string;
  changed: number;
}

/** In flight, by "sid|lane": a second press while the first brings it back waits for that one. */
const bringing = new Map<string, Promise<{ ok: boolean; error?: string; back?: WorkspaceInfo["back"] }>>();

export function workspaceRoute(d: WorkspaceRouteDeps) {
  const bring = (sid: string, lane: string): Promise<{ ok: boolean; error?: string; back?: WorkspaceInfo["back"] }> => {
    const key = `${sid}|${lane}`;
    const going = bringing.get(key);
    if (going) return going;
    const p = (async () => {
      const st = await d.state(sid);
      const e = st.engines[lane];
      const ws = e?.workspace;
      if (!e || !ws) return { ok: false, error: "This thread has no workspace to bring back." };
      const on = await d.laneComputer(sid, lane);
      if (!on) return { ok: false, error: "It runs on this computer already." };
      const here = (await d.sentFrom(sid, lane)) ?? "";
      if (!here) return { ok: false, error: "Friday doesn't know which folder here it came from." };
      const packed = await d.callOn<Packed>(on, "move.pack", { cwd: e.cwd }, 120_000);
      const owner = { id: st.ownerId, name: st.members[st.ownerId]?.name ?? "" };
      const got = await d.callHere<{ branch: string; path: string; commits: number }>("workspace.receive", { cwd: here, packed, branch: ws.branch, from: d.computerName(on) }, owner);
      const back = { branch: got.branch, path: got.path, at: Date.now(), commits: got.commits, changed: packed.changed };
      await d.append(sid, { type: "workspace.state", workspace: { ...ws, back } }, lane);
      return { ok: true, back };
    })()
      .catch((e: Error) => ({ ok: false, error: e.message }))
      .finally(() => bringing.delete(key));
    bringing.set(key, p);
    return p;
  };

  /**
   * Remove workspace, from its sheet (spec 32 section 8): its agent stopped, then the folder goes; uncommitted work to Friday's trash for
   * 7 days, its branch kept. The thread stays, and says its worktree is gone.
   */
  const remove = async (sid: string, lane: string, me: { id: string; name: string }): Promise<{ ok: boolean; how?: string; error?: string }> => {
    const st = await d.state(sid);
    const ws = st.engines[lane]?.workspace;
    if (!ws) return { ok: false, error: "This thread has no workspace to remove." };
    if (await d.laneComputer(sid, lane)) return { ok: false, error: `It's on ${ws.machine ?? "another computer"}: its own Friday tidies it there.` };
    await d.callHere("stop", { sid, lane }, me).catch(() => null);
    // By the folder as its runner named it and as git did (a Mac's /var is /private/var): the tidy matches the worktrees folder's spelling.
    const paths = [...new Set([st.engines[lane]?.cwd, ws.path].filter((p): p is string => !!p))];
    let how: string | undefined;
    for (let i = 0; i < 4 && (!how || how === "kept"); i++) {
      if (i) await new Promise((r) => setTimeout(r, 500));
      const r = await d.callHere<{ copies?: Record<string, string> }>("storage.retire", { paths }, me).catch(() => ({}) as { copies?: Record<string, string> });
      how = Object.values(r.copies ?? {}).find((x) => x !== "kept") ?? Object.values(r.copies ?? {})[0];
    }
    if (!how || how === "kept") return { ok: false, error: "It couldn't be removed: something still has it open." };
    await d.append(sid, { type: "workspace.state", workspace: { ...ws, state: "gone" } }, lane);
    return { ok: true, how };
  };

  return {
    bring,
    /**
     * A run ended: a linked thread on another computer that finished brings its work back by itself, so Bring together and the ready
     * card find it here. Once per run end; a thread with nothing new since the last time brings nothing.
     */
    async ended(sid: string, lane: string): Promise<void> {
      const st = await d.state(sid).catch(() => null);
      const e = st?.engines[lane];
      if (!st?.options.parent || e?.workspace?.kind !== "machine" || runOf(st, lane).status === "running") return;
      if (!(await d.laneComputer(sid, lane))) return;
      await bring(sid, lane);
    },
    async handle(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
      const m = url.pathname.match(/^\/api\/sessions\/([\w-]+)\/workspace$/);
      if (!m || req.method !== "POST") return false;
      const sid = m[1]!;
      const me = await d.memberOnly(req, res, sid);
      if (!me) return true;
      const body = (await readJson(req).catch(() => ({}))) as { action?: unknown; lane?: unknown };
      if (body.action !== "bring" && body.action !== "remove") return void json(res, 400, { error: "Unknown workspace action." }), true;
      const st = await d.state(sid);
      if (st.ownerId !== me.id) return void json(res, 403, { error: "Only the thread's owner changes its workspace." }), true;
      const lane = typeof body.lane === "string" && body.lane ? body.lane.slice(0, 40) : (st.driverLane ?? "main");
      if (body.action === "remove") return void json(res, 200, await remove(sid, lane, me)), true;
      const r = await bring(sid, lane);
      return void json(res, r.ok ? 200 : 400, r), true;
    },
  };
}
