// Linking another computer, made simpler and steadier (Arun, 2026-12-15: "linking computers and setting up VMs easier"):
// - adding one over SSH is a job whose steps the page follows (add-computer.ts ComputerAdds), Windows said at once;
// - a fresh VM without Node 22 gets it from nodejs.org, checked against its SHA-256 list (INSTALL_NODE);
// - local Linux VMs (Lima, Colima, OrbStack) are reachable and offered, as are hosts in Include files (sshConfigFile, sshHostsFrom);
// - a computer that can't reach this one directly pairs through Friday's relay, the pinned TLS inside (reach.ts relayRoute, join.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import http from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ComputerAdds, INSTALL_NODE, joinCommand, sshConfigFile, sshHostsFrom, type JoinJob, type SshScript } from "../src/local/add-computer.js";
import { JoinHub, parseComputerLink, RELAY } from "../src/local/join.js";
import { PhoneAccess, type PhoneKV } from "../src/local/phone.js";
import { PushRelay, relayServer } from "../src/push-relay.js";
import { ReachRelay } from "../src/reach-relay.js";

const until = async (ok: () => boolean, ms = 5_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (ok()) return;
  throw new Error("timed out");
};

function memKV(): PhoneKV {
  const s = new Map<string, string>();
  const h = new Map<string, Map<string, string>>();
  const hm = (k: string) => (h.get(k) ?? (h.set(k, new Map()), h.get(k)!));
  return {
    get: async (k) => s.get(k) ?? null,
    set: async (k, v) => void s.set(k, v),
    del: async (k) => void s.delete(k),
    hget: async (k, f) => hm(k).get(f) ?? null,
    hset: async (k, f, v) => void hm(k).set(f, v),
    hdel: async (k, f) => void hm(k).delete(f),
    hgetall: async (k) => Object.fromEntries(hm(k)),
  };
}

const LINK = "friday://computer?h=192.168.1.20&p=4390&c=ABCDEFGH&s=https&f=" + "a".repeat(64) + "&n=Mac";

test("adding a computer over SSH is a job: each step said as it goes, Node fetched, linked here; one per host at a time", async () => {
  const linked: { id: string; label: string }[] = [];
  const said: string[] = [];
  let changes = 0;
  const ssh: SshScript = async (_host, script) => {
    said.push(script.split("\n")[0]!);
    if (script.startsWith("uname")) return { code: 0, out: "Linux x86_64\n" };
    if (/FRIDAY_STEP install/.test(script)) return { code: 0, out: "FRIDAY_STEP node\nFRIDAY_NODE node-v22.12.0-linux-x64\nFRIDAY_STEP install\nFRIDAY_INSTALLED\n" };
    if (/FRIDAY_STEP service/.test(script)) {
      setTimeout(() => linked.push({ id: "b".repeat(16), label: "build-box" }), 100);
      return { code: 0, out: "FRIDAY_STEP service\nFRIDAY_DONE systemd\n" };
    }
    return { code: 0, out: "" };
  };
  const adds = new ComputerAdds({ code: async () => ({ link: LINK }), linked: () => linked, ssh, waitMs: 3_000, onChange: () => changes++ });
  const job = adds.add("ubuntu@build-box") as JoinJob;
  assert.equal(job.steps[0]!.state, "doing");
  assert.equal(adds.add("ubuntu@build-box"), job, "a second press while it runs is the same job");
  await adds.finished(job);
  assert.equal(job.ok, true, job.error);
  assert.deepEqual(job.steps.map((s) => s.state), ["done", "done", "done", "done"]);
  assert.match(job.steps[0]!.text, /Connected to ubuntu@build-box \(Linux, x86_64\)/);
  assert.match(job.steps[1]!.text, /with Node 22\.12\.0/);
  assert.equal(job.linked, "build-box");
  assert.equal(job.how, "systemd");
  assert.ok(changes >= 6, "the page is told at each step");
  assert.equal(adds.job(job.id), job);
  assert.equal((adds.add("-oProxyCommand=x") as { error: string }).error.startsWith("That isn't a host"), true);
});

