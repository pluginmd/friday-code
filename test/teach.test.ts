// Teach by showing (spec 28, behaviour 5): what a recording keeps and what it never does, the plain-words draft and its fallback, the
// ten-minute limit, and a replay that stops at the first step that fails and says which.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BrowserAnswer, BrowserAsk } from "../src/browser-driver.js";
import { blanksOf, cleanUrl, draftFallback, findLabel, Recorder, readDraft, replay, reword, sensitiveField, skillInputs, skillSteps, TEACH_MAX_MS, type TeachStep } from "../src/teach.js";

const T0 = 1_000_000;

test("a typed value is never kept: the recorder is not told one, and a typed field is a named blank", () => {
  const r = new Recorder(T0);
  r.add({ t: "open", url: "https://help.example.test/agent/tickets/8841?token=abc&x=1#top", title: "Ticket 8841 · Help" }, T0 + 100);
  r.add({ t: "click", label: "Refund" }, T0 + 5_000);
  const typed = r.add({ t: "type", label: "Amount", field: { type: "text", name: "amount" } }, T0 + 9_000);
  r.add({ t: "type", label: "Amount", field: { type: "text", name: "amount" } }, T0 + 9_500);
  assert.equal(typed?.blank, "amount");
  assert.equal(typed?.words, "Type the amount in Amount");
  assert.equal(r.steps.length, 3, "typing in the same field twice is one step");
  const all = JSON.stringify(r.steps);
  assert.ok(!all.includes("token=abc"), "the query is dropped from the address");
  assert.equal(r.steps[0]!.url, "https://help.example.test/agent/tickets/8841");
  assert.ok(!/value/.test(all), "no value field exists on a step");
});

test("a password, a code, a card or a key field is the person's: one 'you do this part' step, never a blank", () => {
  const r = new Recorder(T0);
  r.add({ t: "type", label: "Password", field: { type: "password" } }, T0 + 1000);
  r.add({ t: "type", label: "Password", field: { type: "password" } }, T0 + 1200);
  r.add({ t: "type", label: "Verification code", field: { type: "text", autocomplete: "one-time-code" } }, T0 + 2000);
  r.add({ t: "type", label: "Card number", field: { type: "text", name: "cardnumber" } }, T0 + 3000);
  r.add({ t: "type", label: "API key", field: { type: "text" } }, T0 + 4000);
  assert.deepEqual(r.steps.map((s) => s.kind), ["handover"], "one step, however many secret fields");
  assert.equal(r.steps[0]!.blank, undefined);
  assert.equal(sensitiveField({ type: "password" }), true);
  assert.equal(sensitiveField({ type: "text", name: "refund_amount" }, "Refund amount"), false);
  assert.equal(sensitiveField({ type: "text", name: "shipping" }, "Shipping"), false, "a word that merely holds 'pin' is not a pin");
});

test("a choice that looks like a secret or a card number becomes a blank; an ordinary one is kept by its label", () => {
  const r = new Recorder(T0);
  const ok = r.add({ t: "choose", label: "Refund to", choice: "Original payment method" }, T0 + 1000);
  assert.equal(ok?.choice, "Original payment method");
  assert.equal(ok?.words, "Choose Original payment method in Refund to");
  const key = "sk-" + "a1".repeat(24);
  const bad = r.add({ t: "choose", label: "Saved key", choice: key }, T0 + 2000);
  assert.equal(bad?.choice, undefined);
  assert.ok(bad?.blank);
  const card = r.add({ t: "choose", label: "Pay with", choice: "4111 1111 1111 1111" }, T0 + 3000);
  assert.equal(card?.choice, undefined);
  assert.ok(!JSON.stringify(r.steps).includes(key));
  assert.ok(!JSON.stringify(r.steps).includes("4111"));
});

test("a click whose label is a key is not recorded, and a download is named by its file without the query", () => {
  const r = new Recorder(T0);
  const key = "ghp_" + "Z9".repeat(20);
  assert.equal(r.add({ t: "click", label: `Copy ${key}` }, T0 + 500), null);
  const d = r.add({ t: "click", label: "Export", download: "https://x.example.test/files/signups-march.csv?sig=zzz" }, T0 + 900);
  assert.equal(d?.kind, "download");
  assert.equal(d?.words, "Download signups-march.csv");
});

