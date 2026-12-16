import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button as KitButton } from "@/components/affect/button";
import { TextArea as KitTextArea } from "@/components/affect/text-area";
import { clampPicked, formatCite, formatQuote, sideNote, sourceLabel, type Picked, type Turn } from "../cite.js";
import type { SessionEvent } from "../types.js";
import type { SessionState } from "../session/projection.js";
import { MAIN_LANE } from "../types.js";
import { agentNameFor } from "./agent-name.js";
import { pickSelection, type Pick } from "./cite-pick.js";
import { isLocal } from "./edition.js";
import { Icon } from "./icons.js";
import { putInBox } from "./quote-box.js";
import { ContextMenu } from "./ui.js";
import "./cite.css";

/**
 * Quote, Cite and Side chat on a selection (cite.ts). Select words in a reply, lines of a file or of a change: one small button
 * appears by the end of the selection, and its menu has the three. Quote and Cite put words in the message box (nothing is sent);
 * Side chat opens a small card to ask a quick question about it, answered on the coding tool's small model, kept out of the
 * session: dismissed, it is gone; sent back, it is a note in the box. Idea from T3 Code's selection toolbar (MIT); the code is ours.
 */

const BTN = 28;

/** Whether a point is inside the window: a selection scrolled out of sight takes its button with it. */
const inView = (at: { x: number; y: number }) => at.y >= 0 && at.y <= window.innerHeight && at.x >= 0 && at.x <= window.innerWidth;

/** Where something of this size goes by a point, kept inside the window. */
function place(at: { x: number; y: number }, w: number, h: number): { left: number; top: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = Math.max(8, Math.min(at.x + 6, vw - w - 8));
  // Under the point, or over it when there's no room under; either way inside the window, whatever the point (it was clamped only
  // when over it, so a point near the top edge put the card's head off screen).
  const top = at.y + 8 + h > vh - 8 ? at.y - h - 8 : at.y + 8;
  return { left, top: Math.max(8, Math.min(top, vh - h - 8)) };
}

export default function CiteLayer({ sid, state, events, me }: { sid: string; state: SessionState; events: SessionEvent[]; me: string }) {
  // A coding session of the local edition's: a Work page's documents have their own comments.
  return isLocal() && !state.options.work ? <Layer sid={sid} state={state} events={events} me={me} /> : null;
}