test("a Windows machine is said at once, with the command to paste instead; one that never links says where it should reach", async () => {
  const win = new ComputerAdds({ code: async () => ({ link: LINK }), linked: () => [], ssh: async () => ({ code: 1, out: "'uname' is not recognized as an internal or external command,\r\noperable program or batch file.\r\n" }) });
  const w = await win.finished(win.add("pc") as JoinJob);
  assert.equal(w.windows, true);
  assert.match(w.error ?? "", /Windows machine.*paste the command/);
  assert.equal(w.steps[0]!.state, "failed");
  assert.equal(w.steps[1]!.state, "waiting");

  const ssh: SshScript = async (_h, script) => (script.startsWith("uname") ? { code: 0, out: "Darwin arm64\n" } : /FRIDAY_STEP install/.test(script) ? { code: 0, out: "FRIDAY_INSTALLED\n" } : /FRIDAY_STEP service/.test(script) ? { code: 0, out: "FRIDAY_DONE launchd\n" } : { code: 0, out: "[computers] can't link to Mac: Can't reach Mac\n" });
  const lost = new ComputerAdds({ code: async () => ({ link: LINK }), linked: () => [], ssh, waitMs: 300, where: async () => "at 192.168.1.20 (port 4390)" });
  const l = await lost.finished(lost.add("mini") as JoinJob);
  assert.equal(l.ok, false);
  assert.equal(l.steps[3]!.state, "failed");
  assert.match(l.error ?? "", /mini is set up, but it hasn't reached this computer at 192\.168\.1\.20 \(port 4390\)\..*relay.*Its log: \[computers\] can't link/);
});

test("the Windows command runs through npx.cmd, which PowerShell's script policy can't block", () => {
  assert.match(joinCommand(LINK).windows, /^npx\.cmd -y /);
  assert.match(joinCommand(LINK).unix, /^npx -y /);
});

