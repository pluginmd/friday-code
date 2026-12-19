import { useEffect, useRef, useState } from "react";
import { IconButton } from "@/components/affect/icon-button";
import { cn } from "@/lib/utils";
import { type SessionState } from "../session/projection.js";
import { agentNameFor } from "./agent-name.js";
import { Icon } from "./icons.js";
import { copyText } from "./picture-actions.js";
import { clearArea, jumpToSeq, reducedMotion } from "./jump-to-seq.js";
import { type SentMessage } from "./sent-messages.js";
import { attachmentsWord, previewOf } from "./sent-preview.js";
import { type SentSlot } from "./sent-store.js";
import "./messages-panel.css";

/** How far up from the end still counts as at the latest. */
const NEAR_END_PX = 80;
/** More than this many and the list gets a find box. */
const FIND_FROM = 8;

/** Whether a message matches what is typed in the find box: its words, or its number. */
const matches = (m: SentMessage, q: string) => {
  const t = q.trim().toLowerCase().replace(/^#/, "");
  return !t || String(m.n) === t || m.text.toLowerCase().includes(t);
};

/** A scroll box the list's current row is kept in view in: the nearest that scrolls, never the page. */
function scroller(el: HTMLElement | null): HTMLElement | null {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    const y = getComputedStyle(n).overflowY;
    if ((y === "auto" || y === "scroll") && n.scrollHeight > n.clientHeight) return n;
  }
  return null;
}

/**
 * Details' Messages list (issue #59): every message the person sent in this thread, numbered in send order, the one in view in the
 * chat marked; a press scrolls the chat to it. It follows the focused column in a split and the chat's current view (sent-messages.ts).
 */
