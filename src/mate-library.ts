/**
 * A crew mate's Library (spec 28, behaviour 10; mock 11): what it made, in one list, grouped Today, This week and Older, filtered to
 * Pages, Media, Links, Files or Pinned. Built from what the crew already keeps and writes: the artifacts it made in Work (artifacts.ts),
 * the files its turns added (agent.diff), and the links in what it said, its pull requests among them. Nothing is stored for it but
 * the pins, on the mate (Teammate.pinned).
 *
 * No Node and no React: the page reads the same grouping and filters.
 */
import { MAIN_LANE, type SessionEvent } from "./types.js";

export type LibraryKind = "page" | "media" | "link" | "file";

export interface LibraryItem {
  /** Stable across reads: what it is and where, so a pin holds. */
  id: string;
  kind: LibraryKind;
  title: string;
  /** What it is, in a few words: "PDF", "Page in Work", "Pull request", "Link to orca.dev". The time is the page's. */
  meta: string;
  at: number;
  /** A link opens this address. */
  url?: string;
  /** The session it was made in, and for a page the artifact's id; for a file its path as the lane's folder has it. */
  sid?: string;
  artifact?: string;
  path?: string;
  lane?: string;
  pinned?: true;
}

export const LIBRARY_MAX = 400;
export const MAX_PINS = 200;

const MEDIA = /\.(png|jpe?g|gif|webp|svg|avif|heic|mp4|mov|webm|mp3|wav|m4a)$/i;
/** Files that are the mate's own bookkeeping, or a tool's, never what it made for the person. */
const NOISE = /(^|\/)(node_modules|\.git|\.friday|\.cache|dist|build)\/|(^|\/)(MEMORY\.md|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|\.DS_Store)$/;
const KINDS: [RegExp, string][] = [
  [/\.(md|markdown|mdx)$/i, "Markdown"],
  [/\.txt$/i, "Text"],
  [/\.(csv|xlsx|xls|numbers)$/i, "Sheet"],
  [/\.(docx?|pages|rtf)$/i, "Document"],
  [/\.(pptx?|key)$/i, "Slides"],
  [/\.pdf$/i, "PDF"],
  [/\.html?$/i, "Web page"],
  [/\.(png|jpe?g|gif|webp|svg|avif|heic)$/i, "Image"],
  [/\.(mp4|mov|webm)$/i, "Video"],
  [/\.(mp3|wav|m4a)$/i, "Audio"],
  [/\.(json|ya?ml|toml)$/i, "Data"],
  [/\.(ts|tsx|js|jsx|mjs|py|rb|go|rs|swift|kt|java|c|cpp|h|cs|php|sh|sql|css|scss)$/i, "Code"],
];
export const fileWord = (path: string) => KINDS.find(([re]) => re.test(path))?.[1] ?? "File";

/** The Work panel's word for an artifact, as mock 11 says it: "Page in Work". */
export function pageWord(a: { kind: string; meta?: { format?: string } }): string {
  if (a.kind === "doc") return a.meta?.format === "email" ? "Email in Work" : a.meta?.format === "slides" ? "Slides in Work" : "Page in Work";
  return `${a.kind === "table" ? "Table" : a.kind === "canvas" ? "Canvas" : "App"} in Work`;
}

const URL_RE = /https?:\/\/[^\s<>()\[\]"'`]+/g;
const LOCAL_HOST = /^(localhost|127\.|0\.0\.0\.0|\[::1\]|.*\.local$)/i;

/** The links in some words, without the full stop that ended a sentence, and never one to a server on this computer. */
export function linksIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(URL_RE)) {
    const url = m[0].replace(/[.,;:!?*_)\]]+$/, "");
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      continue;
    }
    if (LOCAL_HOST.test(u.hostname)) continue;
    out.add(url);
  }
  return [...out];
}

/** A link as a row says it: a pull request by its number, any other by its address without the scheme. */
export function linkRow(url: string): { title: string; meta: string } {
  const u = new URL(url);
  const pr = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(u.pathname);
  if (u.hostname === "github.com" && pr) return { title: `${pr[1]}/${pr[2]}#${pr[3]}`, meta: "Pull request" };
  const host = u.hostname.replace(/^www\./, "");
  const path = u.pathname.replace(/\/$/, "");
  return { title: `${host}${path.length > 1 ? path : ""}`.slice(0, 80), meta: `Link to ${host}` };
}

export interface ArtifactLike {
  id: string;
  kind: string;
  title: string;
  meta?: { format?: string };
  by: { lane: string; name: string };
  hands?: { lane: string; name: string }[];
  updated: number;
}

