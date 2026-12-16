// The client imports CSS modules, which only the bundler understands. Tests
// that import client code get each class name back as itself instead.
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

// A test's copies of folders in a folder of its own, never the real ~/.friday/worktrees: tests that made copies without saying
// where left 213 folders there on one computer (Arun, 2026-11-19, storage). Every test process loads this file; a test that
// sets FRIDAY_WORKTREES itself still decides.
if (!process.env.FRIDAY_WORKTREES) process.env.FRIDAY_WORKTREES = mkdtempSync(path.join(tmpdir(), "friday-test-copies-"));
// Nor the Friday folder of whoever runs them. Run from inside Friday, FRIDAY_HOME is set, and it wins over HOME for the trash,
// skills, storage and the IDE (ide.ts, skill-library.ts, storage.ts): a test that gave itself a HOME of its own still reached the
// real folder (test/ide-git.test.ts discarded into the real trash). Dropped here, a test's HOME decides, as from a terminal; a
// test that sets FRIDAY_HOME itself still does.
delete process.env.FRIDAY_HOME;

// Friday's port finder (runner/ports.ts scan) sends `GET /` with this User-Agent to every node process listening on the computer:
// from the local Friday another test file started beside this one, or the Friday app watching this folder. A test's stand-in
// server took it for a call: local-own-models' model server failed parsing its empty body, memory-ext's counted it as the first
// request, with no token (2026-12-14). Answered here, in every test process, before any test's handler sees it; the finder only
// asks whether something answers, and a 404 is an answer.
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, req, res) {
  if (event === "request" && req.headers["user-agent"] === "Friday-port-check") {
    res.writeHead(404).end();
    return true;
  }
  return emit.apply(this, arguments);
};

register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function load(url, context, next) {
        if (url.endsWith(".css")) return { format: "module", shortCircuit: true, source: "export default new Proxy({}, { get: (_, k) => String(k) });" };
        return next(url, context);
      }`,
    ),
);
