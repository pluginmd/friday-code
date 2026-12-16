import assert from "node:assert/strict";
import test from "node:test";
import { webviewSrcOk } from "../src/local/webview-src.js";

test("a webview opens web pages only, never a file, data:, javascript: or a browser page (audit 2026-12-13, P3-3)", () => {
  for (const ok of [undefined, "", "about:blank", "http://127.0.0.1:5173/", "http://localhost:3000/a?b", "https://example.com/"]) assert.equal(webviewSrcOk(ok), true, String(ok));
  for (const no of ["file:///etc/passwd", "data:text/html,<script>1</script>", "javascript:alert(1)", "chrome://settings", "devtools://devtools/x", "view-source:http://x", "ftp://x/y", "not a url"]) assert.equal(webviewSrcOk(no), false, no);
});
