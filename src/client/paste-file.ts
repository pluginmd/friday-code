/**
 * A very large paste becomes a text file chip instead of flooding the box (composer pack). The idea and the inline escape
 * (the paste key with Shift) are T3 Code's (composerAttachmentFiles.ts, docs/user/composer.md; MIT, (c) 2026 T3 Tools Inc.); the
 * numbers are Friday's: a message holds 64,000 characters (session/core.ts MAX_MESSAGE), so a paste that long would be cut off silently.
 */
/** Message text is refused past this many characters on the server (session/core.ts MAX_MESSAGE). */
export const MESSAGE_MAX = 64_000;
export const PASTE_MIN_CHARS = 6000;
export const PASTE_MIN_LINES = 120;
export const PASTE_PREFIX = "pasted-text-";

export function pasteLines(text: string): number {
  if (!text) return 0;
  return text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").length;
}

/** Whether the paste should go in as a file. Short enough to read in the box stays in it. */
export function isLargePaste(text: string): boolean {
  return text.length >= PASTE_MIN_CHARS || pasteLines(text) >= PASTE_MIN_LINES;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function utf8Size(text: string): number {
  return typeof TextEncoder === "function" ? new TextEncoder().encode(text).length : text.length;
}

/** "412 lines · 18 KB": what the chip says about it. */
export function pasteFacts(text: string): string {
  const n = pasteLines(text);
  return `${n.toLocaleString("en-US")} line${n === 1 ? "" : "s"} · ${formatSize(utf8Size(text))}`;
}

export const isPasteName = (name: string | undefined) => !!name && name.startsWith(PASTE_PREFIX) && name.endsWith(".txt");

/** The next free name among the chips already in the box: pasted-text-1.txt, pasted-text-2.txt, … */
export function nextPasteName(existing: (string | undefined)[]): string {
  const used = new Set(existing);
  for (let n = 1; ; n++) {
    const name = `${PASTE_PREFIX}${n}.txt`;
    if (!used.has(name)) return name;
  }
}

export function pasteFile(text: string, name: string): File {
  return new File([text], name, { type: "text/plain" });
}

/**
 * What a paste event should do: "file" for a large plain paste, "inline" otherwise. `plain` is the paste-as-plain key (Shift held),
 * which always pastes inline; a paste that carries files (an image) is the box's own to take.
 */
export function pasteVerdict(text: string, opts: { plain: boolean; hasFiles: boolean; canAttach: boolean }): "file" | "inline" {
  if (opts.plain || opts.hasFiles || !opts.canAttach) return "inline";
  return isLargePaste(text) ? "file" : "inline";
}
