import { useSyncExternalStore } from "react";
import { type SentMessage } from "./sent-messages.js";

/**
 * Each chat column's sent messages, as its feed draws them (feed.tsx publishes), for Details' Messages list (MessagesPanel.tsx):
 * one slot per column, keyed by the agent a split column is pinned to, or "single" for the one chat.
 */
export type SentSlot = { messages: readonly SentMessage[]; /** The column's own chat (feed.tsx's section): jumps and the current row look only in it. */ column: () => HTMLElement | null };

const slots = new Map<string, Map<string, SentSlot>>();
const subs = new Set<() => void>();
let version = 0;
const tell = () => ((version += 1), subs.forEach((f) => f()));

export function publishSent(sid: string, slot: string, value: SentSlot): void {
  let m = slots.get(sid);
  if (!m) slots.set(sid, (m = new Map()));
  m.set(slot, value);
  tell();
}

/** A column gone: its slot goes, unless another chat of the same column has taken it since. */
export function dropSent(sid: string, slot: string, column: SentSlot["column"]): void {
  const m = slots.get(sid);
  if (m?.get(slot)?.column !== column) return;
  m.delete(slot);
  if (!m.size) slots.delete(sid);
  tell();
}

/** The column the list follows: the focused agent's in a split, else the one chat, else the first. */
export function sentSlot(sid: string, focused: string | null): SentSlot | null {
  const m = slots.get(sid);
  if (!m) return null;
  return (focused ? m.get(focused) : undefined) ?? m.get("single") ?? m.values().next().value ?? null;
}

const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export function useSentSlot(sid: string, focused: string | null): SentSlot | null {
  useSyncExternalStore(subscribe, () => version, () => version);
  return sentSlot(sid, focused);
}

// Open or closed per session, for the session's life in this window (as agentFocus.ts keeps its columns).
const OPEN = (sid: string) => `friday.messages.open.${sid}`;
const openSubs = new Set<() => void>();
/** As set in this window, for when storage can't be read. */
const openNow = new Map<string, boolean>();
export function messagesOpen(sid: string): boolean {
  const kept = openNow.get(sid);
  if (kept !== undefined) return kept;
  try {
    return sessionStorage.getItem(OPEN(sid)) === "1";
  } catch {
    return false;
  }
}
export function setMessagesOpen(sid: string, open: boolean): void {
  openNow.set(sid, open);
  try {
    if (open) sessionStorage.setItem(OPEN(sid), "1");
    else sessionStorage.removeItem(OPEN(sid));
  } catch {
    /* no storage: kept in openNow */
  }
  openSubs.forEach((f) => f());
}
export function useMessagesOpen(sid: string): boolean {
  return useSyncExternalStore((f) => (openSubs.add(f), () => void openSubs.delete(f)), () => messagesOpen(sid), () => false);
}
