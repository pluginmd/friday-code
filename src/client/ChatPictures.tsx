import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./icons.js";
import { Lightbox, useNote } from "./Lightbox.js";
import { pictureMenu, plainPath, copyImage, savePicture, type PictureTarget } from "./picture-actions.js";
import { localPicture } from "./picture-url.js";
import { ContextMenu, MenuButton } from "./ui.js";
import "./pictures.css";

/** A picture to show: where it is on the agent's computer, and what to call it (the step that gave it, "Read shot.png"). */
export type ChatPicture = { path: string; name?: string };

/** What a picture is called: the name it was given, else its file's (not its whole path on the agent's computer). */
const nameOf = (p: ChatPicture) => p.name || p.path.split(/[\\/]/).pop() || p.path;

/** A picture with no background of its own (an SVG's black lines) sits on white, in both themes. */
export const isVector = (s: string) => /\.svg(?:$|[?&#])/i.test(s);

/**
 * One picture in the chat, the one look every picture there has (Arun, 2026-12-15: "make the images and stuff more cleaner and give
 * it native controls too"): a step's screenshot, a picture in a reply, one attached to a message, the picture in a side panel.
 *
 * A fixed height and the picture's own shape, a hairline frame; the space held by a quiet skeleton while it loads, so nothing
 * below it jumps. A picture still being written fails once or twice before it is whole, so one from the session is asked for
 * again twice before it says it isn't on this computer, and then with Try again. Pointed at, a small bar: Copy image, Save, and
 * the rest (Open in default app, Show in Finder, Copy path); right-click (or the menu key) opens the same menu where it was
 * pressed: the app's own menu, never the browser's.
 */
export function PictureFrame({
  src,
  name,
  path,
  onOpen,
  retry,
  quiet,
  onMissing,
  onGone,
  panel,
  onSize,
  className = "",
}: {
  src: string;
  name: string;
  /** Where it is on the agent's computer, when that is known: Copy path, and Open / Show in Finder when it is on this one. */
  path?: string;
  /** Pressed: the picture large. */
  onOpen?: () => void;
  /** One from the session's folders: asked for again before it is said to be missing. */
  retry?: boolean;
  /** Named in passing: shown once it has loaded, and if it never does, nothing is said (LiveImage's data-quiet). */
  quiet?: boolean;
  onMissing?: () => void;
  /** Called instead of the "not on this computer" tile, for a place that shows the file another way when it can't be drawn. */
  onGone?: () => void;
  /** The picture in a side panel: as large as the panel lets it be, not a thumbnail. */
  panel?: boolean;
  /** Its own size, once it has loaded (the side panel says it under it). */
  onSize?: (w: number, h: number) => void;
  className?: string;
}) {
  const [tries, setTries] = useState(0);
  const [state, setState] = useState<"wait" | "ready" | "gone">("wait");
  // Its shape and its own width once loaded: the frame takes both, so a small or wide picture fills it with no empty bands.
  const [shape, setShape] = useState<{ ratio: number; w: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [say, note] = useNote();
  const open = useRef<HTMLButtonElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const at = tries ? `${src}${src.includes("?") ? "&" : "?"}try=${tries}` : src;
  // Another picture: waited for afresh. Said while drawing, never in an effect after it: a picture the page already had (the
  // same screenshot in the step and under the reply, a turn drawn again) loads before an effect runs, and an effect's "wait"
  // then came after its "ready", leaving an empty frame that never filled (2026-12-16: preview_screenshot tiles drawn blank).
  const [was, setWas] = useState(src);
  if (was !== src) {
    setWas(src);
    setState("wait");
    setTries(0);
    setShape(null);
  }
  // One already whole when it is put on the page has no load to wait for: ready now, its shape from the picture itself.
  useLayoutEffect(() => {
    const el = img.current;
    if (state !== "wait" || !el?.complete || !el.naturalWidth || !el.naturalHeight) return;
    setShape({ ratio: el.naturalWidth / el.naturalHeight, w: el.naturalWidth });
    onSize?.(el.naturalWidth, el.naturalHeight);
    setState("ready");
  }, [at]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (state === "gone") (quiet ? onMissing : onGone)?.();
  }, [state, quiet]); // eslint-disable-line react-hooks/exhaustive-deps
  const target: PictureTarget = { src: at, name, ...(path ? { path: plainPath(path)! } : {}) };
  const items = () => pictureMenu(target, say, onOpen);
  const vector = isVector(path ?? "") || isVector(src) || isVector(name);

  if (state === "gone") {
    if (quiet || onGone) return null;
    return (
      <span className={`cpic pic-gone${panel ? " panel" : ""} ${className}`} role="img" aria-label={`${name}: not on this computer`}>
        <Icon name="image" size={18} />
        <span className="pic-gone-name" title={path ?? name}>
          {name}
        </span>
        <span className="pic-gone-why">Not on this computer, or not finished yet.</span>
        {retry && (
          <button type="button" className="link-btn" onClick={() => (setState("wait"), setTries((n) => n + 1))}>
            Try again
          </button>
        )}
      </span>
    );
  }
  return (
    <span
      className={`cpic${panel ? " panel" : ""}${vector ? " vector" : ""}${state === "wait" ? " wait" : ""}${quiet && state !== "ready" ? " pic-quiet" : ""} ${className}`}
      style={shape && !panel ? ({ "--pic-shape": shape.ratio, "--pic-w": `${shape.w}px` } as React.CSSProperties) : undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <button
        ref={open}
        type="button"
        className="pic-open"
        aria-label={`${name}: show it large`}
        title={name}
        onClick={onOpen}
        onKeyDown={(e) => {
          if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.left + 12, y: r.top + 12 });
          }
        }}
      >
        <img
          ref={img}
          key={at}
          src={at}
          alt={name}
          loading={quiet ? "eager" : "lazy"}
          decoding="async"
          draggable
          onLoad={(e) => {
            const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
            if (w && h) setShape({ ratio: w / h, w });
            onSize?.(w, h);
            setState("ready");
          }}
          onError={() => (retry && tries < 2 ? void window.setTimeout(() => setTries((n) => n + 1), 1500 * (tries + 1)) : setState("gone"))}
        />
      </button>
      {state === "ready" && (
        <span className="pic-tools" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="pic-tool pic-tool-copy" aria-label="Copy image" title="Copy image" onClick={() => void copyImage(target.src).then(() => say("Image copied"), (e: Error) => say(e.message))}>
            <Icon name="copy" size={13} />
          </button>
          <button type="button" className="pic-tool pic-tool-save" aria-label="Save as…" title="Save as…" onClick={() => void savePicture(target).catch((e: Error) => say(e.message))}>
            <Icon name="download" size={13} />
          </button>
          <MenuButton className="pic-tool" label="More for this picture" icon="more" compact items={items} />
        </span>
      )}
      {menu && (
        <span onClick={(e) => e.stopPropagation()}>
          <ContextMenu at={menu} compact items={items} onClose={() => setMenu(null)} />
        </span>
      )}
      {note}
    </span>
  );
}

