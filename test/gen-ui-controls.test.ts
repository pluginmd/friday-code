import assert from "node:assert/strict";
import test from "node:test";
import type { UiCard } from "../src/gen-ui-model.js";
import { nextSort, sortRows } from "../src/client/gen-ui-sort.js";
import { openItem } from "../src/client/gen-ui-open.js";
import { closeCanvas } from "../src/client/canvas-open.js";
import { takePendingPreview } from "../src/client/previewBus.js";

test("numeric and text headers cycle through both directions and restore source order", () => {
  const rows = [["Run 10", "1.5 s"], ["Run 2", "900 ms"], ["Run 3", ""]];
  const cell = (row: string[], col: number) => row[col];
  const desc = nextSort(null, 1, true);
  const asc = nextSort(desc, 1, true);
  assert.deepEqual(sortRows(rows, desc, cell), rows);
  assert.deepEqual(sortRows(rows, asc, cell), [rows[1], rows[0], rows[2]]);
  assert.equal(nextSort(asc, 1, true), null);
  const text = nextSort(asc, 0, false);
  assert.deepEqual(sortRows(rows, text, cell), [rows[1], rows[2], rows[0]]);
  assert.equal(nextSort(nextSort(text, 0, false), 0, false), null);
  assert.equal(rows[0]![0], "Run 10");
});

test("visual picks open in the right session's side panel independently of the answer", (t) => {
  const sid = "gen-ui-controls";
  const url = "http://localhost:3000/checkout?view=cart";
  const card: UiCard = { kind: "visual", title: "Compare", pick: true, shown: [
    { as: "page", path: "/demo/index.html", label: "Draft" },
    { as: "url", url, label: "Live" },
  ] };
  const opened: string[] = [];
  const saved = Object.getOwnPropertyDescriptor(globalThis, "dispatchEvent");
  Object.defineProperty(globalThis, "dispatchEvent", { configurable: true, value: (ev: CustomEvent) => {
    if (ev.detail.sid === sid) opened.push(ev.type);
    return true;
  } });
  t.after(() => {
    closeCanvas(sid);
    if (saved) Object.defineProperty(globalThis, "dispatchEvent", saved);
    else Reflect.deleteProperty(globalThis, "dispatchEvent");
  });
  openItem(sid, card, "card", "main", 0);
  assert.equal(takePendingPreview(sid), null);
  openItem(sid, card, "card", "main", 1);
  openItem(sid, card, "card", "main", 2);
  assert.deepEqual(opened, ["friday:open-canvas", "friday:open-preview"]);
  assert.equal(takePendingPreview(sid)?.url, url);
  assert.equal(takePendingPreview(sid)?.tab, "new");
  assert.equal(takePendingPreview("another-session"), null);
});
