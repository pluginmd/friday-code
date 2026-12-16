import assert from "node:assert/strict";
import test from "node:test";
import type { Redis } from "ioredis";
import { BrainRegistry, briefText, parseLessons, pickBrief, repoKeyOf, type BrainEntry } from "../src/brain.js";

/** The hash and string commands the brain uses. */
const fakeRedis = () => {
  const hashes = new Map<string, Map<string, string>>();
  const strings = new Map<string, string>();
  const h = (k: string) => hashes.get(k) ?? hashes.set(k, new Map()).get(k)!;
  return {
    hget: async (k: string, f: string) => h(k).get(f) ?? null,
    hset: async (k: string, f: string, v: string) => void h(k).set(f, v),
    hdel: async (k: string, ...fs: string[]) => void fs.forEach((f) => h(k).delete(f)),
    hgetall: async (k: string) => Object.fromEntries(h(k)),
    hlen: async (k: string) => h(k).size,
    get: async (k: string) => strings.get(k) ?? null,
    set: async (k: string, v: string) => void strings.set(k, v),
    del: async (k: string) => void strings.delete(k),
  } as unknown as Redis;
};

test("the project brain: one key per repo, from its GitHub name, its remote, or its folder", () => {
  assert.deepEqual(repoKeyOf({ github: "Acme/Shop" }), { key: "github.com/acme/shop", name: "Acme/Shop" });
  assert.deepEqual(repoKeyOf({ url: "git@gitlab.com:team/api.git" }), { key: "gitlab.com/team/api", name: "team/api" });
  assert.deepEqual(repoKeyOf({ url: "https://user@bitbucket.org/team/web.git" }), { key: "bitbucket.org/team/web", name: "team/web" });
  assert.deepEqual(repoKeyOf(null, "C:\\Users\\a\\code\\shop-3f2a9c1d"), { key: "folder:shop", name: "shop" }, "a separate copy is the same project");
  assert.equal(repoKeyOf(null, ""), null);
});

