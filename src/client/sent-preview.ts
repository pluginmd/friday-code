import { flatText } from "../session-search.js";
import { clip } from "../clip-text.js";

/** A sent message as Details' Messages list's one line (MessagesPanel.tsx): kept out of the feed's own code, which only picks them. */

/** How long a preview is kept before the row's own ellipsis takes over. */
const PREVIEW = 140;

export const attachmentsWord = (n: number) => `${n} ${n === 1 ? "attachment" : "attachments"}`;

/** A message as the list's one line. */
export function previewOf(text: string, attachments: number): string {
  const flat = flatText(text);
  if (flat) return clip(flat, PREVIEW);
  if (/```/.test(text)) return "Code block";
  if (attachments) return attachmentsWord(attachments);
  return clip(text, PREVIEW) || "Empty message";
}

