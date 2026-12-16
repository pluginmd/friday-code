import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTIONS, DEFAULT_RULES, effectiveRules, parseShortcut, resolveAction, matchingRules, type KeyRule } from "../src/client/keybindings/model.js";
import { conflictsWith, findConflicts, keepChanges, readFile as readRules, recordShortcut, shortcutLabels, shortcutText } from "../src/client/keybindings/edit.js";
import { evalWhen, parseWhen } from "../src/client/keybindings/when.js";
import { whenCanOverlap } from "../src/client/keybindings/when-overlap.js";

type Ev = { key: string; code?: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean };
const ev = (e: Ev) => ({ key: e.key, code: e.code, metaKey: !!e.metaKey, ctrlKey: !!e.ctrlKey, shiftKey: !!e.shiftKey, altKey: !!e.altKey });
const MAC = "MacIntel";
const WIN = "Win32";
/** A context where nothing is focused, in the open-source edition. */
const base = { isMac: true, isLocal: true, isDesktop: true, inSession: true, inCode: false, composerFocus: false, terminalFocus: false, editorFocus: false, editableFocus: false, sidePanelOpen: false, sessionRunning: false, modalOpen: false };
const defaults = effectiveRules([]);
const act = (e: Ev, platform = MAC, ctx: Partial<typeof base> = {}, rules = defaults) => resolveAction(ev(e), { ...base, isMac: platform === MAC, ...ctx }, rules, platform);

test("the table: every rule parses and every action has an id once", () => {
  assert.equal(new Set(ACTIONS.map((a) => a.id)).size, ACTIONS.length);
  for (const r of DEFAULT_RULES) {
    assert.ok(parseShortcut(r.key), `key ${r.key}`);
    if (r.when) assert.ok(parseWhen(r.when), `when ${r.when}`);
  }
  assert.equal(defaults.length, DEFAULT_RULES.length);
});

test("the table keeps the keys the app had before it", () => {
  // The hard-coded keys of App.tsx, TabGroups, ChatFind and SessionView, by the chord a person presses on a Mac.
  const mac: [string, Ev, string, Partial<typeof base>?][] = [
    ["palette.toggle", { key: "k", metaKey: true }, "palette.toggle"],
    ["palette.toggle", { key: "p", metaKey: true, shiftKey: true }, "palette.toggle"],
    ["search.toggle", { key: "f", metaKey: true, shiftKey: true }, "search.toggle"],
    ["sidebar.toggle", { key: "b", metaKey: true }, "sidebar.toggle"],
    ["doc.toggle", { key: ".", metaKey: true }, "doc.toggle"],
    ["thread.new", { key: "n", metaKey: true }, "thread.new"],
    ["home.open", { key: "h", metaKey: true, shiftKey: true }, "home.open"],
    ["session.nextWaiting", { key: "u", metaKey: true, shiftKey: true }, "session.nextWaiting"],
    ["mode.swap", { key: "e", metaKey: true }, "mode.swap"],
    ["ide.openFolder", { key: "o", metaKey: true }, "ide.openFolder", { inCode: true }],
    ["session.recent", { key: "Tab", ctrlKey: true }, "session.recent"],
    ["session.recent", { key: "Tab", ctrlKey: true, shiftKey: true }, "session.recent"],
    ["session.goto.3", { key: "¡", code: "Digit3", metaKey: true, altKey: true }, "session.goto.3"],
    ["shortcuts.open", { key: "?", code: "Slash", shiftKey: true }, "shortcuts.open"],
    ["composer.focus", { key: "/", code: "Slash" }, "composer.focus"],
    ["chat.find", { key: "f", metaKey: true }, "chat.find"],
    ["needs.next", { key: "j", metaKey: true }, "needs.next"],
    ["session.window", { key: "n", metaKey: true, shiftKey: true }, "session.window"],
    ["panel.terminal", { key: "3", metaKey: true }, "panel.terminal"],
    ["tab.close", { key: "w", metaKey: true }, "tab.close"],
    ["tab.closeFiles", { key: "∑", code: "KeyW", metaKey: true, altKey: true }, "tab.closeFiles"],
    ["tab.next", { key: "}", code: "BracketRight", metaKey: true, shiftKey: true }, "tab.next"],
    ["tab.previous", { key: "{", code: "BracketLeft", metaKey: true, shiftKey: true }, "tab.previous"],
    ["tab.splitRight", { key: "\\", code: "Backslash", metaKey: true }, "tab.splitRight"],
    ["tab.new", { key: "t", metaKey: true }, "tab.new"],
    ["file.open", { key: "p", metaKey: true }, "file.open"],
    ["tab.details", { key: "i", metaKey: true }, "tab.details"],
    ["agent.2", { key: "2", ctrlKey: true }, "agent.2"],
    ["agent.all", { key: "0", ctrlKey: true }, "agent.all"],
  ];
  for (const [name, e, want, ctx] of mac) {
    // ctrl+tab is both a tab and a session action: the winning rule is whichever the table lists last, and both are answered by the dispatcher in turn.
    const hits = matchingRules(ev(e), { ...base, ...ctx }, defaults, MAC).map((r) => r.command);
    assert.ok(hits.includes(want), `${name}: ${JSON.stringify(e)} -> ${hits.join(",")}`);
  }
  // Off a Mac the same actions are on Ctrl, and the agents on Alt.
  assert.equal(act({ key: "k", ctrlKey: true }, WIN), "palette.toggle");
  assert.equal(act({ key: "w", ctrlKey: true }, WIN), "tab.close");
  assert.equal(act({ key: "2", altKey: true, code: "Digit2" }, WIN), "agent.2");
  assert.equal(act({ key: "k", metaKey: true }, WIN), null);
});

