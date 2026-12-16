import { useState, type ReactNode } from "react";
import { PictureFrame } from "./ChatPictures.js";
import { Lightbox } from "./Lightbox.js";
import { VIDEO_FILE } from "./picture-url.js";
/**
 * One picture file, open in a side panel (the file tree's viewer, a changed picture in the Changes panel): the picture itself,
 * fitted to the panel, its size and kind under it, and large in front of the page on a press (Arun, 2026-11-18: "also be able to
 * see in the side panels and stuff too"). It read "isn't a text file, so there's nothing useful to read." An SVG is an `<img>`.
 * The picture is the chat's (ChatPictures PictureFrame): the same frame, hover tools and right-click menu.
 */
export default function PictureView({ src, path, note }: { src: string; path: string; /** A line under it, e.g. who changed it. */ note?: ReactNode }) {
  const [big, setBig] = useState(false);
  const [size, setSize] = useState<[number, number] | null>(null);
  const [tries, setTries] = useState(0);
  const [bad, setBad] = useState(false);
  const name = path.split(/[\\/]/).pop() || path;
  const kind = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toUpperCase() ?? "Picture";
  const at = tries ? `${src}${src.includes("?") ? "&" : "?"}try=${tries}` : src;
  // A video plays where it is, with its controls, its length and size under it; large on the button beside them (2026-11-19).
  const video = VIDEO_FILE.test(path);
  const [length, setLength] = useState(0);
  return (
    <div className="pic-view">
      {video ? (
        bad ? (
          <p className="muted small pic-view-gone">
            {name} couldn't be played: it isn't in this session's folders on a computer that's connected, or it isn't finished yet.{" "}
            <button type="button" className="link-btn" onClick={() => (setBad(false), setTries((n) => n + 1))}>
              Try again
            </button>
          </p>
        ) : (
          <div className="pic-view-frame video">
            <video key={at} src={at} controls preload="metadata" playsInline onLoadedMetadata={(e) => (setSize([e.currentTarget.videoWidth, e.currentTarget.videoHeight]), setLength(e.currentTarget.duration))} onError={() => setBad(true)} />
          </div>
        )
      ) : (
        <PictureFrame panel retry src={src} name={name} path={path} onOpen={() => setBig(true)} onSize={(w, h) => setSize([w, h])} />
      )}
      <div className="pic-view-meta muted small">
        <span>{[kind, video && length && Number.isFinite(length) ? `${Math.floor(length / 60)}:${String(Math.round(length % 60)).padStart(2, "0")}` : "", size && size[0] ? `${size[0]} × ${size[1]}` : ""].filter(Boolean).join(" · ")}</span>
        {video && !bad && (
          <button type="button" className="link-btn" onClick={() => setBig(true)}>
            Play large
          </button>
        )}
        {note}
      </div>
      {big && <Lightbox src={at} alt={path} path={path} onClose={() => setBig(false)} />}
    </div>
  );
}
