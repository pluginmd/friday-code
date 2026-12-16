// A crew mate's rules (mate-rules.ts; spec 28 wave 1): ask beats allow, a rule's place, the locked kinds, the read-time migration
// from the old trust list, the expiry clock, and the words a person writes a rule in.
import assert from "node:assert/strict";
import test from "node:test";
import { accessAnswer } from "../src/crew-access.js";
import { cleanRules, doesWords, EXPIRE_MS, expiresAt, grantedInChat, grantsScope, isLocked, NOT_APPROVED_IN_TIME, sendScopes, sendVerdict, migrate, parseRule, phoneMayAlways, requesterOf, riskOf, ruleFor, rulesOf, scopeOfPlace, scopesOf, verdict, waitedWords, type Rule } from "../src/mate-rules.js";
import type { SessionEvent } from "../src/types.js";

const rule = (r: Partial<Rule> & Pick<Rule, "what" | "answer">): Rule => ({ id: `r-${Math.random().toString(36).slice(2, 6)}`, at: 1, ...r });
const reply = (repo: string) => ({ guard: "outside", items: [`gh issue comment 12 --repo ${repo} --body 'ok'`] });
const mail = (to: string) => ({ guard: "outside", items: ["mcp__gmail__send_email"], target: `mail:${to}` });

test("no rule means ask, an allow lets it go, and a scoped allow holds only in its place", () => {
  assert.equal(verdict([], reply("a/b")).answer, null);
  const any = rule({ what: "outside", answer: "allow" });
  assert.equal(verdict([any], reply("a/b")).answer, "allow");
  const scoped = rule({ what: "outside", answer: "allow", where: { kind: "repo", value: "a/b" } });
  assert.equal(verdict([scoped], reply("a/b")).answer, "allow");
  assert.equal(verdict([scoped], reply("c/d")).answer, null, "another repository isn't covered");
  assert.equal(verdict([scoped], { guard: "ship", items: ["git push origin x"] }).answer, null, "another kind isn't covered");
});

test("ask beats allow, whichever is first and however wide the allow", () => {
  const allow = rule({ what: "outside", answer: "allow" });
  const ask = rule({ what: "outside", answer: "ask", where: { kind: "domain", value: "northwind.co" } });
  assert.equal(verdict([allow, ask], mail("priya@northwind.co")).answer, "ask");
  assert.equal(verdict([ask, allow], mail("priya@northwind.co")).answer, "ask");
  assert.equal(verdict([allow, ask], mail("dana@yourteam.co")).answer, "allow", "the ask rule holds only for its domain");
});

test("a person, a domain, a channel, a site and a branch are places a rule can name", () => {
  assert.deepEqual(scopesOf("outside", "mcp__gmail__send_email", "mail:Dana@YourTeam.co"), [{ kind: "person", value: "dana@yourteam.co" }, { kind: "domain", value: "yourteam.co" }]);
  const dana = rule({ what: "outside", answer: "allow", where: { kind: "person", value: "dana@yourteam.co" } });
  const team = rule({ what: "outside", answer: "allow", where: { kind: "domain", value: "yourteam.co" } });
  assert.equal(verdict([dana], mail("dana@yourteam.co")).answer, "allow");
  assert.equal(verdict([dana], mail("kim@yourteam.co")).answer, null);
  assert.equal(verdict([team], mail("kim@yourteam.co")).answer, "allow");
  const site = rule({ what: "outside", answer: "allow", where: { kind: "site", value: "futuretools.io" } });
  assert.equal(verdict([site], { guard: "outside", items: ["Click “Submit” on submit.futuretools.io in Chrome"] }).answer, "allow", "a subdomain is the site");
  const channel = rule({ what: "outside", answer: "allow", where: { kind: "channel", value: "launch" } });
  assert.equal(verdict([channel], { guard: "outside", items: ["mcp__slack__post_message"], target: "slack:launch" }).answer, "allow");
  assert.equal(verdict([channel], { guard: "outside", items: ["mcp__slack__post_message"], target: "slack:general" }).answer, null);
  const branch = rule({ what: "ship", answer: "allow", where: { kind: "branch", value: "friday/*" } });
  assert.equal(verdict([branch], { guard: "ship", items: ["git push origin friday/fix"] }).answer, "allow");
  assert.equal(verdict([branch], { guard: "ship", items: ["git push origin feature/x"] }).answer, null);
});

