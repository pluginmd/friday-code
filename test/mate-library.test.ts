// A crew mate's Library (spec 28, behaviour 10): what it made, grouped Today, This week and Older, filtered, pinned.
import assert from "node:assert/strict";
import test from "node:test";
import { countsOf, fileWord, filterItems, groupItems, itemsFrom, libraryOf, linkRow, linksIn, pageWord, withPin, type LibraryItem } from "../src/mate-library.js";
import type { SessionEvent } from "../src/types.js";

const NOW = Date.UTC(2026, 11, 12, 15, 0, 0); // Saturday Dec 12, 3 PM UTC
const H = 3_600_000;
const D = 86_400_000;
const ev = (seq: number, ts: number, body: SessionEvent["body"], lane = "l1"): SessionEvent => ({ seq, ts, lane, actor: { id: "x", name: "Ivy", kind: "agent" }, body }) as SessionEvent;
const item = (id: string, kind: LibraryItem["kind"], at: number, title = id): LibraryItem => ({ id, kind, title, meta: "x", at });

test("what a mate made is read from its pages, the files its turns added and the links in what it said", () => {
  const events: SessionEvent[] = [
    ev(1, NOW - 2 * H, { type: "agent.diff", base: "x", files: [{ path: "out/Brightline receipt.pdf", status: "added", additions: 0, deletions: 0, patch: "" }, { path: "src/app.ts", status: "modified", additions: 1, deletions: 1, patch: "" }, { path: "logo.png", status: "added", additions: 0, deletions: 0, patch: "" }, { path: "MEMORY.md", status: "added", additions: 1, deletions: 0, patch: "" }, { path: "node_modules/x/index.js", status: "added", additions: 1, deletions: 0, patch: "" }] } as never),
    ev(2, NOW - 3 * H, { type: "agent.message", text: "Posted it. See https://github.com/acme/web/pull/483 and https://www.orca.dev/changelog. Also http://localhost:3000/x", toolCalls: [] } as never),
    ev(3, NOW - H, { type: "agent.diff", base: "x", files: [{ path: "elsewhere.txt", status: "added", additions: 1, deletions: 0, patch: "" }] } as never, "other-lane"),
  ];
  const items = itemsFrom({
    sid: "team",
    lane: "l1",
    events,
    artifacts: [
      { id: "a1", kind: "doc", title: "Invoices due this week", by: { lane: "l1", name: "Ivy" }, updated: NOW - 5 * H },
      { id: "a2", kind: "table", title: "Someone else's", by: { lane: "other", name: "Milo" }, updated: NOW },
      { id: "a3", kind: "doc", meta: { format: "email" }, title: "Northwind update", by: { lane: "other", name: "Milo" }, hands: [{ lane: "l1", name: "Ivy" }], updated: NOW - 6 * H },
    ],
  });
  const by = (k: string) => items.filter((i) => i.kind === k).map((i) => `${i.title}|${i.meta}`).sort();
  assert.deepEqual(by("page"), ["Invoices due this week|Page in Work", "Northwind update|Email in Work"]);
  assert.deepEqual(by("file"), ["Brightline receipt.pdf|PDF"]);
  assert.deepEqual(by("media"), ["logo.png|Image"]);
  assert.deepEqual(by("link"), ["acme/web#483|Pull request", "orca.dev/changelog|Link to orca.dev"]);
  assert.equal(items.length, 6, "another lane's files, a modified file, its memory and node_modules are not what it made");
  assert.equal(pageWord({ kind: "canvas" }), "Canvas in Work");
  assert.equal(fileWord("x.xlsx"), "Sheet");
});

test("links lose the full stop that ended a sentence and never point at this computer", () => {
  assert.deepEqual(linksIn("See https://orca.dev/a, then https://x.io/b."), ["https://orca.dev/a", "https://x.io/b"]);
  assert.deepEqual(linksIn("http://127.0.0.1:9333/x and http://localhost:3000"), []);
  assert.deepEqual(linkRow("https://github.com/acme/web/pull/12"), { title: "acme/web#12", meta: "Pull request" });
});

test("grouped Today, This week and Older, newest first, empty groups left out", () => {
  const items = [item("old", "file", NOW - 10 * D), item("week", "page", NOW - 3 * D), item("today-a", "file", NOW - 6 * H), item("today-b", "link", NOW - H), item("older2", "link", NOW - 40 * D)];
  const g = groupItems(items, NOW, "UTC");
  assert.deepEqual(g.map((x) => [x.group, x.items.map((i) => i.id)]), [["Today", ["today-b", "today-a"]], ["This week", ["week"]], ["Older", ["old", "older2"]]]);
  assert.deepEqual(groupItems([item("a", "file", NOW - 30 * D)], NOW, "UTC").map((x) => x.group), ["Older"], "no Today when nothing is from today");
  // The person's own zone decides what today is.
  const late = Date.UTC(2026, 11, 13, 2, 0, 0); // Dec 13 2 AM UTC is still Dec 12 in Los Angeles
  assert.equal(groupItems([item("x", "file", NOW)], late, "America/Los_Angeles")[0]!.group, "Today");
  assert.equal(groupItems([item("x", "file", NOW)], late, "UTC")[0]!.group, "This week");
});

test("filters: Pages, Media, Links, Files, Pinned, and a search over what rows say; counts for the buttons", () => {
  const items = libraryOf([item("p", "page", 5, "Invoices due"), item("m", "media", 4, "logo.png"), item("l", "link", 3, "orca.dev"), item("f", "file", 2, "receipt.pdf"), item("f2", "file", 1, "notes.txt")], ["f2", "p"]);
  assert.deepEqual(items.map((i) => i.id), ["p", "m", "l", "f", "f2"], "newest first");
  assert.deepEqual(countsOf(items), { all: 5, pages: 1, media: 1, links: 1, files: 2, pinned: 2 });
  assert.deepEqual(filterItems(items, "files").map((i) => i.id), ["f", "f2"]);
  assert.deepEqual(filterItems(items, "pinned").map((i) => i.id), ["p", "f2"]);
  assert.deepEqual(filterItems(items, "all", "RECEIPT").map((i) => i.id), ["f"]);
  assert.deepEqual(filterItems(items, "links", "receipt"), []);
});

test("pins are added and taken away, once each, and capped", () => {
  assert.deepEqual(withPin(undefined, "a", true), ["a"]);
  assert.deepEqual(withPin(["a", "b"], "a", true), ["b", "a"]);
  assert.deepEqual(withPin(["a", "b"], "a", false), ["b"]);
  assert.equal(withPin(Array.from({ length: 200 }, (_, i) => `p${i}`), "new", true).length, 200);
});
