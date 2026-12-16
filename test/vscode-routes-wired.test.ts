import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { KEY_HEADER } from "../src/local/local-key.js";
import { startLocal } from "../src/local/start.js";

/**
 * The VS Code bridge's 16 routes live in routes/vscode.ts since the app.ts split began (audit 2026-12-13, P2-1). Each is still
 * answered by its own code, not by the server's answer for a route it doesn't have: question, memory and palette had no test.
 */
test("every /api/vscode/ route is answered by its own handler after the move out of app.ts", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-vscode-wired-"));
  const friday = await startLocal({ home, port: 0 });
  t.after(async () => {
    await friday.close();
    await rm(home, { recursive: true, force: true });
  });
  const call = async (method: string, route: string): Promise<string> => {
    try {
      const r = await fetch(`${friday.url}${route}`, {
        method,
        headers: { [KEY_HEADER]: friday.key, origin: friday.url, "content-type": "application/json" },
        ...(method === "POST" ? { body: "{}" } : {}),
        signal: AbortSignal.timeout(1500),
      });
      return `${r.status} ${await r.text()}`;
    } catch (e) {
      if ((e as Error).name === "TimeoutError") return "held open"; // the long poll, waiting for an ask
      throw e;
    }
  };
  const missing = await call("GET", "/api/vscode/no-such-route");
  const ROUTES: [string, string][] = [
    ["POST", "ask"], ["POST", "key"], ["GET", "question"], ["POST", "commit-message"], ["POST", "terminal-help"], ["GET", "asks"],
    ["GET", "memory"], ["GET", "auto"], ["GET", "tasks"], ["GET", "dirty"], ["GET", "palette"], ["GET", "stack"], ["GET", "servers"],
    ["GET", "ci"], ["GET", "review"], ["POST", "pr"],
  ];
  const fellThrough: string[] = [];
  for (const [method, name] of ROUTES) if ((await call(method, `/api/vscode/${name}`)) === missing) fellThrough.push(`${method} ${name}`);
  assert.deepEqual(fellThrough, [], `answered as a missing route (${missing.slice(0, 80)})`);
});
