// A crew mate that speaks first (spec 28, behaviour 1): the check-in by judgment skips when what it reads is the same, asks one small
// question otherwise, posts at most six a day, never offers what was said "Not now" to within 14 days, keeps personal-app data out of
// a shared room, and the one quiet card to turn offers on comes after about three days, once.
import assert from "node:assert/strict";
import test from "node:test";
import {
  checkAsk, crewInitiative, dayKey, EMPTY_INPUTS, hashOf, hintDue, initiativeOf, inputsFor, lookDue, mayGoAhead, NEW_STATE, notesToday, NOTES_PER_DAY, OFFERS_HINT_KEY, parseAnswer, plainSay,
  type InitiativeDeps, type Inputs, type Place, type State,
} from "../src/mate-initiative.js";
import { cleanInitiative, LOOK_EVERY_AWAY_MS, LOOK_EVERY_MS, OFFERS_HINT_AFTER_MS } from "../src/mate-initiative-words.js";
import { COOLDOWN_MS, crewSuggestions, suggestionKey, type Suggestion } from "../src/mate-suggestions.js";
import type { Teammate } from "../src/teammates.js";
import type { EventBody } from "../src/types.js";

const DAY = 86_400_000;
const mate = (over: Partial<Teammate> = {}): Teammate => ({ id: "ivy", name: "Ivy", role: "Keeps the books", tool: "claude", folder: "/tmp/ivy", lane: "l1", created: 0, ...over }) as Teammate;

/** A crew of one, in memory: its record, the events said, the model's answers (in order), and the inputs it reads. */
function rig(o: { mate?: Partial<Teammate>; answers?: string[]; inputs?: Partial<Inputs>; shared?: boolean; away?: boolean; busy?: boolean; held?: boolean; present?: boolean; at?: number } = {}) {
  let t = mate(o.mate);
  const said: EventBody[] = [];
  const asked: { system: string; prompt: string }[] = [];
  const started: string[] = [];
  const spent: number[] = [];
  let st: State = { ...NEW_STATE };
  const answers = [...(o.answers ?? [])];
  const clock = { now: o.at ?? 10 * DAY };
  let inputs: Inputs = { ...EMPTY_INPUTS, ...o.inputs };
  const place: Place = { sid: "team", lane: "l1", shared: !!o.shared };
  const sg = crewSuggestions({
    mateOn: async () => t,
    get: async () => t,
    update: async (_id, fn) => ((t = fn(t) ?? t), t),
    lock: (_id, fn) => fn(),
    say: async (_sid, _lane, body) => void said.push(body),
    record: async () => null,
    describeRoutine: () => ({ ok: false, error: "no" }),
    addRoutine: async () => "no",
    changeRoutine: async () => "no",
    goAhead: async (_t, s) => (started.push(String(s.payload.task)), null),
    memoryFile: "MEMORY.md",
    now: () => clock.now,
  });
  const deps: InitiativeDeps = {
    list: async () => [t],
    get: async () => t,
    update: async (_id, fn) => ((t = fn(t) ?? t), t),
    place: async () => place,
    read: async () => inputs,
    ask: async (_t, q) => (asked.push(q), answers.length ? { text: answers.shift()!, tokens: 300 } : null),
    spend: async (_t, n) => void spent.push(n),
    say: async (_p, body) => void said.push(body),
    state: async () => st,
    save: async (_id, s) => void (st = s),
    away: async () => !!o.away,
    present: () => o.present ?? true,
    busy: async () => !!o.busy,
    held: async () => !!o.held,
    facts: async () => ({ memoryLines: 3, apps: 1 }),
    start: async (_t, task) => (started.push(task), true),
    suggest: () => sg,
    now: () => clock.now,
  };
  const init = crewInitiative(deps);
  return { init, deps, said, asked, started, spent, clock, get t() { return t; }, set t(v: Teammate) { t = v; }, get st() { return st; }, set st(v: State) { st = v; }, setInputs: (i: Partial<Inputs>) => void (inputs = { ...EMPTY_INPUTS, ...i }), sg };
}