test("a page a click led to is that click's own, and an open of the same page twice is one", () => {
  const r = new Recorder(T0);
  r.add({ t: "open", url: "https://a.example.test/" }, T0);
  r.add({ t: "open", url: "https://a.example.test/" }, T0 + 100);
  r.add({ t: "click", label: "Reports" }, T0 + 3000);
  r.add({ t: "open", url: "https://a.example.test/reports", title: "Reports" }, T0 + 3600);
  assert.deepEqual(r.steps.map((s) => s.words), ["Open a.example.test", "Click Reports"]);
  assert.equal(r.steps[1]!.to, "/reports");
  // A page long after is a step of its own.
  r.add({ t: "open", url: "https://a.example.test/other" }, T0 + 60_000);
  assert.equal(r.steps.length, 3);
});

test("the recording stops at ten minutes, keeps what it has and says it was the limit; paused time is not counted", () => {
  const r = new Recorder(T0);
  r.add({ t: "click", label: "One" }, T0 + 1000);
  r.pause(T0 + 2000);
  assert.equal(r.add({ t: "click", label: "While paused" }, T0 + 3000), null);
  r.resume(T0 + 20 * 60_000);
  assert.equal(r.elapsed(T0 + 20 * 60_000 + 1000), 3000, "twenty minutes of pause did not count");
  assert.ok(r.add({ t: "click", label: "Two" }, T0 + 20 * 60_000 + 2000));
  assert.equal(r.check(T0 + 20 * 60_000 + TEACH_MAX_MS), true);
  assert.equal(r.capped, "time");
  assert.equal(r.add({ t: "click", label: "Too late" }, T0 + 20 * 60_000 + TEACH_MAX_MS + 1), null);
  assert.deepEqual(r.steps.map((s) => s.label), ["One", "Two"]);
});

test("the most steps stops it too", () => {
  const r = new Recorder(T0);
  for (let i = 0; i < 70; i++) r.add({ t: "click", label: `Button ${i}` }, T0 + i * 5_000 + 1);
  assert.equal(r.steps.length, 60);
  assert.equal(r.capped, "steps");
});

test("the draft with no model lists the steps in plain words; a model's answer is used only when it kept every step", () => {
  const r = new Recorder(T0);
  r.add({ t: "open", url: "https://finance.example.test/expenses" }, T0);
  r.add({ t: "click", label: "New expense" }, T0 + 9000);
  r.add({ t: "type", label: "Amount" }, T0 + 12_000);
  const steps = r.steps;
  const none = readDraft(null, steps);
  assert.deepEqual(none, draftFallback(steps));
  assert.deepEqual(none.steps, ["Open finance.example.test/expenses", "Click New expense", "Type the amount in Amount"]);
  assert.match(none.name, /finance\.example\.test/);
  const good = readDraft('Sure:\n{"name":"File an expense","when":"Each Friday","steps":["Open the expenses page","Click New expense","Type the amount"]}', steps);
  assert.equal(good.name, "File an expense");
  assert.equal(good.steps[0], "Open the expenses page");
  const short = readDraft('{"name":"File an expense","when":"Each Friday","steps":["Open it"]}', steps);
  assert.equal(short.name, "File an expense");
  assert.deepEqual(short.steps, none.steps, "a model that dropped a step does not change the steps");
  assert.deepEqual(readDraft("not json at all", steps), none);
  assert.ok(!readDraft('{"name":"' + "sk-" + "q9".repeat(20) + '","steps":[]}', steps).name.includes("sk-q9q9"), "a secret in the answer is hidden");
});

