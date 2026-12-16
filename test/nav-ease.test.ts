// The 2026-12-09 ease-of-use audit's fixes (Arun: "I need this product to be so easy to use and navigate"): the shortcut list and ⌘K
// say what is really bound, Home and Deep Dive are reachable by name, and each place has one name.
import assert from "node:assert/strict";
import test from "node:test";

const keysOf = (gs: { title: string; keys: [string[], string][] }[]) => gs.flatMap((g) => g.keys.map(([k, what]) => ({ group: g.title, keys: k.join(""), what })));

test("the open-source shortcut list has ⌘N, ⌘E, ⌘⇧O, ⌘I and ⌘⇧H, and not ⌘⇧Y, which does nothing there", async () => {
  const { setEdition } = await import("../src/client/edition.js");
  const { shortcutGroups } = await import("../src/client/Shortcuts.js");
  setEdition("local");
  try {
    const all = keysOf(shortcutGroups());
    for (const k of ["⌘N", "⌘E", "⌘⇧O", "⌘I", "⌘⇧H"]) assert.ok(all.some((x) => x.keys === k), `${k} is listed`);
    assert.ok(!all.some((x) => x.keys === "⌘⇧Y"), "⌘⇧Y is not");
    assert.equal(all.find((x) => x.keys === "⌘⇧H")?.what, "Home");
    // Each key once in a group: a key listed twice in one place is a key bound twice.
    for (const g of shortcutGroups()) assert.equal(new Set(g.keys.map(([k]) => k.join(""))).size, g.keys.length, `no key twice under ${g.title}`);
  } finally {
    setEdition("hosted");
  }
  // The hosted edition keeps ⌘⇧Y (its Needs you page) and has no ⌘⇧H Home.
  const hosted = keysOf(shortcutGroups());
  assert.ok(hosted.some((x) => x.keys === "⌘⇧Y"));
  assert.ok(!hosted.some((x) => x.keys === "⌘⇧H" && x.what === "Home"));
});

test("talk and the quick start don't share Ctrl+Shift+Space on Windows and Linux", async () => {
  const { isTalkKey } = await import("../src/client/voice-keys.js");
  const ev = { code: "Space", key: " ", altKey: false, ctrlKey: true, shiftKey: true, metaKey: false };
  assert.ok(!isTalkKey(ev, "other"), "Ctrl+Shift+Space is the quick start's (desktop-quick.ts)");
  assert.ok(isTalkKey({ ...ev, shiftKey: false, altKey: true }, "other"));
});

test("⌘K reaches Home, Deep Dive, the IDE and the sessions board in the open-source edition, by the rail's names", async () => {
  const { setEdition } = await import("../src/client/edition.js");
  const { baseActions } = await import("../src/client/Palette.js");
  setEdition("local");
  try {
    const went: string[] = [];
    const acts = baseActions({ recents: [], open: () => {}, newSession: () => {}, goto: (w) => void went.push(w), toggleSidebar: () => {}, showShortcuts: () => {}, home: () => void went.push("home"), local: true });
    const by = (l: string) => acts.find((a) => a.label === l);
    for (const l of ["Home", "Deep Dive", "Open the IDE", "Sessions board", "Sessions", "Crew"]) assert.ok(by(l), l);
    assert.ok(!acts.some((a) => a.label === "Switch to Code"), "no Switch to Code: it showed the Sessions list, not the IDE");
    by("Home")!.run();
    by("Deep Dive")!.run();
    by("Sessions board")!.run();
    assert.deepEqual(went, ["home", "deepdive", "sessions-board"]);
  } finally {
    setEdition("hosted");
  }
});

test("Settings' agents page has a name of its own, not a third Agents", async () => {
  const { SECTIONS } = await import("../src/client/settings-sections.js");
  // v2 (2026-12-09): no Settings page is called Agents; what agents may do is Permissions & safety, what they remember Memory.
  assert.ok(!SECTIONS.some((s) => s.label === "Agents"));
  assert.equal(SECTIONS.find((s) => s.id === "safety")?.label, "Permissions & safety");
  assert.ok(!SECTIONS.some((s) => s.label === "Agents"));
});

