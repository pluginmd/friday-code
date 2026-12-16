import { useEffect, useRef, useSyncExternalStore } from "react";
import { isLocal } from "../edition.js";
import { getMode } from "../ide/mode.js";
import { ACTION_BY_ID, effectiveRules, matchingRules, type Compiled, type KeyContext, type KeyRule } from "./model.js";
import { isMacPlatform, shortcutKeyFromEvent } from "./match.js";
import { CONTEXT_KEYS, evalWhen, type ContextKey } from "./when.js";

/**
 * The shortcut table at run time: the person's rules (kept with the other settings on this device), the one listener per phase that
 * turns a key into an action, and the screens that answer to actions. A screen says `useKeyAction("tab.close", handler)` and the
 * key it answers to is whatever the table says, so Settings can change it.
 */

const STORE_KEY = "mpa.keybindings";
const CHANGED = "friday:keybindings";

const platform = () => (typeof navigator === "undefined" ? "" : navigator.platform);
export const onMac = () => isMacPlatform(platform());

// ── The person's rules ──────────────────────────────────────────────────────────────────────────────────────────────────

let listening = false;
let saved: { text: string | null; rules: KeyRule[]; compiled: Compiled[] } | null = null;

function load() {
  // Read again only when something said the rules changed (this tab, or another window through "storage"), not on every key.
  if (saved && listening) return saved;
  if (!listening && typeof window !== "undefined") {
    listening = true;
    const drop = () => void (saved = null);
    addEventListener(CHANGED, drop);
    addEventListener("storage", drop);
  }
  let text: string | null = null;
  try {
    text = localStorage.getItem(STORE_KEY);
  } catch {
    // Blocked storage: the table's own keys.
  }
  if (saved && saved.text === text) return saved;
  let rules: KeyRule[] = [];
  try {
    const raw: unknown = text ? JSON.parse(text) : [];
    // Anything that isn't a rule is left out (effectiveRules drops the ones that can't be read).
    if (Array.isArray(raw)) rules = raw.filter((r): r is KeyRule => !!r && typeof r.command === "string" && typeof r.key === "string");
  } catch {
    // Not the rules: the table's own keys.
  }
  saved = { text, rules, compiled: effectiveRules(rules) };
  return saved;
}

export const getUserRules = (): KeyRule[] => load().rules;
export const getRules = (): Compiled[] => load().compiled;

/** Keeps these rules as they are (Settings drops the ones that say what the table says first: edit.ts keepChanges). Empty: back to the table. */
export function setUserRules(rules: KeyRule[]) {
  try {
    if (rules.length) localStorage.setItem(STORE_KEY, JSON.stringify(rules));
    else localStorage.removeItem(STORE_KEY);
  } catch {
    // A preference: losing it costs a rebind.
  }
  saved = null;
  dispatchEvent(new Event(CHANGED));
}

export function useUserRules(): KeyRule[] {
  return useSyncExternalStore(
    (cb) => (addEventListener(CHANGED, cb), addEventListener("storage", cb), () => (removeEventListener(CHANGED, cb), removeEventListener("storage", cb))),
    getUserRules,
  );
}

/** An action's rules as a list shows them: the ones in force on this keyboard that aren't only there for a layout. */
export function displayRules(command: string): Compiled[] {
  const quiet = new Set(ACTION_BY_ID.get(command)?.quiet ?? []);
  const mac = onMac();
  return getRules().filter((r) => r.command === command && !quiet.has(chordText(r)) && appliesHere(r, mac));
}
/** Whether a rule can ever apply on this keyboard and edition: only isMac and isLocal are judged, any other name may be either. */
function appliesHere(r: Compiled, mac: boolean): boolean {
  if (!r.whenAst) return true;
  const known: Record<string, boolean> = { isMac: mac, isLocal: isLocal() };
  return [true, false].some((rest) => evalWhen(r.whenAst, new Proxy({}, { get: (_, k: string) => (k in known ? known[k] : rest) })));
}
function chordText(r: Compiled): string {
  const s = r.shortcut;
  return [s.modKey && "mod", s.metaKey && "cmd", s.ctrlKey && "ctrl", s.altKey && "alt", s.shiftKey && "shift", s.key].filter(Boolean).join("+");
}

/** What an action is bound to now, for a hint in a tooltip or a menu: the first of its keys that applies on this keyboard. */
export function bindingsOf(command: string): Compiled[] {
  return getRules().filter((r) => r.command === command);
}

// ── Where focus is ──────────────────────────────────────────────────────────────────────────────────────────────────────

