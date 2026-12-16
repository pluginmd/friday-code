import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MESSAGE_MAX } from "./paste-file.js";

/** The view shows the start of a very long paste, and says how much is left unshown. */
const SHOWN = 60_000;

/** A pasted-text chip's reading view: the text, a way back to words in the message, and Remove (composer-pack.tsx). */
export default function PastedView({ facts, text, tooLong, onClose, onText, onRemove }: { facts: string; text: string; tooLong: boolean; onClose: () => void; onText: () => void; onRemove: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="cp-dialog" aria-describedby="cp-pasted-facts">
        <DialogHeader>
          <DialogTitle>Pasted text</DialogTitle>
          <DialogDescription id="cp-pasted-facts">{facts}. It goes with your message as a file.</DialogDescription>
        </DialogHeader>
        <pre className="cp-pre" tabIndex={0} aria-label="The pasted text" data-testid="pasted-view">
          {text.slice(0, SHOWN)}
          {text.length > SHOWN ? `\n… ${(text.length - SHOWN).toLocaleString("en-US")} more characters` : ""}
        </pre>
        <div className="cp-actions">
          <button type="button" className="btn small" disabled={tooLong} title={tooLong ? `Too long for a message (${MESSAGE_MAX.toLocaleString("en-US")} characters)` : "Take the file away and put its words in the message"} onClick={onText}>
            Put it in the message
          </button>
          <button type="button" className="btn small" onClick={onRemove}>
            Remove
          </button>
          <button type="button" className="btn small primary" onClick={onClose}>
            Close
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
