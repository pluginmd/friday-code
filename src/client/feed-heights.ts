/**
 * How tall each row of the chat was when it was last drawn in full, so a row drawn as a light sketch again (a thread shown again,
 * Activity's FeedRow) takes up the room it really takes. A sketch is a fraction of its turn's height (172px against 1,200px in
 * a tool-heavy turn), so a chat shown again was far shorter than it is: scrolling up swapped each far turn for its full self
 * and the page grew under the view by thousands of pixels, the scroll bar's thumb walking backwards and a fling running through
 * turns far faster than the same fling over drawn ones (Arun, 2026-12-13: "i leave a thread and comeback to it and try to scroll
 * up, it starts scrolling up completely into past turns like way in the past").
 *
 * A height is kept with the width it was drawn at, and used only at about that width (a narrower column wraps its words onto
 * more lines).
 */
const MAX = 6000;
const heights = new Map<string, { h: number; w: number }>();

export function rememberHeight(key: string, h: number, w: number): void {
  if (h < 1 || w < 1) return;
  heights.delete(key);
  heights.set(key, { h, w });
  // The oldest go (insertion order), so the map doesn't grow with every chat ever opened.
  if (heights.size > MAX) for (const k of heights.keys()) if (heights.delete(k) && heights.size <= MAX - 200) break;
}

/** The remembered height of a row, if it was drawn at about this width. */
export function heightOf(key: string, w: number): number | null {
  const was = heights.get(key);
  return was && Math.abs(was.w - w) <= 2 ? was.h : null;
}

/** The width the rows are drawn at: their scroll box's (a turn's own width varies a little with what is in it). */
export const widthOf = (el: Element): number => el.closest("[data-scroll-root]")?.clientWidth ?? 0;

const watchers = new Map<Element, string>();
let watcher: ResizeObserver | null = null;

/** Keeps a row's height as it changes while it is drawn in full; returns the stop. */
export function watchHeight(el: HTMLElement, key: string): () => void {
  if (typeof ResizeObserver === "undefined") return () => {};
  watcher ??= new ResizeObserver((entries) => {
    for (const e of entries) {
      const k = watchers.get(e.target);
      if (k === undefined) continue;
      const box = e.borderBoxSize?.[0];
      rememberHeight(k, box ? box.blockSize : (e.target as HTMLElement).offsetHeight, widthOf(e.target));
    }
  });
  watchers.set(el, key);
  watcher.observe(el);
  return () => {
    watchers.delete(el);
    watcher?.unobserve?.(el);
  };
}
