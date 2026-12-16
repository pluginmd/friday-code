/**
 * Repo memory (/api/brain): what Friday has learned about a repo, its entries, brief and rules.
 * Moved out of app.ts whole (audit 2026-12-13, P2-1): what they use of the app comes in BrainDeps.
 */
import { BRIEF_BUDGET, type BrainKind, pickBrief, repoNameOf } from "../brain.js";
import { MAIN_LANE } from "../types.js";
import { globsOf } from "../rules.js";
import type http from "node:http";
import type { Account } from "../identity-types.js";
import type { AppOptions } from "../app.js";
import type { BrainEntry } from "../brain.js";
import type { BrainRegistry } from "../brain.js";
import type { SessionStore } from "../session/store.js";
import type { Workspace } from "../workspace-types.js";
import { json, readJson, str } from "../http-util.js";

export interface BrainDeps {
  o: Pick<AppOptions, "local">;
  answerCheck: (wid: string, me: { id: string; name: string }, repo: string, id: string, take: boolean) => Promise<BrainEntry>;
  brainAdmin: { mayToggle(wid: string, me: string): Promise<boolean>; changed(wid: string, by: { id: string; name: string }, before: boolean, after: boolean, req: http.IncomingMessage): Promise<void> };
  context: (req: http.IncomingMessage) => Promise<{ me: Account; workspace: Workspace; t: { brain: BrainRegistry } } | null>;
  store: SessionStore;
}

/** Answers one of these routes; false when the request isn't one of them. */
export async function brainRoutes(d: BrainDeps, req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  const { o, answerCheck, brainAdmin, context, store } = d;
  const run = async (): Promise<unknown> => {
    if (url.pathname === "/api/brain" || url.pathname.startsWith("/api/brain/")) {
      const ctx = await context(req);
      if (!ctx) return json(res, 401, { error: "Sign in first." });
      const brain = ctx.t.brain;
      const repo = str(url.searchParams.get("repo"), 300);
      const kind = (v: unknown) => (["correction", "decision", "pitfall", "convention", "fact"].includes(String(v)) ? (String(v) as BrainKind) : undefined);
      try {
        const mayToggle = await brainAdmin.mayToggle(ctx.workspace.id, ctx.me.id);
        if (req.method === "GET" && url.pathname === "/api/brain") return json(res, 200, { enabled: await brain.enabled(), repos: await brain.repos(), ...(o.local ? {} : { mayToggle }) });
        if (req.method === "POST" && url.pathname === "/api/brain/settings") {
          if (!mayToggle) return json(res, 403, { error: "Only the workspace's admins and owners turn learning off or on." });
          const b = await readJson(req);
          const was = await brain.enabled();
          if (was !== (b.enabled !== false)) await brainAdmin.changed(ctx.workspace.id, ctx.me, was, b.enabled !== false, req);
          await brain.setEnabled(b.enabled !== false);
          return json(res, 200, { enabled: b.enabled !== false });
        }
        if (!repo) return json(res, 400, { error: "Which repo?" });
        if (req.method === "GET" && url.pathname === "/api/brain/entries") return json(res, 200, { entries: await brain.list(repo) });
        // What an agent starting here on `task` would be told, for the page to show; looking doesn't count as a briefing.
        if (req.method === "GET" && url.pathname === "/api/brain/brief") {
          const chosen = pickBrief(await brain.list(repo), str(url.searchParams.get("task"), 500));
          return json(res, 200, { ids: chosen.map((e) => e.id), used: chosen.reduce((s, e) => s + e.text.length + 4, 0), budget: BRIEF_BUDGET });
        }
        if (req.method === "POST" && url.pathname === "/api/brain/entries") {
          const b = await readJson(req);
          const name = (await brain.repos()).find((r) => r.key === repo)?.name ?? repoNameOf(repo);
          return json(res, 201, { entry: await brain.add(repo, name, { text: String(b.text ?? ""), ...(kind(b.kind) ? { kind: kind(b.kind)! } : {}) }, ctx.me) });
        }
        const id = str(url.searchParams.get("id"), 20);
        if (url.pathname === "/api/brain/entry" && id && req.method === "PATCH") {
          const b = await readJson(req);
          return json(res, 200, { entry: await brain.update(repo, id, { ...(typeof b.text === "string" ? { text: b.text } : {}), ...(kind(b.kind) ? { kind: kind(b.kind)! } : {}), ...(typeof b.pinned === "boolean" ? { pinned: b.pinned } : {}), ...(b.restore === true ? { restore: true } : {}) }) });
        }
        // An offered check: added (Friday runs it after agents change files here) or not; and an added one taken off.
        if (url.pathname === "/api/brain/check" && id && req.method === "POST") {
          const b = await readJson(req);
          return json(res, 200, { entry: await answerCheck(ctx.workspace.id, ctx.me, repo, id, b.take === true) });
        }
        // A rule written or changed by a person (rules.ts): kept at once; one offered in a session is answered there too.
        if (url.pathname === "/api/brain/rule" && req.method === "POST") {
          const b = await readJson(req);
          const how = b.how === "lines" || b.how === "runs" || b.how === "paths" ? b.how : null;
          if (!how) return json(res, 400, { error: "How should it be checked?" });
          const list = (v: unknown) => (typeof v === "string" ? globsOf(v) : Array.isArray(v) ? v.filter((g): g is string => typeof g === "string").map((g) => g.trim()).filter(Boolean).slice(0, 20) : []);
          const name = (await brain.repos()).find((r) => r.key === repo)?.name ?? repoNameOf(repo);
          const entry = await brain.putRule(repo, name, { ...(id ? { id } : {}), text: String(b.text ?? ""), check: { how, pattern: str(b.pattern, 300), only: list(b.only), except: list(b.except) } }, ctx.me);
          const at = entry.check?.sid;
          if (id && at && (await store.exists(at))) {
            const events = await store.events(at);
            const offer = events.findLast((e) => e.body.type === "brain.check.proposed" && e.body.entry === id);
            if (offer && !events.some((e) => e.seq > offer.seq && e.body.type === "brain.check.answered" && e.body.entry === id)) await store.append(at, { id: ctx.me.id, name: ctx.me.name, kind: "human" }, { type: "brain.check.answered", entry: id, take: true }, { lane: offer.lane ?? MAIN_LANE });
          }
          return json(res, 200, { entry });
        }
        if (url.pathname === "/api/brain/entry" && id && req.method === "DELETE") {
          await brain.remove(repo, id);
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: "Not found" });
      } catch (err) {
        return json(res, 400, { error: (err as Error).message });
      }
    }
    return false;
  };
  return (await run()) !== false;
}
