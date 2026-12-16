/** The work behind the picture actions (picture-actions.ts), loaded the first time one is pressed. */
import type { PictureTarget } from "./picture-actions.js";

const fileName = (t: PictureTarget) => (t.path ?? t.name).split(/[\\/]/).pop() || t.name || "picture";

/** The picture as PNG: copied as it is when it already is one, drawn through a canvas when it isn't (JPEG, WebP, GIF, SVG). */
export async function asPng(src: string): Promise<Blob> {
  const res = await fetch(src, { credentials: "same-origin" });
  if (!res.ok) throw new Error(res.status === 404 ? "It isn't on this computer." : `It couldn't be read (${res.status}).`);
  const blob = await res.blob();
  if (blob.type === "image/png") return blob;
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    // An SVG with no size of its own says 0: drawn at a size worth pasting, and a small one twice as sharp.
    const w0 = img.naturalWidth || 800;
    const h0 = img.naturalHeight || 600;
    const k = /svg/i.test(blob.type) ? Math.max(1, Math.min(4, 1600 / Math.max(w0, h0))) : 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w0 * k);
    canvas.height = Math.round(h0 * k);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("It couldn't be drawn."))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Saved through the browser's (or the app's) own save: fetched first, so a picture from another address keeps its name too. */
export async function savePicture(t: PictureTarget): Promise<void> {
  const a = document.createElement("a");
  a.download = fileName(t);
  let url = "";
  try {
    const res = await fetch(t.src, { credentials: "same-origin" });
    if (!res.ok) throw new Error(String(res.status));
    url = URL.createObjectURL(await res.blob());
    a.href = url;
  } catch {
    a.href = t.src;
  }
  document.body.append(a);
  a.click();
  a.remove();
  if (url) setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const said = (r: { ok: boolean; error?: string }, fallback: string) => {
  if (!r.ok) throw new Error(r.error || fallback);
};
export async function openFile(t: PictureTarget): Promise<void> {
  said(await window.fridayDesktop!.openFile!(t.path!).catch((e: Error) => ({ ok: false, error: e.message })), "It couldn't be opened.");
}
export async function showFile(t: PictureTarget): Promise<void> {
  said(await window.fridayDesktop!.openIn!("files", t.path!).catch((e: Error) => ({ ok: false, error: e.message })), "It couldn't be shown.");
}

