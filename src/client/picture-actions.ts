/**
 * What can be done with a picture in the chat, the same from its thumbnail's hover tools, its right-click menu and the Lightbox's
 * bar (Arun, 2026-12-15: "make the images and stuff more cleaner and give it native controls too like copying the image and
 * such"): copy the picture itself, save it, open it in this computer's own app or show it in Finder, copy where it is.
 *
 * The desktop bridge is asked, never assumed: the open-source app has openFile (src/local/preload.ts) and both apps have openIn's
 * "files" (desktop-native.ts, which shows a file in Finder / File Explorer). In a browser neither is there, and those rows are left
 * out rather than offered and refused.
 */
import type { MenuItem } from "./ui.js";

/** A picture someone can act on: where it shows from, what to call it, and where it is on the agent's computer when that is known. */
export type PictureTarget = { src: string; name: string; path?: string; video?: boolean };

/** A path on a computer, not in a folder the page can't place: only these can be opened or shown. */
export const isAbsolutePath = (p: string | undefined): p is string => !!p && (/^\//.test(p) || /^[a-z]:[\\/]/i.test(p));

/** The path as the agent wrote it, without a `file://` before it. */
export const plainPath = (p: string | undefined): string | undefined => {
  if (!p) return undefined;
  const bare = p.replace(/^file:\/\//i, "");
  try {
    return decodeURI(bare);
  } catch {
    return bare;
  }
};

const desk = () => (typeof window !== "undefined" ? window.fridayDesktop : undefined);
/** "Show in Finder", "Show in File Explorer", or "Show in folder", as this computer calls it. */
export const showInLabel = () => {
  const p = (desk()?.platform ?? navigator.platform ?? "").toLowerCase();
  return p.startsWith("darwin") || p.startsWith("mac") ? "Show in Finder" : p.startsWith("win") ? "Show in File Explorer" : "Show in folder";
};

export const canOpenFile = (t: PictureTarget) => isAbsolutePath(t.path) && !!desk()?.openFile;
export const canShowFile = (t: PictureTarget) => isAbsolutePath(t.path) && !!desk()?.openIn;

// The work itself (drawing to PNG, saving, the desktop's calls) loads on the first press, not with the session (picture-work.ts).
const work = () => import("./picture-work.js");
/** The picture itself on the clipboard. The ClipboardItem is made at once and handed a promise, so the press still counts as the person's own. */
export async function copyImage(src: string): Promise<void> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) throw new Error("This browser can't copy pictures.");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": work().then((m) => m.asPng(src)) })]);
}
export const copyText = (text: string) => navigator.clipboard.writeText(text);
export const savePicture = (t: PictureTarget) => work().then((m) => m.savePicture(t));
export const openFile = (t: PictureTarget) => work().then((m) => m.openFile(t));
export const showFile = (t: PictureTarget) => work().then((m) => m.showFile(t));

/**
 * Every action, in the order a menu lists them, each saying what came of it through `note` ("Copied", or what went wrong).
 * `open` is the picture large, for the thumbnail's menu; the Lightbox already is.
 */
export function pictureMenu(t: PictureTarget, note: (text: string) => void, open?: () => void): MenuItem[] {
  const run = (work: () => Promise<void>, done?: string) => () =>
    void work().then(
      () => done && note(done),
      (e: Error) => note(e?.message || "That didn't work."),
    );
  return [
    open && { label: t.video ? "Play large" : "Open large", icon: "expand", onSelect: open },
    !t.video && { label: "Copy image", icon: "copy", onSelect: run(() => copyImage(t.src), "Image copied") },
    { label: "Save as…", icon: "download", onSelect: run(() => savePicture(t)) },
    canOpenFile(t) && { label: "Open in default app", icon: "external", onSelect: run(() => openFile(t)) },
    canShowFile(t) && { label: showInLabel(), icon: "folderOpen", onSelect: run(() => showFile(t)) },
    !!t.path && { label: "Copy path", icon: "link", onSelect: run(() => copyText(t.path!), "Path copied") },
  ];
}