const flags: Partial<Record<ContextKey, boolean>> = {};
/** A screen says a fact about itself that the DOM doesn't (a session is running, the side panel is open) while it is true. */
export function useKeyFlag(name: ContextKey, on: boolean) {
  useEffect(() => {
    // Only a screen that has the fact says so: a session out of sight must not take it back from the one in view.
    if (!on) return;
    flags[name] = true;
    return () => void (flags[name] = false);
  }, [name, on]);
}

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const COMPOSER = ".composer-dock textarea, .composer-dock [contenteditable], #code-input, textarea.composer, [data-composer]";

/** The context an event is judged in: read from the page when the key goes down, so it can't be stale. */
export function liveContext(target: EventTarget | null): KeyContext {
  const el = target instanceof Element ? target : null;
  const terminalFocus = !!el?.closest(".xterm");
  const editorFocus = !!el?.closest(".cm-editor, .monaco-editor");
  const editable = !!el?.closest(EDITABLE) || (el instanceof HTMLElement && el.isContentEditable);
  const composerFocus = !terminalFocus && !editorFocus && !!el?.closest(COMPOSER);
  const ctx: Record<ContextKey, boolean> = {
    isMac: onMac(),
    isLocal: isLocal(),
    isDesktop: typeof window !== "undefined" && !!window.fridayDesktop,
    inSession: !!document.querySelector("[data-scroll-root]") || flags.inSession === true,
    inCode: getMode() === "code",
    composerFocus,
    terminalFocus,
    editorFocus,
    editableFocus: editable,
    sidePanelOpen: flags.sidePanelOpen === true || !!document.querySelector("aside.bench-panel:not([hidden])"),
    sessionRunning: flags.sessionRunning === true,
    modalOpen: !!document.querySelector('[role="dialog"][aria-modal="true"], .overlay .modal'),
  };
  return ctx;
}

// ── Keys to actions ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Return false to say "not here" and let the next rule's action have the key. Anything else means the key was used. */
export type KeyHandler = (e: KeyboardEvent, command: string) => boolean | void;
type Phase = "capture" | "bubble";
interface Entry {
  fn: { current: KeyHandler };
  phase: Phase;
}
const handlers = new Map<string, Entry[]>();
let recording = 0;

/** While Settings is listening for a new key, no action runs on it. */
export function pauseKeys(on: boolean) {
  recording += on ? 1 : -1;
}

let plainCache: { rules: Compiled[]; keys: Set<string> } | null = null;
function plainKeys(rules: Compiled[]): Set<string> {
  if (plainCache?.rules !== rules) plainCache = { rules, keys: new Set(rules.filter((r) => !r.shortcut.modKey && !r.shortcut.metaKey && !r.shortcut.ctrlKey && !r.shortcut.altKey).map((r) => r.shortcut.key)) };
  return plainCache.keys;
}

function run(e: KeyboardEvent, phase: Phase) {
  if (recording > 0 || e.isComposing || handlers.size === 0) return;
  const rules = getRules();
  if (!e.metaKey && !e.ctrlKey && !e.altKey && !plainKeys(rules).has(e.key.toLowerCase()) && !plainKeys(rules).has(shortcutKeyFromEvent(e))) return;
  const hits = matchingRules(e, liveContext(e.target), rules, platform());
  for (const hit of hits) {
    const list = (handlers.get(hit.command) ?? []).filter((h) => h.phase === phase);
    for (let i = list.length - 1; i >= 0; i--) if (list[i]!.fn.current(e, hit.command) !== false) return;
  }
}

let installed = false;
function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  addEventListener("keydown", (e) => run(e, "capture"), true);
  addEventListener("keydown", (e) => run(e, "bubble"));
}

/**
 * This screen answers to these actions. The handler is the latest one given, so it can read what the screen has now. `capture`
 * for a screen that must see the key before the page does (a terminal's tabs), the page's own order otherwise.
 */
export function useKeyAction(ids: string | readonly string[], handler: KeyHandler, opts: { phase?: Phase } = {}) {
  const fn = useRef(handler);
  fn.current = handler;
  const phase = opts.phase ?? "bubble";
  const key = typeof ids === "string" ? ids : ids.join(",");
  useEffect(() => {
    install();
    const entry: Entry = { fn, phase };
    const mine = key.split(",");
    for (const id of mine) {
      if (!ACTION_BY_ID.has(id)) console.warn(`[keybindings] no action named ${id}`);
      handlers.set(id, [...(handlers.get(id) ?? []), entry]);
    }
    return () => {
      for (const id of mine) handlers.set(id, (handlers.get(id) ?? []).filter((x) => x !== entry));
    };
  }, [key, phase]);
}

export { CONTEXT_KEYS };
