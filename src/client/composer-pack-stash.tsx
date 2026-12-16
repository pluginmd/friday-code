import { useEffect, useRef, type RefObject } from "react";
import { relTime } from "./ui.js";
import { Icon } from "./icons.js";
import type { DropdownMenuItem } from "@/components/affect/dropdown-menu";
import type { PackApi } from "./composer-pack.js";
import { actionFor, COMPOSER_ACTION_EVENT, COMPOSER_ACTIONS, type ComposerActionId } from "./composer-actions.js";
import { isPasteName, nextPasteName, pasteFile } from "./paste-file.js";
import { dropStashed, stashDraft, stashSnippet, takeStashed, useStash, MAX_STASH } from "./prompt-stash.js";
import { usePromptInputAttachments } from "@/components/ai-elements/prompt-input";

type Att = ReturnType<typeof usePromptInputAttachments>["files"][number];
const isPasted = (f: Pick<Att, "filename" | "mediaType">) => isPasteName(f.filename) && f.mediaType === "text/plain";
const textOf = async (f: Att) => (await fetch(f.url)).text();

/** "just now", "5m ago", "Dec 3": a date reads without "ago". */
const ago = (ts: number) => {
  const r = relTime(ts);
  return r === "now" ? "just now" : /^\d+[mhd]$/.test(r) ? `${r} ago` : r;
};

/**
 * What the stash does (composer-pack.tsx loads this once there is a draft or something set aside): set the draft aside, bring one
 * back, remove one. Its rows are the + menu's (pack.stash), its actions the keys' (composer-actions.ts). Inside the message box's
 * form, which holds the attachments. Draws nothing.
 */
export default function StashTools({ api, textarea, setTyped, project, sid, notify, hasDraft }: { api: RefObject<PackApi | null>; textarea: RefObject<HTMLTextAreaElement | null>; setTyped: (v: string) => void; project: string; sid: string; notify: (m: string) => void; hasDraft: boolean }) {
  const att = usePromptInputAttachments();
  const stash = useStash(project);
  // The attachments as they are when an action runs: the handlers below read this.
  const now = useRef({ att, project, notify });
  now.current = { att, project, notify };
  const pasted = () => now.current.att.files.filter(isPasted);
  const hasContent = () => !!textarea.current?.value.trim() || pasted().length > 0;
  /** Sets the draft aside: its words and its pasted-text chips go to the stash, and the box is clear. */
  const setAside = async () => {
    const { att, project, notify } = now.current;
    const el = textarea.current;
    if (!el || !hasContent()) return;
    const chips = pasted();
    const text = el.value;
    const kept = await Promise.all(chips.map(async (f) => ({ name: f.filename!, text: await textOf(f) }))).catch(() => null);
    if (!kept) return notify("Couldn't read a pasted file. Your draft is still in the box.");
    const r = stashDraft(project, text, kept);
    if (r === "full") return notify(`The stash holds ${MAX_STASH} drafts here. Remove one, then try again.`);
    if (r === "unsaved") return notify("Couldn't save the stash on this computer. Your draft is still in the box.");
    if (r !== "kept") return;
    el.value = "";
    setTyped("");
    chips.forEach((c) => att.remove(c.id));
    el.focus();
    notify("Draft set aside.");
  };

  /** Brings one back. What is in the box now is set aside first, so neither is lost. */
  const bring = async (id: string) => {
    const { att, project, notify } = now.current;
    const el = textarea.current;
    if (!el) return;
    const entry = takeStashed(project, id);
    if (!entry) return notify("That draft was already taken, in another window.");
    if (hasContent()) {
      const chips = pasted();
      const mine = await Promise.all(chips.map(async (f) => ({ name: f.filename!, text: await textOf(f) }))).catch(() => null);
      const r = mine ? stashDraft(project, el.value, mine) : "unsaved";
      if (r !== "kept") {
        // Not both: the one taken goes back and the box is left as it was.
        stashDraft(project, entry.text, entry.pasted);
        return notify(r === "full" ? `The stash holds ${MAX_STASH} drafts here. Remove one, then try again.` : "Couldn't keep what is in the box, so nothing changed.");
      }
      chips.forEach((c) => att.remove(c.id));
    }
    el.value = entry.text;
    setTyped(entry.text);
    const names = att.files.map((f) => f.filename);
    for (const p of entry.pasted ?? []) {
      const name = nextPasteName(names);
      names.push(name);
      att.add([pasteFile(p.text, name)]);
    }
    el.focus();
    el.setSelectionRange(entry.text.length, entry.text.length);
  };

  // The actions by id (composer-actions.ts): a key bound to one runs it here.
  useEffect(() => {
    const on = (ev: Event) => {
      const d = (ev as CustomEvent<{ id?: ComposerActionId; sid?: string; box?: HTMLTextAreaElement }>).detail;
      if (!actionFor(d, sid, textarea.current)) return;
      if (d.id === COMPOSER_ACTIONS.stash) void setAside();
      else if (d.id === COMPOSER_ACTIONS.stashPop) {
        const first = stash[0];
        if (first) void bring(first.id);
      }
    };
    addEventListener(COMPOSER_ACTION_EVENT, on);
    return () => removeEventListener(COMPOSER_ACTION_EVENT, on);
  });

  // The + menu's rows, as the kit's Dropdown Menu takes them (composer-menus.tsx): the drafts in a submenu, each picked to bring it
  // back, and Remove a draft under them, a submenu of its own (a kit menu row has no button of its own for ×).
  const items = (): DropdownMenuItem[] => [
    { label: "Set this draft aside", icon: <Icon name="box" size={16} />, shortcut: keyHint, divider: true, ...(hasContent() ? {} : { disabled: true }), onSelect: () => void setAside() },
    ...(stash.length > 0
      ? [
          {
            label: `Stashed drafts (${stash.length})`,
            icon: <Icon name="clock" size={16} />,
            submenu: [
              ...stash.map((e): DropdownMenuItem => ({ label: stashSnippet(e, 56), description: `${ago(e.at)}${e.pasted?.length ? ` · ${e.pasted.length} pasted` : ""}`, onSelect: () => void bring(e.id) })),
              {
                label: "Remove a draft",
                icon: <Icon name="trash" size={16} />,
                divider: true,
                submenu: stash.map((e): DropdownMenuItem => ({ label: stashSnippet(e, 56), danger: true, onSelect: () => dropStashed(project, e.id) })),
              },
            ],
          },
        ]
      : []),
  ];
  if (api.current) api.current.stash = items;
  useEffect(
    () => () => {
      if (api.current) api.current.stash = undefined;
    },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return null;
}

const keyHint = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘S" : "Ctrl+S";
