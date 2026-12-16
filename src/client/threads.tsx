import { useContext, useEffect, useLayoutEffect, useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { EngineTool } from "../types.js";
import { NEW_THREAD, NEW_THREAD_ON_OPEN, newThreadHome, ThreadsCtx, type ThreadsData } from "./threads-data.js";
import { useUnread } from "./unread.js";
import { Icon } from "./icons.js";
import { EngineMark } from "./BrandMarks.js";
import { placeCard, relTime, useDismiss } from "./ui.js";
import { isTeamSid } from "./Teammates.js";
import { folderName } from "./Workspace.js";
import { LiveClock, useNow } from "./presence.js";
import { Shine } from "./shine.js";
import { workingStep } from "../step-words.js";
import type { Identity, RecentSession, RepoUse } from "./storage.js";
import "./threads.css";

/**
 * Threads: several sessions in one project folder, side by side (Arun, 2026-11-15: "i kinda like s1 and A but we need to refine
 * this design more and also make it easy to use and understand with the ring working states"; "Yes, build it"). A thread is a
 * coding session like any other; the project is the folder they share. Its tabs sit in the session's header, each with the ring
 * the sidebar gives it, a card of where it stands on hover, and + for the next one, on Home's box with the folder picked (since
 * 2026-12-09). Closing a tab only takes it out of the strip: the session goes on, and stays in the sidebar.
 */

/** The project a session works in: its main lane's folder (reposOf). */
export type ThreadProject = RepoUse & { path: string };

const CLOSED_KEY = "mpa.threadsClosed";
function loadClosed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-400) : [];
  } catch {
    return [];
  }
}
function saveClosed(v: string[]): void {
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify(v.slice(-400)));
  } catch {
    /* a preference */
  }
}

const openSession = (sid: string, invite?: string) => dispatchEvent(new CustomEvent("friday:open-session", { detail: { sid, ...(invite ? { invite } : {}) } }));
const labelOf = (r: RecentSession) => r.alias || r.title || "Untitled";

/** Where a thread stands, as the sidebar's row has it (Sidebar.tsx ChatRow): the same ring, so a tab and its row never disagree. */
function standing(d: ThreadsData, sid: string) {
  const a = d.attention;
  const needs = a.items.find((i) => i.sid === sid) ?? null;
  const working = a.working.get(sid) ?? null;
  const crew = a.crews.get(sid) ?? null;
  const waiting = a.needSids.has(sid);
  const state: "needs" | "working" | "idle" = needs || (waiting && !working) ? "needs" : working ? "working" : "idle";
  return { needs, working, crew, state };
}

/** Its ring, the sidebar row's own (Sidebar.tsx ThreadRing, handed down by App so this chunk doesn't pull the sidebar in). */
function Ring({ d, sid, active }: { d: ThreadsData; sid: string; active: boolean }) {
  return <>{d.ring(sid, active)}</>;
}

/**
 * The strip as the start of a tab group's bar (TabGroups.tsx; Arun, 2026-12-05, Orca's tab groups): the group's own + and ··· take
 * the place of this strip's +, so New thread opens under the group's +; this thread's tab is in front only while its chat is, and
 * pressed when it isn't, brings the chat back; each tab carries its agent's mark; this thread's tab can be dragged to another group
 * and has the group's menu on a right-click.
 */