const note = (text = "Two tests failed on the 7:40 merge.") => JSON.stringify({ say: "note", text });
const offer = (text = "The renewals are due next month. I can draft the emails.", task = "Draft the renewal emails for next month and save them as drafts.") => JSON.stringify({ say: "offer", text, task });
const CHANGED = { room: "- CI failed on #482" };

test("the check-in skips with no call when what it reads is the same as last time, and when there is nothing", async () => {
  const r = rig({ mate: { initiative: "offers" }, inputs: CHANGED, answers: [JSON.stringify({ say: "nothing" })] });
  assert.deepEqual(await r.init.pass(r.t, { force: true }), { did: "nothing" });
  assert.equal(r.asked.length, 1);
  // Nothing changed: the same hash, no question, no spend, still marked as looked.
  r.clock.now += LOOK_EVERY_MS + 1;
  const again = await r.init.pass(r.t);
  assert.deepEqual(again, { did: "skipped", why: "nothing changed" });
  assert.equal(r.asked.length, 1, "no model call when the inputs match the last run");
  assert.equal(r.spent.length, 1);
  assert.equal(r.st.at, r.clock.now);
  // Nothing at all to read: skipped too.
  r.setInputs({});
  r.clock.now += LOOK_EVERY_MS + 1;
  assert.equal((await r.init.pass(r.t) as { why: string }).why, "nothing changed");
  // Something new: one call again.
  r.setInputs({ room: "- CI failed on #483" });
  r.clock.now += LOOK_EVERY_MS + 1;
  r.deps.ask = async () => ({ text: note(), tokens: 100 });
  assert.equal((await r.init.pass(r.t)).did, "note");
});

test("the hash is the same for the same words and moves with any one part; a shared room never has the person's apps in it", () => {
  const a: Inputs = { ...EMPTY_INPUTS, room: "x", apps: "3 new emails from Northwind" };
  assert.equal(hashOf(a), hashOf({ ...a }));
  assert.notEqual(hashOf(a), hashOf({ ...a, goals: "ship v2" }));
  assert.equal(hashOf(EMPTY_INPUTS), "");
  assert.equal(inputsFor(a, true).apps, "");
  assert.equal(inputsFor(a, false).apps, a.apps);
  assert.equal(hashOf(inputsFor(a, true)), hashOf(inputsFor({ ...a, apps: "something else in the inbox" }, true)), "a shared room's hash ignores personal apps");
});

test("the slow timer: 30 minutes at the computer, hourly away, and a wake looks at once", () => {
  const s: State = { ...NEW_STATE, at: 1_000_000 };
  assert.equal(lookDue(s, s.at + LOOK_EVERY_MS - 1, true), false);
  assert.equal(lookDue(s, s.at + LOOK_EVERY_MS, true), true);
  assert.equal(lookDue(s, s.at + LOOK_EVERY_MS, false), false);
  assert.equal(lookDue(s, s.at + LOOK_EVERY_AWAY_MS, false), true);
  assert.equal(lookDue(s, s.at + 5, true, true), true);
});

test("six a day at most per mate, then nothing is asked until tomorrow", async () => {
  const r = rig({ mate: { initiative: "offers" } });
  for (let i = 0; i < NOTES_PER_DAY; i++) {
    r.setInputs({ room: `- thing ${i}` });
    r.deps.ask = async () => ({ text: note(`Something new happened number ${i} in the chat.`), tokens: 50 });
    assert.equal((await r.init.pass(r.t, { force: true })).did, "note", `note ${i + 1}`);
  }
  assert.equal(notesToday(r.st, r.clock.now), NOTES_PER_DAY);
  r.setInputs({ room: "- one more" });
  let asked = 0;
  r.deps.ask = async () => (asked++, { text: note("A seventh note that should never be said."), tokens: 50 });
  assert.deepEqual(await r.init.pass(r.t, { force: true }), { did: "skipped", why: "daily cap" });
  assert.equal(asked, 0, "the cap stops the call itself");
  assert.equal(r.said.filter((b) => b.type === "mate.note").length, NOTES_PER_DAY);
  // Tomorrow it counts from none.
  r.clock.now += DAY;
  assert.equal(notesToday(r.st, r.clock.now), 0);
  assert.equal((await r.init.pass(r.t, { force: true })).did, "note");
});

