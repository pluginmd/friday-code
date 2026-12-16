import { useEffect, useMemo, useState } from "react";
import { ExternalLinkIcon, GitPullRequestIcon, LinkIcon, PinIcon, SearchIcon } from "lucide-react";
import { api } from "./api.js";
import { FileIcon } from "./fileIcons.js";
import { Icon } from "./icons.js";
import { showArtifact } from "./artifact-open.js";
import type { Identity } from "./storage.js";
import { Segmented, SkeletonLines } from "./ui.js";
import { countsOf, FILTER_WORD, filterItems, groupItems, type Filter, type LibraryItem } from "../mate-library.js";
import "./mate-library.css";

/**
 * A crew mate's Library (spec 28, behaviour 10; mock 11): what it made, in one list on its page, grouped Today, This week and Older,
 * with Pages, Media, Links, Files and Pinned to narrow it and a search. A row opens what it is: a page in Work, a file beside the
 * chat, a link in the browser; the pin keeps one to the Pinned filter. The list is read from what the crew keeps (mate-library.ts).
 */
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const when = (g: string, at: number) => (g === "Today" ? time.format(at) : g === "This week" ? weekday.format(at) : day.format(at));

function Tile({ it }: { it: LibraryItem }) {
  if (it.kind === "page") return <Icon name="book" size={16} />;
  if (it.kind === "link") return it.meta === "Pull request" ? <GitPullRequestIcon /> : <LinkIcon />;
  return <FileIcon path={it.path ?? it.title} size={16} />;
}

export function MateLibrary({ identity, id, name }: { identity: Identity; id: string; name: string }) {
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [now, setNow] = useState(Date.now());
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api<{ items: LibraryItem[]; now: number }>(identity, `/api/teammates/${encodeURIComponent(id)}/library`)
      .then((r) => live && (setItems(r.items), setNow(r.now)))
      .catch((e: Error) => live && setError(e.message || "Couldn't read its library."));
    return () => void (live = false);
  }, [identity, id]);
  const counts = useMemo(() => countsOf(items ?? []), [items]);
  const shown = useMemo(() => groupItems(filterItems(items ?? [], filter, q), now), [items, filter, q, now]);
  const pin = (it: LibraryItem) => {
    const on = !it.pinned;
    setItems((all) => (all ?? []).map((x) => (x.id === it.id ? (on ? { ...x, pinned: true as const } : (({ pinned: _p, ...rest }) => rest)(x)) : x)));
    void api(identity, `/api/teammates/${encodeURIComponent(id)}/library/pin`, { method: "POST", body: JSON.stringify({ id: it.id, on }), headers: { "Content-Type": "application/json" } }).catch(() => undefined);
  };
  const open = (it: LibraryItem) => {
    if (it.url) return void window.open(it.url, "_blank", "noopener,noreferrer");
    if (it.artifact && it.sid) return showArtifact(it.sid, it.artifact);
    if (it.path) dispatchEvent(new CustomEvent("friday:open-file", { detail: { path: it.path, lane: it.lane }, cancelable: true }));
  };
  if (error) return <p className="ml-empty">{error}</p>;
  if (!items) return <SkeletonLines lines={5} />;
  const filters = (Object.keys(FILTER_WORD) as Filter[]).filter((f) => f === "all" || counts[f] > 0);
  return (
    <div className="ml" aria-label={`${name}'s library`}>
      {items.length === 0 ? (
        <p className="ml-empty">Nothing yet. What {name} makes, the files, pages and links, shows up here.</p>
      ) : (
        <>
          <div className="ml-bar">
            <Segmented<Filter> value={filter} options={filters.map((f): [Filter, string] => [f, `${FILTER_WORD[f]} ${counts[f]}`])} onChange={setFilter} />
            <label className="ml-search">
              <SearchIcon aria-hidden="true" />
              <input type="search" placeholder="Search" aria-label="Search the library" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          </div>
          {shown.length === 0 && <p className="ml-empty">Nothing matches.</p>}
          {shown.map((g) => (
            <section key={g.group} className="ml-group" aria-label={g.group}>
              <h3>{g.group}</h3>
              <ul className="ml-list">
                {g.items.map((it) => (
                  <li key={it.id} className="ml-row">
                    <button type="button" className="ml-open" onClick={() => open(it)} title={it.url ?? it.path ?? it.title}>
                      <span className="ml-tile" aria-hidden="true">
                        <Tile it={it} />
                      </span>
                      <span className="ml-text">
                        <span className="ml-name">{it.title}</span>
                        <span className="ml-meta">
                          {it.meta} · {when(g.group, it.at)}
                        </span>
                      </span>
                      <ExternalLinkIcon className="ml-go" aria-hidden="true" />
                    </button>
                    <button type="button" className="ml-pin" aria-pressed={!!it.pinned} aria-label={it.pinned ? `Unpin ${it.title}` : `Pin ${it.title}`} title={it.pinned ? "Unpin" : "Pin"} onClick={() => pin(it)}>
                      <PinIcon aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