export interface ThreadBar {
  /** The + that New thread opens under. */
  anchor: () => HTMLElement | null;
  /** This thread's chat is the tab in front of its group. */
  front: boolean;
  onFront: () => void;
  /** A thread's agent, by its mark. */
  mark: (sid: string) => ReactNode;
  /** This thread's tab picked up, to move or split. */
  onDrag: (e: ReactDragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  /** This thread's tab right-clicked. */
  onMenu: (e: ReactMouseEvent<HTMLElement>) => void;
  /** Another thread's tab picked up, to drop on a group and open its chat beside this one (mock o3). */
  onDragThread: (e: ReactDragEvent<HTMLElement>, r: RecentSession) => void;
  /** Another thread's tab pressed: its chat brought to the front when it is open beside this one (true), else left to open it. */
  onOther: (sid: string) => boolean;
  /** Another thread's chat is in front of this group: its tab here is the one pressed (split-layout.tsx, Single). */
  shown?: (sid: string) => boolean;
  /** Its × pressed while its chat is open in this group: that chat closed (true), the thread left in the strip. */
  closeShown?: (sid: string) => boolean;
  /** The threads the strip lists, told back as they change. */
  listed?: (sids: string[]) => void;
  /** Another thread in a pane of its own beside this one: its pane's header names it, so the strip leaves it out. */
  away?: (sid: string) => boolean;
}

/**
 * The project's threads in the header, in the order they were started: the open one is the session's title (pressed, it is
 * renamed, as the title was), the others open with a press, + starts another.
 */
export function ThreadTabs({ sid, title, project, identity, tool, running, onRename, bar }: { sid: string; title: string; project: ThreadProject; identity: Identity; /** The coding tool this session runs, the new thread's to start with. */ tool?: EngineTool | undefined; /** This session's agents are at work now, in the folder unless it is in a worktree. */ running: boolean; /** Pressing the open tab's name: rename it, when you may. */ onRename?: (() => void) | undefined; /** Drawn as the start of a tab group's bar. */ bar?: ThreadBar }) {
  const d = useContext(ThreadsCtx);
  const [closed, setClosed] = useState(loadClosed);
  const plus = useRef<HTMLButtonElement>(null);
  const unread = useUnread();
  const now = Date.now();
  // Opened again from the sidebar or a link: back in the strip.
  useEffect(() => {
    if (!closed.includes(sid)) return;
    const next = closed.filter((x) => x !== sid);
    setClosed(next);
    saveClosed(next);
  }, [sid]); // eslint-disable-line react-hooks/exhaustive-deps
  // Opened from a folder's + in the sidebar (Sidebar.tsx): with New thread up.
  useEffect(() => {
    try {
      if (sessionStorage.getItem(NEW_THREAD_ON_OPEN) !== sid) return;
      sessionStorage.removeItem(NEW_THREAD_ON_OPEN);
    } catch {
      return;
    }
    // Home's box, in this project's folder: the one new-thread screen (the 2026-12-09 audit's fix 7).
    newThreadHome(project.path);
  }, [sid]); // eslint-disable-line react-hooks/exhaustive-deps
  // ⌘N and ⌘T (App.tsx, TabGroups.tsx): a new thread in this project, on Home's box with its folder picked. It was a popover of its
  // own here, with other choices than Home's box (Arun, 2026-12-09: "I need this product to be so easy to use and navigate").
  const folderNow = useRef(project.path);
  folderNow.current = project.path;
  useEffect(() => {
    const on = (e: Event) => {
      (e as CustomEvent<{ handled: boolean }>).detail.handled = true;
      newThreadHome(folderNow.current);
    };
    addEventListener(NEW_THREAD, on);
    return () => removeEventListener(NEW_THREAD, on);
  }, []);
  const [listing, setListing] = useState(false);
  const allBtn = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const over = useOverflow(strip, sid);
  // How many tabs the chat's bar has room for at a readable width (THREAD_TAB_W each): three in a wide one, fewer in a narrow one.
  const fits = useBarFits(strip, !!bar);
  // The threads listed, told to the tab group's bar as they change (split-layout.tsx): read after the draw, set further down.
  const listedNow = useRef("");
  const told = useRef<string | null>(null);
  useEffect(() => {
    if (told.current === listedNow.current) return;
    told.current = listedNow.current;
    bar?.listed?.(listedNow.current ? listedNow.current.split(",") : []);
  });
  if (!d) return null;
  const here: RecentSession = d.recents.find((r) => r.sid === sid) ?? { sid, title, invite: "", role: "owner", openedAt: now };
  // The project's sessions you have: the one open here always, the others unless closed from the strip.
  const threads = d.recents
    .filter((r) => r.sid !== sid && r.repos?.[0]?.name === project.name && !isTeamSid(r.sid) && !closed.includes(r.sid) && !bar?.away?.(r.sid))
    .concat(here)
    .sort((a, b) => a.openedAt - b.openedAt);
  // As many as fit, each wide enough to read: the open one, one shown beside it in the bar, and the newest others; the rest are
  // in the All threads list (Arun, 2026-12-09: "I need this product to be so easy to use and navigate"; the audit's fix 6: four
  // threads shrank to "SLO…", "A…" and a "4 ▾", a second, unreadable list of what the sidebar already lists).
  const tabbed = tabbedThreads(threads, sid, (x) => !!bar?.shown?.(x), fits);
  const close = (r: RecentSession) => {
    const next = [...closed.filter((x) => x !== r.sid), r.sid];
    setClosed(next);
    saveClosed(next);
    if (r.sid !== sid) return;
    // The open one closed: its neighbour opens, the one after it, else the one before.
    const at = threads.findIndex((t) => t.sid === sid);
    const to = threads[at + 1] ?? threads[at - 1];
    if (to) openSession(to.sid, to.invite);
  };
  // Another of the project's threads at work in the folder itself, not a worktree of its own: a new one goes in a worktree.
  const name = folderName({ name: project.name, path: project.path });
  const labelFor = (r: RecentSession) => (r.sid === sid ? title : labelOf(r));
  // A thread scrolled out of sight that waits on you: the All threads button says so, since its tab can't.
  const offStrip = threads.filter((r) => !tabbed.includes(r)).map((r) => r.sid);
  const hiddenNeeds = [...over.hidden, ...offStrip].some((x) => standing(d, x).state === "needs");
  listedNow.current = tabbed.map((r) => r.sid).join(",");
  return (
    <div className="thr-tabs" data-fits={fits}>
      <div ref={strip} className="thr-strip" role="tablist" aria-label={`Threads in ${name}`} data-l={over.left || undefined} data-r={over.right || undefined}>
        {tabbed.map((r) => {
          const here = r.sid === sid;
          const front = here ? !bar || bar.front : !!bar?.shown?.(r.sid);
          return (
            <ThreadTab
              key={r.sid}
              d={d}
              r={r}
              label={labelFor(r)}
              active={front}
              here={here}
              unread={unread.has(r.sid)}
              closable={threads.length > 1}
              onOpen={() => (!here ? bar?.onOther(r.sid) || openSession(r.sid, r.invite) : front ? onRename?.() : bar?.onFront())}
              onClose={() => (!here && bar?.closeShown?.(r.sid)) || close(r)}
              renamable={here && front && !!onRename}
              quiet={listing}
              {...(bar ? { mark: bar.mark(r.sid), card: true } : {})}
              {...(bar && here ? { onDrag: bar.onDrag, onDragEnd: bar.onDragEnd, onMenu: bar.onMenu } : bar ? { onDrag: (e: ReactDragEvent<HTMLElement>) => bar.onDragThread(e, r), onDragEnd: bar.onDragEnd } : {})}
            />
          );
        })}
      </div>
      {/* More threads than the strip can show: every one of them, in a list to pick from (Arun, 2026-11-18: "we need to add design
          support for large amount of threads too"). */}
      {(over.any || listing || offStrip.length > 0) && (
        <button
          ref={allBtn}
          type="button"
          className={`thr-all${listing ? " on" : ""}`}
          aria-label={`All ${threads.length} threads in ${name}${hiddenNeeds ? ", one out of sight needs you" : ""}`}
          title={`All ${threads.length} threads in ${name}`}
          aria-haspopup="dialog"
          aria-expanded={listing}
          onClick={() => setListing((v) => !v)}
        >
          <span className="thr-all-n">{threads.length}</span>
          <Icon name="chevronDown" size={12} />
          {hiddenNeeds && <span className="thr-all-dot" aria-hidden="true" />}
        </button>
      )}
      {listing && <AllThreads trigger={allBtn.current} d={d} threads={threads} sid={sid} labelFor={labelFor} unread={unread} name={name} onPick={(r) => (setListing(false), r.sid !== sid && openSession(r.sid, r.invite))} onClose={() => setListing(false)} />}
      {!bar && <button ref={plus} type="button" className="thr-new" aria-label={`New thread in ${name}`} title={`New thread in ${name} (${/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘N" : "Ctrl+N"})`} onClick={() => newThreadHome(project.path)}>
        <Icon name="plus" size={14} />
      </button>}
    </div>
  );
}

/** At most this many of a project's threads are tabs; the rest are a press away in All threads. */
// As many as fit at a readable width (Arun, 2026-12-12: "the tab panels should be dynamic because it should fill the empty space").
export const MAX_THREAD_TABS = 12;

/**
 * Which threads are tabs, in the strip's order: the open one, any shown in a pane beside it, then the newest of the rest up to
 * MAX_THREAD_TABS.
 */
export function tabbedThreads<T extends { sid: string; openedAt: number }>(threads: readonly T[], open: string, shown: (sid: string) => boolean = () => false, max = MAX_THREAD_TABS): T[] {
  const keep = new Set(threads.filter((r) => r.sid === open || shown(r.sid)).map((r) => r.sid));
  for (const r of [...threads].sort((a, b) => b.openedAt - a.openedAt)) {
    if (keep.size >= Math.max(1, Math.min(MAX_THREAD_TABS, max))) break;
    keep.add(r.sid);
  }
  return threads.filter((r) => keep.has(r.sid));
}

/** A thread tab's width with its whole short name: ring, mark, a dozen letters and its ×. */
export const THREAD_TAB_W = 172;
/** What the bar keeps beside the threads: its + and ⋯, and the All threads button. */
const BAR_KEEPS = 120;
/** Tabs at THREAD_TAB_W that fit in a bar this wide, at least one. */
export const tabsFit = (barWidth: number): number => Math.max(1, Math.min(MAX_THREAD_TABS, Math.floor((barWidth - BAR_KEEPS) / THREAD_TAB_W)));

/** How many thread tabs the chat's bar has room for, read again as it resizes, in a tab group's bar or the header. */
function useBarFits(ref: RefObject<HTMLDivElement | null>, inBar: boolean): number {
  const [n, setN] = useState(MAX_THREAD_TABS);
  useLayoutEffect(() => {
    // In a tab group's bar, its width; in the header, the room the strip's row has.
    const bar = inBar ? ref.current?.closest<HTMLElement>(".tg-bar") : ref.current?.closest<HTMLElement>(".thr-tabs");
    if (!bar) return;
    const read = () => setN(tabsFit(bar.clientWidth));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [inBar]); // eslint-disable-line react-hooks/exhaustive-deps
  return n;
}

/** How far the strip runs past its edges: whether it does at all, on which side, and which tabs are out of sight (by sid). */
type Overflow = { any: boolean; left: boolean; right: boolean; hidden: string[] };
const FITS: Overflow = { any: false, left: false, right: false, hidden: [] };
/** A tab counts as out of sight once less than this much of it shows, under the edge's fade. */
const PEEK = 24;

/**
 * The strip of a project with many threads (Arun, 2026-11-18: "we need to add design support for large amount of threads too"): its
 * tabs keep a readable width and scroll sideways, a fade on the side that has more, a mouse's wheel scrolling it too, and the open
 * tab always in sight. Measured after every render (cheap: a few rectangles), and on scroll and resize.
 */
function useOverflow(ref: RefObject<HTMLDivElement | null>, sid: string): Overflow {
  const [over, setOver] = useState<Overflow>(FITS);
  const measure = useRef(() => {});
  measure.current = () => {
    const el = ref.current;
    if (!el) return;
    const any = el.scrollWidth > el.clientWidth + 1;
    const box = el.getBoundingClientRect();
    const hidden = any
      ? [...el.querySelectorAll<HTMLElement>(".thr-tab")].filter((t) => ((r) => r.right < box.left + PEEK || r.left > box.right - PEEK)(t.getBoundingClientRect())).map((t) => t.dataset.sid ?? "")
      : [];
    const next = { any, left: any && el.scrollLeft > 1, right: any && el.scrollLeft + el.clientWidth < el.scrollWidth - 1, hidden };
    setOver((o) => (o.any === next.any && o.left === next.left && o.right === next.right && o.hidden.join() === next.hidden.join() ? o : next));
  };
  // Measured when something it measures can have changed: the strip's size or a tab's (a ResizeObserver on each), a tab come or
  // gone, a scroll. Not after every render: the strip renders on every live event, and reading its widths there laid out the whole
  // page, mid-commit, each time; in a busy session that was a third of all the page's work (soak profile, 2026-11-30). At most once
  // a frame, where the frame's own layout is.
  useLayoutEffect(() => measure.current(), [sid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const on = () => void (frame ||= requestAnimationFrame(() => ((frame = 0), measure.current())));
    const ro = new ResizeObserver(on);
    ro.observe(el);
    const watchTabs = () => el.querySelectorAll<HTMLElement>(".thr-tab").forEach((t) => ro.observe(t));
    watchTabs();
    const mo = new MutationObserver(() => (watchTabs(), on()));
    mo.observe(el, { childList: true });
    el.addEventListener("scroll", on, { passive: true });
    // A mouse's wheel goes up and down: over the strip it scrolls along it. A trackpad's sideways swipe is left as it is.
    const wheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => (cancelAnimationFrame(frame), ro.disconnect(), mo.disconnect(), el.removeEventListener("scroll", on), el.removeEventListener("wheel", wheel));
  }, [ref]);
  // The open tab in sight, clear of the fades: on opening a thread, and when the strip's width changes under it.
  useLayoutEffect(() => {
    const el = ref.current;
    const tab = el?.querySelector<HTMLElement>(".thr-tab.on");
    if (!el || !tab || el.scrollWidth <= el.clientWidth) return;
    const box = el.getBoundingClientRect();
    const r = tab.getBoundingClientRect();
    if (r.left < box.left + PEEK) el.scrollLeft -= box.left + PEEK - r.left;
    else if (r.right > box.right - PEEK) el.scrollLeft += r.right - (box.right - PEEK);
  }, [ref, sid, over.any]);
  return over;
}

/**
 * Every thread of the project, from the All threads button: its ring, its name, and where it stands, in the strip's order. A box
 * to narrow them by name once there are more than a glance takes in; the arrow keys and Enter pick one.
 */
function AllThreads({ trigger, d, threads, sid, labelFor, unread, name, onPick, onClose }: { trigger: HTMLElement | null; d: ThreadsData; threads: RecentSession[]; sid: string; labelFor: (r: RecentSession) => string; unread: ReadonlySet<string>; name: string; onPick: (r: RecentSession) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose, trigger);
  const [q, setQ] = useState("");
  const filtering = threads.length > 8;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = threads.filter((r) => words.every((w) => labelFor(r).toLowerCase().includes(w)));
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>(".thr-row") ?? [])];
  // Opened on the one you are in, in sight; without the box, the keyboard starts on it.
  useLayoutEffect(() => {
    const on = list.current?.querySelector<HTMLElement>(".thr-row.on");
    on?.scrollIntoView({ block: "nearest" });
    if (!filtering) (on ?? rows()[0])?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const move = (e: ReactKeyboardEvent, from: number) => {
    const all = rows();
    const to = e.key === "ArrowDown" ? from + 1 : e.key === "ArrowUp" ? from - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, to))]?.focus();
  };
  const place = placeCard(trigger?.getBoundingClientRect(), 320, { want: 440, min: 180, prefer: "below", end: true });
  return createPortal(
    <div ref={ref} className="thr-list surface" role="dialog" aria-label={`All threads in ${name}`} style={{ ...place, position: "fixed" }}>
      <div className="thr-list-head">
        <span className="thr-pop-title">Threads</span>
        <span className="thr-list-count">{threads.length}</span>
      </div>
      {filtering && (
        <label className="thr-find">
          <Icon name="search" size={13} />
          <input
            autoFocus
            value={q}
            placeholder="Find a thread"
            aria-label="Find a thread by name"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") (e.preventDefault(), rows()[0]?.focus());
              if (e.key === "Enter" && shown[0]) (e.preventDefault(), onPick(shown[0]));
            }}
          />
        </label>
      )}
      <div ref={list} className="thr-rows" role="listbox" aria-label="Threads">
        {shown.map((r, i) => {
          const { state, needs, working, crew } = standing(d, r.sid);
          const since = d.attention.since.get(r.sid) ?? r.openedAt;
          const active = r.sid === sid;
          // At work: its step, shining, and how long it has been at it, counting (spec 13), where it said "Working".
          const step = working && state !== "needs" ? (workingStep(crew?.agents) ?? "Working") : null;
          return (
            <button
              key={r.sid}
              type="button"
              role="option"
              aria-selected={active}
              className={`thr-row${active ? " on" : ""}${unread.has(r.sid) && !active ? " new" : ""}`}
              onClick={() => onPick(r)}
              onKeyDown={(e) => (e.key === "ArrowUp" && i === 0 && filtering ? (e.preventDefault(), ref.current?.querySelector("input")?.focus()) : move(e, i))}
            >
              {/* A slot of its own, ring or not, so every name starts in one place. */}
              <span className="thr-row-ring">
                <Ring d={d} sid={r.sid} active={active} />
              </span>
              <span className="thr-row-name">{labelFor(r)}</span>
              {step && working ? (
                <span className="thr-row-meta live" title={step}>
                  <Shine className="thr-row-step">{step}</Shine>
                  <LiveClock className="thr-row-clock" since={working.startedAt ?? since} />
                </span>
              ) : (
                <span className={`thr-row-meta${state === "needs" ? " needs" : ""}`}>{state === "needs" ? (needs?.kind === "stopped" ? "Stopped" : "Needs you") : relTime(since)}</span>
              )}
            </button>
          );
        })}
        {!shown.length && <p className="thr-rows-none">No thread called “{q.trim()}”</p>}
      </div>
    </div>,
    document.body,
  );
}

