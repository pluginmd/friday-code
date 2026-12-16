/**
 * The composer pack's actions, by id, so a key can be bound to any of them later (the keybindings work binds ids to keys). Each is
 * run by dispatching `friday:composer-action` with the id and the session; the box of that session does it. The keys are bound in
 * keybindings/model.ts by the same ids.
 */
export const COMPOSER_ACTIONS = {
  /** Set the draft aside. */
  stash: "composer.stash",
  /** Bring the newest stashed draft back. */
  stashPop: "composer.stash.pop",
  /** Send, then open the next session that waits on you. */
  sendAndNext: "composer.sendAndNext",
  /** Open the file picker to attach files or photos. */
  attach: "composer.attach",
  /** Paste what is on the clipboard into the box as text, however large. */
  pasteInline: "composer.pasteInline",
  /** Edit the newest queued message. */
  queueEditLast: "composer.queue.editLast",
  /** Send the first queued message now. */
  queueSendNext: "composer.queue.sendNext",
} as const;

export type ComposerActionId = (typeof COMPOSER_ACTIONS)[keyof typeof COMPOSER_ACTIONS];
export const COMPOSER_ACTION_EVENT = "friday:composer-action";

/**
 * `box`: the message box it is for, where a session shows more than one (split columns share the sid). Without it, every box of the
 * session took it: ⌘S in one column set both drafts aside, and ⇧⌘S had two boxes race for the same stashed draft.
 */
export function runComposerAction(id: ComposerActionId, sid: string, box?: HTMLTextAreaElement | null) {
  dispatchEvent(new CustomEvent(COMPOSER_ACTION_EVENT, { detail: { id, sid, ...(box ? { box } : {}) } }));
}

/** Whether an action's event is for this box: its session's, and this box's when it names one. */
export const actionFor = (d: { sid?: string; box?: unknown } | null | undefined, sid: string, box: HTMLTextAreaElement | null | undefined): boolean => d?.sid === sid && (!d.box || d.box === box);
