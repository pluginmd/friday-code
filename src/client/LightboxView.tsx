import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons.js";
import { useNote, type LightboxPicture } from "./Lightbox.js";
import { canOpenFile, canShowFile, copyImage, isAbsolutePath, pictureMenu, plainPath, savePicture, showFile, showInLabel, type PictureTarget } from "./picture-actions.js";
import { isVideo } from "./picture-url.js";
import { ContextMenu, MenuButton, surfaceOpen } from "./ui.js";

/** The most it zooms in: eight times its own size. */
const MOST = 8;
/** Room kept around a fitted picture: the bar above, the name below, the arrows at the sides. */
const ROOM = { top: 64, bottom: 52, side: 72 };
const NARROW = 560;

type View = { s: number; x: number; y: number };

/**
 * A picture, large, in front of everything: the way Claude shows one, and not a window of its own.
 *
 * A link to an image with `target="_blank"` opened, in the desktop app, a second Electron window titled with the file's id.
 * This dims the page and puts the picture in the middle of it instead. Esc, the close button or a press outside it closes it,
 * and the keyboard goes back to the thumbnail it was opened from.
 *
 * Several (a step's screenshots): ← and → go between them, and it says which of how many (Arun, 2026-11-18). It opens fitted to
 * the window; double-click, pinch, ⌘/Ctrl + scroll, + and − zoom in about the pointer, up to eight times; zoomed in, it is dragged
 * (or scrolled) about; 0 fits it again and 1 shows it at its own size (Arun, 2026-12-15: "give it native controls too like copying
 * the image and such"). The bar along the top has what the chat's thumbnails have: Copy image, Save as…, Show in Finder, and the
 * rest. It sits on a checkerboard, so a drawing with no background of its own shows on the dark page. Always an `<img>`: an SVG
 * is drawn as a picture, never put in the page as markup, so nothing in it runs.
 */
