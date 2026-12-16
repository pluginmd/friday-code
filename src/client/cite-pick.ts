import type { Picked } from "../cite.js";

/**
 * What the person has selected on the page, and where it came from (the page's half of cite.ts): words inside a feed message,
 * lines of a file the reader or editor shows, or lines of a change. A selection anywhere else (the box, a menu, two messages at
 * once) is none. Reads the DOM only; the places it knows say so with an attribute, so nothing here depends on how they look.
 *
 *   [data-feed-sid][data-seq][data-lane]   a feed row (activity/feed.tsx)
 *   [data-cite-path]                       a file's reader or editor (Editor.tsx, mirror-editor.tsx); the editor keeps data-cite-lines
 *   .rsp-diff[data-path]                   one file's change (DiffView.tsx)
 */
export interface Pick {
  picked: Picked;
  /** The reply the words are in, or the change's or file's lines around them, for a side question. */
  around?: string;
  /** The agent the message is from, for its name. */
  lane?: string;
  /** Where the last of it is on screen: what the little button sits by. */
  at: { x: number; y: number };
}

/** Where a selection is not taken from: a field someone types in, and the side chat's own card. */
const NOT_HERE = "textarea, input, select, [data-no-cite], .cite-pop, .cite-btn";

const num = (s: string | null | undefined) => {
  const n = parseInt((s ?? "").trim(), 10);
  return Number.isFinite(n) ? n : 0;
};

/** Where the selection ends on the page: its last line box, at the right, so the button doesn't cover what was picked. */
function endOf(range: Range): { x: number; y: number } {
  const rects = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
  const r = rects.at(-1) ?? range.getBoundingClientRect();
  return { x: r.right, y: r.bottom };
}

/** Tags that start a line of their own in a reply; anything else (a file chip, inline code, a link, a mention) stays in its line. */
const BLOCK = new Set(["P", "DIV", "LI", "UL", "OL", "PRE", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6", "TABLE", "TR", "HR", "SECTION", "ARTICLE", "FIGURE", "DETAILS", "SUMMARY"]);

/**
 * The words a range covers in a reply, a new line only where the reply has one (a paragraph, an item, a line of code, a <br>). The
 * selection's own toString broke a line before and after every chip drawn as a flex box (a file path in backticks), so a quoted
 * sentence came out in three pieces (Arun, 2026-12-16). What isn't drawn (display: none, hidden, not selectable) is left out, as there.
 */
export function wordsIn(range: Range): string {
  let out = "";
  const brk = () => void (out && !out.endsWith("\n") && (out += "\n"));
  const walk = (n: Node) => {
    if (!range.intersectsNode(n)) return;
    if (n.nodeType === Node.TEXT_NODE) {
      const v = n.nodeValue ?? "";
      const from = n === range.startContainer ? range.startOffset : 0;
      const to = n === range.endContainer ? range.endOffset : v.length;
      out += v.slice(from, to);
      return;
    }
    if (n.nodeType !== Node.ELEMENT_NODE) return;
    const el = n as Element;
    if (el.tagName === "BR") return void (out += "\n");
    const css = getComputedStyle(el);
    if (css.display === "none" || css.visibility === "hidden" || css.userSelect === "none") return;
    const block = BLOCK.has(el.tagName);
    if (block) brk();
    for (const c of el.childNodes) walk(c);
    if (block) brk();
  };
  walk(range.commonAncestorContainer);
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** A diff row's code with its sign, and its number in the file now ("" for a removed line). */
function diffRow(row: Element): { n: number; code: string; sign: string } {
  const sign = row.classList.contains("add") ? "+" : row.classList.contains("del") ? "-" : " ";
  return { n: num(row.querySelector(".rsp-ln-new, .dv-ln")?.textContent), code: row.querySelector("code")?.textContent ?? "", sign };
}

/** The selection as something to quote, cite or ask about; null when it isn't in a place that offers that. */
export function pickSelection(root: Element, sid: string): Pick | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const el = node instanceof Element ? node : node.parentElement;
  if (!el || !root.contains(el) || el.closest(NOT_HERE)) return null;
  const text = sel.toString();
  if (text.trim().length < 2) return null;
  const at = endOf(range);

  const file = el.closest<HTMLElement>("[data-cite-path]");
  if (file) {
    const path = file.dataset.citePath ?? "";
    let from = 0;
    let to = 0;
    const lines = [...file.querySelectorAll(".code-line")];
    if (lines.length) {
      // The reader draws every line, so the lines the range touches are its numbers.
      const hit = lines.map((l, i) => (range.intersectsNode(l) ? i + 1 : 0)).filter(Boolean);
      from = hit[0] ?? 0;
      to = hit.at(-1) ?? 0;
    } else {
      // The editor draws only the lines in view, and says which the selection covers.
      const m = /^(\d+)-(\d+)$/.exec(file.dataset.citeLines ?? "");
      if (m) [from, to] = [Number(m[1]), Number(m[2])];
    }
    if (!path || !from) return null;
    return { picked: { source: { kind: "file", path, from, to: Math.max(from, to) }, text }, at };
  }

  const diff = el.closest<HTMLElement>(".rsp-diff[data-path]");
  if (diff) {
    const path = diff.dataset.path ?? "";
    const rows = [...diff.querySelectorAll(".rsp-line:not(.rsp-hunk), .dv-cell:not(.empty)")].filter((r) => range.intersectsNode(r)).map(diffRow);
    const numbered = rows.map((r) => r.n).filter(Boolean);
    if (!path || !rows.length) return null;
    const signed = rows.some((r) => r.sign !== " ");
    const body = rows.map((r) => (signed ? `${r.sign}${r.code}` : r.code)).join("\n");
    const from = numbered.length ? Math.min(...numbered) : 1;
    return { picked: { source: { kind: "diff", path, from, to: numbered.length ? Math.max(...numbered) : from }, text: body || text }, at };
  }

  const row = el.closest<HTMLElement>("[data-feed-sid][data-seq]");
  if (row && row.dataset.feedSid === sid) {
    const seq = num(row.dataset.seq);
    const lane = row.dataset.lane;
    const around = (el.closest(".msg-bubble") ?? row).textContent ?? "";
    // Its words as the reply has them, chips inside their sentence; the selection's own text if that reads as nothing.
    const words = wordsIn(range);
    return { picked: { source: { kind: "message", seq }, text: words.length >= 2 ? words : text }, around, ...(lane ? { lane } : {}), at };
  }
  return null;
}