test("the project brain: a briefing puts pinned first, then what the task's words touch, as far as the budget goes", () => {
  const e = (id: string, text: string, over: Partial<BrainEntry> = {}): BrainEntry => ({ id, key: id, text, kind: "fact", from: { tool: "claude", name: "Ann's Claude Code" }, at: Date.now() - 30 * 86_400_000, uses: 0, ...over });
  const all = [
    e("a", "The billing webhook retries three times before giving up."),
    e("b", "Run tests with npm run test:unit; the full suite needs Redis.", { kind: "convention" }),
    e("c", "Rate limiting in the API gateway was tried with a token bucket and dropped: it double-counted retries.", { kind: "pitfall" }),
    e("d", "Deploys go out from the deploy branch, never main.", { pinned: true }),
  ];
  const chosen = pickBrief(all, "add rate limiting to the gateway");
  assert.equal(chosen.length, 4);
  assert.deepEqual(chosen.map((x) => x.kind), ["pitfall", "convention", "fact", "fact"], "grouped by kind, so it reads as a briefing");
  const tight = pickBrief(all, "add rate limiting to the gateway", 160);
  assert.deepEqual(tight.map((x) => x.id).sort(), ["c", "d"], "pinned, then what the task is about");
  const text = briefText("acme/shop", chosen, 7);
  assert.match(text, /learned working on acme\/shop, from 7 earlier sessions/);
  assert.match(text, /Tried before, and why it didn't work:\n- Rate limiting/);
  assert.match(text, /the code is right/, "background, never above the code");
  assert.equal(briefText("x", [], 3), "");
});

test("the project brain: a later turn hears only lessons on its own task, a few at most, however often the rest were used", () => {
  const e = (id: string, text: string, over: Partial<BrainEntry> = {}): BrainEntry => ({ id, key: id, text, kind: "fact", from: { tool: "claude", name: "Ann's Claude Code" }, at: Date.now(), uses: 20, ...over });
  // The lessons that rode along on a research question (Arun, 2026-12-15): used often, recent, and about something else.
  const all = [
    e("load", "Concurrent full npm test and e2e runs across threads push load average to 60-114, so runner tests time out on load alone.", { kind: "pitfall" }),
    e("pkill", "Runner tests that spawn sleep must not clean up with pkill -f; record a pid file and kill that pid.", { kind: "correction", seen: 3 }),
    e("stale", "In the walk-e2e run, most failures were old specs that no longer match the product, so check whether a spec is stale first."),
    e("nudge", "Friday's nudge labels live in nudge-label.ts; each new nudge text needs its own label there.", { uses: 0 }),
    e("brief", "Later-turn briefings come from the brain and are added to the person's message by the hub.", { uses: 0 }),
    e("pin", "Deploys go out from the deploy branch, never main.", { pinned: true, uses: 0 }),
  ];
  const research = pickBrief(all, "see if orca or paradev have nudges in their coding sessions, and how they manage the agents compared to friday", 2400, { onTopic: true });
  assert.deepEqual(research.map((x) => x.id).sort(), ["nudge", "pin"], "the one about nudges (with a file's name), and the pinned one; not the often-used test lessons");
  const tests = pickBrief(all, "the runner tests time out: is it load from other threads' e2e runs?", 2400, { onTopic: true });
  assert.ok(tests.some((x) => x.id === "load"), "a task on the same thing still hears it");
  assert.ok(!tests.some((x) => x.id === "brief"), "one shared common word isn't a topic");
  assert.ok(pickBrief(all, "anything at all", 2400, { onTopic: true }).every((x) => x.id === "pin"), "nothing on topic: only what a person pinned");
  const many = Array.from({ length: 8 }, (_, i) => e(`w${i}`, `The webhook retry queue drops jobs past ${i + 3} attempts.`));
  assert.equal(pickBrief(many, "fix the webhook retry queue", 2400, { onTopic: true }).length, 3, "a few at most");
  assert.equal(pickBrief(all, "anything at all").length, all.length, "a first turn is briefed as before, to the budget");
});

test("the project brain: a run's answer becomes lessons, and only in the shape asked for", () => {
  const got = parseLessons('Here you go: [{"key":"Retry Bug","kind":"pitfall","text":"Retrying inside the transaction deadlocked under load."},{"kind":"weird","text":"Config lives in config/app.toml, not .env."},{"text":"short"}]');
  assert.deepEqual(got, [
    { key: "retry-bug", kind: "pitfall", text: "Retrying inside the transaction deadlocked under load." },
    { key: "config-lives-in-config-app-toml-not-env", kind: "decision", text: "Config lives in config/app.toml, not .env." },
  ]);
  assert.deepEqual(parseLessons("nothing worth keeping"), []);
  assert.deepEqual(parseLessons("[]"), []);
});

test("the project brain: learned twice is one entry kept current, briefings count their uses, and people can tend it", async () => {
  const b = new BrainRegistry(fakeRedis(), "t:");
  const from = { tool: "codex", name: "Bo's Codex", sid: "s1", title: "Fix checkout" };
  await b.learn("github.com/acme/shop", "acme/shop", [{ key: "deploy-branch", kind: "convention", text: "Deploys go out from the deploy branch." }], from);
  await b.learn("github.com/acme/shop", "acme/shop", [{ key: "deploy-branch", kind: "convention", text: "Deploys go out from the deploy branch, never main." }], { ...from, sid: "s2" });
  const list = await b.list("github.com/acme/shop");
  assert.equal(list.length, 1, "the same key is the same lesson");
  assert.equal(list[0]!.text, "Deploys go out from the deploy branch, never main.");
  const repos = await b.repos();
  assert.deepEqual(repos.map((r) => [r.name, r.count, r.sessions]), [["acme/shop", 1, 2]]);

  const brief = await b.brief("github.com/acme/shop", "ship the fix");
  assert.ok(brief && brief.count === 1 && brief.tools.includes("codex"));
  assert.equal((await b.list("github.com/acme/shop"))[0]!.uses, 1, "a briefing counts as a use");

  const mine = await b.add("github.com/acme/shop", "acme/shop", { text: "Never edit generated/ by hand.", kind: "convention" }, { id: "u1", name: "Ann" });
  assert.equal(mine.from.tool, "person");
  await b.update("github.com/acme/shop", mine.id, { pinned: true });
  assert.equal((await b.list("github.com/acme/shop"))[0]!.id, mine.id, "pinned first");
  await b.remove("github.com/acme/shop", mine.id);
  assert.equal((await b.list("github.com/acme/shop")).length, 1);

  assert.equal(await b.enabled(), true);
  await b.setEnabled(false);
  assert.equal(await b.enabled(), false);
  assert.equal(await new BrainRegistry(fakeRedis(), "t:").brief("github.com/none/here", "x"), null, "nothing learned, nothing to say");
});

test("the project brain never keeps a key or password: a run's lesson holding one is dropped, and a person's is refused", async () => {
  const b = new BrainRegistry(fakeRedis(), "t:");
  const key = "sk-ant-" + "api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"; // in two pieces so no secret scanner flags a made-up key
  const kept = await b.learn("github.com/acme/api", "api", [{ key: "sandbox", kind: "fact", text: `The sandbox key is ${key}` }, { key: "cents", kind: "decision", text: "Money is integer cents." }], { tool: "claude", name: "Maya's Claude Code" });
  assert.deepEqual(kept.map((e) => e.key), ["cents"]);
  await assert.rejects(b.add("github.com/acme/api", "api", { text: `Use ${key} for tests` }, { id: "u", name: "Maya" }), /never keeps secrets/);
  await assert.rejects(b.update("github.com/acme/api", kept[0]!.id, { text: `Money is cents; key ${key}` }), /never keeps secrets/);
  assert.equal((await b.list("github.com/acme/api"))[0]!.text, "Money is integer cents.");
});

test("a retired lesson taught again is current again, in the list and the briefings", async () => {
  const b = new BrainRegistry(fakeRedis(), "t:");
  const repo = "github.com/acme/shop";
  const from = { tool: "claude", name: "Bo's Claude Code", sid: "s1" };
  const lesson = { key: "port", kind: "convention" as const, text: "The API listens on port 4000." };
  await b.learn(repo, "acme/shop", [lesson], from);
  await b.retire(repo, [{ key: "port", why: "moved" }]);
  assert.ok((await b.list(repo))[0]!.retired, "retired first");
  await b.learn(repo, "acme/shop", [lesson], { ...from, sid: "s2" });
  const [again] = await b.list(repo);
  assert.equal(again!.retired, undefined, "taught again, no longer retired");
  assert.ok(await b.brief(repo, "start the api"), "and in the briefings");
});