test("Cmd and Ctrl are the platform's own", () => {
  assert.equal(act({ key: "k", ctrlKey: true }, MAC), null, "Ctrl+K is the terminal's on a Mac");
  assert.equal(act({ key: "b", ctrlKey: true }, WIN), "sidebar.toggle");
  assert.deepEqual(shortcutLabels(parseShortcut("mod+shift+k")!, true), ["⇧", "⌘", "K"]);
  assert.deepEqual(shortcutLabels(parseShortcut("mod+shift+k")!, false), ["Ctrl", "Shift", "K"]);
  assert.equal(shortcutText("mod+shift+k", false), "Ctrl+Shift+K");
  assert.equal(shortcutText("shift+?", true), "?");
});

test("a when clause gates a key where the focus is", () => {
  const rules = effectiveRules([{ command: "tab.close", key: "mod+w", when: "!terminalFocus" }]);
  assert.equal(act({ key: "w", metaKey: true }, MAC, {}, rules), "tab.close");
  assert.equal(act({ key: "w", metaKey: true }, MAC, { terminalFocus: true }, rules), null);
  // "/" and "?" are for when nothing is being typed.
  assert.equal(act({ key: "/", code: "Slash" }, MAC, { editableFocus: true }), null);
  assert.equal(act({ key: "?", code: "Slash", shiftKey: true }, MAC, { editableFocus: true }), null);
  // Edition and platform gates: Home is the open-source edition's, Needs you is the hosted one's.
  assert.equal(act({ key: "h", metaKey: true, shiftKey: true }, MAC, { isLocal: false }), "history.toggle");
  assert.equal(act({ key: "y", metaKey: true, shiftKey: true }, MAC, { isLocal: true }), null);
  assert.equal(act({ key: "e", metaKey: true }, MAC, { isLocal: false }), null);
});

test("a person's rule replaces the action's own keys, and the last rule wins", () => {
  const rules = effectiveRules([{ command: "sidebar.toggle", key: "mod+shift+l" }]);
  assert.equal(act({ key: "l", metaKey: true, shiftKey: true }, MAC, {}, rules), "sidebar.toggle");
  assert.equal(act({ key: "b", metaKey: true }, MAC, {}, rules), null, "its own keys are gone");
  // Taking another action's key: the new rule wins, and it is a conflict.
  const taken = effectiveRules([{ command: "thread.new", key: "mod+k" }]);
  assert.equal(act({ key: "k", metaKey: true }, MAC, {}, taken), "thread.new");
  const clash = findConflicts(taken, true);
  assert.deepEqual(clash.map((c) => [c.command, c.other]).sort(), [["palette.toggle", "thread.new"], ["thread.new", "palette.toggle"]]);
  // An empty key unbinds.
  const gone = effectiveRules([{ command: "doc.toggle", key: "" }]);
  assert.equal(act({ key: ".", metaKey: true }, MAC, {}, gone), null);
  // Rules for actions that don't exist, and keys that can't be read, are left out.
  assert.equal(effectiveRules([{ command: "nope", key: "mod+q" }, { command: "doc.toggle", key: "mod+" }]).length, defaults.length - 1);
});

