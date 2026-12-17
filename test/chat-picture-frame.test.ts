// A picture in the chat (ChatPictures.tsx PictureFrame) that loads before its effects run (one the page already had: the same
// screenshot in a step and under the reply, a turn drawn again) still shows: it was left an empty frame that never filled
// (2026-12-16: preview_screenshot tiles drawn blank under the preview card).
import assert from "node:assert/strict";
import { test } from "node:test";
import { container, propsOf, type FakeElement } from "./fake-dom.js";

// After the fake page: react-dom decides whether it has a page when it loads.
const { act, createElement: h, Fragment, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PictureFrame } = await import("../src/client/ChatPictures.js");

const find = (n: FakeElement, pick: (e: FakeElement) => boolean): FakeElement | null => {
  if (n.nodeType === 1 && pick(n)) return n;
  for (const c of n.childNodes as FakeElement[]) {
    const f = c.nodeType === 1 ? find(c, pick) : null;
    if (f) return f;
  }
  return null;
};
const frameOf = (el: FakeElement) => find(el, (e) => !!e.className?.split(" ").includes("cpic"))!;
const imgOf = (el: FakeElement) => find(el, (e) => e.nodeName.toLowerCase() === "img")!;
const loaded = (img: FakeElement) => (propsOf(img).onLoad as (e: unknown) => void)({ currentTarget: { naturalWidth: 800, naturalHeight: 500 } });

test("a picture that loads before the frame's effects run is shown, not left waiting", async () => {
  const el = container();
  const root = createRoot(el as never);
  // Its load, as a cached picture's comes: during the commit, before any passive effect has run.
  function LoadsAtOnce() {
    useLayoutEffect(() => loaded(imgOf(el)), []);
    return null;
  }
  await act(async () => root.render(h(Fragment, null, h(PictureFrame, { src: "/api/sessions/s/work/file?abs=%2Fa.png", name: "Screenshot", retry: true }), h(LoadsAtOnce))));
  const cls = frameOf(el).className;
  assert.ok(!cls.split(" ").includes("wait"), `ready, not waiting: ${cls}`);
  assert.ok(find(el, (e) => !!e.className?.split(" ").includes("pic-tools")), "its Copy and Save are there, as for any picture shown");
  await act(async () => root.unmount());
});

test("drawn again with the same picture it stays shown; another picture is waited for afresh", async () => {
  const el = container();
  const root = createRoot(el as never);
  const draw = (src: string) => act(async () => root.render(h(PictureFrame, { src, name: "Screenshot", retry: true })));
  await draw("/a.png");
  assert.ok(frameOf(el).className.split(" ").includes("wait"), "waits for its picture");
  await act(async () => loaded(imgOf(el)));
  assert.ok(!frameOf(el).className.split(" ").includes("wait"));
  await draw("/a.png");
  assert.ok(!frameOf(el).className.split(" ").includes("wait"), "the turn drawn again keeps it");
  await draw("/b.png");
  assert.ok(frameOf(el).className.split(" ").includes("wait"), "a new picture waits for its own load");
  await act(async () => root.unmount());
});

test("a picture that can't load says so, never an empty frame", async () => {
  const el = container();
  const root = createRoot(el as never);
  await act(async () => root.render(h(PictureFrame, { src: "/gone.png", name: "Screenshot" })));
  await act(async () => (propsOf(imgOf(el)).onError as () => void)());
  const gone = frameOf(el);
  assert.ok(gone.className.split(" ").includes("pic-gone"), gone.className);
  assert.match(String(gone.getAttribute?.("aria-label") ?? ""), /not on this computer/);
  await act(async () => root.unmount());
});
