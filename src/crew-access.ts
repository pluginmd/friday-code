import type { GoAhead } from "./guardrails.js";
import { mergesPr, rulesOf, verdict, type Rule } from "./mate-rules.js";

export { mergesPr };

/**
 * A crew mate's two ways of working (Arun, 2026-12-12, the approved "How it works" mock): Auto works on its own until it is done
 * and asks you before anything public, shipping, deleting, spending or keys, past what you trusted it with. Full access never asks:
 * it works within its rules. Four locked rules start locked and are unlocked one by one; the person's own rules are written in
 * their words and kept by the mate with every message.
 */
export type Access = "auto" | "full";
export type Lock = "money" | "keys" | "delete" | "checks";
export const LOCKED: readonly Lock[] = ["money", "keys", "delete", "checks"];
export const LOCKED_WORDS: Record<Lock, string> = { money: "Never spends money", keys: "Never shares keys or passwords", delete: "Never deletes what it didn't make", checks: "Merges only when checks pass" };
/** A locked rule once unlocked. */
export const UNLOCKED_WORDS: Record<Lock, string> = { money: "May spend money", keys: "May share keys or passwords", delete: "May delete what it didn't make", checks: "May merge with checks failing" };
export const MAX_OWN_RULES = 12;

type Mate = { access?: Access; trust?: GoAhead[]; rules?: readonly Rule[]; unlocked?: Lock[] };

/**
 * How a go-ahead is answered for a mate without asking: yes when trusted or on Full access, no when a locked rule forbids it,
 * "checks" when it is a pull request's merge that may go only once its checks pass (the caller looks), null when the person is
 * asked. A sign-in and the person's own "ask me" rule are always theirs.
 */
export function accessAnswer(m: Mate, guard: GoAhead, items: readonly string[] = [], target?: string): "yes" | "no" | "checks" | null {
  // A sign-in, the person's own "ask me", and a command Friday can't read (guard "safety") are never answered for them, Full access too.
  if (guard === "takeover" || guard === "rule" || guard === "safety") return null;
  const open = (k: Lock) => m.unlocked?.includes(k) ?? false;
  // The mate's rules (mate-rules.ts): a rule that says ask beats everything, Full access too; an allow lets it go. None: as before.
  const v = verdict(rulesOf(m), { guard, items, target });
  if (v.answer === "ask") return null;
  if (m.access === "full") {
    if ((guard === "money" || guard === "keys" || guard === "delete") && !open(guard)) return "no";
    if (guard === "ship" && mergesPr(items) && !open("checks")) return "checks";
    return "yes";
  }
  return v.answer === "allow" ? "yes" : null;
}

/** Locks as the page sends them: the four, once each. */
export const cleanUnlocked = (v: unknown): Lock[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is Lock => typeof x === "string" && (LOCKED as string[]).includes(x)))] : []);
/** The person's own rules as sent: short lines, kept in order, no repeats. */
export const cleanOwnRules = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => x.replace(/\s+/g, " ").trim().slice(0, 160)).filter(Boolean))].slice(0, MAX_OWN_RULES) : [];

/** What the mate is told of its rules with every message. */
export function rulesNote(m: Mate & { ownRules?: string[] }): string | null {
  const written = (m.rules ?? []).filter((r) => r.words).map((r) => `${r.answer === "ask" ? "Ask first" : "May go ahead"}: ${r.words}`);
  const mine = [...(m.ownRules ?? []), ...written];
  const own = mine.length ? `The person's rules for you, kept always: ${mine.map((r) => `"${r}"`).join("; ")}.` : "";
  if (m.access !== "full") return own || null;
  const locks = LOCKED.map((k) => (m.unlocked?.includes(k) ? UNLOCKED_WORDS[k] : LOCKED_WORDS[k])).join("; ");
  return `You are on Full access: nobody is asked, so do the whole task yourself. You work within these rules: ${locks}.${own ? ` ${own}` : ""}`;
}
