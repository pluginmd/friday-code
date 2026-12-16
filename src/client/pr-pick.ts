import { parseChangeUrl } from "../forge/detect.js";

/**
 * A pull request asked for by a press in the chat (PrOpenedCard), for the side panel's PR view to show: the view is drawn later,
 * when its tab opens, so the ask waits here until it takes it, and one already drawn hears it as `friday:pr-pick`.
 */
let wanted: string | null = null;

export function takeWantedPr(): string | null {
  const w = wanted;
  wanted = null;
  return w;
}

/**
 * Show a pull request this thread opened beside the chat: its tab in the thread's groups, or the side panel, showing that one
 * (SessionView's `friday:open-ref`). Where nothing takes it (a thread drawn beside another, a pull request from elsewhere), it
 * opens on its host instead.
 */
export function showPr(url: string, from?: Element | null): void {
  wanted = url;
  dispatchEvent(new CustomEvent("friday:pr-pick", { detail: url }));
  const n = parseChangeUrl(url)?.number;
  const taken = !!n && !dispatchEvent(new CustomEvent("friday:open-ref", { detail: { n, from }, cancelable: true }));
  if (!taken) (wanted = null), window.open(url, "_blank", "noopener");
}

/** What a `gh pr create` command gave one of its flags on the line (`--title "…"`, `-t '…'`, `--base=main`), or "". */
function ghFlag(command: string, long: string, short: string): string {
  const m = new RegExp(`(?:^|\\s)(?:--${long}|-${short})(?:=|\\s+)(?:"((?:[^"\\\\]|\\\\.)*)"|'([^']*)'|([^\\s"']+))`).exec(command);
  return (m?.[1]?.replace(/\\(.)/g, "$1") ?? m?.[2] ?? m?.[3] ?? "").trim();
}

/** A pull request a tool call opened, as its card says it: from a GitHub tool's own fields, or a `gh pr create` command's flags. */
export function openedPrFacts(url: string, args: Record<string, unknown>): { url: string; title: string; base?: string; branch?: string; draft: boolean } {
  const cmd = typeof args.command === "string" ? args.command : "";
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const base = str(args.base) || ghFlag(cmd, "base", "B");
  const branch = str(args.head) || ghFlag(cmd, "head", "H");
  return { url, title: str(args.title) || ghFlag(cmd, "title", "t"), draft: args.draft === true || /(?:^|\s)(?:--draft|-d)(?:\s|$)/.test(cmd), ...(base ? { base } : {}), ...(branch ? { branch } : {}) };
}