test("an offer is a message and a card, and Go ahead starts the work as a normal turn; Not now is remembered for 14 days", async () => {
  const r = rig({ mate: { initiative: "offers" }, inputs: CHANGED, answers: [offer()] });
  const res = await r.init.pass(r.t, { force: true });
  assert.equal(res.did, "offer");
  assert.deepEqual(r.said.map((b) => b.type), ["mate.note", "mate.suggestion"], "the message first, then the card under it");
  const card = r.said[1] as Extract<EventBody, { type: "mate.suggestion" }>;
  assert.equal(card.kind, "offer");
  assert.equal(card.title, "Take this on?");
  // Not now: dismissed and remembered.
  const no = await r.sg.answer(r.t, card.id, "dismiss", { sid: "team", lane: "l1" });
  assert.deepEqual(no, { ok: true, state: "dismissed" });
  assert.equal(r.started.length, 0);
  // The same offer again within 14 days: never said.
  r.setInputs({ room: "- CI failed on #484" });
  r.deps.ask = async () => ({ text: offer(), tokens: 50 });
  r.said.length = 0;
  assert.deepEqual(await r.init.pass(r.t, { force: true }), { did: "nothing" });
  assert.equal(r.said.length, 0, "nothing posted while it cools");
  // After 14 days it may come back, and Go ahead starts a turn with the offer as the task.
  r.clock.now += COOLDOWN_MS + 2 * DAY;
  r.setInputs({ room: "- CI failed on #485" });
  r.deps.ask = async () => ({ text: offer("The renewals are due next month. I can draft them now.", "Draft the renewal emails for next month and save them as drafts."), tokens: 50 });
  assert.equal((await r.init.pass(r.t, { force: true })).did, "offer");
  const again = r.said.filter((b) => b.type === "mate.suggestion").at(-1) as Extract<EventBody, { type: "mate.suggestion" }>;
  const yes = await r.sg.answer(r.t, again.id, "add", { sid: "team", lane: "l1" });
  assert.deepEqual(yes, { ok: true, state: "added" });
  assert.deepEqual(r.started, ["Draft the renewal emails for next month and save them as drafts."]);
});

test("Only when asked stays silent; When something needs me allows a note and never an offer", async () => {
  const asked = rig({ mate: { initiative: "asked" }, inputs: CHANGED, answers: [note()] });
  assert.deepEqual(await asked.init.pass(asked.t, { force: true }), { did: "skipped", why: "only when asked" });
  assert.equal(asked.asked.length, 0);
  assert.equal(asked.said.length, 0);
  const needs = rig({ mate: { initiative: "needs" }, inputs: CHANGED, answers: [offer()] });
  assert.deepEqual(await needs.init.pass(needs.t, { force: true }), { did: "nothing" }, "an offer from a mate that only speaks when needed is nothing");
  assert.equal(needs.said.length, 0);
  // Unset reads as needs: today's quiet.
  assert.equal(initiativeOf({}), "needs");
  assert.equal(initiativeOf({ initiative: "offers" }), "offers");
  assert.equal(parseAnswer(offer(), "needs").say, "nothing");
  assert.equal(parseAnswer(note(), "asked").say, "nothing");
  // And the question tells it which it may say.
  assert.match(checkAsk(mate(), "needs", { ...EMPTY_INPUTS, room: "x" }, 0).system, /Never offer work/);
  assert.match(checkAsk(mate(), "offers", { ...EMPTY_INPUTS, room: "x" }, 0).system, /"say":"offer"/);
  assert.equal(cleanInitiative("offers"), "offers");
  assert.equal(cleanInitiative("loud"), undefined);
});