test("with several commands in one go-ahead, an allow needs every one of them covered", () => {
  const a = rule({ what: "outside", answer: "allow", where: { kind: "repo", value: "a/b" } });
  assert.equal(verdict([a], { guard: "outside", items: [reply("a/b").items[0]!, reply("a/b").items[0]!] }).answer, "allow");
  assert.equal(verdict([a], { guard: "outside", items: [reply("a/b").items[0]!, reply("c/d").items[0]!] }).answer, null);
});

test("the locked kinds never allow, and a merge is locked too", () => {
  for (const what of ["money", "keys", "delete", "takeover", "rule", "safety"] as const) {
    assert.equal(isLocked({ guard: what, items: ["x"] }), true, what);
    assert.equal(verdict([rule({ what, answer: "allow" })], { guard: what, items: ["x"] }).answer, null, what);
    assert.equal(ruleFor({ guard: what, items: ["x"] }), null, `${what} offers no Always allow`);
  }
  const merge = { guard: "ship", items: ["gh pr merge 12 --squash"] };
  assert.equal(isLocked(merge), true);
  assert.equal(verdict([rule({ what: "ship", answer: "allow" })], merge).answer, null);
  assert.equal(ruleFor(merge), null);
  // An allow for a locked kind isn't kept from the page at all; an ask is.
  assert.deepEqual(cleanRules([{ what: "money", answer: "allow" }, { what: "money", answer: "ask" }, { what: "outside", answer: "allow", where: { kind: "site", value: "x.com" } }])!.map((r) => `${r.what}:${r.answer}`), ["money:ask", "outside:allow"]);
  // An ask rule for money is fine and still asks.
  assert.equal(verdict([rule({ what: "money", answer: "ask" })], { guard: "money", items: ["pay"] }).answer, "ask");
});

test("old trust reads as unscoped allow rules and nothing is rewritten", () => {
  const m = { trust: ["outside", "ship"] as const };
  assert.deepEqual(rulesOf({ trust: [...m.trust] }).map((r) => `${r.what}:${r.answer}:${r.where ? "scoped" : "any"}`), ["outside:allow:any", "ship:allow:any"]);
  assert.deepEqual(migrate(["computer"]).map((r) => r.id), ["trust-computer"]);
  // Once it has rules, those are what it has.
  assert.equal(rulesOf({ trust: ["outside"], rules: [] }).length, 0);
  // Today's answers hold for a mate that only has trust, and a rule can still say ask over it.
  assert.equal(accessAnswer({ trust: ["outside"] }, "outside", ["curl https://x.io"]), "yes");
  assert.equal(accessAnswer({ trust: ["outside"] }, "ship", ["git push origin friday/a"]), null);
  const ask = rule({ what: "outside", answer: "ask", where: { kind: "site", value: "x.io" } });
  assert.equal(accessAnswer({ trust: ["outside"], rules: [...migrate(["outside"]), ask] }, "outside", ["curl https://x.io/a"]), null, "ask beats the old trust");
  assert.equal(accessAnswer({ access: "full", rules: [ask] }, "outside", ["curl https://x.io/a"]), null, "an ask rule beats Full access too");
  assert.equal(accessAnswer({ access: "full" }, "outside", ["curl https://x.io/a"]), "yes", "Full access is as it was for what no rule covers");
  assert.equal(accessAnswer({ access: "full" }, "money", ["pay"]), "no");
  assert.equal(accessAnswer({ access: "full", unlocked: ["money"] }, "money", ["pay"]), "yes");
});