function ThreadTab({ d, r, label, active, here = active, unread, closable, renamable, quiet, onOpen, onClose, mark, card: always = false, onDrag, onDragEnd, onMenu }: { d: ThreadsData; r: RecentSession; label: string; active: boolean; /** This session's own tab, in front or not (a tab group's bar). */ here?: boolean; unread: boolean; closable: boolean; renamable: boolean; /** The All threads list is open: no card from a tab under it. */ quiet: boolean; onOpen: () => void; onClose: () => void; /** Its agent's mark, after its ring (a tab group's bar). */ mark?: ReactNode; /** Its card on hover even while it is open: in a tab group's bar the page beside it may be another tab. */ card?: boolean; onDrag?: (e: ReactDragEvent<HTMLElement>) => void; onDragEnd?: () => void; onMenu?: (e: ReactMouseEvent<HTMLElement>) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [card, setCard] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hover = (on: boolean) => {
    clearTimeout(timer.current);
    // The open one's card would say what the page already shows; with the All threads list open, a card would lie under it.
    if ((active && !always) || (on && quiet)) return;
    timer.current = setTimeout(() => setCard(on), on ? 450 : 160);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (quiet) (clearTimeout(timer.current), setCard(false));
  }, [quiet]);
  return (
    <div
      ref={ref}
      role="tab"
      aria-selected={active}
      data-sid={r.sid}
      tabIndex={0}
      className={`thr-tab${active ? " on" : ""}${here ? " here" : ""}${unread && !here ? " new" : ""}`}
      title={active && renamable && !always ? `${label}: rename` : undefined}
      onClick={onOpen}
      {...(onDrag ? { draggable: true, onDragStart: (e: ReactDragEvent<HTMLElement>) => (clearTimeout(timer.current), setCard(false), onDrag(e)), onDragEnd } : {})}
      {...(onMenu ? { onContextMenu: (e: ReactMouseEvent<HTMLElement>) => (clearTimeout(timer.current), setCard(false), onMenu(e)) } : {})}
      onAuxClick={(e) => e.button === 1 && closable && (e.preventDefault(), onClose())}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") (e.preventDefault(), onOpen());
        // Left and right along the strip, as tabs move.
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          const tabs = [...(ref.current?.parentElement?.querySelectorAll<HTMLElement>(".thr-tab") ?? [])];
          const to = tabs[tabs.indexOf(ref.current!) + (e.key === "ArrowRight" ? 1 : -1)];
          if (to) (e.preventDefault(), to.focus());
        }
      }}
      onPointerEnter={() => hover(true)}
      onPointerLeave={() => hover(false)}
    >
      <Ring d={d} sid={r.sid} active={active} />
      {mark}
      {/* The open one's name renames it, as the title did: a button by that name, for the keyboard and a screen reader. */}
      {active && renamable ? (
        <span className="thr-name" role="button" aria-label={`${label}: rename`}>
          {label}
        </span>
      ) : (
        <span className="thr-name">{label}</span>
      )}
      {closable && (
        <button
          type="button"
          className="thr-x"
          aria-label={`Close the tab ${label} (it keeps going)`}
          title="Close the tab: the thread keeps going, and stays in the sidebar"
          onClick={(e) => (e.stopPropagation(), onClose())}
        >
          <Icon name="x" size={12} />
        </button>
      )}
      {card && <ThreadCard anchor={ref.current} d={d} r={r} label={label} onEnter={() => hover(true)} onLeave={() => hover(false)} />}
    </div>
  );
}

