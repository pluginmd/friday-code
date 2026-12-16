import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { DATA_FORMAT, FORMAT_KEY, localKV } from "../src/local/kv.js";

/**
 * data.json carries its format, and each version's first start keeps the file as it found it (audit 2026-12-13, P1-7): two
 * Fridays on one computer, or going back a version, lost whatever the older one didn't know about, with no copy to go back to.
 */
test("each version's first start keeps data.json as it found it, the newest three such copies", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-kv-format-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, "data.json");
  const open = async (version: string, put?: [string, string]) => {
    const kv = await localKV(home, 60_000, { version });
    if (put) await kv.redis.set(...put);
    await kv.close();
  };
  await open("1.0.0", ["note", "one"]);
  assert.match(await readFile(file, "utf8"), new RegExp(`"${FORMAT_KEY}"`), "the format is in the file");
  await open("1.0.0", ["note", "two"]);
  assert.deepEqual((await readdir(home)).filter((f) => f.includes(".before-")), [], "the same version again: no copy");
  const was = await readFile(file, "utf8");
  await open("1.1.0", ["note", "three"]);
  assert.equal(await readFile(`${file}.before-1.1.0`, "utf8"), was, "the file as 1.1.0 found it");
  assert.match(await readFile(file, "utf8"), /three/);
  // Going back a version keeps a copy too, so the newer one's data can be had again.
  const newer = await readFile(file, "utf8");
  await open("1.0.0");
  assert.equal(await readFile(`${file}.before-1.0.0`, "utf8"), newer);
  for (const [i, v] of ["2.0.0", "2.1.0", "2.2.0", "2.3.0"].entries()) {
    await open(v);
    await utimes(`${file}.before-${v}`, new Date(), new Date(Date.now() + i * 1000));
  }
  assert.deepEqual((await readdir(home)).filter((f) => f.includes(".before-")).sort(), ["data.json.before-2.1.0", "data.json.before-2.2.0", "data.json.before-2.3.0"]);
});

test("a data.json from a newer format is copied aside before this Friday saves over it", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-kv-format-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, "data.json");
  const rows = [
    { k: FORMAT_KEY, t: "string", v: JSON.stringify({ format: DATA_FORMAT + 1, version: "9.0.0" }) },
    { k: "note", t: "string", v: "from the future" },
  ];
  await writeFile(file, JSON.stringify(rows));
  const kv = await localKV(home, 60_000, { version: "1.0.0" });
  assert.equal(await kv.redis.get("note"), "from the future", "still opened");
  await kv.close();
  assert.ok(existsSync(`${file}.from-9.0.0`), "kept as the newer Friday wrote it");
  assert.equal(await readFile(`${file}.from-9.0.0`, "utf8"), JSON.stringify(rows));
  assert.match(await readFile(file, "utf8"), new RegExp(`\\\\"format\\\\":${DATA_FORMAT}`), "marked as this format now");
});

test("an older data.json with no format at all opens as before", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-kv-format-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  await writeFile(path.join(home, "data.json"), JSON.stringify([{ k: "note", t: "string", v: "old" }]));
  const kv = await localKV(home, 60_000, { version: "1.0.0" });
  assert.equal(await kv.redis.get("note"), "old");
  await kv.close();
  assert.ok(existsSync(path.join(home, "data.json.before-1.0.0")));
});

test("an expiry keeps running while Friday is closed (audit 2026-12-13, P3-1)", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-kv-expiry-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  let kv = await localKV(home, 60_000, { version: "1.0.0" });
  await kv.redis.set("short", "x", "PX", 600);
  await kv.redis.set("long", "y", "PX", 60_000);
  await kv.redis.set("kept", "z");
  await kv.close();
  await new Promise((r) => setTimeout(r, 900));
  kv = await localKV(home, 60_000, { version: "1.0.0" });
  t.after(() => kv.close());
  assert.equal(await kv.redis.get("short"), null, "expired while closed: gone");
  assert.equal(await kv.redis.get("long"), "y");
  const left = await kv.redis.pttl("long");
  assert.ok(left > 0 && left <= 60_000 - 800, `the closed time counted: ${left} ms left`);
  assert.equal(await kv.redis.get("kept"), "z");
  assert.equal(await kv.redis.pttl("kept"), -1);
});

test("a data.json from before absolute expiries still restores them from px", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "friday-kv-expiry-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  await writeFile(path.join(home, "data.json"), JSON.stringify([{ k: "old", t: "string", v: "w", px: 30_000 }]));
  const kv = await localKV(home, 60_000, { version: "1.0.0" });
  t.after(() => kv.close());
  assert.equal(await kv.redis.get("old"), "w");
  assert.ok((await kv.redis.pttl("old")) > 25_000);
});
