import type { UiCard } from "../gen-ui-model.js";
import { showCanvas } from "./canvas-open.js";
import { openInPreview } from "./previewBus.js";

/** Opens a shown item full size: a live page in the Browser, anything else in the Canvas. */
export function openItem(sid: string, card: UiCard, id: string, lane: string, at: number): void {
  const item = card.shown?.[at];
  if (!item) return;
  if (item.url) {
    openInPreview(item.url, sid, "new");
    dispatchEvent(new CustomEvent("friday:open-preview", { detail: { sid } }));
    return;
  }
  showCanvas(sid, { kind: "visual", card, id, lane, at });
}
