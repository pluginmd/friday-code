// Friday's keyboard shortcuts as data: every action with its default keys and the `when` it applies in, the person's own rules on
// top, and the resolver that says which action an event is. The model (rules with a key, a command and a `when`, last rule wins,
// an override replacing an action's defaults) follows T3 Code's (packages/shared/src/keybindings.ts), MIT License, Copyright (c)
// 2025 T3 Tools Inc.; the table is Friday's. No DOM in here, so it runs in a test. This is the part every screen loads: the
// names, the sentences and the editing live in edit.ts, which only Settings and the shortcut list load.

import { createKeybindingShortcutMatcher, type KeybindingShortcut, type ShortcutEventLike, type ShortcutKeyboardLayoutMap } from "./match.js";
import { evalWhen, parseWhen, type KeyContext, type WhenNode } from "./when.js";

export type { KeybindingShortcut, KeyContext, WhenNode };

/** One rule: a key, the action it runs, and where it applies. An empty `key` unbinds the action. */
export interface KeyRule {
  key: string;
  command: string;
  when?: string;
}

export interface ActionDef {
  id: string;
  /** The keys it has until they are changed. */
  rules: { key: string; when?: string }[];
  /** Keys of `rules` that only cover a keyboard layout (a "/" that takes Shift): in force, not listed. */
  quiet?: string[];
}

const nine = (f: (n: number) => ActionDef): ActionDef[] => Array.from({ length: 9 }, (_, i) => f(i + 1));
const a = (id: string, ...rules: ActionDef["rules"]): ActionDef => ({ id, rules });
const k = (key: string, when?: string) => ({ key, ...(when ? { when } : {}) });

export const ACTIONS: ActionDef[] = [
  a("palette.toggle", k("mod+k"), k("mod+shift+p")),
  a("search.toggle", k("mod+shift+f")),
  a("thread.new", k("mod+n")),
  a("home.open", k("mod+shift+h", "isLocal")),
  a("needs.open", k("mod+shift+y", "!isLocal")),
  a("session.nextWaiting", k("mod+shift+u")),
  a("session.recent", k("ctrl+tab"), k("ctrl+shift+tab")),
  a("sidebar.toggle", k("mod+b"), k("mod+shift+b")),
  a("mode.swap", k("mod+e", "isLocal")),
  a("ide.openFolder", k("mod+o", "isLocal && inCode")),
  ...nine((n) => a(`session.goto.${n}`, k(`mod+alt+${n}`))),
  a("chat.find", k("mod+f")),
  a("doc.toggle", k("mod+.")),
  a("needs.next", k("mod+j")),
  a("session.window", k("mod+shift+n")),
  a("history.toggle", k("mod+shift+h", "!isLocal")),
  // Where "/" takes Shift (a German keyboard) the second rule is the one that matches; on a US one Shift+/ is "?", and the rule after it,
  // later so it wins, is the shortcut list's.
  { ...a("composer.focus", k("/", "!editableFocus"), k("shift+/", "!editableFocus")), quiet: ["shift+/"] },
  a("shortcuts.open", k("shift+?", "!editableFocus")),
  // The message box's own (the slim composer, 2026-12-14): what its row's buttons did before they moved into the + menu. ⌘S as T3 Code,
  // ⌘U as Slack's attach. Send and go to next on ⌥⌘↵: ⇧⌘↵ maximizes a pane in a split (split-layout.tsx).
  a("composer.attach", k("mod+u", "composerFocus")),
  a("composer.stash", k("mod+s", "composerFocus")),
  a("composer.stash.pop", k("mod+shift+s", "composerFocus")),
  a("composer.sendAndNext", k("mod+alt+enter", "composerFocus")),
  a("composer.mode", k("mod+shift+m", "composerFocus")),
  a("panel.overview", k("mod+1")),
  a("panel.files", k("mod+2")),
  a("panel.terminal", k("mod+3")),
  a("panel.preview", k("mod+4")),
  a("tab.new", k("mod+t")),
  a("tab.close", k("mod+w")),
  a("tab.closeFiles", k("mod+alt+w")),
  a("tab.next", k("mod+shift+]")),
  a("tab.previous", k("mod+shift+[")),
  a("tab.recent", k("ctrl+tab")),
  a("tab.details", k("mod+i")),
  a("tab.splitRight", k("mod+\\")),
  a("file.open", k("mod+p")),
  // Where Alt and a digit type a symbol on a Mac, the agents go on Ctrl; elsewhere Ctrl and a digit are the panels' keys.
  ...nine((n) => a(`agent.${n}`, k(`ctrl+${n}`, "isMac"), k(`alt+${n}`, "!isMac"))),
  a("agent.all", k("ctrl+0", "isMac"), k("alt+0", "!isMac")),
];

