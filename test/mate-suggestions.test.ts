// A crew mate's suggestions (spec 28, behaviour 2): one card for a routine, a wake, a fact, a lesson, a rule or a change; "Not now"
// is remembered for 14 days; a fact about a person, money, access or a deadline asks before it is saved, under the mate's setting.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { rulesOf } from "../src/mate-rules.js";
import { createApp } from "../src/app.js";
import { localKV } from "../src/local/kv.js";
import { NO_MODELS } from "../src/local/no-models.js";
import {
  acceptRuleSuggestion, addMemoryLine, addSuggestion, bindRuleAcceptor, COOLDOWN_MS, EXPIRE_MS, expireOld, factNeedsAsk, factRisk, factSection, forgetMemoryLine, listMemory, SUGGESTION_CAP, suggestionKey, whyNot, type Suggestion,
} from "../src/mate-suggestions.js";
import type { Teammate, TeammateView } from "../src/teammates.js";

process.env.FRIDAY_MINE = "1";
process.env.FRIDAY_TEAMMATES_DRY = "1";

const sug = (over: Partial<Suggestion> = {}): Suggestion => ({ id: "g1", kind: "routine", title: "Suggested routine", line: "x", payload: {}, state: "open", key: "routine:a", at: 1_000, ...over });

test("which facts are asked about: people, money, access and deadlines; a small preference is not", () => {
  assert.equal(factRisk("Prefers short emails with no greeting"), "low");
  assert.equal(factRisk("The deploy needs the staging flag"), "low");
  assert.equal(factRisk("Dana approves anything over $1,000"), "money");
  assert.equal(factRisk("Northwind pays on net 45"), "money");
  assert.equal(factRisk("The admin password is in 1Password"), "access");
  assert.equal(factRisk("The renewal is due on March 3"), "deadline");
  assert.equal(factRisk("Mum's birthday is in June"), "people");
  assert.equal(factRisk("Priya manages the support queue"), "people");
  // Under each setting.
  for (const risk of ["low", "people", "money", "access", "deadline"] as const) {
    assert.equal(factNeedsAsk("never", risk), false);
    assert.equal(factNeedsAsk("always", risk), true);
    assert.equal(factNeedsAsk("people", risk), risk !== "low");
  }
  assert.equal(factSection("Prefers short emails", "low"), "About you");
  assert.equal(factSection("Priya manages support", "people"), "People");
  assert.equal(factSection("The site is on Vercel", "low"), "Facts");
});

test("Not now is remembered for 14 days; one waiting, one added, and one gone stale are told apart", () => {
  const t0 = 10 * 86_400_000;
  const key = suggestionKey("routine", "Invoices", "Check the invoices inbox");
  assert.equal(key, suggestionKey("routine", "invoices", "Check the invoices inbox!"), "the same words are the same suggestion");
  assert.equal(whyNot([], key, t0), null);
  assert.equal(whyNot([sug({ key, at: t0 })], key, t0 + 1000), "open");
  assert.equal(whyNot([sug({ key, at: t0, state: "added" })], key, t0 + 99 * 86_400_000), "added");
  const no = sug({ key, at: t0, state: "dismissed", answered: t0 + 1000 });
  assert.equal(whyNot([no], key, t0 + COOLDOWN_MS - 5000), "cooling");
  assert.equal(whyNot([no], key, t0 + 1000 + COOLDOWN_MS + 1), null, "after 14 days it may come back");
  assert.equal(whyNot([no], suggestionKey("routine", "something else"), t0 + 5000), null, "another suggestion is its own");
  // Nobody answered for a week: Expired, and it may be offered again.
  assert.equal(expireOld([sug({ at: t0 })], t0 + EXPIRE_MS + 1)[0]!.state, "expired");
  assert.equal(whyNot([sug({ key, at: t0 })], key, t0 + EXPIRE_MS + 1), null);
});

