import { createContext, type ReactNode } from "react";
import type { AttentionState } from "./Attention.js";
import type { RecentSession } from "./storage.js";

/**
 * What a coding session's thread tabs read from the app (threads.tsx): every session's state, the sessions you have, and the way to
 * add one to them. Handed down by App rather than passed through SessionView's props, which only the header uses.
 */
export interface ThreadsData {
  attention: AttentionState;
  recents: RecentSession[];
  /** A session started from the tabs, onto the list at once (App.tsx remember), so it is a tab before it is opened. */
  remember: (r: RecentSession) => void;
  /** Taken off the list since the app opened (deleted, closed, removed here or on another device): not filed back by a parent's view. */
  dropped?: (sid: string) => boolean;
  /** A thread's ring, as its sidebar row draws it (Sidebar.tsx ThreadRing). */
  ring: (sid: string, active: boolean) => ReactNode;
}

export const ThreadsCtx = createContext<ThreadsData | null>(null);

/** ⌘N in a coding session: its New thread popover. App sends it, the header's tabs answer by setting `handled`. */
export const NEW_THREAD = "friday:new-thread";

/**
 * A new thread in a folder: Home's box with that folder picked (App.tsx). The one new-thread screen since 2026-12-09 (the audit's
 * fix 7): ⌘N, ⌘T and every + send it, where a session's popover with other choices opened before.
 */
export const NEW_THREAD_HOME = "friday:new-thread-home";
export const newThreadHome = (folder?: string): void => void dispatchEvent(new CustomEvent(NEW_THREAD_HOME, { detail: { folder } }));

/** A folder's + in the sidebar: its newest thread opens with New thread up (threads.tsx reads the mark as it mounts). */
export const NEW_THREAD_ON_OPEN = "mpa.newThreadOnOpen";