test("an edited step changes what it does, not only what it says; blanks are listed once and named in the skill", () => {
  const r = new Recorder(T0);
  r.add({ t: "click", label: "Refund" }, T0 + 1000);
  r.add({ t: "type", label: "Amount" }, T0 + 4000);
  r.add({ t: "type", label: "Note" }, T0 + 8000);
  r.add({ t: "choose", label: "Method", choice: "Card on file" }, T0 + 12_000);
  const [click, type, , choose] = r.steps as [TeachStep, TeachStep, TeachStep, TeachStep];
  assert.equal(reword(click, "Click Confirm").label, "Confirm");
  assert.equal(reword(type, "Type the refund amount in Amount").blank, "refund amount");
  assert.equal(reword(choose, "Choose Bank transfer in Method").choice, "Bank transfer");
  assert.equal(reword(click, "   ").words, click.words, "empty words change nothing");
  assert.deepEqual(blanksOf(r.steps), ["amount", "note"]);
  assert.equal(skillInputs(r.steps), "the amount; the note");
  const text = skillSteps(r.steps);
  assert.match(text, /1\. Click Refund \[ask the person first: money\]/);
  assert.match(text, /stop at once and say which step and why/);
  assert.equal(cleanUrl("file:///etc/passwd"), null);
});

// ── Replay ──

const PAGE = (items: string[]): BrowserAnswer => ({ output: `https://x.example.test/\n<page>\nTicket\n${items.join("\n")}` });
function stand(items: string[], seen: BrowserAsk[] = [], fail?: (a: BrowserAsk) => BrowserAnswer | null) {
  return async (a: BrowserAsk): Promise<BrowserAnswer> => {
    seen.push(a);
    const f = fail?.(a);
    if (f) return f;
    if (a.action === "read") return PAGE(items);
    return { output: `Did ${a.action}.` };
  };
}
const steps = (): TeachStep[] => {
  const r = new Recorder(T0);
  r.add({ t: "open", url: "https://x.example.test/tickets" }, T0);
  r.add({ t: "click", label: "Details" }, T0 + 9000);
  r.add({ t: "type", label: "Amount" }, T0 + 20_000);
  r.add({ t: "click", label: "Save" }, T0 + 40_000);
  return r.steps;
};

test("replay does each step in order, the blanks filled from the values given for this run", async () => {
  const seen: BrowserAsk[] = [];
  const out = await replay(steps(), { act: stand(['[1] button "Details"', '[2] field:text "Amount"', '[3] button "Save"'], seen), values: { amount: "42.00" } });
  assert.deepEqual(out, { state: "succeeded" });
  assert.deepEqual(seen.filter((a) => a.action !== "read").map((a) => [a.action, a.ref ?? a.url, a.text]), [["open", "https://x.example.test/tickets", undefined], ["click", 1, undefined], ["type", 2, "42.00"], ["click", 3, undefined]]);
});

test("a step that fails stops the run there, names it and the reason, and nothing after it is tried", async () => {
  const seen: BrowserAsk[] = [];
  const out = await replay(steps(), { act: stand(['[1] button "Details"', '[3] button "Save"'], seen), values: { amount: "1" } });
  assert.equal(out.state, "failed");
  assert.equal(out.failedAt, 3);
  assert.equal(out.reason, "Step 3, Type the amount in Amount: couldn't find “Amount” on the page");
  assert.ok(!seen.some((a) => a.action === "type" || (a.action === "click" && a.ref === 3)), "no guess, nothing after it");
});

