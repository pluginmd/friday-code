import assert from "node:assert/strict";
import test from "node:test";
import { appsForJob, missingFor, needsOf } from "../src/mate-setup.js";

// A crew mate set up from one sentence (mate-setup.ts): what its job's words ask for.

test("a job's words name its apps, whether it's code, and whether it repeats", () => {
  assert.deepEqual(needsOf("Triage my inbox every morning and draft replies"), { apps: ["gmail"], code: false, repeats: true });
  assert.deepEqual(needsOf("Watch CI on our repo and fix what breaks"), { apps: ["github"], code: true, repeats: true });
  assert.deepEqual(needsOf("Prep me for tomorrow's meetings from my calendar and email"), { apps: ["gmail", "google-calendar"], code: false, repeats: false });
  assert.deepEqual(needsOf("Post a summary of new Linear tickets in Slack on Fridays"), { apps: ["slack", "linear"], code: false, repeats: true });
  assert.deepEqual(needsOf("Review each pull request"), { apps: ["github"], code: true, repeats: false });
  assert.deepEqual(needsOf("Research our three closest competitors"), { apps: [], code: false, repeats: false });
  assert.deepEqual(needsOf("   "), { apps: [], code: false, repeats: false });
});

test("words inside other words don't count", () => {
  // "email" in "emailed" is still email; "ci" in "decide" or "prs" in "surprise" is not CI or PRs.
  assert.deepEqual(needsOf("Help me decide on a surprise gift"), { apps: [], code: false, repeats: false });
  assert.deepEqual(needsOf("Summarise the specials"), { apps: [], code: false, repeats: false });
});

test("a new mate gets the apps its job names at Read, only those connected and on", () => {
  const conns = [
    { id: "gh1", catalog: "github", enabled: true },
    { id: "sl1", catalog: "slack", enabled: false },
    { id: "own", enabled: true },
  ];
  assert.deepEqual(appsForJob("Watch CI and post in Slack", conns, 5), { gh1: { level: "read", at: 5 } });
  assert.deepEqual(appsForJob("Write our release notes", conns, 5), {});
});

test("what a mate still lacks: apps not given (with the one to give), a project for code, a routine for repeated work", () => {
  const conns = [{ id: "gh1", catalog: "github", enabled: true }];
  const job = "Every morning, check my email and fix failing CI";
  assert.deepEqual(missingFor(job, { apps: {}, projects: 0, routines: 0 }, conns), [
    { kind: "app", catalog: "gmail" },
    { kind: "app", catalog: "github", connection: "gh1" },
    { kind: "repo" },
    { kind: "schedule" },
  ]);
  assert.deepEqual(missingFor(job, { apps: { gh1: {} }, projects: 1, routines: 1 }, conns), [{ kind: "app", catalog: "gmail" }]);
  // Every app, as before apps were given one by one: none missing.
  assert.deepEqual(missingFor(job, { projects: 1, routines: 1 }, conns), []);
  assert.deepEqual(missingFor("", { apps: {} }, conns), []);
});

test("the directory entry request_app names: by name or id, else by its words", async () => {
  const { entryFor } = await import("../src/mate-setup.js");
  const cat = [
    { id: "gmail", name: "Gmail" },
    { id: "google-calendar", name: "Google Calendar" },
    { id: "github", name: "GitHub" },
    { id: "mailchimp", name: "Mailchimp" },
  ];
  assert.equal(entryFor(cat, "GitHub")?.id, "github");
  assert.equal(entryFor(cat, "google-calendar")?.id, "google-calendar");
  assert.equal(entryFor(cat, "my email")?.id, "gmail");
  assert.equal(entryFor(cat, "calendar")?.id, "google-calendar");
  assert.equal(entryFor(cat, "Mailchimp")?.id, "mailchimp");
  assert.equal(entryFor(cat, "Notion"), undefined);
  assert.equal(entryFor(cat, ""), undefined);
});