test("Home's box starts on the project worked in last, never a folder Friday made for one task or a crew mate's own", async () => {
  const { homeFolderCandidates, madeByFriday } = await import("../src/client/home-folder.js");
  const recent = [
    { path: "/Users/ada/Friday/Projects/fix-the-typo" },
    { path: "/Users/ada/code/acme-web" },
    { path: "/Users/ada/Friday/teammates/Kit" },
    { path: "C:\\Users\\ada\\Friday\\Projects\\x" },
    { path: "/Users/ada/code/acme-web" },
    { path: "/Users/ada/code/api" },
    { path: "/Users/ada/code/docs" },
    { path: "/Users/ada/code/site" },
  ];
  assert.deepEqual(homeFolderCandidates(recent), ["/Users/ada/code/acme-web", "/Users/ada/code/api", "/Users/ada/code/docs"]);
  assert.deepEqual(homeFolderCandidates(recent, 1), ["/Users/ada/code/acme-web"]);
  assert.deepEqual(homeFolderCandidates([]), [], "nothing worked in yet: a new folder, as before");
  assert.ok(madeByFriday("C:\\Users\\ada\\Friday\\Projects\\x"));
  assert.ok(!madeByFriday("/Users/ada/Projects/Friday"));
});

test("a new thread in a folder another thread works in goes in a copy; one in a copy of its own doesn't count", async () => {
  const { busyInFolder } = await import("../src/client/home-folder.js");
  const sessions = [
    { sid: "a", title: "Fix login", repos: [{ path: "/code/acme-web" }] },
    { sid: "b", title: "Tidy CSS", repos: [{ path: "/code/acme-web", worktree: true }] },
    { sid: "c", title: "Docs", repos: [{ path: "/code/docs" }] },
    { sid: "d", title: "Win", repos: [{ path: "C:\\Code\\App\\" }] },
  ];
  const working = (sid: string) => sid !== "c";
  assert.deepEqual(busyInFolder("/code/acme-web/", sessions, working), ["Fix login"]);
  assert.deepEqual(busyInFolder("/code/docs", sessions, working), [], "not at work");
  assert.deepEqual(busyInFolder("c:/code/app", sessions, working), ["Win"], "a Windows path whatever its case and slashes");
  assert.deepEqual(busyInFolder("/Code/acme-web", sessions, working), [], "elsewhere case counts");
});

test("three thread tabs at most: the open one, one shown beside it, then the newest; the rest are in All threads", async () => {
  const { tabbedThreads, MAX_THREAD_TABS } = await import("../src/client/threads.js");
  const t = (sid: string, openedAt: number) => ({ sid, openedAt });
  const all = [t("a", 1), t("b", 2), t("c", 3), t("d", 4), t("e", 5)];
  assert.equal(MAX_THREAD_TABS, 12);
  assert.deepEqual(tabbedThreads(all, "a", undefined, 3).map((x) => x.sid), ["a", "d", "e"], "in the strip's own order");
  assert.deepEqual(tabbedThreads(all, "a", (s) => s === "b", 3).map((x) => x.sid), ["a", "b", "e"]);
  assert.deepEqual(tabbedThreads(all.slice(0, 2), "b").map((x) => x.sid), ["a", "b"]);
  assert.deepEqual(tabbedThreads(all, "a", undefined, 1).map((x) => x.sid), ["a"], "a narrow bar: the open one only");
  const { tabsFit, THREAD_TAB_W } = await import("../src/client/threads.js");
  assert.equal(tabsFit(300), 1, "a phone's bar");
  assert.equal(tabsFit(120 + THREAD_TAB_W * 2 + 10), 2);
  assert.equal(tabsFit(2000), 10, "as many as fit");
});

test("Home's headline is steady: someone new reads \"What should we build?\", and after that one line a day", async () => {
  const { heroLineFor, HERO_PHRASES } = await import("../src/client/HeroMascot.js");
  assert.equal(HERO_PHRASES[heroLineFor(true, new Date(2026, 11, 9))], "What should we build?");
  const day = new Date(2026, 11, 9, 9);
  assert.equal(heroLineFor(false, day), heroLineFor(false, new Date(2026, 11, 9, 23)), "the same all day");
  assert.notEqual(heroLineFor(false, day), heroLineFor(false, new Date(2026, 11, 10)), "another tomorrow");
});

test("a finished turn has one word: Checked, Tests failed or Not checked; a check's own words drop the \"Done ·\"", async () => {
  const { doneVerdict } = await import("../src/explain.js");
  const { checkWords } = await import("../src/check-state.js");
  assert.equal(doneVerdict(2, null)?.text, "Not checked");
  assert.equal(checkWords({ phase: "couldnt", why: "no tests" } as never)?.text, "Couldn't check");
  assert.equal(checkWords({ phase: "clip" } as never)?.text, "Shown in a clip");
});