/** Another thread's card, for its chat's tab in a tab group (TabGroups.tsx): the strip's own card, from what the sidebar knows. */
export function ThreadTabCard({ anchor, sid, onEnter, onLeave }: { anchor: HTMLElement | null; sid: string; onEnter: () => void; onLeave: () => void }) {
  const d = useContext(ThreadsCtx);
  const r = d?.recents.find((x) => x.sid === sid);
  return d && r ? <ThreadCard anchor={anchor} d={d} r={r} label={labelOf(r)} onEnter={onEnter} onLeave={onLeave} /> : null;
}

/** A thread's card, from its tab: where it stands, what waits on you, its branch and folder, its agents, the last thing asked. */
function ThreadCard({ anchor, d, r, label, onEnter, onLeave }: { anchor: HTMLElement | null; d: ThreadsData; r: RecentSession; label: string; onEnter: () => void; onLeave: () => void }) {
  const { needs, crew, working } = standing(d, r.sid);
  const since = d.attention.since.get(r.sid);
  // Its time moves while the card is up: counting the seconds while it works, else "4m" on the minute.
  useNow(30_000);
  const step = working && !needs ? workingStep(crew?.agents) : null;
  const preview = d.attention.previews.get(r.sid);
  const pr = d.attention.prs.get(r.sid);
  const repo = r.repos?.[0];
  const agents = crew?.agents ?? [];
  const place = placeCard(anchor?.getBoundingClientRect(), 300, { want: 320, min: 160, prefer: "below" });
  // What was asked, only when it says more than the name: a thread is often named from it word for word.
  const plain = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const asked = preview && !plain(preview.text).startsWith(plain(label)) ? preview.text : "";
  return createPortal(
    <div className="thr-card surface" role="dialog" aria-label={label} style={{ ...place, position: "fixed" }} onPointerEnter={onEnter} onPointerLeave={onLeave} onClick={(e) => e.stopPropagation()}>
      <div className="thr-card-head">
        <Ring d={d} sid={r.sid} active={false} />
        <b>{label}</b>
        {working && !needs ? <LiveClock className="thr-card-when" since={working.startedAt ?? since ?? r.openedAt} title="How long it has been at it" /> : since ? <span className="thr-card-when">{relTime(since)}</span> : null}
      </div>
      {needs && <p className={`thr-card-needs${needs.kind === "stopped" ? " stopped" : ""}`}>{needs.kind === "stopped" ? needs.text : `Needs you: ${needs.text}`}</p>}
      {!needs && working && (
        <p className="thr-card-now">
          <Shine className="thr-card-step">{step ?? (working.lanes > 1 ? `${working.lanes} agents working` : "Working")}</Shine>
        </p>
      )}
      <dl className="thr-kv">
        {repo?.branch && (
          <>
            <dt>Branch</dt>
            <dd>
              <code className="thr-branch" title={repo.branch}>{repo.branch}</code>
            </dd>
          </>
        )}
        <dt>Works in</dt>
        <dd className="thr-in">
          <Icon name={repo?.worktree ? "gitBranch" : "folder"} size={12} />
          {repo?.worktree ? "Its own worktree" : "This folder"}
        </dd>
        {agents.length > 0 && (
          <>
            <dt>{agents.length === 1 ? "Agent" : "Agents"}</dt>
            <dd className="thr-agents">
              {agents.slice(0, 4).map((a) => (
                <span key={a.lane}>
                  {a.tool && <EngineMark tool={a.tool} size={12} />}
                  <span className="thr-agent-name">{a.name.replace(/^[^']+'s /, "")}</span>
                  <span className="thr-word">{a.word}</span>
                </span>
              ))}
            </dd>
          </>
        )}
        {asked && (
          <>
            <dt>Asked</dt>
            <dd className="thr-asked">{asked}</dd>
          </>
        )}
        {pr && (
          <>
            <dt>Pull request</dt>
            <dd>
              #{pr.url.split("/").pop()} <span className="thr-word">{pr.merged ? "merged" : "open"}</span>
            </dd>
          </>
        )}
      </dl>
    </div>,
    document.body,
  );
}