test("a card's Always allow names one place, in words, or none", () => {
  assert.deepEqual(ruleFor(mail("dana@yourteam.co")), { what: "outside", where: { kind: "person", value: "dana@yourteam.co" } });
  assert.deepEqual(ruleFor(reply("a/b")), { what: "outside", where: { kind: "repo", value: "a/b" } });
  assert.equal(ruleFor({ guard: "outside", items: ["some-tool --send"] }), null, "no place to name, no rule");
  assert.equal(doesWords({ what: "outside", where: { kind: "person", value: "dana@yourteam.co" } }), "email dana@yourteam.co");
  assert.equal(doesWords({ what: "outside", where: { kind: "channel", value: "launch" } }), "post in #launch");
});

test("the phone offers Always allow only for a rule that is scoped and can be undone", () => {
  assert.equal(phoneMayAlways({ guard: "ship", items: ["git push origin friday/fix"] }), true);
  assert.equal(phoneMayAlways(mail("dana@yourteam.co")), false, "email is seen outside");
  assert.equal(phoneMayAlways(reply("a/b")), false, "a public comment can't be taken back");
  assert.equal(phoneMayAlways({ guard: "outside", items: ["mcp__slack__post_message"], target: "slack:launch" }), false);
  assert.equal(phoneMayAlways({ guard: "money", items: ["pay"] }), false);
});

test("the risk line is graded in plain words", () => {
  assert.equal(riskOf({ guard: "money", items: [] }).label, "Spends money");
  assert.equal(riskOf({ guard: "delete", items: [] }).label, "Can't be undone");
  assert.equal(riskOf(mail("a@b.co")).label, "Sends to someone outside your company");
  assert.equal(riskOf({ guard: "outside", items: ["curl https://x.io"] }).label, "Shares your data outside this chat");
  assert.equal(riskOf({ guard: "ship", items: ["git push origin friday/a"] }).label, "Changes files in your project");
  assert.equal(riskOf({ guard: "ship", items: ["npm publish"] }).tone, "bad");
});

test("a go-ahead expires half an hour after it was asked, from a chat or a background run alike", () => {
  assert.equal(EXPIRE_MS, 30 * 60_000);
  assert.equal(expiresAt(1000), 1000 + 30 * 60_000);
  assert.equal(expiresAt(1000, 5000), 6000);
  assert.match(NOT_APPROVED_IN_TIME, /^Not approved in time: skip that step and do the rest of your task/);
  assert.equal(waitedWords(30 * 60_000), "30 minutes");
  assert.equal(waitedWords(3_600_000), "an hour");
});

test("only the person whose message started the run is the requester; a background run has none", () => {
  const ev = (seq: number, actor: { kind: string; id: string; name: string }, body: Record<string, unknown>, lane = "l1") => ({ seq, ts: 0, lane, actor, body }) as unknown as SessionEvent;
  const events = [ev(1, { kind: "human", id: "u1", name: "Arun Das" }, { type: "instruction", text: "go" }), ev(2, { kind: "system", id: "friday", name: "Friday" }, { type: "run.started", causedBy: 1 })];
  assert.deepEqual(requesterOf(events, "l1"), { id: "u1", name: "Arun" });
  const routine = [ev(1, { kind: "system", id: "friday", name: "Friday" }, { type: "instruction", text: "routine" }), ev(2, { kind: "system", id: "friday", name: "Friday" }, { type: "run.started", causedBy: 1 })];
  assert.equal(requesterOf(routine, "l1"), null);
});

test("a person's words become a rule, or are kept as their words when no kind can be read", () => {
  assert.deepEqual(parseRule("Reply to Zendesk tickets under 2 lines"), { what: "outside", answer: "allow", words: "Reply to Zendesk tickets under 2 lines", where: { kind: "site", value: "zendesk.com" } });
  assert.equal(parseRule("Ask before emailing anyone outside the company")?.answer, "ask");
  assert.deepEqual(parseRule("Post in #launch")?.where, { kind: "channel", value: "launch" });
  assert.deepEqual(parseRule("Email receipts to dana@yourteam.co")?.where, { kind: "person", value: "dana@yourteam.co" });
  assert.equal(parseRule("Never spend money")?.what, "money");
  assert.equal(parseRule("Never spend money")?.answer, "ask", "a money rule is only ever an ask");
  assert.equal(parseRule("Keep it friendly"), null);
  assert.equal(parseRule("  "), null);
});