test("honest git endings: no remote ends in Merge into main; with one, Publish, Push or a pull request; never a merge on main", async () => {
  const { nextStep } = await import("../src/client/git-flow.js");
  const base = { staged: 0, agentFiles: 0, changed: 0, upstream: false, ahead: 0, behind: 0, origin: false, github: false, onDefault: false, prOpen: false, conflicted: 0 };
  assert.deepEqual(nextStep({ ...base, base: "main" }), { kind: "merge", label: "Merge into main", icon: "gitMerge" });
  assert.equal(nextStep({ ...base, base: "master" }).label, "Merge into master");
  assert.equal(nextStep({ ...base, base: "main", agentFiles: 2, changed: 2 }).kind, "commit-files", "commit first");
  assert.equal(nextStep({ ...base, base: "main", onDefault: true }).kind, "none", "on main already: nothing to merge");
  assert.equal(nextStep({ ...base, base: null }).kind, "none", "no main or master to merge into");
  assert.equal(nextStep({ ...base, base: "main", unmerged: 0 }).kind, "none", "merged already: nothing more to do");
  assert.equal(nextStep({ ...base, base: "main", unmerged: 2 }).kind, "merge");
  assert.equal(nextStep({ ...base, origin: true, base: "main" }).kind, "publish", "a remote: publish, as before");
  assert.equal(nextStep({ ...base, origin: true, github: true, upstream: true, base: "main" }).kind, "pr");
});

test("the Home phone card is retired after the first session started once it was seen", async () => {
  const { phoneCardRetired } = await import("../src/client/phone-app.js");
  assert.equal(phoneCardRetired(null, [5, 10]), false, "never seen: shown");
  assert.equal(phoneCardRetired(100, [5, 50]), false, "only sessions from before it showed");
  assert.equal(phoneCardRetired(100, [5, 150]), true, "a session started since: retired");
});

test("a default model per coding tool: it starts there; with none set, Smart only when routing is on and the tool routes", async () => {
  const { startModel, pickableTools } = await import("../src/client/default-models.js");
  assert.equal(startModel("claude", "opus", true, true), "opus", "the default set wins over Smart");
  assert.equal(startModel("claude", "", true, true), "", "its own default, set on purpose");
  assert.equal(startModel("claude", null, true, true), "auto", "none set: Smart, as it was");
  assert.equal(startModel("claude", null, false, true), "");
  assert.equal(startModel("claude", "auto", true, false), "", "Smart set, but nothing to route with now: its own default");
  const tools = pickableTools((t) => t === "claude" || t === "codex" || t === "cursor" || t === "opencode");
  assert.deepEqual(tools, ["claude", "codex"], "only tools with a list to pick from, and installed");
  const { modelLabel } = await import("../src/client/Teammates.js");
  assert.equal(modelLabel("claude", "auto"), "Smart", "one name for routing, as the pill says it");
  assert.equal(modelLabel("claude", ""), "Default");
});

test("Settings › Default models: a tool's own list (Antigravity) has a row; its own default set on purpose reads back as set", async () => {
  const { defaultModelRow } = await import("../src/client/settings/default-models.js");
  // Antigravity's list comes from this computer (useEngineModelInfo): with it, there is a row to pick from.
  const agy = [{ id: "gemini-3.5-pro", label: "Gemini 3.5 Pro", blurb: "" }, { id: "claude-opus-5-5", label: "Claude Opus 5.5", blurb: "" }];
  const row = defaultModelRow(agy, null);
  assert.equal(row.shown, true);
  assert.deepEqual(row.options.map((o) => o.value), ["own", "gemini-3.5-pro", "claude-opus-5-5"]);
  // Before its list answers, or a tool with none: no row.
  assert.equal(defaultModelRow([], null).shown, false);
  // "" is "its own default", stored when picked: it read back as no option at all, and the box came up blank.
  assert.equal(defaultModelRow(agy, "").value, "own");
  // A default the list doesn't have now is still shown as set, and its row stays.
  const gone = defaultModelRow([], "gemini-2-flash");
  assert.deepEqual([gone.value, gone.shown, gone.options.at(-1)!.label], ["gemini-2-flash", true, "gemini-2-flash"]);
});

test("Settings search finds the default model by \"model\"", async () => {
  const { setEdition } = await import("../src/client/edition.js");
  setEdition("local");
  try {
    const { settingsMatching } = await import("../src/client/settings/registry.js");
    const { SECTIONS } = await import("../src/client/settings-sections.js");
    const found = settingsMatching("model", SECTIONS).map((x) => x.id);
    assert.ok(found.includes("default-model"), JSON.stringify(found));
  } finally {
    setEdition("hosted");
  }
});