function Layer({ sid, state, events, me }: { sid: string; state: SessionState; events: SessionEvent[]; me: string }) {
  const anchor = useRef<HTMLSpanElement>(null);
  /** The session's own screen: where its box is, and what a selection must be inside of. */
  const root = () => anchor.current?.closest(".session-view") ?? null;
  const [pick, setPick] = useState<Pick | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [side, setSide] = useState<{ pick: Pick; point: { x: number; y: number } } | null>(null);
  // The latest, read from the page's listeners without rebuilding them.
  const live = useRef({ state, events, me, menu, side });
  live.current = { state, events, me, menu, side };

  /** The name the words are from: the agent's, or the person's who wrote the message. */
  const named = useCallback((p: Pick): Pick => {
    if (p.picked.source.kind !== "message") return p;
    const { state: st, events: ev, me: you } = live.current;
    const lane = p.lane ?? MAIN_LANE;
    const e = ev.find((x) => x.seq === (p.picked.source as { seq: number }).seq);
    const human = e?.body.type === "instruction" || e?.body.type === "chat";
    const who = human ? (e!.actor.id === you ? "You" : e!.actor.name) : agentNameFor(st, lane);
    return { ...p, picked: { ...p.picked, source: { ...p.picked.source, who } } };
  }, []);

  useEffect(() => {
    const root = anchor.current?.closest(".session-view");
    if (!root) return;
    let down = false;
    let timer = 0;
    const look = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (down || live.current.menu || live.current.side) return;
        const p = pickSelection(root, sid);
        setPick(p ? named(p) : null);
      }, 30);
    };
    const onDown = (e: MouseEvent) => {
      if (!(e.target as Element | null)?.closest?.(".cite-btn, .cite-pop")) down = true;
    };
    const onUp = () => {
      down = false;
      look();
    };
    const onSel = () => {
      // A selection that went (a click elsewhere) takes the button with it; a new one is read when the mouse is up.
      if (window.getSelection()?.isCollapsed && !live.current.menu && !live.current.side) setPick(null);
    };
    // The chat scrolling (a running agent's steps arriving, or the person) moves the words: the button goes with them, and goes
    // only when they are out of sight. It went on any scroll before, so in a running session it was gone before it could be pressed
    // (Arun, 2026-12-16: "side chat is broken").
    let frame = 0;
    const away = () => {
      if (live.current.menu || live.current.side || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (live.current.menu || live.current.side) return;
        const p = pickSelection(root, sid);
        setPick(p && inView(p.at) ? named(p) : null);
      });
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("mouseup", onUp, true);
    document.addEventListener("keyup", look, true);
    document.addEventListener("selectionchange", onSel);
    document.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("mouseup", onUp, true);
      document.removeEventListener("keyup", look, true);
      document.removeEventListener("selectionchange", onSel);
      document.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
    };
  }, [sid, named]);

  const done = () => {
    window.getSelection()?.removeAllRanges();
    setPick(null);
    setMenu(null);
  };
  const items = (p: Pick) => () => [
    { label: "Quote", icon: "message" as const, onSelect: () => (putInBox(root(), formatQuote(p.picked), "block"), done()) },
    { label: "Cite", icon: "link" as const, onSelect: () => (putInBox(root(), formatCite(p.picked), "inline"), done()) },
    // By the button, where the words are now (the menu opens under it), not where they were when picked.
    { label: "Side chat", icon: "chat" as const, onSelect: () => (setSide({ pick: p, point: live.current.menu ? { x: live.current.menu.x, y: live.current.menu.y - 4 } : p.at }), done()) },
  ];

  // Beside the chat's Quote pill when it shows for the same words (Arun, 2026-12-14: "the side chat button thing is not properly
  // placed"): one small bar, its right end, the pill's height; else by the selection's end as before. Read from the pill's own
  // left/top and size, not its box, which its entry animation moves.
  const [dock, setDock] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (!pick) return setDock(null);
    const id = requestAnimationFrame(() => {
      const q = document.querySelector<HTMLElement>(".quote-pop");
      if (!q) return setDock(null);
      const left = parseFloat(q.style.left) + q.offsetWidth / 2 + 4;
      const top = parseFloat(q.style.top) + 6;
      setDock(left + q.offsetHeight > innerWidth - 8 ? null : { left, top });
    });
    return () => cancelAnimationFrame(id);
  }, [pick]);
  const pos = pick ? (dock ?? place({ x: pick.at.x, y: pick.at.y }, BTN, BTN)) : null;
  return (
    <>
      <span ref={anchor} hidden />
      {createPortal(
        <>
          {pick && pos && (
            <button
              type="button"
              className={dock ? "cite-btn docked" : "cite-btn"}
              style={{ left: pos.left, top: pos.top }}
              aria-label="Quote, cite or ask about the selection"
              aria-haspopup="menu"
              title="Quote, cite or ask about this"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({ x: r.left, y: r.bottom + 4 });
              }}
            >
              <Icon name="chat" size={15} />
            </button>
          )}
          {pick && menu && <ContextMenu at={menu} items={items(pick)} onClose={() => setMenu(null)} compact />}
          {side && <SideChat sid={sid} pick={side.pick} point={side.point} root={root} onClose={() => setSide(null)} />}
        </>,
        document.body,
      )}
    </>
  );
}