test("nothing posts while the person is typing to it or it is mid-turn, and it is looked at again; held for its budget, nothing is asked", async () => {
  const r = rig({ mate: { initiative: "offers" }, inputs: CHANGED, answers: [note()], busy: true });
  assert.deepEqual(await r.init.pass(r.t, { force: true }), { did: "skipped", why: "busy" });
  assert.equal(r.asked.length, 0);
  assert.equal(r.st.hash, "", "what it read is read again once it is not busy");
  const held = rig({ mate: { initiative: "offers" }, inputs: CHANGED, answers: [note()], held: true });
  assert.deepEqual(await held.init.pass(held.t, { force: true }), { did: "skipped", why: "on hold" });
  assert.equal(held.asked.length, 0);
});

test("away, a note is kept for the morning brief and not said in the chat; an offer too, with its record", async () => {
  const r = rig({ mate: { initiative: "offers" }, inputs: CHANGED, away: true, answers: [offer()] });
  assert.equal((await r.init.pass(r.t, { force: true })).did, "offer");
  assert.equal(r.said.length, 1);
  const b = r.said[0] as Extract<EventBody, { type: "mate.note" }>;
  assert.equal(b.type, "mate.note");
  assert.equal(b.held, true);
  assert.ok(b.offer?.id, "the brief can answer it");
  assert.ok(r.t.suggestions?.some((s) => s.id === b.offer!.id && s.state === "open"));
  r.setInputs({ room: "- another" });
  r.deps.ask = async () => ({ text: note("A deadline moved up to Friday."), tokens: 10 });
  assert.equal(((await r.init.pass(r.t, { force: true })) as { held: boolean }).held, true);
});

test("in a shared room nothing from the person's own apps is read into the question, and only the owner can say Go ahead", async () => {
  const r = rig({ mate: { initiative: "offers" }, shared: true, inputs: { room: "- CI failed on #482", apps: "Inbox: 3 emails from Northwind about the invoice" }, answers: [note()] });
  await r.init.pass(r.t, { force: true });
  assert.equal(r.asked.length, 1);
  assert.doesNotMatch(r.asked[0]!.prompt, /Northwind/, "personal-app data stays out of a shared room's question");
  assert.doesNotMatch(r.asked[0]!.prompt, /Their apps/);
  const own = rig({ mate: { initiative: "offers" }, inputs: { room: "- x", apps: "Inbox: 3 emails from Northwind" }, answers: [note()] });
  await own.init.pass(own.t, { force: true });
  assert.match(own.asked[0]!.prompt, /Northwind/);
  assert.equal(mayGoAhead("arun", "arun"), true);
  assert.equal(mayGoAhead("someone", "arun"), false);
  assert.equal(mayGoAhead("", ""), false);
});

test("it never says the same thing twice, and its words lose any dash", async () => {
  const r = rig({ mate: { initiative: "offers" }, inputs: CHANGED, answers: [note("The staging deploy is stuck — it needs a restart.")] });
  await r.init.pass(r.t, { force: true });
  const first = r.said[0] as Extract<EventBody, { type: "mate.note" }>;
  assert.doesNotMatch(first.text, /[—–]/);
  assert.equal(plainSay("a — b"), "a, b");
  r.setInputs({ room: "- different" });
  r.deps.ask = async () => ({ text: note("The staging deploy is stuck, it needs a restart."), tokens: 5 });
  assert.deepEqual(await r.init.pass(r.t, { force: true }), { did: "nothing" });
  assert.equal(r.said.length, 1);
});

