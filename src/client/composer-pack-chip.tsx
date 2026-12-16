import { Suspense, lazy, useEffect, useState, type RefObject } from "react";
import { Icon } from "./icons.js";
import { MESSAGE_MAX, pasteFacts } from "./paste-file.js";
import { usePromptInputAttachments } from "@/components/ai-elements/prompt-input";

type Att = ReturnType<typeof usePromptInputAttachments>["files"][number];
const textOf = async (f: Att) => (await fetch(f.url)).text();

/** The reading view opens on a click, so it loads then. */
const PastedView = lazy(() => import("./composer-pack-view.js"));

/** A large paste in the box: its size, a click to read it, a way back to plain text, and ×. */
export default function PastedChip({ data, textarea, setTyped, notify }: { data: Att; textarea: RefObject<HTMLTextAreaElement | null>; setTyped: (v: string) => void; notify: (m: string) => void }) {
  const att = usePromptInputAttachments();
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    void textOf(data).then((t) => live && setText(t), () => live && setText(""));
    return () => {
      live = false;
    };
  }, [data.url]);
  const facts = text === null ? "" : pasteFacts(text);
  const remove = () => {
    // The focus moves on to the box, not to the page.
    att.remove(data.id);
    requestAnimationFrame(() => textarea.current?.focus());
  };
  const toText = () => {
    const el = textarea.current;
    if (!el || text === null) return;
    if (el.value.length + text.length > MESSAGE_MAX) return notify(`That would pass ${MESSAGE_MAX.toLocaleString("en-US")} characters, the most a message holds. Send it as a file, or cut it down first.`);
    const at = el.selectionStart ?? el.value.length;
    el.value = el.value.slice(0, at) + text + el.value.slice(el.selectionEnd ?? at);
    setTyped(el.value);
    att.remove(data.id);
    setOpen(false);
    el.focus();
    el.setSelectionRange(at + text.length, at + text.length);
  };
  const tooLong = text !== null && (textarea.current?.value.length ?? 0) + text.length > MESSAGE_MAX;
  return (
    <>
      <div className="pi-att cp-chip" data-testid="pasted-chip">
        <button type="button" className="cp-open" aria-label={`Read ${facts || "the pasted text"}`} title="Read it" onClick={() => setOpen(true)}>
          <span className="pi-att-tile">
            <Icon name="file" size={16} />
          </span>
          <span className="pi-att-text">
            <span className="pi-att-name">Pasted text</span>
            <span className="pi-att-kind" data-testid="pasted-facts">{facts}</span>
          </span>
        </button>
        <button type="button" className="pi-att-x" aria-label="Remove the pasted text" title="Remove" onClick={remove}>
          <Icon name="x" size={12} />
        </button>
      </div>
      {open && (
        <Suspense fallback={null}>
          <PastedView facts={facts} text={text ?? ""} tooLong={tooLong} onClose={() => setOpen(false)} onText={toText} onRemove={() => (setOpen(false), remove())} />
        </Suspense>
      )}
    </>
  );
}