/** The small card: the picked words, the questions and answers so far, a box, and Send back or Close. */
function SideChat({ sid, pick, point, root, onClose }: { sid: string; pick: Pick; point: { x: number; y: number }; root: () => Element | null; onClose: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const card = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const picked: Picked = pick.picked;
  const shown = clampPicked(picked.text, 400).text;
  const answered = turns.filter((t) => t.a);

  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), onClose());
    document.addEventListener("keydown", on, true);
    return () => document.removeEventListener("keydown", on, true);
  }, [onClose]);
  useEffect(() => void log.current?.scrollTo({ top: log.current.scrollHeight }), [turns, busy]);
  // Placed by its real size, and again as it grows with each answer or the window changes: it was placed once on a guess of its
  // height, so a taller card ran off the window's edge, its question box with it.
  const [at, setAt] = useState(() => place(point, 340, 300));
  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const fit = () => setAt((was) => ((now) => (now.left === was.left && now.top === was.top ? was : now))(place(point, el.offsetWidth, el.offsetHeight)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener("resize", fit);
    return () => (ro.disconnect(), window.removeEventListener("resize", fit));
  }, [point]);

  const ask = async () => {
    const question = q.trim();
    if (!question || busy) return;
    setBusy(true);
    setErr("");
    setTurns((t) => [...t, { q: question, a: "" }]);
    setQ("");
    try {
      const r = await fetch(`/api/sessions/${encodeURIComponent(sid)}/side-chat`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: picked.text, source: picked.source, ...(pick.around ? { around: pick.around } : {}), ...(pick.lane ? { lane: pick.lane } : {}), turns: answered, question }),
        signal: AbortSignal.timeout(120_000),
      });
      const j = (await r.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!r.ok || !j.text) throw new Error(j.error || (r.status === 404 ? "Side chat isn't available in this build." : "Couldn't ask just now."));
      setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, a: j.text! } : x)));
    } catch (e) {
      // The question goes back in the box, so a failed ask costs nothing to try again.
      setTurns((t) => t.slice(0, -1));
      setQ(question);
      setErr(e instanceof Error ? e.message : "Couldn't ask just now.");
    } finally {
      setBusy(false);
    }
  };
  const sendBack = () => {
    putInBox(root(), sideNote(picked, turns), "block");
    onClose();
  };

  return createPortal(
    <div ref={card} className="cite-pop" role="dialog" aria-label="Side chat" style={{ left: at.left, top: at.top }} onMouseDown={(e) => e.stopPropagation()}>
      <div className="cite-head">
        <span className="cite-src" title={sourceLabel(picked.source)}>
          {sourceLabel(picked.source)}
        </span>
        <button type="button" className="icon-btn tiny" aria-label="Close the side chat" onClick={onClose}>
          <Icon name="x" size={13} />
        </button>
      </div>
      <blockquote className="cite-quote">{shown}</blockquote>
      {turns.length > 0 && (
        <div ref={log} className="cite-log" aria-live="polite">
          {turns.map((t, i) => (
            <div key={i} className="cite-turn">
              <p className="cite-q">{t.q}</p>
              {t.a ? <p className="cite-a">{t.a}</p> : <p className="cite-a wait">Thinking...</p>}
            </div>
          ))}
        </div>
      )}
      {err && (
        <p className="cite-err" role="alert">
          {err}
        </p>
      )}
      <KitTextArea
        autoFocus
        minRows={1}
        value={q}
        aria-label="Ask about this"
        placeholder="Ask about this"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void ask());
        }}
      />
      <div className="cite-acts">
        <span className="cite-note">Only you see this</span>
        <span className="cite-sp" />
        <KitButton size="sm" variant="ghost" disabled={!answered.length} onClick={sendBack} data-testid="cite-send-back">
          Send back as a note
        </KitButton>
        <KitButton size="sm" variant="primary" icon={<Icon name="send" size={13} />} disabled={!q.trim() || busy} loading={busy} onClick={() => void ask()} data-testid="cite-ask">
          Ask
        </KitButton>
      </div>
    </div>,
    document.body,
  );
}