test("a page that answers with an error stops it; a missing value for a blank stops it before typing", async () => {
  const out = await replay(steps(), { act: stand(['[1] button "Details"'], [], (a) => (a.action === "click" ? { output: "There's no element 1 on the page now", isError: true } : null)) });
  assert.equal(out.failedAt, 2);
  assert.match(out.reason!, /^Step 2, Click Details: There's no element 1/);
  const seen: BrowserAsk[] = [];
  const nov = await replay(steps(), { act: stand(['[1] button "Details"', '[2] field:text "Amount"', '[3] button "Save"'], seen) });
  assert.equal(nov.failedAt, 3);
  assert.match(nov.reason!, /needs the amount, which wasn't given/);
  assert.ok(!seen.some((a) => a.action === "type"));
});

test("a page that wants the person is needs-you, not a failure to retry blindly", async () => {
  const out = await replay(steps(), { act: stand([], [], (a) => (a.action === "open" ? { output: "Sign-in needed: x.example.test. This step needs the person." } : null)) });
  assert.equal(out.state, "needs");
  assert.equal(out.failedAt, 1);
});

test("a step that needs a go-ahead asks at replay: allowed by a rule it goes on, otherwise the person is asked and a no stops it", async () => {
  const r = new Recorder(T0);
  r.add({ t: "click", label: "Pay now" }, T0 + 1000);
  const items = ['[1] button "Pay now"'];
  const asked: string[] = [];
  const no = await replay(r.steps, { act: stand(items), approve: async (s, kind) => (asked.push(`${kind}:${s.words}`), false) });
  assert.equal(no.state, "needs");
  assert.deepEqual(asked, ["money:Click Pay now"]);
  // Money is a locked kind: even a rule that allows it never lets it go unasked.
  const locked = [];
  const rule = { id: "r", what: "money" as const, answer: "allow" as const, at: 0 };
  const still = await replay(r.steps, { act: stand(items), mate: { rules: [rule] }, approve: async () => (locked.push(1), true) });
  assert.equal(still.state, "succeeded");
  assert.equal(locked.length, 1, "asked even with a rule");
  // A kind a rule may allow goes through without asking.
  const q = new Recorder(T0);
  q.add({ t: "click", label: "Send the note" }, T0 + 1000);
  let asks = 0;
  const allowed = await replay(q.steps, { act: stand(['[1] button "Send the note"']), mate: { rules: [{ id: "o", what: "outside", answer: "allow", at: 0 }] }, approve: async () => (asks++, true) });
  assert.equal(allowed.state, "succeeded");
  assert.equal(asks, 0);
});

test("labels are found by their exact words only (spec 28 audit N-007)", () => {
  const page = '[1] link "Open all"\n[2] button "Open"\n[3] button "Confirm refund"';
  assert.equal(findLabel(page, "open"), 2);
  assert.equal(findLabel(page, "  OPEN "), 2);
  assert.equal(findLabel(page, "Open a"), null, "a start of a label is not the label");
  assert.equal(findLabel(page, "refund"), null, "a word inside a label is not the label");
  assert.equal(findLabel(page, "Nothing"), null);
  assert.equal(findLabel('[1] button "Continue and pay $40"', "Continue"), null);
});

test("N-007: replay never clicks a different button that holds the label, and stops saying so", async () => {
  const r = new Recorder(T0);
  r.add({ t: "click", label: "Continue" }, T0 + 1000);
  const clicked: number[] = [];
  const act = async (a: { action: string; ref?: number }) => (a.action === "click" ? (clicked.push(a.ref!), { output: "ok" }) : { output: '[1] button "Continue and pay $40"' });
  const res = await replay(r.steps, { act: act as never, approve: async () => true });
  assert.equal(res.state, "failed");
  assert.deepEqual(clicked, []);
  assert.match(res.reason ?? "", /couldn't find “Continue”/);
});

test("N-008: Confirm, Approve, Authorize, Book and Unsubscribe clicks need a go-ahead at replay", async () => {
  for (const label of ["Confirm", "Approve", "Authorize", "Book", "Unsubscribe", "Book now"]) {
    const r = new Recorder(T0);
    r.add({ t: "click", label }, T0 + 1000);
    const asked: string[] = [];
    const no = await replay(r.steps, { act: stand([`[1] button "${label}"`]), approve: async (_s, kind) => (asked.push(kind), false) });
    assert.equal(no.state, "needs", label);
    assert.deepEqual(asked, ["outside"], label);
  }
});

test("N-007: the go-ahead check runs on the element that is pressed, not only on the recorded step", async () => {
  // A choice whose option is a blank filled in at replay: the recorded step reads harmless, the element pressed is not.
  const step: TeachStep = { id: "s1", kind: "choose", words: "Choose the plan", label: "Plan", blank: "plan" };
  const asked: string[] = [];
  const res = await replay([step], { act: stand(['[1] button "Cancel subscription"']), values: { plan: "Cancel subscription" }, approve: async (_s, kind) => (asked.push(kind), false) });
  assert.equal(res.state, "needs");
  assert.deepEqual(asked, ["delete"]);
});