export default function LightboxView({ src, alt, path: onePath, onClose, items, start = 0 }: { src?: string; alt?: string; path?: string; onClose: () => void; items?: readonly LightboxPicture[]; start?: number }) {
  const all: readonly LightboxPicture[] = items?.length ? items : [{ src: src ?? "", alt: alt ?? "", ...(onePath ? { path: onePath } : {}) }];
  const [at, setAt] = useState(() => Math.min(Math.max(0, start), all.length - 1));
  const pic = all[Math.min(at, all.length - 1)]!;
  const many = all.length > 1;
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [say, note] = useNote();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [box, setBox] = useState(() => ({ w: innerWidth, h: innerHeight }));
  /** null: fitted to the window (and kept fitted as it resizes). */
  const [zoom, setZoom] = useState<View | null>(null);
  const [bad, setBad] = useState(false);
  const [tries, setTries] = useState(0);
  const [dragging, setDragging] = useState(false);

  const base = (p: string) => p.split(/[\\/]/).pop() || p;
  const name = pic.file ? pic.alt : base(pic.alt);
  const fileName = base(pic.file ?? pic.alt);
  // A video plays here, with its controls, in the place a picture shows (Arun, 2026-11-19: "handle support for videos like mp4").
  const video = isVideo(fileName) || isVideo(pic.src);
  const vector = /\.svg$/i.test(fileName) || /\.svg(?:$|[?&#])/i.test(pic.src);
  const local = [pic.path, pic.file, pic.alt].map(plainPath).find((p) => isAbsolutePath(p));
  const shown = tries ? `${pic.src}${pic.src.includes("?") ? "&" : "?"}try=${tries}` : pic.src;
  const target: PictureTarget = { src: shown, name: name || fileName, video, ...(local ? { path: local } : pic.path ? { path: plainPath(pic.path)! } : {}) };
  const narrow = box.w < NARROW;

  // Fitted: as large as the window lets it be; a photo or screenshot never past its own size, a drawing as large as it fits.
  const side = narrow ? 12 : ROOM.side;
  const fit = nat ? Math.min((box.w - side * 2) / nat.w, (box.h - ROOM.top - ROOM.bottom) / nat.h, vector ? MOST : 1) : 1;
  const view: View = zoom ?? { s: fit, x: 0, y: (ROOM.top - ROOM.bottom) / 2 };
  const zoomed = !!zoom && zoom.s > fit + 1e-3;

  /** Kept so some of it is always in the window: never dragged off and lost. */
  const clamp = useCallback(
    (v: View): View => {
      if (!nat) return v;
      const mx = Math.max(0, (nat.w * v.s - box.w) / 2 + 80);
      const my = Math.max(0, (nat.h * v.s - box.h) / 2 + 80);
      return { s: v.s, x: Math.max(-mx, Math.min(mx, v.x)), y: Math.max(-my, Math.min(my, v.y)) };
    },
    [nat, box],
  );
  /** To scale `s`, keeping the point (cx, cy) from the window's middle where it is. */
  const zoomTo = useCallback(
    (s: number, cx = 0, cy = 0) => {
      if (!nat || video) return;
      setZoom((z) => {
        const cur = z ?? { s: fit, x: 0, y: (ROOM.top - ROOM.bottom) / 2 };
        const next = Math.max(Math.min(fit, 1) * 0.5, Math.min(MOST, s));
        if (next <= fit + 1e-3) return null;
        const k = next / cur.s;
        return clamp({ s: next, x: cx - (cx - cur.x) * k, y: cy - (cy - cur.y) * k });
      });
    },
    [nat, video, fit, clamp],
  );
  const fromMiddle = (e: { clientX: number; clientY: number }) => ({ x: e.clientX - box.w / 2, y: e.clientY - box.h / 2 });

  const go = (d: number) => {
    setAt((i) => (i + d + all.length) % all.length);
  };
  // A new picture opens fitted, and is asked for afresh.
  useLayoutEffect(() => {
    setZoom(null);
    setNat(null);
    setBad(false);
    setTries(0);
  }, [at]);

  useEffect(() => {
    const size = () => setBox({ w: innerWidth, h: innerHeight });
    addEventListener("resize", size);
    return () => removeEventListener("resize", size);
  }, []);

  // The keyboard comes in on Close, and goes back to the thumbnail it was opened from.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => {
      if (before?.isConnected) before.focus?.();
    };
  }, []);

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    // A menu open over it has the keyboard: its Escape closes the menu, not this.
    if (menu || surfaceOpen()) return;
    const typing = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    const stop = () => (e.stopPropagation(), e.preventDefault());
    if (e.key === "Escape") return stop(), onClose();
    if (e.key === "Tab") {
      // Kept inside: Tab never wanders to the page behind it.
      const list = [...(root.current?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], video[controls], [tabindex]:not([tabindex='-1'])") ?? [])];
      if (!list.length) return;
      const i = list.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) (stop(), list[list.length - 1]!.focus());
      else if (!e.shiftKey && (i === list.length - 1 || i < 0)) (stop(), list[0]!.focus());
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) {
      if ((e.metaKey || e.ctrlKey) && (e.key === "=" || e.key === "+" || e.key === "-" || e.key === "0")) {
        stop();
        if (e.key === "0") setZoom(null);
        else zoomTo(view.s * (e.key === "-" ? 1 / 1.25 : 1.25));
      }
      return;
    }
    if (many && (e.key === "ArrowRight" || e.key === "ArrowLeft")) return stop(), go(e.key === "ArrowRight" ? 1 : -1);
    if (video) return;
    if (e.key === "+" || e.key === "=") return stop(), zoomTo(view.s * 1.25);
    if (e.key === "-" || e.key === "_") return stop(), zoomTo(view.s / 1.25);
    if (e.key === "0") return stop(), setZoom(null);
    if (e.key === "1") return stop(), zoomTo(1);
    if (zoomed && (e.key === "ArrowUp" || e.key === "ArrowDown")) return stop(), setZoom((z) => z && clamp({ ...z, y: z.y + (e.key === "ArrowUp" ? 60 : -60) }));
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  // ⌘/Ctrl + scroll, and a trackpad's pinch (which the browser sends as a scroll with Ctrl held), zoom about the pointer; a plain
  // scroll moves a zoomed picture about. Not passive, so the page behind doesn't zoom or scroll with it.
  const wheel = useRef<(e: WheelEvent) => void>(() => {});
  wheel.current = (e: WheelEvent) => {
    if (video || !nat) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const p = fromMiddle(e);
      zoomTo(view.s * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025) * (e.ctrlKey && !e.metaKey ? 4 : 1)), p.x, p.y);
    } else if (zoomed) setZoom((z) => z && clamp({ ...z, x: z.x - e.deltaX, y: z.y - e.deltaY }));
  };
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const on = (e: WheelEvent) => wheel.current(e);
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, []);

  // Dragged about when zoomed in; two fingers on a touch screen pinch it.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; s: number } | null>(null);
  const moved = useRef(false);
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || video) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    moved.current = false;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.s };
    } else if (zoomed) setDragging(true);
  };
  const move = (e: React.PointerEvent) => {
    const was = pointers.current.get(e.pointerId);
    if (!was) return;
    const now = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, now);
    if (Math.abs(now.x - was.x) + Math.abs(now.y - was.y) > 1) moved.current = true;
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const mid = fromMiddle({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
      zoomTo((pinch.current.s * Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(1, pinch.current.d), mid.x, mid.y);
    } else if (zoomed) setZoom((z) => z && clamp({ ...z, x: z.x + now.x - was.x, y: z.y + now.y - was.y }));
  };
  const up = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (!pointers.current.size) setDragging(false);
  };

  const run = (work: () => Promise<void>, done?: string) => () =>
    void work().then(
      () => done && say(done),
      (e: Error) => say(e?.message || "That didn't work."),
    );
  // Open in default app and Copy path go under ⋯; Copy, Save and Show in Finder stand on the bar (all under ⋯ in a narrow window).
  const rest = () => pictureMenu(target, say).filter((m) => m && "label" in m && (narrow || !/^(Copy image|Save as…|Show in )/.test(m.label)));
  const restCount = rest().length;
  const pct = Math.round(view.s * 100);

  return createPortal(
    <div ref={root} className={`pbox${zoomed ? " zoomed" : ""}${dragging ? " dragging" : ""}`} role="dialog" aria-modal="true" aria-label={name || "Picture"} onClick={onClose}>
      <div className="pbox-bar" onClick={(e) => e.stopPropagation()}>
        <div className="pbox-title">
          <span className="pbox-name" title={target.path ?? pic.alt}>
            {name || fileName}
          </span>
          <span className="pbox-facts" aria-live="polite">
            {[many ? `${at + 1} of ${all.length}` : "", nat && !video ? `${nat.w} × ${nat.h}` : ""].filter(Boolean).join(" · ")}
          </span>
        </div>
        <div className="pbox-tools" role="toolbar" aria-label="Picture">
          {!video && !bad && nat && (
            <span className="pbox-group" role="group" aria-label="Zoom">
              <button type="button" className="pbox-btn" aria-label="Zoom out" title="Zoom out (−)" disabled={!zoomed} onClick={() => zoomTo(view.s / 1.25)}>
                <Icon name="minus" size={15} />
              </button>
              <button type="button" className="pbox-btn pbox-pct" aria-label={zoomed ? `Zoom ${pct}%: fit to the window` : `Fitted at ${pct}%: show at its own size`} title={zoomed ? "Fit to the window (0)" : "Actual size (1)"} onClick={() => (zoomed ? setZoom(null) : zoomTo(fit < 1 ? 1 : Math.min(MOST, fit * 2)))}>
                {pct}%
              </button>
              <button type="button" className="pbox-btn" aria-label="Zoom in" title="Zoom in (+)" disabled={view.s >= MOST - 1e-3} onClick={() => zoomTo(view.s * 1.25)}>
                <Icon name="plus" size={15} />
              </button>
            </span>
          )}
          {!narrow && (
            <>
              {!video && (
                <button type="button" className="pbox-btn" aria-label="Copy image" title="Copy image" disabled={bad} onClick={run(() => copyImage(target.src), "Image copied")}>
                  <Icon name="copy" size={15} />
                </button>
              )}
              <button type="button" className="pbox-btn" aria-label="Save as…" title="Save as…" disabled={bad} onClick={run(() => savePicture(target))}>
                <Icon name="download" size={15} />
              </button>
              {canShowFile(target) && (
                <button type="button" className="pbox-btn" aria-label={showInLabel()} title={showInLabel()} onClick={run(() => showFile(target))}>
                  <Icon name="folderOpen" size={15} />
                </button>
              )}
            </>
          )}
          {restCount > 0 && <MenuButton className="pbox-btn" label={canOpenFile(target) ? "Open in default app, copy path, and more" : "More for this picture"} icon="more" compact end items={rest} />}
          <button ref={close} type="button" className="pbox-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <Icon name="x" size={17} />
          </button>
        </div>
      </div>
      {many && (
        <>
          <button type="button" className="pbox-nav prev" aria-label="Previous picture" title="Previous (←)" onClick={(e) => (e.stopPropagation(), go(-1))}>
            <Icon name="navBack" size={20} />
          </button>
          <button type="button" className="pbox-nav next" aria-label="Next picture" title="Next (→)" onClick={(e) => (e.stopPropagation(), go(1))}>
            <Icon name="navForward" size={20} />
          </button>
        </>
      )}
      <div ref={stage} className="pbox-stage">
        {bad ? (
          <div className="pbox-gone" onClick={(e) => e.stopPropagation()}>
            <Icon name="image" size={22} />
            <span>
              {name || fileName} isn't on this computer, or isn't finished yet.
            </span>
            <button type="button" className="pbox-again" onClick={() => (setBad(false), setTries((n) => n + 1))}>
              Try again
            </button>
          </div>
        ) : video ? (
          <video key={shown} src={shown} className="pbox-video" controls autoPlay playsInline aria-label={name || "Video"} onClick={(e) => e.stopPropagation()} onError={() => setBad(true)} />
        ) : (
          <img
            key={shown}
            src={shown}
            alt={name}
            draggable={false}
            className={`pbox-img${vector ? " vector" : ""}${nat ? "" : " sizing"}`}
            style={nat ? { width: nat.w, height: nat.h, transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.s})` } : undefined}
            onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth || 800, h: e.currentTarget.naturalHeight || 600 })}
            onError={() => setBad(true)}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (zoomed) return setZoom(null);
              const p = fromMiddle(e);
              zoomTo(fit < 1 ? 1 : Math.min(MOST, fit * 2), p.x, p.y);
            }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenu({ x: e.clientX, y: e.clientY });
            }}
          />
        )}
      </div>
      {menu && (
        <div onClick={(e) => e.stopPropagation()}>
          <ContextMenu at={menu} compact items={() => pictureMenu(target, say)} onClose={() => setMenu(null)} />
        </div>
      )}
      {note}
    </div>,
    document.body,
  );
}
