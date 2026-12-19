/**
 * Scrolls a chat to the row that holds a point in the log, and flashes it: the one jump the feed's places (fold.tsx jumpTo), the
 * subagents list (Subagents.tsx) and Details' Messages list (MessagesPanel.tsx) share.
 *
 * `scope`: where to look, a chat column (feed.tsx's section) or the whole page. A row older than what the chat draws (FEED_WINDOW)
 * opens that chat back to it ("friday:feed-from", only that column's when given) and the jump is made once it is drawn.
 */
export type JumpOptions = {
  scope?: ParentNode;
  /** Only that row, not the nearest one before it. */
  exact?: boolean;
  /** "center" (default) or "clear": the row's top just under the chat's top, clear of the message box, held there while rows settle. */
  place?: "center" | "clear";
  /** What flashes: the row itself (default), or the message's bubble in it. */
  flash?: "row" | "bubble";
  /** Called with the row once the jump is made, or null if it isn't there. */
  done?: (row: HTMLElement | null) => void;
};

const FLASH_MS = 1400;
/** How long a "clear" jump keeps its row in place while what is drawn around it changes height. */
const HOLD_MS = 1500;
/** How long to wait for a row an opened-back chat is still drawing. */
const WAIT_FRAMES = 90;

export const reducedMotion = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function rowIn(scope: ParentNode, seq: number, exact: boolean): { row: HTMLElement | null; first: number } {
  if (exact) {
    const row = scope.querySelector<HTMLElement>(`[data-feed-sid][data-seq="${seq}"]`);
    let first = Infinity;
    if (!row) for (const el of scope.querySelectorAll<HTMLElement>("[data-feed-sid][data-seq]")) first = Math.min(first, Number(el.dataset.seq));
    return { row, first };
  }
  let best: HTMLElement | null = null;
  let bestSeq = -Infinity;
  let first = Infinity;
  for (const el of scope.querySelectorAll<HTMLElement>("[data-seq]")) {
    const n = Number(el.dataset.seq);
    first = Math.min(first, n);
    if (n <= seq && n > bestSeq) [best, bestSeq] = [el, n];
  }
  return { row: best, first };
}

/** The part of the chat's scroll box not under the message box docked over its foot. */
export function clearArea(sc: HTMLElement): { top: number; bottom: number } {
  const r = sc.getBoundingClientRect();
  let bottom = r.bottom;
  const dock = sc.closest(".activity-main, section")?.querySelector<HTMLElement>(".composer-dock");
  const d = dock?.getBoundingClientRect();
  if (d && d.top > r.top && d.top < r.bottom) bottom = d.top;
  return { top: r.top, bottom };
}

/** Puts the row where it reads clear of the chat's top and the message box: centred if it fits, its top a little under the top if not. */
function placeClear(sc: HTMLElement, row: HTMLElement, behavior: ScrollBehavior): void {
  const a = clearArea(sc);
  const r = row.getBoundingClientRect();
  const room = a.bottom - a.top;
  const want = r.height + 32 <= room ? a.top + (room - r.height) / 2 : a.top + 16;
  const by = r.top - want;
  if (Math.abs(by) < 1) return;
  sc.scrollTo({ top: sc.scrollTop + by, behavior });
}

export function jumpToSeq(seq: number, o: JumpOptions = {}): void {
  const scope = o.scope ?? document;
  const exact = !!o.exact;
  let { row, first } = rowIn(scope, seq, exact);
  // Older than the chat draws: opened back to it, then the jump once it is drawn.
  if ((!row || (!exact && seq < first)) && scope.querySelector(".feed-earlier")) {
    const column = scope === document ? null : (scope as Element);
    dispatchEvent(new CustomEvent("friday:feed-from", { detail: column ? { seq, column } : seq }));
    let frames = 0;
    const wait = () => {
      ({ row, first } = rowIn(scope, seq, exact));
      if ((row && (exact || seq >= first)) || ++frames > WAIT_FRAMES) return land(row, o);
      requestAnimationFrame(wait);
    };
    return void requestAnimationFrame(wait);
  }
  land(row, o);
}

function land(row: HTMLElement | null, o: JumpOptions): void {
  if (!row) return o.done?.(null);
  const calm = reducedMotion();
  const sc = row.closest<HTMLElement>("[data-scroll-root]");
  // The view is the person's now: the chat stops following its newest line (conversation.tsx).
  sc?.dispatchEvent(new Event("friday:feed-hold"));
  if (o.place === "clear" && sc) {
    placeClear(sc, row, calm ? "auto" : "smooth");
    // Rows around it still settling (a turn drawn in full as it comes near, RunSketch): put back each time, until the person scrolls.
    const until = Date.now() + HOLD_MS;
    const content = sc.firstElementChild;
    let stop = false;
    const off = () => ((stop = true), ro?.disconnect(), sc.removeEventListener("wheel", off), sc.removeEventListener("pointerdown", off), removeEventListener("keydown", off));
    const ro = typeof ResizeObserver === "function" && content ? new ResizeObserver(() => {
      if (stop || Date.now() > until || !row.isConnected) return off();
      sc.dispatchEvent(new Event("friday:feed-hold"));
      placeClear(sc, row, "auto");
    }) : null;
    if (content) ro?.observe(content);
    sc.addEventListener("wheel", off, { passive: true });
    sc.addEventListener("pointerdown", off);
    addEventListener("keydown", off);
    setTimeout(off, HOLD_MS);
  } else row.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
  if (!calm) {
    const lit = (o.flash === "bubble" ? row.querySelector<HTMLElement>(".is-user .msg-bubble") ?? row.querySelector<HTMLElement>(".is-user") : null) ?? row;
    const cls = lit === row ? "jump-flash" : "msg-jump-flash";
    lit.classList.add(cls);
    setTimeout(() => lit.classList.remove(cls), FLASH_MS);
  }
  o.done?.(row);
}
