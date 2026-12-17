import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { loadFailedForNothingThere, lookedAtOnly, serverAnswers, servedUrlIn } from "../src/client/previewBus.js";
import { fetchPreview, reachableAt } from "../src/runner/preview.js";

/**
 * 2026-12-16: a server listening on 127.0.0.1 only, up and answering, sat under the Preview's "Nothing is running at 127.0.0.1"
 * with "Not running" in its foot, and an agent's screenshot of it had opened the side panel nobody asked for.
 */

test("a server on 127.0.0.1 alone is found and read by the runner's probe, which the panel asks before saying nothing runs", async () => {
  const s = http.createServer((_q, r) => (r.writeHead(200, { "content-type": "text/html" }), r.end("<title>up</title>")));
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  try {
    const port = (s.address() as { port: number }).port;
    assert.equal(await reachableAt(port), "127.0.0.1");
    const got = await fetchPreview(port, "/");
    assert.equal(got.status, 200);
    assert.equal(serverAnswers(got), true);
  } finally {
    s.close();
  }
});

test("any answer is a server that runs: a 401 or 403 too; only the probe's status 0 is nothing there", () => {
  for (const status of [200, 302, 401, 403, 404, 500]) assert.equal(serverAnswers({ status }), true, String(status));
  assert.equal(serverAnswers({ status: 0 }), false);
});

test("only a load that found nobody there marks a tab down", () => {
  // Refused, reset, closed, failed, unreachable, timed out, an empty answer.
  for (const code of [-102, -101, -100, -104, -109, -118, -7, -324]) assert.equal(loadFailedForNothingThere(code), true, String(code));
  // Aborted (a newer load took over), blocked, blocked by the answer, a bad certificate, a redirect loop: the server is up.
  for (const code of [-3, -20, -27, -200, -310, 0]) assert.equal(loadFailedForNothingThere(code), false, String(code));
  assert.equal(loadFailedForNothingThere(undefined), false);
});

test("the address an agent said is kept as it said it, 127.0.0.1 included", () => {
  assert.equal(servedUrlIn("Server running at http://127.0.0.1:4797"), "http://127.0.0.1:4797/");
});

test("a page the agent only screenshotted for itself doesn't open the Preview panel; one it showed does", () => {
  const shot = (url: unknown) => ({ name: "mcp__friday__preview_screenshot", arguments: JSON.stringify({ url }) });
  const url = "http://127.0.0.1:4797/";
  assert.equal(lookedAtOnly(url, [shot("http://127.0.0.1:4797/")]), true);
  assert.equal(lookedAtOnly(url, [shot("http://localhost:4797/settings")]), true, "the same server by another name");
  assert.equal(lookedAtOnly(url, [shot("4797")]), true, "a port alone");
  assert.equal(lookedAtOnly(url, [shot(4797)]), true);
  assert.equal(lookedAtOnly(url, [{ name: "preview_screenshot", arguments: JSON.stringify({ url: "localhost:4797" }) }]), true);
  assert.equal(lookedAtOnly(url, [shot("http://127.0.0.1:5173/")]), false, "a screenshot of another server");
  assert.equal(lookedAtOnly(url, []), false, "no screenshot: the agent said where its server is up");
  assert.equal(lookedAtOnly(url, [shot(url), { name: "mcp__friday__show_preview", arguments: JSON.stringify({ url }) }]), false, "it asked to show it");
  assert.equal(lookedAtOnly(url, [{ name: "mcp__friday__preview_screenshot", arguments: "not json" }]), false);
});