test("a mate keeps at most thirty rules", () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ what: "outside", answer: "ask", where: { kind: "site", value: `s${i}.io` } }));
  assert.equal(cleanRules(many)!.length, 30);
});

test("an email's recipient is read from the connector call, for a rule that names a person", async () => {
  const { askTarget } = await import("../src/overnight.js");
  assert.equal(askTarget("mcp__gmail__send_email", { to: "Dana <Dana@YourTeam.co>", subject: "x" }), "mail:dana@yourteam.co");
  assert.equal(askTarget("mcp__gmail__send_email", { to: ["kim@yourteam.co"] }), "mail:kim@yourteam.co");
  assert.equal(askTarget("mcp__gmail__send_email", { subject: "no one" }), "");
});

test("a place a mate names in a suggested rule becomes the right scope", () => {
  assert.deepEqual(scopeOfPlace("#launch"), { kind: "channel", value: "launch" });
  assert.deepEqual(scopeOfPlace("dana@Northwind.co"), { kind: "person", value: "dana@northwind.co" });
  assert.deepEqual(scopeOfPlace("zendesk.com"), { kind: "site", value: "zendesk.com" });
  assert.deepEqual(scopeOfPlace("acme/web"), { kind: "repo", value: "acme/web" });
  assert.deepEqual(scopeOfPlace("~/code/web"), { kind: "folder", value: "~/code/web" });
  assert.equal(scopeOfPlace("Dana"), undefined);
  assert.equal(scopeOfPlace(""), undefined);
});

test("the person granting a scope in chat is read from their own words, never from words they didn't write", () => {
  for (const said of ["yes to all the free submissions", "I SAID YES TO THEM ALL", "reply to Reddit comments without asking", "no need to ask, post them", "stop asking and send them"]) assert.ok(grantsScope(said), said);
  for (const said of ["yes", "send this one", "looks good", "ask me first"]) assert.ok(!grantsScope(said), said);
  const chat = ["Morning. Yes to all the free submissions, they're fine.", "Also: Reply to Reddit comments without asking!"];
  assert.ok(grantedInChat("yes to all the free submissions", chat));
  assert.ok(grantedInChat("reply to reddit comments without asking", chat), "case and punctuation aside");
  assert.ok(!grantedInChat("reply to every email without asking", chat), "not what they said");
  assert.ok(!grantedInChat("yes to all", ["no, not yet"]));
});

test("a draft to send is matched against the mate's rules by where it goes", () => {
  const rule = (what: Rule["what"], where: Rule["where"], answer: Rule["answer"] = "allow"): Rule => ({ id: `${where?.value}`, what, ...(where ? { where } : {}), answer, at: 0 });
  const reddit = rule("outside", { kind: "site", value: "reddit.com" });
  assert.deepEqual(sendScopes("Reddit", "a reply on r/SaaS"), [{ kind: "site", value: "reddit.com" }]);
  assert.deepEqual(sendScopes("email", "dana@example.com"), [{ kind: "person", value: "dana@example.com" }, { kind: "domain", value: "example.com" }]);
  assert.equal(sendVerdict([reddit], { via: "Reddit", to: "a reply on r/SaaS" }).answer, "allow");
  assert.equal(sendVerdict([reddit], { via: "web form", to: "https://old.reddit.com/r/SaaS/comments/1" }).answer, "allow", "a subdomain of the site");
  assert.equal(sendVerdict([reddit], { via: "email", to: "dana@example.com" }).answer, null, "elsewhere: the card");
  assert.equal(sendVerdict([reddit], { via: "web form", to: "https://reddit.com.evil.example/x" }).answer, null);
  assert.equal(sendVerdict([rule("outside", { kind: "domain", value: "example.com" })], { via: "email", to: "dana@example.com, lee@other.example" }).answer, null, "every recipient covered, or none");
  assert.equal(sendVerdict([reddit, rule("outside", { kind: "site", value: "reddit.com" }, "ask")], { via: "Reddit", to: "r/SaaS" }).answer, "ask", "ask beats allow");
  assert.equal(sendVerdict([rule("outside", { kind: "channel", value: "launch" })], { via: "Slack", to: "#launch" }).answer, "allow");
});