/**
 * Everything one mate made in one session, as the list's items: its pages (artifacts it wrote or changed), the files its turns added,
 * and the links in what it said. `lane` is its lane there.
 */
export function itemsFrom(o: { sid: string; lane: string; events: readonly SessionEvent[]; artifacts: readonly ArtifactLike[]; since?: number }): LibraryItem[] {
  const out = new Map<string, LibraryItem>();
  const put = (it: LibraryItem) => {
    const had = out.get(it.id);
    if (!had || it.at > had.at) out.set(it.id, it);
  };
  for (const a of o.artifacts) {
    if (a.by.lane !== o.lane && !(a.hands ?? []).some((h) => h.lane === o.lane)) continue;
    put({ id: `art:${o.sid}:${a.id}`, kind: "page", title: a.title || "Untitled", meta: pageWord(a), at: a.updated, sid: o.sid, artifact: a.id, lane: o.lane });
  }
  for (const e of o.events) {
    if ((e.lane ?? MAIN_LANE) !== o.lane || (o.since && e.ts < o.since)) continue;
    const b = e.body;
    if (b.type === "agent.diff") {
      for (const f of b.files) {
        if (f.status !== "added" || NOISE.test(f.path)) continue;
        put({ id: `file:${o.sid}:${f.path}`, kind: MEDIA.test(f.path) ? "media" : "file", title: f.path.split(/[\\/]/).pop() ?? f.path, meta: fileWord(f.path), at: e.ts, sid: o.sid, path: f.path, lane: o.lane });
      }
    } else if (b.type === "agent.message" && b.text.includes("http")) {
      for (const url of linksIn(b.text)) {
        const r = linkRow(url);
        put({ id: `link:${url}`, kind: "link", title: r.title, meta: r.meta, at: e.ts, url, sid: o.sid, lane: o.lane });
      }
    }
  }
  return [...out.values()];
}

/** The items newest first, the pinned marked, at most LIBRARY_MAX. */
export function libraryOf(items: readonly LibraryItem[], pinned: readonly string[] = []): LibraryItem[] {
  const pins = new Set(pinned);
  return [...items]
    .sort((a, b) => b.at - a.at)
    .slice(0, LIBRARY_MAX)
    .map((it) => (pins.has(it.id) ? { ...it, pinned: true as const } : it));
}

export type Filter = "all" | "pages" | "media" | "links" | "files" | "pinned";
export const FILTER_WORD: Record<Filter, string> = { all: "All", pages: "Pages", media: "Media", links: "Links", files: "Files", pinned: "Pinned" };

const FILTER_KIND: Partial<Record<Filter, LibraryKind>> = { pages: "page", media: "media", links: "link", files: "file" };

export function filterItems(items: readonly LibraryItem[], filter: Filter, q = ""): LibraryItem[] {
  const want = q.trim().toLowerCase();
  return items.filter((it) => (filter === "all" ? true : filter === "pinned" ? !!it.pinned : it.kind === FILTER_KIND[filter]) && (!want || `${it.title} ${it.meta}`.toLowerCase().includes(want)));
}

/** How many each filter has: the page shows only the ones with something in them, after All. */
export function countsOf(items: readonly LibraryItem[]): Record<Filter, number> {
  return { all: items.length, pages: items.filter((i) => i.kind === "page").length, media: items.filter((i) => i.kind === "media").length, links: items.filter((i) => i.kind === "link").length, files: items.filter((i) => i.kind === "file").length, pinned: items.filter((i) => i.pinned).length };
}

export type Group = "Today" | "This week" | "Older";

const dayOf = (ts: number, tz?: string): string => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(ts);
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
};

/** Today (this calendar day), This week (the six days before it), Older: newest first within each, empty groups left out. */
export function groupItems(items: readonly LibraryItem[], now: number, tz?: string): { group: Group; items: LibraryItem[] }[] {
  const today = dayOf(now, tz);
  const weekAgo = dayOf(now - 6 * 86_400_000, tz);
  const by: Record<Group, LibraryItem[]> = { Today: [], "This week": [], Older: [] };
  for (const it of [...items].sort((a, b) => b.at - a.at)) {
    const d = dayOf(it.at, tz);
    by[d === today || d > today ? "Today" : d >= weekAgo ? "This week" : "Older"].push(it);
  }
  return (Object.keys(by) as Group[]).filter((g) => by[g].length).map((g) => ({ group: g, items: by[g] }));
}

/** A pin added or taken away, kept to MAX_PINS (the oldest go). */
export function withPin(pinned: readonly string[] | undefined, id: string, on: boolean): string[] {
  const rest = (pinned ?? []).filter((x) => x !== id);
  return on ? [...rest, id].slice(-MAX_PINS) : rest;
}
