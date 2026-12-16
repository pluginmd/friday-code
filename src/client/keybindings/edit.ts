// What only Settings and the shortcut list need: the names of the actions, how a key is written, recording one, the check for two
// actions on one key, and the person's rules as a file. Kept out of model.ts so the first screen doesn't carry it.

import { isMacPlatform, shortcutKeyFromEvent, type KeybindingShortcut, type ShortcutEventLike, type ShortcutKeyboardLayoutMap } from "./match.js";
import { ACTION_BY_ID, ACTIONS, DEFAULT_RULES, MAX_RULES, chord, compile, parseShortcut, type ActionDef, type Compiled, type KeyRule } from "./model.js";
import { parseWhen } from "./when.js";
import { whenCanOverlap } from "./when-overlap.js";

export type KeyGroup = "Anywhere" | "Session" | "Panels" | "Tabs" | "Agents" | "Message box";
export const GROUPS: KeyGroup[] = ["Anywhere", "Session", "Message box", "Panels", "Tabs", "Agents"];

export interface ActionInfo extends ActionDef {
  label: string;
  group: KeyGroup;
  /** More words the search matches. */
  words?: string;
}

const NAMES: Record<string, [KeyGroup, string, string?]> = {
  "palette.toggle": ["Anywhere", "Command palette", "search sessions pages settings"],
  "search.toggle": ["Anywhere", "Search sessions and what was said in them"],
  "thread.new": ["Anywhere", "New thread", "session chat"],
  "home.open": ["Anywhere", "Home"],
  "needs.open": ["Anywhere", "Everything waiting on you"],
  "session.nextWaiting": ["Anywhere", "Next session that is waiting on you"],
  "session.recent": ["Anywhere", "Back to the session you were in before", "switch previous"],
  "sidebar.toggle": ["Anywhere", "Show or hide the sidebar"],
  "mode.swap": ["Anywhere", "Agents or the IDE", "code"],
  "ide.openFolder": ["Anywhere", "Open a folder in the IDE"],
  "shortcuts.open": ["Anywhere", "Show the shortcut list", "help keys"],
  "chat.find": ["Session", "Find in the chat"],
  "doc.toggle": ["Session", "Show or hide the document"],
  "needs.next": ["Session", "The next thing an agent is waiting on you for"],
  "session.window": ["Session", "Open this session in its own window"],
  "history.toggle": ["Session", "History"],
  "composer.focus": ["Message box", "Jump to the message box"],
  "composer.attach": ["Message box", "Attach files or photos", "upload image add"],
  "composer.stash": ["Message box", "Set the draft aside", "stash save later"],
  "composer.stash.pop": ["Message box", "Bring back the last draft set aside", "stash restore unstash"],
  "composer.mode": ["Message box", "Change the mode: Plan, Manual or Full access", "permissions access"],
  "composer.sendAndNext": ["Message box", "Send, then go to the next session that needs you", "next waiting"],
  "panel.overview": ["Panels", "Tasks"],
  "panel.files": ["Panels", "Changes"],
  "panel.terminal": ["Panels", "Terminal"],
  "panel.preview": ["Panels", "Browser"],
  "tab.new": ["Tabs", "New thread, or a new browser page"],
  "tab.close": ["Tabs", "Close the tab"],
  "tab.closeFiles": ["Tabs", "Close every file"],
  "tab.next": ["Tabs", "Next tab"],
  "tab.previous": ["Tabs", "Previous tab"],
  "tab.recent": ["Tabs", "The tab you used before"],
  "tab.details": ["Tabs", "The thread's Details tab"],
  "tab.splitRight": ["Tabs", "Split right"],
  "file.open": ["Tabs", "Open a file"],
  "agent.all": ["Agents", "Bring up all the agents"],
};

/** Every action with its name and group, in the order the table has them. */
export const ACTION_INFO: ActionInfo[] = ACTIONS.map((x) => {
  const goto = /^session\.goto\.(\d)$/.exec(x.id);
  const agent = /^agent\.(\d)$/.exec(x.id);
  const n = goto ? ([ "Anywhere", `Go to session ${goto[1]} in the sidebar`] as const) : agent ? (["Agents", `Bring up agent ${agent[1]}`] as const) : NAMES[x.id];
  return { ...x, group: n![0], label: n![1], ...(n![2] ? { words: n![2] } : {}) };
});
export const INFO_BY_ID: ReadonlyMap<string, ActionInfo> = new Map(ACTION_INFO.map((x) => [x.id, x]));

// ── How a key is written ────────────────────────────────────────────────────────────────────────────────────────────────