test("conflicts: the table's own shared keys are not, a person's are, and exclusive places don't overlap", () => {
  assert.deepEqual(findConflicts(defaults, true), []);
  assert.deepEqual(findConflicts(defaults, false), []);
  // Same chord spelled two ways.
  const a = effectiveRules([{ command: "thread.new", key: "cmd+k" }]);
  assert.equal(findConflicts(a, true).length, 2);
  assert.equal(findConflicts(a, false).length, 0, "Cmd is the Windows key off a Mac");
  // Two places that can't both be focused.
  const apart = effectiveRules([{ command: "thread.new", key: "mod+k", when: "terminalFocus" }, { command: "palette.toggle", key: "mod+k", when: "composerFocus" }]);
  assert.deepEqual(findConflicts(apart, true), []);
  const together = effectiveRules([{ command: "thread.new", key: "mod+k", when: "!terminalFocus" }, { command: "palette.toggle", key: "mod+k", when: "composerFocus" }]);
  assert.equal(findConflicts(together, true).length, 2);
  // What a new key would take.
  assert.deepEqual(conflictsWith({ command: "doc.toggle", key: "mod+n" }, defaults, true), ["thread.new"]);
  assert.deepEqual(conflictsWith({ command: "doc.toggle", key: "mod+shift+9" }, defaults, true), []);
});

test("when expressions", () => {
  const t = (src: string, ctx: Record<string, boolean>) => evalWhen(parseWhen(src)!, ctx);
  assert.equal(t("a && b", { a: true, b: true }), true);
  assert.equal(t("a && !b", { a: true, b: true }), false);
  assert.equal(t("a || (b && !c)", { b: true }), true);
  assert.equal(t("!!a", { a: true }), true);
  assert.equal(t("unknown", {}), false, "a name nothing set is false");
  for (const bad of ["", "&&", "a &&", "(a", "a b", "a & b", "!"]) assert.equal(parseWhen(bad), null, bad);
  assert.equal(parseWhen("(".repeat(70) + "a" + ")".repeat(70)), null, "too deep");
  assert.equal(whenCanOverlap(parseWhen("terminalFocus")!, parseWhen("composerFocus")!), false);
  assert.equal(whenCanOverlap(parseWhen("composerFocus")!, parseWhen("!editableFocus")!), false);
  assert.equal(whenCanOverlap(parseWhen("a")!, undefined), true);
});

test("recording a key", () => {
  assert.equal(recordShortcut(ev({ key: "k", metaKey: true }), MAC), "mod+k");
  assert.equal(recordShortcut(ev({ key: "k", ctrlKey: true }), MAC), "ctrl+k");
  assert.equal(recordShortcut(ev({ key: "k", ctrlKey: true }), WIN), "mod+k");
  assert.equal(recordShortcut(ev({ key: "k", metaKey: true }), WIN), "meta+k");
  assert.equal(recordShortcut(ev({ key: "Meta", metaKey: true }), MAC), null, "a modifier on its own");
  assert.equal(recordShortcut(ev({ key: "ArrowUp", altKey: true }), MAC), "alt+arrowup");
  assert.equal(recordShortcut(ev({ key: "π", code: "KeyP", altKey: true, metaKey: true }), MAC), "mod+alt+p");
  assert.equal(recordShortcut(ev({ key: " ", ctrlKey: true }), WIN), "mod+space");
  // What is recorded is what resolves.
  const rules = effectiveRules([{ command: "doc.toggle", key: recordShortcut(ev({ key: "π", code: "KeyP", altKey: true, metaKey: true }), MAC)! }]);
  assert.equal(act({ key: "π", code: "KeyP", altKey: true, metaKey: true }, MAC, {}, rules), "doc.toggle");
});

test("rules from a file", () => {
  const ok = readRules(JSON.stringify([{ key: "mod+k", command: "thread.new", when: "!terminalFocus" }, { key: "", command: "doc.toggle" }]));
  assert.equal(ok.errors.length, 0);
  assert.equal(ok.rules.length, 2);
  const bad = readRules(JSON.stringify([{ key: "mod+k", command: "nope" }, { key: "mod+", command: "thread.new" }, { key: "mod+j", command: "thread.new", when: "&&" }, 3, { key: "mod+q", command: "doc.toggle" }]));
  assert.equal(bad.rules.length, 1);
  assert.equal(bad.errors.length, 4);
  assert.equal(readRules("{").errors.length, 1);
  assert.equal(readRules(JSON.stringify({ rules: [{ key: "mod+q", command: "doc.toggle" }] })).rules.length, 1);
  assert.equal(readRules('"x"').rules.length, 0);
});

test("a rule that says what the table says is not kept as a change", () => {
  const own: KeyRule[] = [{ command: "palette.toggle", key: "mod+k" }, { command: "palette.toggle", key: "mod+shift+p" }];
  assert.deepEqual(keepChanges(own), []);
  assert.equal(keepChanges(own.slice(0, 1)).length, 1);
  assert.equal(keepChanges([{ command: "thread.new", key: "mod+k" }]).length, 1);
});