export default function MessagesPanel({ slot, state, onClose }: { /** The chat column the list follows (ThreadCard: the focused one). */ slot: SentSlot | null; state: SessionState; onClose: () => void }) {
  const list: readonly SentMessage[] = slot?.messages ?? [];
  const several = !state.options.team && Object.keys(state.engines).length > 1;
  const [current, setCurrent] = useState<number | null>(null);
  const [away, setAway] = useState(false);
  const [said, setSaid] = useState("");
  /** The row that holds the list's one Tab stop. */
  const [stop, setStop] = useState<number | null>(null);
  const [find, setFind] = useState("");
  const listRef = useRef<HTMLOListElement>(null);
  const seqKey = list.map((m) => m.seq).join(",");

  // The message in view: the last whose row starts above the middle of the chat (at its end, anywhere in it), as rows cross that line.
  useEffect(() => {
    const column = slot?.column();
    const sc = column?.querySelector<HTMLElement>("[data-scroll-root]");
    if (!column || !sc) return;
    const seqs = new Set(list.map((m) => m.seq));
    const rows = () => Array.from(column.querySelectorAll<HTMLElement>("[data-feed-sid][data-seq]")).filter((el) => seqs.has(Number(el.dataset.seq)));
    let frame = 0;
    const work = () => {
      frame = 0;
      // The part of the chat clear of the message box, its middle the line (where a jump puts a message).
      const box = clearArea(sc);
      const atEnd = sc.scrollHeight - sc.clientHeight - sc.scrollTop <= NEAR_END_PX;
      setAway(!atEnd);
      const line = atEnd ? box.bottom : (box.top + box.bottom) / 2;
      let cur: number | null = null;
      let below: number | null = null;
      for (const el of rows()) {
        const r = el.getBoundingClientRect();
        if (!r.height) continue;
        if (r.top <= line) cur = Number(el.dataset.seq);
        else if (below === null) below = Number(el.dataset.seq);
      }
      setCurrent(cur ?? below);
    };
    const ask = () => void (frame ||= requestAnimationFrame(work));
    const io = typeof IntersectionObserver === "function" ? new IntersectionObserver(ask, { root: sc, rootMargin: "0px 0px -50% 0px" }) : null;
    const watch = () => (io?.disconnect(), rows().forEach((el) => io?.observe(el)));
    watch();
    // Rows drawn later (Show earlier, a jump opening the chat back, a message just sent): watched too.
    const host = rows()[0]?.parentElement ?? sc.firstElementChild;
    const mo = new MutationObserver(() => (watch(), ask()));
    if (host) mo.observe(host, { childList: true });
    sc.addEventListener("scroll", ask, { passive: true });
    ask();
    return () => (io?.disconnect(), mo.disconnect(), sc.removeEventListener("scroll", ask), cancelAnimationFrame(frame));
  }, [slot, seqKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // The current row kept in view in the list, unless the person is moving through the list themselves.
  useEffect(() => {
    const ol = listRef.current;
    if (current === null || !ol || ol.contains(document.activeElement)) return;
    const row = ol.querySelector<HTMLElement>(`[data-msg="${current}"]`);
    const box = scroller(ol);
    if (!row || !box) return;
    const r = row.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (r.top < b.top) box.scrollTop += r.top - b.top - 8;
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 8;
  }, [current]);

  const jump = (m: SentMessage) => {
    const column = slot?.column();
    if (!column) return;
    setCurrent(m.seq);
    jumpToSeq(m.seq, { scope: column, exact: true, place: "clear", flash: "bubble", done: (row) => (setSaid(""), requestAnimationFrame(() => setSaid(row ? `Jumped to message ${m.n}` : `Message ${m.n} is not in the chat`))) });
  };
  const latest = () => {
    const sc = slot?.column()?.querySelector<HTMLElement>("[data-scroll-root]");
    sc?.scrollTo({ top: sc.scrollHeight, behavior: reducedMotion() ? "auto" : "smooth" });
  };

  const finding = list.length > FIND_FROM;
  const shown = finding && find.trim() ? list.filter((m) => matches(m, find)) : list;
  const copy = (m: SentMessage) =>
    void copyText(m.text).then(
      () => (setSaid(""), requestAnimationFrame(() => setSaid(`Message ${m.n} copied`))),
      () => setSaid("Couldn't copy"),
    );
  const stopAt = stop !== null && shown.some((m) => m.seq === stop) ? stop : shown.some((m) => m.seq === current) ? current : (shown.at(-1)?.seq ?? null);
  const move = (e: React.KeyboardEvent<HTMLOListElement>) => {
    const at = shown.findIndex((m) => m.seq === stopAt);
    const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? shown.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const m = shown[Math.max(0, Math.min(shown.length - 1, to))];
    if (!m) return;
    setStop(m.seq);
    listRef.current?.querySelector<HTMLElement>(`[data-msg="${m.seq}"]`)?.focus();
  };

  return (
    <section className="mx-sec" role="region" aria-label="Messages">
      <div className="mx-head">
        <span className="tc-ic">
          <Icon name="message" size={15} />
        </span>
        <b>Messages</b>
        <span className="tc-dim">{list.length}</span>
        <span className="mx-sp" />
        <IconButton icon={<Icon name="x" size={14} />} label="Close messages" size="md" onClick={onClose} />
      </div>
      {finding && (
        <input
          className="mx-find"
          type="search"
          value={find}
          placeholder="Find a message"
          aria-label="Find a message"
          spellCheck={false}
          onChange={(e) => setFind(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && find) (e.preventDefault(), e.stopPropagation(), setFind(""));
            else if (e.key === "Enter" && shown[0]) (e.preventDefault(), jump(shown[0]));
            else if (e.key === "ArrowDown" && shown[0]) (e.preventDefault(), listRef.current?.querySelector<HTMLElement>(`[data-msg="${shown[0].seq}"]`)?.focus());
          }}
        />
      )}
      {list.length === 0 ? (
        <p className="mx-empty">No messages in this view</p>
      ) : shown.length === 0 ? (
        <p className="mx-empty">No matches</p>
      ) : (
        <ol ref={listRef} className="mx-list" onKeyDown={move}>
          {shown.map((m) => {
            const line = previewOf(m.text, m.attachments);
            const onlyFiles = m.attachments > 0 && line === attachmentsWord(m.attachments);
            const sub = [
              m.attachments > 0 && !onlyFiles ? attachmentsWord(m.attachments) : null,
              several ? `to ${agentNameFor(state, m.lane)}` : null,
              m.queued ? "Queued" : null,
            ].filter(Boolean);
            return (
              <li key={m.seq} className="mx-li">
                <button
                  type="button"
                  data-msg={m.seq}
                  className={cn("mx-row", m.seq === current && "cur")}
                  tabIndex={m.seq === stopAt ? 0 : -1}
                  aria-current={m.seq === current ? "true" : undefined}
                  onFocus={() => setStop(m.seq)}
                  onClick={() => jump(m)}
                  title={m.text.length > 60 ? (m.text.length > 400 ? `${m.text.slice(0, 400)}…` : m.text) : undefined}
                >
                  <span className="mx-n">{m.n}</span>
                  <span className="mx-main">
                    <span className="mx-text">{line}</span>
                    {sub.length > 0 && (
                      <span className="mx-sub">
                        {m.attachments > 0 && !onlyFiles && <Icon name="paperclip" size={12} />}
                        {sub.join(" · ")}
                      </span>
                    )}
                  </span>
                </button>
                <IconButton className="mx-copy" icon={<Icon name="copy" size={13} />} label={`Copy message ${m.n}`} title="Copy" size="sm" tabIndex={-1} onClick={() => copy(m)} />
              </li>
            );
          })}
        </ol>
      )}
      {away && list.length > 0 && (
        <button type="button" className="mx-back" onClick={latest}>
          <Icon name="arrowDown" size={13} />
          Back to the latest
        </button>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {said}
      </p>
    </section>
  );
}
