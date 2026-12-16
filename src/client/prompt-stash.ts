import { useSyncExternalStore } from "react";

/**
 * Prompt stash: set the draft aside, bring it back later (composer pack; Arun's list, 2026-12-13). A small list per project, kept
 * on this computer so it survives a restart. Idea and rules lifted from T3 Code's promptStashStore.ts (MIT, (c) 2026 T3 Tools
 * Inc.): take removes the entry, a full stash never discards an old one to make room, a write that fails keeps the draft in the box.
 * Rewritten here without its Effect schemas; Friday keeps only words and pasted text, since a file chip's bytes don't survive a reload.
 */
export interface StashEntry {
  id: string;
  /** When it was set aside. */
  at: number;
  text: string;
  /** Large pastes that were chips in the box (paste-file.ts), brought back as chips. */
  pasted?: { name: string; text: string }[];
}

/** Per project. A sanity bound: the person decides what to remove, nothing is dropped to make room. */
export const MAX_STASH = 20;
export const STASH_KEY = "friday.promptStash.v1";
/** Used where a session has no folder yet. */
export const ANYWHERE = "anywhere";

type Book = Record<string, StashEntry[]>;

/** The project a draft belongs to: the repo the agent works in, else its folder, else everywhere. One spelling for a path on any OS. */
export function projectKeyOf(engine: { repo?: string; cwd?: string } | undefined): string {
  const raw = engine?.repo || engine?.cwd || "";
  const key = raw.replace(/\\/g, "/").replace(/\/+$/, "");
  return key || ANYWHERE;
}

/** A stash read back from storage: anything off in it is dropped, the rest kept, so one bad entry never loses the others. */
export function parseBook(raw: string | null): Book {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  const out: Book = {};
  if (!data || typeof data !== "object") return out;
  for (const [project, list] of Object.entries(data as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const entries = list.flatMap((e): StashEntry[] => {
      if (!e || typeof e !== "object") return [];
      const { id, at, text, pasted } = e as Partial<StashEntry>;
      if (typeof id !== "string" || typeof at !== "number" || typeof text !== "string") return [];
      const chips = Array.isArray(pasted) ? pasted.filter((p) => p && typeof p.name === "string" && typeof p.text === "string").map((p) => ({ name: p.name, text: p.text })) : [];
      return [{ id, at, text, ...(chips.length ? { pasted: chips } : {}) }];
    });
    if (entries.length) out[project] = entries.slice(0, MAX_STASH);
  }
  return out;
}

/** Newest first. Full: nothing is written and `full` says so. Nothing to keep (blank, no chips): refused too. */
export function withEntry(book: Book, project: string, entry: StashEntry): { book: Book; full: boolean; empty: boolean } {
  if (!entry.text.trim() && !entry.pasted?.length) return { book, full: false, empty: true };
  const list = book[project] ?? [];
  if (list.length >= MAX_STASH) return { book, full: true, empty: false };
  return { book: { ...book, [project]: [entry, ...list] }, full: false, empty: false };
}

export function withoutEntry(book: Book, project: string, id: string): { book: Book; entry: StashEntry | null } {
  const list = book[project] ?? [];
  const entry = list.find((e) => e.id === id) ?? null;
  if (!entry) return { book, entry: null };
  const rest = list.filter((e) => e.id !== id);
  const next = { ...book };
  if (rest.length) next[project] = rest;
  else delete next[project];
  return { book: next, entry };
}

/** The first line of a stashed draft, as the menu shows it. */
export function stashSnippet(e: StashEntry, max = 80): string {
  const flat = e.text.replace(/\s+/g, " ").trim();
  if (flat) return flat.length > max ? `${flat.slice(0, max).trimEnd()}…` : flat;
  const n = e.pasted?.length ?? 0;
  return n ? `${n} pasted text${n === 1 ? "" : "s"}` : "(empty)";
}

let book: Book = {};
const listeners = new Set<() => void>();
let loaded = false;

function load() {
  if (loaded) return;
  loaded = true;
  try {
    book = parseBook(localStorage.getItem(STASH_KEY));
  } catch {
    book = {};
  }
  // Another window of Friday sets one aside or takes one: this one reads the new list.
  try {
    addEventListener("storage", (ev) => {
      if (ev.key !== STASH_KEY && ev.key !== null) return;
      book = parseBook(ev.newValue);
      listeners.forEach((l) => l());
    });
  } catch {
    /* not in a page */
  }
}

/** False when storage refused the write (full, blocked): the caller keeps the draft where it is rather than lose it. */
function commit(next: Book): boolean {
  try {
    localStorage.setItem(STASH_KEY, JSON.stringify(next));
  } catch {
    return false;
  }
  book = next;
  listeners.forEach((l) => l());
  return true;
}

export type StashResult = "kept" | "full" | "empty" | "unsaved";

export function stashDraft(project: string, text: string, pasted?: { name: string; text: string }[]): StashResult {
  load();
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const r = withEntry(book, project, { id, at: Date.now(), text, ...(pasted?.length ? { pasted } : {}) });
  if (r.empty) return "empty";
  if (r.full) return "full";
  return commit(r.book) ? "kept" : "unsaved";
}

/** Takes it out of the stash and hands it back; null when it is gone (taken in another window). If the write fails it stays. */
export function takeStashed(project: string, id: string): StashEntry | null {
  load();
  const r = withoutEntry(book, project, id);
  if (!r.entry) return null;
  return commit(r.book) ? r.entry : null;
}

export function dropStashed(project: string, id: string): void {
  load();
  commit(withoutEntry(book, project, id).book);
}

export function stashOf(project: string): StashEntry[] {
  load();
  return book[project] ?? [];
}

const none: StashEntry[] = [];
/** The project's list, live. */
export function useStash(project: string): StashEntry[] {
  return useSyncExternalStore(
    (cb) => (load(), listeners.add(cb), () => void listeners.delete(cb)),
    () => (load(), book[project] ?? none),
    () => none,
  );
}

/** For tests: forget what was read so the next call reads storage again. */
export function resetStashForTest() {
  loaded = false;
  book = {};
}