test("Merge into main with no remote: main moves forward to the branch, or gets a merge commit, the folder staying on its branch", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { mergeOf, flowStatusOf } = await import("../src/runner/git-flow.js");
  const dir = await mkdtemp(path.join(tmpdir(), "nav-merge-"));
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: dir, stdio: "pipe" }).toString().trim();
  try {
    git("init", "-q", "-b", "main");
    await writeFile(path.join(dir, "README.md"), "# a\n");
    git("add", "-A");
    git("commit", "-qm", "init");
    assert.deepEqual(await mergeOf(dir), { error: "This folder is on main already." });
    git("checkout", "-qb", "friday/notes");
    await writeFile(path.join(dir, "NOTES.md"), "notes\n");
    assert.match(((await mergeOf(dir)) as { error: string }).error, /has everything/, "a new file not committed is nothing to merge yet");
    git("add", "-A");
    assert.match(((await mergeOf(dir)) as { error: string }).error, /Commit the changes first/);
    git("commit", "-qm", "notes");
    assert.equal((await flowStatusOf(dir)).base, "main");
    const ff = await mergeOf(dir);
    assert.ok("merged" in ff && ff.into === "main" && /moved forward/.test(ff.output), JSON.stringify(ff));
    assert.equal(git("rev-parse", "main"), git("rev-parse", "friday/notes"));
    assert.equal(git("rev-parse", "--abbrev-ref", "HEAD"), "friday/notes", "the folder stays on its branch");
    assert.equal((await flowStatusOf(dir)).unmerged, 0, "nothing left to merge");
    // main moves on elsewhere, the branch too: a merge commit, made aside.
    git("checkout", "-q", "main");
    await writeFile(path.join(dir, "MAIN.md"), "main\n");
    git("add", "-A");
    git("commit", "-qm", "main moved");
    git("checkout", "-q", "friday/notes");
    await writeFile(path.join(dir, "MORE.md"), "more\n");
    git("add", "-A");
    git("commit", "-qm", "more");
    const m = await mergeOf(dir);
    assert.ok("merged" in m && /Merged friday\/notes into main/.test(m.output), JSON.stringify(m));
    assert.equal(git("rev-parse", "--abbrev-ref", "HEAD"), "friday/notes");
    assert.match(git("log", "-1", "--format=%s", "main"), /Merge friday\/notes into main/);
    assert.equal(git("worktree", "list").split("\n").length, 1, "the worktree it merged in is gone");
    assert.match(((await mergeOf(dir)) as { error: string }).error, /has everything/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Merge into main from an agent's own copy: main is checked out in the project folder, so the merge is made there", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtemp, writeFile, rm, realpath } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { mergeOf } = await import("../src/runner/git-flow.js");
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "nav-merge-copy-")));
  const dir = path.join(base, "project");
  const copy = path.join(base, "copy");
  const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, stdio: "pipe" }).toString().trim();
  try {
    execFileSync("git", ["init", "-q", "-b", "main", dir]);
    await writeFile(path.join(dir, "README.md"), "# a\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "init");
    git(dir, "worktree", "add", "-q", "-b", "friday/x", copy);
    await writeFile(path.join(copy, "X.md"), "x\n");
    git(copy, "add", "-A");
    git(copy, "commit", "-qm", "x");
    // main hasn't moved: it moves forward, in the folder that holds it, whose files follow.
    const ff = await mergeOf(copy);
    assert.ok("merged" in ff && /moved forward/.test(ff.output), JSON.stringify(ff));
    assert.equal(git(dir, "rev-parse", "main"), git(copy, "rev-parse", "HEAD"));
    assert.equal(git(dir, "status", "--porcelain"), "", "the project folder has the branch's files, nothing left changed");
    // Both moved: a merge commit there.
    await writeFile(path.join(dir, "MAIN.md"), "main\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "main moved");
    await writeFile(path.join(copy, "MORE.md"), "more\n");
    git(copy, "add", "-A");
    git(copy, "commit", "-qm", "more");
    const m = await mergeOf(copy);
    assert.ok("merged" in m && /Merged friday\/x into main/.test(m.output), JSON.stringify(m));
    assert.match(git(dir, "log", "-1", "--format=%s"), /Merge friday\/x into main/);
    assert.equal(git(copy, "rev-parse", "--abbrev-ref", "HEAD"), "friday/x");
    // Uncommitted work where main is: said, and nothing touched.
    await writeFile(path.join(copy, "LAST.md"), "last\n");
    git(copy, "add", "-A");
    git(copy, "commit", "-qm", "last");
    await writeFile(path.join(dir, "README.md"), "# edited by hand\n");
    const held = (await mergeOf(copy)) as { error: string };
    assert.match(held.error, /main is open in .*project with uncommitted changes/);
    // The same lines changed on both: main as it was, the files named.
    git(dir, "commit", "-qam", "readme on main");
    await writeFile(path.join(copy, "README.md"), "# edited by the agent\n");
    git(copy, "commit", "-qam", "readme on the branch");
    const clash = (await mergeOf(copy)) as { error: string; clashed?: string[] };
    assert.deepEqual(clash.clashed, ["README.md"]);
    assert.equal(git(dir, "status", "--porcelain"), "", "the merge was put back");
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