test("the list keeps the last 50, answered ones going first", () => {
  let list: Suggestion[] = [];
  for (let i = 0; i < SUGGESTION_CAP; i++) list = addSuggestion(list, sug({ id: `s${i}`, key: `k${i}`, at: i, state: i === 3 ? "dismissed" : "open" }));
  assert.equal(list.length, SUGGESTION_CAP);
  list = addSuggestion(list, sug({ id: "new", key: "new", at: 99 }));
  assert.equal(list.length, SUGGESTION_CAP);
  assert.ok(!list.some((s) => s.id === "s3"), "the answered one went");
  assert.ok(list.some((s) => s.id === "s0") && list.some((s) => s.id === "new"));
  list = addSuggestion(list, sug({ id: "newer", key: "newer", at: 100 }));
  assert.ok(!list.some((s) => s.id === "s0"), "then the oldest");
});

test("memory lines: added under their heading, listed, forgotten one at a time", () => {
  let md = "## About you\n- Likes short emails\n\n## Facts\n- Deploys go through Render\n";
  md = addMemoryLine(md, "People", "Priya manages support");
  assert.match(md, /## People\n- Priya manages support\n$/);
  md = addMemoryLine(md, "Facts", "Staging needs the flag");
  assert.match(md, /## Facts\n- Deploys go through Render\n- Staging needs the flag\n\n## People/);
  assert.equal(addMemoryLine("", "Facts", "First"), "## Facts\n- First\n");
  assert.match(listMemory(md), /About you:\n- Likes short emails\n\nPeople:\n- Priya manages support\n\nFacts:/);
  assert.equal(listMemory(""), "Your memory is empty.");
  const gone = forgetMemoryLine(md, "priya");
  assert.ok(gone && "text" in gone && !gone.text.includes("Priya") && gone.removed === "Priya manages support");
  const many = forgetMemoryLine(addMemoryLine(md, "Facts", "Render is slow"), "render");
  assert.ok(many && "many" in many && many.many.length === 2);
  assert.equal(forgetMemoryLine(md, "nothing like this"), null);
});

test("the rule seam: the rules store when it is bound, the mate's trust for an unscoped allow until then", async () => {
  const mate = { id: "t1", name: "Ivy" } as Teammate;
  const trustCalls: string[] = [];
  const trust = async (_id: string, fn: (t: Teammate) => Teammate | null) => {
    const next = fn(mate);
    if (next) trustCalls.push(...(next.trust ?? []));
    return next ?? mate;
  };
  assert.deepEqual(await acceptRuleSuggestion(mate, { what: "outside", answer: "allow", words: "Ivy may send outside" }, trust), { ok: true });
  assert.deepEqual(trustCalls, ["outside"]);
  assert.equal((await acceptRuleSuggestion(mate, { what: "outside", where: "#launch", answer: "allow", words: "x" }, trust)).ok, false, "a scoped rule needs the rules store");
  assert.equal((await acceptRuleSuggestion(mate, { what: "money", answer: "allow", words: "x" }, trust)).ok, false, "money is never a standing rule");
  const seen: unknown[] = [];
  bindRuleAcceptor(async (m, r) => (seen.push([m.id, r.where]), { ok: true }));
  assert.deepEqual(await acceptRuleSuggestion(mate, { what: "outside", where: "#launch", answer: "allow", words: "Ivy may post in #launch" }, trust), { ok: true });
  assert.deepEqual(seen, [["t1", "#launch"]]);
  bindRuleAcceptor(null);
});

test("a mate's suggestions end to end: cards, Add, Not now held 14 days, facts asked about by the setting, remembered and forgotten", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-suggest-"));
  const kv = await localKV(home);
  const app = await createApp({ port: 0, redisUrl: "", prefix: "friday:", secret: "s", driverGraceMs: 15_000, llm: NO_MODELS, dataDir: path.join(home, "uploads"), local: { redis: kv.redis, sub: kv.sub, user: { id: "local", name: "Me" } }, teammatesHome: home });
  t.after(async () => (await app.close(), await kv.close(), await rm(home, { recursive: true, force: true })));
  const local = { "Content-Type": "application/json", "x-friday-local": "1" };
  const post = async <T>(url: string, body: unknown): Promise<{ status: number; json: T }> => {
    const r = await fetch(`${app.url}${url}`, { method: "POST", headers: local, body: JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as T };
  };
  const folder = path.join(home, "Ivy");
  const team = (await post<{ sid: string; teammates: TeammateView[] }>("/api/teammates", { name: "Ivy", tool: "claude", folder })).json;
  const ivy = team.teammates[0]!;
  const mate = async () => (await fetch(`${app.url}/api/teammates`, { headers: local }).then((r) => r.json() as Promise<{ teammates: TeammateView[] }>)).teammates.find((x) => x.id === ivy.id)!;
  const tool = (name: string, args: Record<string, unknown>) => app.mesh.call(team.sid, ivy.lane, name, args);
  const events = async () => (await app.store.events(team.sid)).filter((e) => (e.lane ?? "") === ivy.lane);
  const cards = async () => (await events()).filter((e) => e.body.type === "mate.suggestion");
  const memory = () => readFile(path.join(folder, "MEMORY.md"), "utf8").catch(() => "");
  const tools = (await app.mesh.listingFor(team.sid, false)).tools.map((x) => x.name);
  for (const n of ["propose_routine", "propose_memory", "propose_rule", "list_memory", "forget"]) assert.ok(tools.includes(n), n);

  // A routine of its own idea: a card, nothing on its page until Add.
  const idea = { name: "Invoices inbox", does: "Check the invoices inbox and flag what is due", every: "weekdays", at: "08:00" };
  const r1 = await tool("propose_routine", idea);
  assert.ok(!r1.isError, r1.output);
  assert.match(r1.output, /Put to the person as a card/);
  assert.equal((await mate()).checkins?.length ?? 0, 0, "nothing on its page until Add");
  const first = (await cards())[0]!;
  assert.equal(first.body.type === "mate.suggestion" && first.body.kind, "routine");
  const sid1 = first.body.type === "mate.suggestion" ? first.body.id : "";
  assert.match((await tool("propose_routine", idea)).output, /already waiting on the person/);
  const added = await post<{ state: string }>(`/api/teammates/${ivy.id}/suggestions/${sid1}/add`, { sid: team.sid, lane: ivy.lane });
  assert.equal(added.status, 200, JSON.stringify(added.json));
  assert.equal((await mate()).checkins?.[0]?.name, "Invoices inbox");
  assert.ok((await events()).some((e) => e.body.type === "mate.suggestion.answered" && e.body.id === sid1 && e.body.state === "added"));
  assert.match((await tool("propose_routine", idea)).output, /already said yes/);
  assert.equal((await post(`/api/teammates/${ivy.id}/suggestions/${sid1}/add`, { sid: team.sid, lane: ivy.lane })).status, 400, "answered once");

  // Not now: held, and the same one is not offered again.
  const idea2 = { name: "Weekly digest", does: "Write the weekly digest", every: "weekly", days: ["fri"], at: "16:00" };
  await tool("propose_routine", idea2);
  const sid2 = (await cards()).map((e) => (e.body.type === "mate.suggestion" ? e.body.id : "")).at(-1)!;
  assert.equal((await post(`/api/teammates/${ivy.id}/suggestions/${sid2}/dismiss`, { sid: team.sid, lane: ivy.lane })).status, 200);
  assert.equal((await mate()).checkins?.length, 1, "Not now adds nothing");
  assert.match((await tool("propose_routine", idea2)).output, /not now to that within the last 14 days/);
  assert.equal((await cards()).length, 2);

  // manage_routine: its own idea is a card, what the person asked for is a routine, Full access makes its own.
  const m1 = await tool("manage_routine", { action: "create", name: "Standup notes", does: "Write notes", every: "daily" });
  assert.match(m1.output, /Put to the person as a card/);
  assert.equal((await mate()).checkins?.length, 1);
  assert.match((await tool("manage_routine", { action: "create", asked: true, name: "Standup notes", does: "Write notes" })).output, /Made Ivy's routine/);

  // Facts: a small preference is saved at once (and said, with Undo); people, money, access and deadlines ask first.
  const low = await tool("propose_memory", { text: "Prefers short emails with no greeting" });
  assert.match(low.output, /Saved to your memory under About you/);
  assert.match(await memory(), /## About you\n- Prefers short emails with no greeting/);
  assert.ok((await events()).some((e) => e.body.type === "mate.learned" && e.body.lines.includes("Prefers short emails with no greeting")), "the Saved to memory line");
  const money = await tool("propose_memory", { text: "Dana approves anything over $1,000" });
  assert.match(money.output, /Put to the person as a card/);
  assert.doesNotMatch(await memory(), /Dana/);
  const fact = (await cards()).at(-1)!;
  const factId = fact.body.type === "mate.suggestion" ? fact.body.id : "";
  assert.equal(fact.body.type === "mate.suggestion" && fact.body.kind, "fact");
  assert.equal((await post(`/api/teammates/${ivy.id}/suggestions/${factId}/add`, { sid: team.sid, lane: ivy.lane })).status, 200);
  assert.match(await memory(), /Dana approves anything over \$1,000/);
  // A lesson always asks.
  assert.match((await tool("propose_memory", { text: "Ask before sending anything to Northwind finance", kind: "lesson" })).output, /card/);
  assert.equal(((await cards()).at(-1)!.body as { kind?: string }).kind, "lesson");

  // The setting: never asks nothing, always asks about everything.
  assert.equal((await post(`/api/teammates/${ivy.id}/facts-ask`, { mode: "never" })).status, 200);
  assert.match((await tool("propose_memory", { text: "Priya manages the support queue" })).output, /Saved to your memory under People/);
  assert.equal((await post(`/api/teammates/${ivy.id}/facts-ask`, { mode: "always" })).status, 200);
  assert.equal((await mate()).factsAsk, "always");
  assert.match((await tool("propose_memory", { text: "Likes the blue theme" })).output, /card/);
  assert.equal((await post(`/api/teammates/${ivy.id}/facts-ask`, { mode: "sometimes" })).status, 400);
  assert.equal((await post(`/api/teammates/${ivy.id}/facts-ask`, { mode: "people" })).status, 200);
  assert.equal((await mate()).factsAsk, undefined, "the default is not stored");
  assert.match((await tool("propose_memory", { text: "token is sk-abcdefghijklmnopqrstuvwx" })).output, /never keep one/);

  // What it remembers, and forgetting one line.
  const listed = (await tool("list_memory", {})).output;
  assert.match(listed, /People:\n- Priya manages the support queue/);
  assert.match((await tool("forget", { what: "priya" })).output, /Forgot: "Priya manages the support queue"/);
  assert.doesNotMatch(await memory(), /Priya/);
  assert.match((await tool("forget", { what: "priya" })).output, /Nothing in your memory/);

  // A rule: Add saves it into the mate's rules (a place becomes a scope); one for a kind that is never a standing rule is refused.
  // An always-allow with no place is refused (spec 28 audit N-004): "outside" and nowhere in particular is never saved from a suggestion.
  const unscoped = await tool("propose_rule", { what: "outside", answer: "allow" });
  assert.equal(unscoped.isError, true);
  assert.match(unscoped.output, /names the one place/);
  await tool("propose_rule", { what: "outside", where: "dana@northwind.co", answer: "allow", words: "Ivy may email dana@northwind.co" });
  const ruleId = ((await cards()).at(-1)!.body as { id: string }).id;
  assert.equal((await post(`/api/teammates/${ivy.id}/suggestions/${ruleId}/add`, { sid: team.sid, lane: ivy.lane })).status, 200);
  assert.ok(rulesOf(await mate()).some((r) => r.what === "outside" && r.answer === "allow" && r.where?.kind === "person" && r.where.value === "dana@northwind.co"), "one email stays one person");
  assert.match((await tool("propose_rule", { what: "money", answer: "allow" })).output, /decision each time/);
  await tool("propose_rule", { what: "outside", where: "#launch", answer: "ask", words: "Ivy asks before posting in #launch" });
  const scoped = ((await cards()).at(-1)!.body as { id: string }).id;
  assert.equal((await post(`/api/teammates/${ivy.id}/suggestions/${scoped}/add`, { sid: team.sid, lane: ivy.lane })).status, 200);
  assert.ok(rulesOf(await mate()).some((r) => r.what === "outside" && r.answer === "ask" && r.where?.kind === "channel" && r.where.value === "launch"), "a place becomes a scope");

  // Its record keeps the answers.
  const kept = (await mate()).suggestions ?? [];
  assert.equal(kept.find((s) => s.id === sid1)?.state, "added");
  assert.equal(kept.find((s) => s.id === sid2)?.state, "dismissed");
});
