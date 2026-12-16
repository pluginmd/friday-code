import { visibleComposer } from "./prefill.js";
import { MAIN_LANE, type Attachment } from "../types.js";

/**
 * Taking a queued message back, or back to edit (Arun, 2026-12-15: "make sure i can take back queued messages... / edit them, they
 * will appear back in the input chat"). The queue (activity/plan-queue.tsx) withdraws it on the server (`instruction.withdraw`), and
 * only once that is done are its words and files put back in that column's box, so a message the agent took meanwhile is never in
 * two places. A draft already in the box stays, under the words taken back with a blank line between: nothing goes into a menu to
 * be found again. ↑ in an empty box edits the last message of yours still queued for that box's agent.
 */

/** What a box is handed: the words, and the files fetched back as files the box can send again. */
export interface BackToBox {
  text: string;
  files: File[];
  /** Edit: the box takes the keyboard, the caret at the end of the words taken back. */
  focus: boolean;
  /** The agent it was queued for: a box set to another agent (one box under several queues) is set back to this one. */
  lane: string;
}

/** Each box on the page that can be handed a message back (composer-pack.tsx registers its own textarea). */
const boxes = new Map<HTMLTextAreaElement, (m: BackToBox) => void>();
export function registerBox(el: HTMLTextAreaElement, put: (m: BackToBox) => void): () => void {
  boxes.set(el, put);
  return () => {
    if (boxes.get(el) === put) boxes.delete(el);
  };
}

/** Each queue on the page, for ↑ in its column's empty box: true when it opened one of yours to edit. */
const queues = new Set<{ at: () => Element | null; editLast: () => boolean }>();
export function registerQueue(q: { at: () => Element | null; editLast: () => boolean }): () => void {
  queues.add(q);
  return () => void queues.delete(q);
}
/** ↑ in this empty box: the queue beside it edits the last of your messages still waiting. */
export function editLastQueued(box: HTMLTextAreaElement): boolean {
  for (const q of queues) {
    const at = q.at();
    if (at && visibleComposer(at) === box && q.editLast()) return true;
  }
  return false;
}

/** The box with words taken back put in: over what is typed, a blank line between, and where the caret goes after them. */
export function withTakenBack(draft: string, text: string): { value: string; caret: number } {
  if (!draft.trim()) return { value: text, caret: text.length };
  if (!text) return { value: draft, caret: 0 };
  return { value: `${text}\n\n${draft}`, caret: text.length };
}

/** A refusal that means the agent already has it (or it went another way): said in one quiet line, the box left as it was. */
export const alreadyTaken = (error: string | undefined) => /already been delivered|was taken back/i.test(error ?? "");

type Result = { ok: boolean; error?: string };

export async function takeBack(o: {
  seq: number;
  /** The agent it is queued for (MAIN_LANE for the main one). */
  lane: string;
  text: string;
  attachments: Attachment[] | undefined;
  edit: boolean;
  /** An element of the queue, to find its column's box from. */
  from: Element | null;
  send: (cmd: { type: "instruction.withdraw"; seq: number; lane?: string; toEdit?: boolean }) => Promise<Result>;
  fileUrl: (id: string) => string;
  notify: (m: string) => void;
}): Promise<boolean> {
  const box = visibleComposer(o.from);
  const put = box ? boxes.get(box) : undefined;
  // No box to put it in (the view-only box, a folded column): Edit has nowhere to go, and a take-back is only a take-back.
  if (!put && o.edit) {
    o.notify("Open this chat's message box to edit it.");
    return false;
  }
  // The files first, while it is still queued: one that can't be fetched back leaves the message where it is.
  let files: File[] = [];
  if (put && o.attachments?.length) {
    try {
      files = await Promise.all(
        o.attachments.map(async (a) => {
          const r = await fetch(o.fileUrl(a.id));
          if (!r.ok) throw new Error(String(r.status));
          return new File([await r.blob()], a.name, { type: a.type || "application/octet-stream" });
        }),
      );
    } catch {
      o.notify("Couldn't bring its files back, so it is still queued as it was.");
      return false;
    }
  }
  const r = await o.send({ type: "instruction.withdraw", seq: o.seq, ...(o.lane !== MAIN_LANE ? { lane: o.lane } : {}), ...(o.edit ? { toEdit: true } : {}) });
  if (!r.ok) {
    o.notify(alreadyTaken(r.error) ? "The agent already has that message, so it stays as sent." : (r.error ?? "Couldn't take it back. It is still queued."));
    return false;
  }
  put?.({ text: o.text, files, focus: o.edit, lane: o.lane });
  return true;
}
