// The checks research, recommendation 7: a new copy's check caches, warm from the main checkout's, copied (never linked), and never
// over what the copy has of its own.
import assert from "node:assert/strict";
import { existsSync, lstatSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { cachesToWarm, warmCaches } from "../src/runner/warm-caches.js";

test("the top's check caches come over as copies; what the copy has already is left; other files aren't touched", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "warm-"));
  const from = path.join(root, "main");
  const to = path.join(root, "copy");
  await mkdir(path.join(from, ".pytest_cache", "v"), { recursive: true });
  await writeFile(path.join(from, ".pytest_cache", "v", "lastfailed"), "{}");
  await writeFile(path.join(from, ".eslintcache"), "[1]");
  await writeFile(path.join(from, "tsconfig.tsbuildinfo"), "{\"v\":1}");
  await mkdir(path.join(from, ".next", "cache"), { recursive: true });
  await writeFile(path.join(from, ".next", "cache", "x"), "x");
  await writeFile(path.join(from, "secret.env"), "KEY=1");
  await mkdir(to, { recursive: true });
  await writeFile(path.join(to, ".eslintcache"), "[mine]");
  assert.deepEqual((await cachesToWarm(from, to)).sort(), [".next/cache", ".pytest_cache", "tsconfig.tsbuildinfo"]);
  assert.equal(await warmCaches(from, to), 3);
  assert.equal(await readFile(path.join(to, ".pytest_cache", "v", "lastfailed"), "utf8"), "{}");
  assert.equal(await readFile(path.join(to, "tsconfig.tsbuildinfo"), "utf8"), "{\"v\":1}");
  assert.ok(!lstatSync(path.join(to, ".pytest_cache")).isSymbolicLink(), "a copy, never a link");
  assert.equal(await readFile(path.join(to, ".eslintcache"), "utf8"), "[mine]", "the copy's own is kept");
  assert.ok(!existsSync(path.join(to, "secret.env")), "only caches");
  assert.equal(await warmCaches(from, to), 0, "nothing twice");
});
