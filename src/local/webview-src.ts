/**
 * What a <webview> may open: a web page (a preview of a dev server, the Browser tab's site) or a blank one, never a file on this
 * computer, a data: or javascript: address, or one of Chromium's own pages (audit 2026-12-13, P3-3: the attach handler locked a
 * webview's preferences but let any address through).
 */
export function webviewSrcOk(src: string | undefined): boolean {
  if (!src || src === "about:blank") return true;
  try {
    const u = new URL(src);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}