export const ACTION_BY_ID: ReadonlyMap<string, ActionDef> = new Map(ACTIONS.map((x) => [x.id, x]));
export const MAX_RULES = 256;

export const DEFAULT_RULES: readonly KeyRule[] = ACTIONS.flatMap((x) => x.rules.map((r) => ({ key: r.key, command: x.id, ...(r.when ? { when: r.when } : {}) })));

// ── Keys ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function keyToken(token: string): string {
  if (token === "space") return " ";
  if (token === "esc") return "escape";
  return token;
}

/** "mod+shift+k" as a shortcut, or null when it isn't one. A key of "+" is written "mod++". */
export function parseShortcut(value: string): KeybindingShortcut | null {
  const tokens = value.toLowerCase().split("+").map((t) => t.trim());
  let trailing = 0;
  while (tokens[tokens.length - 1] === "") (trailing++, tokens.pop());
  if (trailing === 2) tokens.push("+");
  else if (trailing !== 0) return null;
  if (!tokens.length || tokens.some((t) => !t)) return null;
  let key: string | null = null;
  const s = { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, modKey: false };
  for (const token of tokens) {
    if (token === "cmd" || token === "meta") s.metaKey = true;
    else if (token === "ctrl" || token === "control") s.ctrlKey = true;
    else if (token === "shift") s.shiftKey = true;
    else if (token === "alt" || token === "option") s.altKey = true;
    else if (token === "mod") s.modKey = true;
    else {
      if (key !== null || /\s/.test(token)) return null;
      key = keyToken(token);
    }
  }
  return key === null ? null : { key, ...s };
}

// ── Rules ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Compiled {
  command: string;
  /** The rule's key as written ("mod+shift+k"). */
  key: string;
  shortcut: KeybindingShortcut;
  when?: string;
  whenAst?: WhenNode;
  /** From the person's own rules, not the table. */
  user: boolean;
}

export function compile(rule: KeyRule, user: boolean): Compiled | null {
  const shortcut = parseShortcut(rule.key);
  if (!shortcut) return null;
  if (rule.when === undefined || rule.when.trim() === "") return { command: rule.command, key: rule.key, shortcut, user };
  const whenAst = parseWhen(rule.when);
  return whenAst ? { command: rule.command, key: rule.key, shortcut, when: rule.when, whenAst, user } : null;
}

/**
 * What is in force: every action's own keys, except the actions the person has rules for, which have those instead (as VS Code and
 * T3 Code do), in an order where a later rule wins. A rule with no key unbinds its action.
 */
export function effectiveRules(overrides: readonly KeyRule[]): Compiled[] {
  const mine = overrides.filter((r) => ACTION_BY_ID.has(r.command));
  const changed = new Set(mine.map((r) => r.command));
  const out: Compiled[] = [];
  for (const r of DEFAULT_RULES) if (!changed.has(r.command)) (c => c && out.push(c))(compile(r, false));
  for (const r of mine) if (r.key) (c => c && out.push(c))(compile(r, true));
  return out.slice(-MAX_RULES);
}

/** Every rule that matches this event in this context, the one that wins first. */
export function matchingRules(event: ShortcutEventLike, ctx: KeyContext | Record<string, boolean>, rules: readonly Compiled[], platform: string, layout?: ShortcutKeyboardLayoutMap): Compiled[] {
  const matcher = createKeybindingShortcutMatcher(event, platform, layout);
  if (!matcher.keys.size) return [];
  const hits: Compiled[] = [];
  for (let i = rules.length - 1; i >= 0; i--) {
    const r = rules[i]!;
    if (matcher.matches(r.shortcut) && evalWhen(r.whenAst, ctx as Record<string, boolean>)) hits.push(r);
  }
  return hits;
}

/** The action an event is: the winning rule's. */
export function resolveAction(event: ShortcutEventLike, ctx: KeyContext | Record<string, boolean>, rules: readonly Compiled[], platform: string, layout?: ShortcutKeyboardLayoutMap): string | null {
  return matchingRules(event, ctx, rules, platform, layout)[0]?.command ?? null;
}

/** A shortcut with Cmd or Ctrl spelled out for this platform, so two spellings of one chord compare equal. */
export function chord(s: KeybindingShortcut, isMac: boolean): string {
  const meta = s.metaKey || (s.modKey && isMac);
  const ctrl = s.ctrlKey || (s.modKey && !isMac);
  return `${meta ? "m" : ""}${ctrl ? "c" : ""}${s.altKey ? "a" : ""}${s.shiftKey ? "s" : ""}:${s.key}`;
}
