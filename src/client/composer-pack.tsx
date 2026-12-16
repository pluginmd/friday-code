import { Suspense, lazy, useEffect, useRef, type ClipboardEvent, type ComponentProps, type RefObject } from "react";
import { isPasteName, nextPasteName, pasteFile, pasteVerdict } from "./paste-file.js";
import { editLastQueued, registerBox, withTakenBack } from "./queue-take-back.js";
import { useStash } from "./prompt-stash.js";
import { usePromptInputAttachments } from "@/components/ai-elements/prompt-input";
import type { DropdownMenuItem } from "@/components/affect/dropdown-menu";
import "./composer-pack.css";

/** The box holds ten files (Composer's maxFiles). */
const MAX_FILES = 10;

type Att = ReturnType<typeof usePromptInputAttachments>["files"][number];
/** A chip made from a large paste. */
export const isPastedChip = (f: Pick<Att, "filename" | "mediaType">) => isPasteName(f.filename) && f.mediaType === "text/plain";

// What the session screen doesn't need until there is a draft to set aside, something set aside, or a long paste in the box.
const StashTools = lazy(() => import("./composer-pack-stash.js"));
const Chip = lazy(() => import("./composer-pack-chip.js"));

/** A large paste in the box: its size, a click to read it, a way back to plain text, and ×. */
export function PastedChip(props: ComponentProps<typeof Chip>) {
  return (
    <Suspense fallback={<span className="pi-att cp-chip" data-testid="pasted-chip" aria-busy />}>
      <Chip {...props} />
    </Suspense>
  );
}

export interface PackApi {
  /** Handed the paste event: a very large paste becomes a file chip; true when it took the paste. */
  onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => boolean;
  /** Set by the box's key handler: the paste that follows is the plain one (Shift held), always inline. */
  plain: { current: boolean };
  /** The stash's rows for the + menu (set aside, the stashed drafts), once its chunk has loaded: there is a draft or a stash. */
  stash?: () => DropdownMenuItem[];
}

/**
 * Inside the message box's form (it needs the attachments): the paste rule, and the stash's actions, which the + menu lists and
 * the keys run, loaded once there is a draft to set aside or something set aside. Nothing of its own on the row.
 */
export function ComposerPackTools({ api, textarea, setTyped, project, sid, notify, canAttach, hasDraft, lane, toLane }: { api: RefObject<PackApi | null>; textarea: RefObject<HTMLTextAreaElement | null>; setTyped: (v: string) => void; project: string; sid: string; notify: (m: string) => void; canAttach: boolean; hasDraft: boolean; /** The agent the box sends to, and how to set it to another (a queued message taken back keeps its agent). */ lane?: string; toLane?: (lane: string) => void }) {
  const att = usePromptInputAttachments();
  const stash = useStash(project);
  const now = useRef({ att, canAttach, notify, lane, toLane });
  now.current = { att, canAttach, notify, lane, toLane };

  // A queued message taken back (queue-take-back.ts): its words over the draft with a blank line between, its files as chips; and
  // ↑ in the empty box edits the last of yours still queued, before the box's own ↑ (what you asked before) is asked. The key is
  // heard on the field itself, which comes before the box's own handler (React hears it at the root).
  useEffect(() => {
    const el = textarea.current;
    if (!el) return;
    const off = registerBox(el, ({ text, files, focus, lane: queuedFor }) => {
      const { att, notify, toLane } = now.current;
      // Back to its agent even when the box already points there: toLane also takes the box off "The people here" and "Everyone",
      // which otherwise sent the taken-back message as an aside, or to every agent.
      if (toLane && queuedFor) toLane(queuedFor);
      const { value, caret } = withTakenBack(el.value, text);
      el.value = value;
      setTyped(value);
      if (files.length) {
        const room = Math.max(0, MAX_FILES - att.files.length);
        if (room) att.add(files.slice(0, room));
        if (files.length > room) notify(`The box holds ${MAX_FILES} files, so ${files.length - room} of its files didn't fit.`);
      }
      if (!focus) return;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
    const key = (e: KeyboardEvent) => {
      if (e.key !== "ArrowUp" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing || el.value) return;
      if (!editLastQueued(el)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener("keydown", key);
    return () => {
      off();
      el.removeEventListener("keydown", key);
    };
  }, [textarea, setTyped]);

  api.current = {
    plain: api.current?.plain ?? { current: false },
    ...(api.current?.stash ? { stash: api.current.stash } : {}),
    onPaste: (e) => {
      const { att, canAttach, notify } = now.current;
      const plain = api.current!.plain.current;
      api.current!.plain.current = false;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      const hasFiles = Array.from(e.clipboardData?.items ?? []).some((i) => i.kind === "file");
      // No room for another chip: it goes in as text, which is what the box would have done.
      if (pasteVerdict(text, { plain, hasFiles, canAttach: canAttach && att.files.length < MAX_FILES }) !== "file") return false;
      e.preventDefault();
      att.add([pasteFile(text, nextPasteName(att.files.map((f) => f.filename)))]);
      notify("That was long, so it is attached as a file. Click it to read it, or put it back in the message.");
      return true;
    },
  };

  // The stash's own actions by id (composer-actions.ts) are heard by its chunk, which is drawn whenever there is a draft or a stash.
  if (!(hasDraft || att.files.some(isPastedChip) || stash.length)) {
    api.current.stash = undefined;
    return null;
  }
  return (
    <Suspense fallback={null}>
      <StashTools api={api} textarea={textarea} setTyped={setTyped} project={project} sid={sid} notify={notify} hasDraft={hasDraft} />
    </Suspense>
  );
}