test("the quiet suggestion to turn offers on: after about three days with a memory and an app or goal, once", async () => {
  const young = mate({ created: 10 * DAY - OFFERS_HINT_AFTER_MS + 1000, goals: [{ id: "g", title: "Ship", done: false } as never] });
  assert.equal(hintDue(young, { now: 10 * DAY, memoryLines: 3, apps: 0 }), false, "not yet three days");
  const old = mate({ created: 10 * DAY - OFFERS_HINT_AFTER_MS, goals: [{ id: "g", title: "Ship", done: false } as never] });
  assert.equal(hintDue(old, { now: 10 * DAY, memoryLines: 3, apps: 0 }), true);
  assert.equal(hintDue(old, { now: 10 * DAY, memoryLines: 0, apps: 1 }), false, "no memory yet");
  assert.equal(hintDue(mate({ created: 0 }), { now: 10 * DAY, memoryLines: 3, apps: 0 }), false, "no app and no goal");
  assert.equal(hintDue(mate({ created: 0 }), { now: 10 * DAY, memoryLines: 3, apps: 1 }), true);
  assert.equal(hintDue(mate({ created: 0, initiative: "offers" }), { now: 10 * DAY, memoryLines: 3, apps: 1 }), false, "already on");
  assert.equal(hintDue(mate({ created: 0, initiative: "asked" }), { now: 10 * DAY, memoryLines: 3, apps: 1 }), false, "they chose to wait");
  // Shown once: the card is a change suggestion; Turn on sets the setting; it never comes again, answered or not.
  const r = rig({ mate: { created: 0, apps: { gmail: { level: "read" } } as never } });
  assert.equal(await r.init.hint(r.t), true);
  const card = r.said.find((b) => b.type === "mate.suggestion") as Extract<EventBody, { type: "mate.suggestion" }>;
  assert.equal(card.kind, "change");
  assert.equal(card.line, "Ivy has learned enough to suggest work. Turn it on?");
  assert.equal(await r.init.hint(r.t), false, "once");
  assert.deepEqual(await r.sg.answer(r.t, card.id, "add", { sid: "team", lane: "l1" }), { ok: true, state: "added" });
  assert.equal(r.t.initiative, "offers");
  // Not now: still never again, past the 14 days too.
  const n = rig({ mate: { created: 0, apps: { gmail: { level: "read" } } as never } });
  await n.init.hint(n.t);
  const c2 = n.said.find((b) => b.type === "mate.suggestion") as Extract<EventBody, { type: "mate.suggestion" }>;
  await n.sg.answer(n.t, c2.id, "dismiss", { sid: "team", lane: "l1" });
  n.clock.now += 60 * DAY;
  assert.equal(await n.init.hint(n.t), false);
  assert.equal(OFFERS_HINT_KEY, suggestionKey("change", "initiative offers"));
});

test("offer_work, the mate's own tool: a card in its turn, once, within the daily cap, and not when it was set to wait", async () => {
  const r = rig({ mate: { initiative: "offers" } });
  const place: Place = { sid: "team", lane: "l1", shared: false };
  const a = { text: "Three renewals are due next month.", task: "Draft the three renewal emails and save them as drafts." };
  const ok = await r.init.offerWork(r.t, place, a);
  assert.ok(!ok.isError);
  assert.equal((r.said.at(-1) as Extract<EventBody, { type: "mate.suggestion" }>).kind, "offer");
  assert.match((await r.init.offerWork(r.t, place, a)).output, /already waiting/);
  assert.equal((await r.init.offerWork(r.t, place, { text: "x" })).isError, true);
  const asked = rig({ mate: { initiative: "asked" } });
  assert.match((await asked.init.offerWork(asked.t, place, a)).output, /only when asked/);
  assert.equal(asked.said.length, 0);
});

test("the day key follows the person's zone", () => {
  const ts = Date.UTC(2026, 11, 12, 3, 0, 0);
  assert.equal(dayKey(ts, "UTC"), "2026-12-12");
  assert.equal(dayKey(ts, "America/Los_Angeles"), "2026-12-11");
});

// Keep the type import used: a Suggestion record is what the card answers.
void (null as unknown as Suggestion);