/**
 * The pictures a coding tool's steps gave back (a screenshot it took, an image it read), small, in a row under its work, each opening
 * large in front of the page with the others beside it (Arun, 2026-11-18: "allow for the coding tools and stuff to send images in
 * the chat too"). They are files on the computer the tool ran on (runner/tool-pictures.ts), shown through the session as any picture
 * an agent names is (LiveBlock localPicture). Past `max`, the last place is a count of the rest, opening the first of them.
 */
export function PictureStrip({ pictures, max = 4, label = "Pictures from its steps" }: { pictures: readonly ChatPicture[]; max?: number; label?: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const seen = new Set<string>();
  const all = pictures.flatMap((p) => {
    const src = localPicture(p.path);
    if (!src || seen.has(p.path)) return [];
    seen.add(p.path);
    return [{ ...p, src }];
  });
  if (!all.length) return null;
  const shown = all.slice(0, all.length > max ? max - 1 : max);
  const more = all.length - shown.length;
  return (
    <div className="pic-row" role="list" aria-label={label}>
      {shown.map((p, i) => (
        <span key={p.path} role="listitem" className="pic-cell">
          <PictureFrame src={p.src} name={nameOf(p)} path={p.path} retry onOpen={() => setOpen(i)} />
        </span>
      ))}
      {more > 0 && (
        <span role="listitem" className="pic-cell">
          <button type="button" className="pic-rest" aria-label={`${more} more pictures: show them large`} title={`${more} more`} onClick={() => setOpen(shown.length)}>
            <span className="pic-rest-count">+{more}</span>
            <span className="pic-rest-word">more</span>
          </button>
        </span>
      )}
      {open !== null && <Lightbox items={all.map((p) => ({ src: p.src, alt: nameOf(p), file: p.path, path: p.path }))} start={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