const GLYPHS: Record<string, string> = { arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→", enter: "↵", escape: "Esc", tab: "Tab", backspace: "⌫", delete: "Del", " ": "Space" };

/** The keys of a shortcut as this keyboard names them: ⌘ ⇧ ⌥ ⌃ on a Mac, Ctrl and Shift and Alt elsewhere. */
export function shortcutLabels(shortcut: KeybindingShortcut, isMac: boolean): string[] {
  const out: string[] = [];
  const ctrl = shortcut.ctrlKey || (shortcut.modKey && !isMac);
  const meta = shortcut.metaKey || (shortcut.modKey && isMac);
  if (isMac) {
    if (ctrl) out.push("⌃");
    if (shortcut.altKey) out.push("⌥");
    if (shortcut.shiftKey && shortcut.key !== "?") out.push("⇧");
    if (meta) out.push("⌘");
  } else {
    if (ctrl) out.push("Ctrl");
    if (shortcut.altKey) out.push("Alt");
    if (shortcut.shiftKey && shortcut.key !== "?") out.push("Shift");
    if (meta) out.push("Win");
  }
  out.push(GLYPHS[shortcut.key] ?? (/^f\d+$/.test(shortcut.key) || shortcut.key.length === 1 ? shortcut.key.toUpperCase() : shortcut.key));
  return out;
}

/** A rule's key as one string, for a title or a screen reader: "Ctrl+Shift+K". */
export function shortcutText(value: string, isMac: boolean): string {
  const s = parseShortcut(value);
  if (!s) return value;
  const l = shortcutLabels(s, isMac);
  return isMac ? l.join("") : l.join("+");
}

const MODIFIER_KEYS = new Set(["control", "shift", "alt", "meta", "altgraph", "os", "capslock", "dead", "process", "unidentified"]);

/**
 * The rule key for a key the person just pressed, for the recorder. Null for a modifier on its own. On a Mac Cmd is `mod` and Ctrl
 * stays `ctrl`; elsewhere Ctrl is `mod` and the Windows key is `meta`.
 */
export function recordShortcut(event: ShortcutEventLike, platform: string, layout?: ShortcutKeyboardLayoutMap): string | null {
  if (MODIFIER_KEYS.has(event.key.toLowerCase())) return null;
  const mac = isMacPlatform(platform);
  const key = shortcutKeyFromEvent(event, mac && event.altKey ? layout : undefined);
  const parts: string[] = [];
  if (mac ? event.metaKey : event.ctrlKey) parts.push("mod");
  if (mac ? event.ctrlKey : event.metaKey) parts.push(mac ? "ctrl" : "meta");
  if (event.altKey) parts.push("alt");
  if (event.shiftKey) parts.push("shift");
  parts.push(key === " " ? "space" : key);
  return parts.join("+");
}

// ── Conflicts ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Conflict {
  command: string;
  other: string;
  key: string;
}

function chordRule(s: KeybindingShortcut): string {
  return [s.modKey && "mod", s.metaKey && "cmd", s.ctrlKey && "ctrl", s.altKey && "alt", s.shiftKey && "shift", s.key === " " ? "space" : s.key].filter(Boolean).join("+");
}

/**
 * Two actions on one chord that can both apply at once, where at least one is the person's own rule: what they just bound has
 * taken the chord from the other. Two of the table's own that share a chord are meant to (they apply in different places).
 */
export function findConflicts(rules: readonly Compiled[], isMac: boolean): Conflict[] {
  const out: Conflict[] = [];
  for (let i = 0; i < rules.length; i++) {
    for (let j = i + 1; j < rules.length; j++) {
      const x = rules[i]!;
      const y = rules[j]!;
      if (x.command === y.command || (!x.user && !y.user)) continue;
      if (chord(x.shortcut, isMac) !== chord(y.shortcut, isMac) || !whenCanOverlap(x.whenAst, y.whenAst)) continue;
      const key = shortcutText(chordRule(x.shortcut), isMac);
      out.push({ command: x.command, other: y.command, key }, { command: y.command, other: x.command, key });
    }
  }
  return out;
}

/** The actions a new key would take over, for the recorder to say before the key is kept. */
export function conflictsWith(candidate: KeyRule, rules: readonly Compiled[], isMac: boolean): string[] {
  const c = compile(candidate, true);
  if (!c) return [];
  return [...new Set(rules.filter((r) => r.command !== candidate.command && chord(r.shortcut, isMac) === chord(c.shortcut, isMac) && whenCanOverlap(r.whenAst, c.whenAst)).map((r) => r.command))];
}

// ── The person's rules, as a file ───────────────────────────────────────────────────────────────────────────────────────

/** Whether these rules say what the table says for the action, so they are not kept as a change. */
export function sameAsDefault(command: string, rules: readonly KeyRule[]): boolean {
  const def = DEFAULT_RULES.filter((r) => r.command === command);
  if (def.length !== rules.length) return false;
  return def.every((d) => rules.some((r) => r.key === d.key && (r.when ?? "") === (d.when ?? "")));
}

/** Rules from text (an imported file): the good ones, and what was wrong with the others. */
export function readFile(text: string): { rules: KeyRule[]; errors: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { rules: [], errors: ["That isn't JSON."] };
  }
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as { rules?: unknown }).rules) ? (raw as { rules: unknown[] }).rules : null;
  if (!list) return { rules: [], errors: ["Expected a list of rules, each with a key and a command."] };
  const rules: KeyRule[] = [];
  const errors: string[] = [];
  list.forEach((item, i) => {
    const at = `Rule ${i + 1}`;
    if (!item || typeof item !== "object") return void errors.push(`${at} isn't a rule.`);
    const { key, command, when } = item as Record<string, unknown>;
    if (typeof command !== "string" || !ACTION_BY_ID.has(command)) return void errors.push(`${at}: "${String(command)}" isn't an action.`);
    if (typeof key !== "string" || (key !== "" && !parseShortcut(key))) return void errors.push(`${at}: "${String(key)}" isn't a key.`);
    if (when !== undefined && (typeof when !== "string" || (when.trim() !== "" && !parseWhen(when)))) return void errors.push(`${at}: the when for ${command} can't be read.`);
    rules.push({ key, command, ...(typeof when === "string" && when.trim() ? { when: when.trim() } : {}) });
  });
  if (rules.length > MAX_RULES) return { rules: rules.slice(-MAX_RULES), errors: [...errors, `Only the last ${MAX_RULES} rules were kept.`] };
  return { rules, errors };
}

/** The person's rules as they are kept: those that say what the table says drop out. */
export function keepChanges(rules: readonly KeyRule[]): KeyRule[] {
  const by = new Map<string, KeyRule[]>();
  for (const r of rules) by.set(r.command, [...(by.get(r.command) ?? []), r]);
  return rules.filter((r) => !sameAsDefault(r.command, by.get(r.command) ?? []));
}