// INSTALL_NODE runs over ssh on the macOS or Linux machine being linked; on Windows Git's sh says MINGW64 to uname, so it fetches nothing.
test("Node 22 fetched for a machine without it, only when nodejs.org's SHA-256 matches", { skip: process.platform === "win32" && "the script runs on a macOS or Linux machine over ssh, not on Windows" }, async (t) => {
  const os = process.platform === "darwin" ? "darwin" : "linux";
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const dir = mkdtempSync(path.join(tmpdir(), "fl-node-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const name = `node-v22.99.0-${os}-${arch}`;
  mkdirSync(path.join(dir, "pack", name, "bin"), { recursive: true });
  writeFileSync(path.join(dir, "pack", name, "bin", "node"), "#!/bin/sh\necho v22.99.0\n", { mode: 0o755 });
  execFileSync("tar", ["-czf", path.join(dir, `${name}.tar.gz`), "-C", path.join(dir, "pack"), name]);
  const tgz = readFileSync(path.join(dir, `${name}.tar.gz`));
  let sum = createHash("sha256").update(tgz).digest("hex");
  const server = http.createServer((req, res) => {
    if (req.url === "/SHASUMS256.txt") return res.end(`${"0".repeat(64)}  node-v22.99.0-win-x64.zip\n${sum}  ${name}.tar.gz\n${"1".repeat(64)}  ${name}.tar.xz\n`);
    if (req.url === `/${name}.tar.gz`) return res.end(tgz);
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  t.after(() => server.close());
  // Async, so the server in this same process can answer it.
  const run = (home: string) =>
    execFileAsync("sh", ["-c", `say() { printf '%s\\n' "$*"; }\nNODE=""\nMAJOR=""\n${INSTALL_NODE}printf 'NODE=%s MAJOR=%s\\n' "$NODE" "$MAJOR"\n`], { PATH: process.env.PATH ?? "", HOME: home, FRIDAY_NODE_DIST: `http://127.0.0.1:${(server.address() as { port: number }).port}` });
  const home = path.join(dir, "home");
  mkdirSync(home);
  const out = await run(home);
  assert.match(out, new RegExp(`FRIDAY_NODE ${name}`));
  assert.match(out, new RegExp(`NODE=${home.replace(/[.]/g, "\\.")}/\\.friday-node/${name}/bin/node MAJOR=22`));
  // A file that doesn't match its listed SHA-256 is never unpacked.
  sum = "f".repeat(64);
  const home2 = path.join(dir, "home2");
  mkdirSync(home2);
  const bad = await run(home2);
  assert.doesNotMatch(bad, /FRIDAY_NODE/);
  assert.match(bad, /NODE= MAJOR=$/m);
});

async function execFileAsync(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  const { execFile } = await import("node:child_process");
  return new Promise((resolve) => execFile(cmd, args, { env, timeout: 20_000 }, (_e, out, err) => resolve(`${out}${err}`)));
}

test("local VMs' ssh configs are taken in (Lima, Colima, OrbStack) after the person's own, and Includes are followed for the list", async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "fl-ssh-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  assert.equal(sshConfigFile({ home, env: {}, dir: path.join(home, ".friday") }), null, "no VMs: plain ssh, as before");
  mkdirSync(path.join(home, ".ssh", "extra"), { recursive: true });
  writeFileSync(path.join(home, ".ssh", "config"), "Include extra/*.conf\nHost hetzner\n  HostName 1.2.3.4\nHost *.internal\n");
  writeFileSync(path.join(home, ".ssh", "extra", "work.conf"), "Host work-box\n");
  mkdirSync(path.join(home, ".lima", "default"), { recursive: true });
  mkdirSync(path.join(home, ".lima", "_config"), { recursive: true });
  writeFileSync(path.join(home, ".lima", "default", "ssh.config"), "Host lima-default\n  HostName 127.0.0.1\n  Port 60022\n");
  writeFileSync(path.join(home, ".lima", "_config", "ssh.config"), "Host not-a-vm\n");
  mkdirSync(path.join(home, ".colima"), { recursive: true });
  writeFileSync(path.join(home, ".colima", "ssh_config"), "Host colima\n  HostName 127.0.0.1\n");
  const file = sshConfigFile({ home, env: {}, dir: path.join(home, ".friday") })!;
  const text = readFileSync(file, "utf8");
  const inc = text.split("\n").filter((l) => l.startsWith("Include"));
  assert.match(inc[0]!, /\.ssh\/config"$/, "the person's own config first, so it wins");
  assert.ok(inc.some((l) => l.includes(".lima/default/ssh.config")) && inc.some((l) => l.includes(".colima/ssh_config")));
  assert.ok(!text.includes(".lima/_config"), "Lima's own _config isn't a VM");
  const hosts = await sshHostsFrom(file, home);
  for (const h of ["hetzner", "work-box", "lima-default", "colima"]) assert.ok(hosts.includes(h), `${h} in ${hosts.join(", ")}`);
  assert.ok(!hosts.includes("*.internal") && !hosts.includes("not-a-vm"));
  assert.equal(sshConfigFile({ home, env: { FRIDAY_SSH_CONFIG: "/x/cfg" } }), "/x/cfg", "a test's own config as it is");
});

test("a pairing link's relay route is read only with a certificate, and dialled after the computer's own addresses", () => {
  const id = "c".repeat(32);
  const rb = encodeURIComponent("wss://www.app.tryfridaywork.com/api/relay");
  const withRelay = parseComputerLink(`${LINK}&r=${id}&rb=${rb}`);
  assert.deepEqual(withRelay?.hub.relay, { id, base: "wss://www.app.tryfridaywork.com/api/relay" });
  assert.equal(parseComputerLink(`friday://computer?h=100.100.1.1&p=4390&c=ABCDEFGH&s=http&n=Mac&r=${id}&rb=${rb}`)?.hub.relay, undefined, "never over plain HTTP");
  assert.equal(parseComputerLink(`${LINK}&r=${id}&rb=${encodeURIComponent("ws://evil.example/api/relay")}`)?.hub.relay, undefined, "plain ws only on this computer");
  assert.equal(RELAY, "relay");
});

test("a computer that can't reach this one directly pairs through the relay: pinned TLS inside, its row says relay", async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "fl-relay-"));
  const app = http.createServer((_req, res) => res.end("{}"));
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", () => r()));
  const reach = new ReachRelay();
  const relay = relayServer(new PushRelay(null), { reach });
  await new Promise<void>((r) => relay.listen(0, "127.0.0.1", () => r()));
  const base = `ws://127.0.0.1:${(relay.address() as { port: number }).port}/api/relay`;
  // Its only address is one nothing answers at: the relay is the one way in.
  const phone = new PhoneAccess({ kv: memKV(), home, appPort: (app.address() as { port: number }).port, computer: "Studio", addresses: () => [{ address: "nowhere.invalid", via: "wifi" }], relay: base });
  const join = new JoinHub({ kv: memKV(), name: "build-box", machineId: "d".repeat(16) });
  t.after(async () => {
    join.stop();
    await phone.stop();
    reach.close();
    relay.close();
    app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const made = (await phone.pairCode("computer")) as { link: string };
  assert.ok(made.link, JSON.stringify(made));
  const parsed = parseComputerLink(made.link);
  assert.equal(parsed?.hub.relay?.base, base, "the computer's link carries the computers' relay route");
  const state = await join.join(made.link);
  assert.equal(state.error, undefined, state.error);
  const devices = (await phone.state()).devices.filter((d) => d.kind === "computer");
  assert.equal(devices.length, 1);
  assert.equal((devices[0] as { address?: string }).address, "relay");
  // The phones' relay identity is apart from the computers': removing a phone (which makes the phones' again) leaves it alone.
  const kept = parsed!.hub.relay!.id;
  const again = parseComputerLink(((await phone.pairCode("computer")) as { link: string }).link);
  assert.equal(again?.hub.relay?.id, kept);
});
