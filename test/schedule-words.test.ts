// A schedule said in plain words (spec 28, behaviour 6): what is understood, what is asked back and never guessed, and a monthly
// routine's due slot.
import assert from "node:assert/strict";
import test from "node:test";
import { parseSchedule, sayItBack, timeOf } from "../src/schedule-words.js";
import { checkInDue, cleanCheckIn, describeCheckIn, nextRun } from "../src/teammate-checkins.js";

test("times of day: am and pm, 24-hour, noon, and a bare hour read as it is said", () => {
  assert.equal(timeOf("8"), "08:00");
  assert.equal(timeOf("8am"), "08:00");
  assert.equal(timeOf("8:30 pm"), "20:30");
  assert.equal(timeOf("12am"), "00:00");
  assert.equal(timeOf("12 pm"), "12:00");
  assert.equal(timeOf("20:00"), "20:00");
  assert.equal(timeOf("noon"), "12:00");
  assert.equal(timeOf("midnight"), "00:00");
  assert.equal(timeOf("25"), null);
  assert.equal(timeOf("13pm"), null);
  assert.equal(timeOf("8:75"), null);
});

test("the schedules people say are understood", () => {
  const ok = (s: string, want: Record<string, unknown>) => assert.deepEqual(parseSchedule(s), { ok: true, ...want }, s);
  ok("every weekday at 8", { every: "weekdays", at: "08:00", days: [] });
  ok("Every weekday at 8.", { every: "weekdays", at: "08:00", days: [] });
  ok("weekdays at 9:30am", { every: "weekdays", at: "09:30", days: [] });
  ok("monday to friday at 7", { every: "weekdays", at: "07:00", days: [] });
  ok("every day at 6pm", { every: "daily", at: "18:00", days: [] });
  ok("daily 9am", { every: "daily", at: "09:00", days: [] });
  ok("every morning at 8", { every: "daily", at: "08:00", days: [] });
  ok("every monday at 9", { every: "weekly", at: "09:00", days: [1] });
  ok("every Monday and Friday at 4pm", { every: "weekly", at: "16:00", days: [1, 5] });
  ok("mondays, wednesdays and fridays at 7", { every: "weekly", at: "07:00", days: [1, 3, 5] });
  ok("mon, thu at noon", { every: "weekly", at: "12:00", days: [1, 4] });
  ok("monday to thursday at 10", { every: "weekly", at: "10:00", days: [1, 2, 3, 4] });
  ok("weekends at 10am", { every: "weekly", at: "10:00", days: [0, 6] });
  ok("every hour", { every: "hourly", at: "09:00", days: [] });
  ok("hourly", { every: "hourly", at: "09:00", days: [] });
  ok("every 4 hours", { every: "every", hours: 4, at: "09:00", days: [] });
  ok("first of the month at 9", { every: "monthly", dom: 1, at: "09:00", days: [] });
  ok("the 15th of each month at 8am", { every: "monthly", dom: 15, at: "08:00", days: [] });
  ok("monthly on the 3rd at 7", { every: "monthly", dom: 3, at: "07:00", days: [] });
  ok("every month on the 1st at 9", { every: "monthly", dom: 1, at: "09:00", days: [] });
  ok("last day of the month at 5pm", { every: "monthly", dom: 31, at: "17:00", days: [] });
});

test("what isn't understood is asked back, never guessed", () => {
  const ask = (s: string, re: RegExp) => {
    const r = parseSchedule(s);
    assert.equal(r.ok, false, s);
    assert.match(r.ok ? "" : r.ask, re, s);
  };
  ask("", /not sure when/);
  ask("whenever you feel like it", /not sure when/);
  ask("twice a day", /not sure when/);
  ask("every weekday", /At what time/);
  ask("every monday", /At what time/);
  ask("every other day at 9", /not sure when|other/);
  ask("every other monday at 9", /Every other/);
  ask("every 5 hours", /takes 2, 3, 4, 6, 8 or 12/);
  ask("every 30 minutes", /every hour/);
  ask("every day at 25", /isn't a time/);
  ask("every weekday at breakfast", /not sure when/);
  ask("the 31st of the month at 9", /1st to the 28th/);
  ask("first of the month", /At what time/);
  ask("every 4 hours at 9", /no time of day/);
});

test("a monthly routine is due on its day, the last day follows the month, and it reads back", () => {
  const c = cleanCheckIn({ text: "Invoice run", every: "monthly", dom: 1, at: "09:00", tz: "UTC" }, "r1abc")!;
  assert.equal(c.every, "monthly");
  assert.equal(c.dom, 1);
  assert.equal(checkInDue(c, new Date("2026-03-01T09:10:00Z")), "2026-03-01");
  assert.equal(checkInDue(c, new Date("2026-03-02T09:10:00Z")), null);
  const last = cleanCheckIn({ text: "Close the books", every: "monthly", dom: 31, at: "17:00", tz: "UTC" }, "r2abc")!;
  assert.equal(checkInDue(last, new Date("2026-02-28T17:05:00Z")), "2026-02-28");
  assert.equal(checkInDue(last, new Date("2026-02-27T17:05:00Z")), null);
  assert.equal(checkInDue(last, new Date("2026-04-30T17:05:00Z")), "2026-04-30");
  assert.equal(checkInDue(last, new Date("2026-04-29T17:05:00Z")), null);
  assert.equal(describeCheckIn(c), "on day 1 of each month at 09:00");
  assert.equal(describeCheckIn(last), "on the last day of each month at 17:00");
  assert.equal(nextRun(c, new Date("2026-03-01T10:00:00Z"))?.toISOString(), "2026-04-01T09:00:00.000Z");
  assert.equal(cleanCheckIn({ text: "x", every: "monthly", dom: 30, tz: "UTC" }, "r3abc")?.dom, 1, "the 30th is not every month's: the 1st");
  // Said back as words, which parse to the same.
  for (const x of [c, last]) {
    const r = parseSchedule(sayItBack(x));
    assert.ok(r.ok && r.every === "monthly" && r.dom === x.dom && r.at === x.at, sayItBack(x));
  }
  const w = cleanCheckIn({ text: "x", every: "weekly", days: [1, 5], at: "16:00", tz: "UTC" }, "r4abc")!;
  const back = parseSchedule(sayItBack(w));
  assert.ok(back.ok && back.every === "weekly" && back.days.join() === "1,5" && back.at === "16:00");
});
