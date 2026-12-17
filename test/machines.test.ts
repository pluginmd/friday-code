// manage_machines (src/local/machines.ts; Arun, 2026-12-15: "making friday so dynamic and advanced that the coding sessions/coding
// tools can help configure and set up VMs, linking machines, ssh etc"). No real VM is made and no real host is touched: the VM tools
// are stand-in scripts first (and alone) on the PATH, ssh is a stand-in SshScript, and a linked computer is a stand-in terminal link.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { MACHINES_TOOL } from "../src/agent-mesh.js";
import { helperFor } from "../src/beside.js";
import { ComputerAdds, type SshScript } from "../src/local/add-computer.js";
import { checkHost, checkMachineArgs, machinesTool, machineVerdict, runLine, runOutput, sshCheckResult, vmTools, type MachineComputer, type TermLinks } from "../src/local/machines.js";
import { slimTools } from "../src/orchestration.js";
import { initialState } from "../src/session/projection.js";
import type { EngineMode, SessionEvent } from "../src/types.js";

// ── a session, as little of one as the tool reads ──
function fakeStore(mode: EngineMode = "full") {
  const state = initialState("s1");
  state.engines = { main: { tool: "claude", mode } } as never;
  state.run = { status: "running", sinceSeq: 1 } as never;
  const cards: { id: string; card: { title: string; note?: string; events?: { when: string; title: string; detail?: string; tag?: string; tone?: string }[] } }[] = [];
  const store = {
    state: async () => state,
    append: async (_sid: string, _who: unknown, body: SessionEvent["body"]) => {
      if (body.type === "ui.card") cards.push({ id: body.id, card: body.card as never });
      return { ok: true as const, seq: cards.length + 1 };
    },
  };
  return { store: store as never, state, cards, last: () => cards.at(-1)!, newTurn: () => void (state.run = { status: "running", sinceSeq: (state.run.sinceSeq ?? 0) + 10 } as never) };
}

// ── stand-in VM tools: each keeps its VMs in a file, and says each call it was given ──
function vmBin(tools: ("orb" | "limactl" | "colima" | "multipass")[]) {
  const dir = mkdtempSync(path.join(tmpdir(), "friday-vms-"));
  const bin = path.join(dir, "bin");
  execFileSync("mkdir", ["-p", bin]);
  const stateDir = path.join(dir, "state");
  execFileSync("mkdir", ["-p", stateDir]);
  // Only shell built-ins: the PATH holds nothing but these. Each keeps its VMs' names, one a line, and lists them as its JSON.
  const list: Record<string, string> = {
    orb: `printf '['; sep=""; while read -r n; do printf '%s{"name":"%s","state":"running"}' "$sep" "$n"; sep=","; done < "$F"; printf ']\\n'`,
    limactl: `while read -r n; do printf '{"name":"%s","status":"Running","cpus":4,"memory":8589934592,"disk":32212254720}\\n' "$n"; done < "$F"`,
    colima: `while read -r n; do printf '{"name":"%s","status":"Running","cpus":2,"memory":2147483648}\\n' "$n"; done < "$F"`,
    multipass: `printf '{"list":['; sep=""; while read -r n; do printf '%s{"name":"%s","state":"Running","ipv4":["192.168.64.9"]}' "$sep" "$n"; sep=","; done < "$F"; printf ']}\\n'`,
  };
  const script = (tool: string) => `#!/bin/sh
F="${stateDir}/${tool}"
[ -f "$F" ] || : > "$F"
printf '%s\\n' "${tool} $*" >> "${stateDir}/calls"
NAME=""
for a in "$@"; do case "$a" in --name=*) NAME="\${a#--name=}" ;; esac; done
case "$1" in
  list) ${list[tool]} ;;
  create) printf '%s\\n' "$3" >> "$F"; echo "created $3" ;;
  start) [ -n "$NAME" ] || NAME="$2"; printf '%s\\n' "$NAME" >> "$F"; echo "started $NAME" ;;
  launch) printf '%s\\n' "$3" >> "$F"; echo "Launched: $3" ;;
  delete)
    for a in "$@"; do case "$a" in -*|delete) ;; *) GONE="$a" ;; esac; done
    KEEP=""
    while read -r n; do [ "$n" = "$GONE" ] || KEEP="$KEEP$n
"; done < "$F"
    printf '%s' "$KEEP" > "$F" ;;
  --version) echo "${tool} version 1.0.3" ;;
  *) echo "unknown $1" >&2; exit 2 ;;
esac
`;
  const scripts = { orb: script("orb"), limactl: script("limactl"), colima: script("colima"), multipass: script("multipass") };
  for (const t of tools) {
    writeFileSync(path.join(bin, t), scripts[t]);
    chmodSync(path.join(bin, t), 0o755);
  }
  const was = process.env.PATH;
  process.env.PATH = bin;
  return {
    dir,
    calls: () => {
      try {
        return readFileSync(path.join(stateDir, "calls"), "utf8").trim().split("\n");
      } catch {
        return [];
      }
    },
    done: () => ((process.env.PATH = was), rmSync(dir, { recursive: true, force: true })),
  };
}

const HOME = () => mkdtempSync(path.join(tmpdir(), "friday-machines-home-"));
const base = (o: { store: never; computers?: MachineComputer[] }) => ({ store: o.store, home: HOME(), dirs: [] as string[], computers: async () => o.computers ?? [], links: null, forget: null, adds: null, hosts: null, sshHosts: async () => ["build", "lima-dev"], poll: 5 });
const FULL = { mine: true, mode: "full" as EngineMode };
// Local VMs are made on macOS and Linux only (noVmTool says so on Windows), and the stand-in VM tools above are sh scripts,
// which Windows can't start as a command.
const NO_VMS = process.platform === "win32" && "local VMs are a macOS and Linux feature, and the stand-in VM tools are sh scripts";

test("the tool's arguments: a host is only what ssh takes, never an option; names, sizes and commands checked", () => {
  assert.deepEqual(checkHost("arun@build.local"), { host: "arun@build.local" });
  assert.deepEqual(checkHost(" dev@orb "), { host: "dev@orb" });
  assert.deepEqual(checkHost("lima-dev"), { host: "lima-dev" });
  assert.match((checkHost("-oProxyCommand=touch /tmp/x") as { error: string }).error, /can't start with '-'/);
  assert.match((checkHost("box; rm -rf ~") as { error: string }).error, /isn't a host ssh takes/);
  assert.match((checkHost("a b") as { error: string }).error, /isn't a host/);
  assert.match((checkHost("") as { error: string }).error, /Give host/);
  assert.match((checkMachineArgs({ action: "link", host: "-F/tmp/cfg" }) as { error: string }).error, /'-'/);
  assert.match((checkMachineArgs({ action: "explode" }) as { error: string }).error, /action is one of/);
  assert.match((checkMachineArgs({ action: "create_vm", name: "Bad Name" }) as { error: string }).error, /lower-case/);
  assert.match((checkMachineArgs({ action: "create_vm", cpus: 99 }) as { error: string }).error, /cpus is a whole number from 1 to 16/);
  assert.match((checkMachineArgs({ action: "create_vm", memory_gb: 2.5 }) as { error: string }).error, /memory_gb/);
  assert.match((checkMachineArgs({ action: "run", computer: "box" }) as { error: string }).error, /Give command/);
  assert.match((checkMachineArgs({ action: "run", command: "ls" }) as { error: string }).error, /Give computer/);
  assert.match((checkMachineArgs({ action: "create_vm", tool: "vmware" }) as { error: string }).error, /tool is one of/);
  const ok = checkMachineArgs({ action: "create_vm" });
  assert.ok(!("error" in ok) && ok.name === "friday-vm" && ok.cpus === 2 && ok.memoryGb === 4 && ok.diskGb === 20, JSON.stringify(ok));
});

test("Full runs, Ask asks first (list and ssh_check never), Plan only looks", () => {
  for (const a of ["list", "ssh_check"] as const) for (const m of ["plan", "edits", "full"] as const) assert.equal(machineVerdict(m, a), "run");
  for (const a of ["create_vm", "link", "host", "run", "unlink", "remove_vm"] as const) {
    assert.equal(machineVerdict("full", a), "run");
    assert.equal(machineVerdict("edits", a), "ask");
    assert.equal(machineVerdict("plan", a), "refuse");
  }
});

test("in Ask, a change waits on the go-ahead card: its pass, given only to the runner, does exactly that call, once", { skip: NO_VMS }, async (t) => {
  const vms = vmBin(["limactl"]);
  t.after(vms.done);
  const s = fakeStore("edits");
  const tool = machinesTool(base(s));
  const args = { action: "create_vm", name: "dev", cpus: 4, memory_gb: 8, disk_gb: 30 };
  const asked = await tool.call("s1", "main", args, { mine: true, mode: "edits" });
  assert.ok(asked.isError && asked.goAhead, JSON.stringify(asked));
  assert.equal(asked.goAhead!.tag, "computer");
  assert.match(asked.goAhead!.item, /Make a Linux VM "dev" with Lima: 4 CPUs, 8 GB memory, 30 GB disk/);
  assert.equal(vms.calls().filter((c) => c.includes(" start ")).length, 0, "nothing made before the yes");
  // A pass for something else, or the same pass again, does nothing.
  const other = await tool.call("s1", "main", { ...args, name: "other", __pass: asked.goAhead!.pass }, { mine: true, mode: "edits" });
  assert.match(other.output, /used already, is too old, or was for something else/);
  const asked2 = await tool.call("s1", "main", args, { mine: true, mode: "edits" });
  const yes = await tool.call("s1", "main", { ...args, __pass: asked2.goAhead!.pass }, { mine: true, mode: "edits" });
  assert.ok(!yes.isError, yes.output);
  assert.match(yes.output, /Made the Linux VM dev with Lima/);
  const again = await tool.call("s1", "main", { ...args, __pass: asked2.goAhead!.pass }, { mine: true, mode: "edits" });
  assert.match(again.output, /used already/);
  // Looking never asks; Plan only looks; someone else's run changes nothing.
  assert.ok(!(await tool.call("s1", "main", { action: "list" }, { mine: false, mode: "plan" })).isError);
  assert.match((await tool.call("s1", "main", args, { mine: true, mode: "plan" })).output, /Plan mode: manage_machines can list and ssh_check/);
  assert.match((await tool.call("s1", "main", args, { mine: false, mode: "full" })).output, /this run is someone else's/);
});

test("create_vm with the stand-in Lima: its sizes passed, running, its ssh host answered, each step on one card; list sees it as Friday's", { skip: NO_VMS }, async (t) => {
  const vms = vmBin(["limactl"]);
  t.after(vms.done);
  const s = fakeStore();
  const tool = machinesTool(base(s));
  const r = await tool.call("s1", "main", { action: "create_vm", name: "dev", cpus: 4, memory_gb: 8, disk_gb: 30 }, FULL);
  assert.ok(!r.isError, r.output);
  assert.match(r.output, /reached over SSH as lima-dev\. To link it to Friday, call manage_machines with action link and host lima-dev/);
  const start = vms.calls().find((c) => c.startsWith("limactl start"));
  assert.equal(start, "limactl start --name=dev --cpus=4 --memory=8 --disk=30 --tty=false template:default");
  const ids = new Set(s.cards.map((c) => c.id));
  assert.equal(ids.size, 1, "one card, updated");
  assert.ok(s.cards.length >= 4, "drawn again as each step changed");
  const end = s.last().card;
  assert.equal(end.title, "Linux VM dev");
  assert.deepEqual(end.events!.map((e) => [e.when, e.tone]), [["Done", "good"], ["Done", "good"], ["Done", "good"]]);
  assert.match(end.events!.at(-1)!.title, /dev is running/);
  assert.ok(s.cards.some((c) => c.card.events!.some((e) => e.when === "Now")), "a step was shown in progress");
  const listed = await tool.call("s1", "main", { action: "list" }, FULL);
  assert.match(listed.output, /- dev \(Lima\) · running · ssh lima-dev · 4 CPUs · 8 GB · made by Friday/);
  assert.match(listed.output, /VM tools here: Lima/);
  assert.match(listed.output, /Hosts in ~\/\.ssh\/config: build, lima-dev/);
  // The same name again: said, not made twice.
  assert.match((await tool.call("s1", "main", { action: "create_vm", name: "dev" }, FULL)).output, /already a Lima VM called dev/);
  // Removing one Friday made: done in Full; one it didn't (the person's own) still waits on their go-ahead.
  writeFileSync(path.join(vms.dir, "state", "limactl"), "dev\ntheirs\n");
  const theirs = await tool.call("s1", "main", { action: "remove_vm", name: "theirs" }, FULL);
  assert.ok(theirs.goAhead, theirs.output);
  assert.match(theirs.goAhead!.why, /Friday didn't make this VM/);
  const gone = await tool.call("s1", "main", { action: "remove_vm", name: "dev" }, FULL);
  assert.match(gone.output, /Deleted the Lima VM dev/);
  assert.ok(vms.calls().includes("limactl delete -f dev"));
});

test("OrbStack first when there's more than one; none at all says what to install", { skip: NO_VMS }, async (t) => {
  const both = vmBin(["limactl", "orb"]);
  try {
    assert.deepEqual(vmTools([]).map((x) => x.tool), ["orbstack", "lima"]);
    const s = fakeStore();
    const r = await machinesTool(base(s)).call("s1", "main", { action: "create_vm", name: "box" }, FULL);
    assert.match(r.output, /with OrbStack: running, reached over SSH as box@orb/);
    assert.match(r.output, /OrbStack's own CPU and memory settings/);
    assert.ok(both.calls().includes("orb create ubuntu box"));
  } finally {
    both.done();
  }
  const none = vmBin([]);
  t.after(none.done);
  const s = fakeStore();
  const r = await machinesTool(base(s)).call("s1", "main", { action: "create_vm", name: "box" }, FULL);
  assert.ok(r.isError);
  assert.match(r.output, /No VM tool is installed/);
  assert.equal(s.last().card.events!.at(-1)!.when, "Failed");
});

test("ssh_check: what's there and what's missing in plain words; a password is never typed", async () => {
  const good = sshCheckResult(0, "FRIDAY_OS Linux 6.8.0 aarch64\nFRIDAY_NODE v22.11.0\nFRIDAY_GIT 2.43.0\nFRIDAY_CURL /usr/bin/curl\n", "lima-dev");
  assert.ok(good.ok);
  assert.match(good.text, /lima-dev is reachable with your key: Linux 6\.8\.0 aarch64\. Node v22\.11\.0 · git 2\.43\.0\. Nothing missing/);
  const bare = sshCheckResult(0, "FRIDAY_OS Linux 6.8.0 x86_64\nFRIDAY_NODE \nFRIDAY_GIT \nFRIDAY_CURL /usr/bin/curl\n", "vm");
  assert.ok(bare.ok);
  assert.match(bare.text, /Missing: Node 22 \(it has none\): Friday fetches it there itself.*git, which installing Friday needs/);
  const pw = sshCheckResult(255, "arun@box: Permission denied (publickey,password).", "box");
  assert.ok(!pw.ok && pw.password);
  assert.match(pw.error, /asks for a password, and Friday never types one.*ssh-copy-id box/);
  const key = sshCheckResult(255, "arun@box: Permission denied (publickey).", "box");
  assert.ok(!key.ok && !key.password);
  assert.match(key.error, /didn't accept your key/);
  assert.match((sshCheckResult(255, "ssh: Could not resolve hostname nope: nodename nor servname provided", "nope") as { error: string }).error, /Couldn't find nope/);

  // Through the tool: the stand-in ssh is all it reaches.
  const seen: string[] = [];
  const ssh: SshScript = async (host, script) => (seen.push(`${host}:${script.includes("FRIDAY_OS") ? "check" : "other"}`), { code: 0, out: "FRIDAY_OS Darwin 24.1.0 arm64\nFRIDAY_NODE v20.1.0\nFRIDAY_GIT 2.39.5\nFRIDAY_CURL /usr/bin/curl\n" });
  const s = fakeStore("plan");
  const r = await machinesTool({ ...base(s), ssh }).call("s1", "main", { action: "ssh_check", host: "mini" }, { mine: false, mode: "plan" });
  assert.match(r.output, /mini is reachable with your key: Darwin 24\.1\.0 arm64.*Node 22 \(it has v20\.1\.0\)/);
  assert.deepEqual(seen, ["mini:check"]);
});

test("link through ComputerAdds: checked, installed, a service, linked, every step mirrored live on the same card as the VM", { skip: NO_VMS }, async (t) => {
  const vms = vmBin(["orb"]);
  t.after(vms.done);
  const linked: { id: string; label: string }[] = [];
  const ssh: SshScript = async (host, script) => {
    assert.ok(!host.startsWith("-"));
    if (script.includes("FRIDAY_OS")) return { code: 0, out: "FRIDAY_OS Linux 6.8.0 aarch64\nFRIDAY_NODE v22.11.0\nFRIDAY_GIT 2.43.0\nFRIDAY_CURL /usr/bin/curl\n" };
    if (script.startsWith("uname")) return { code: 0, out: "Linux aarch64\n" };
    if (script.includes("FRIDAY_STEP install")) return { code: 0, out: "FRIDAY_STEP install\nFRIDAY_INSTALLED\n" };
    // The service started there links back a moment later, as Friday on the VM would.
    setTimeout(() => linked.push({ id: "abcdef0123456789", label: "dev" }), 30);
    return { code: 0, out: "FRIDAY_STEP service\nFRIDAY_DONE systemd\n" };
  };
  const adds = new ComputerAdds({ code: async () => ({ link: "friday://computer?h=192.168.1.5&p=55214&c=ABCDEFGH" }), linked: () => linked, ssh, waitMs: 3000 });
  const s = fakeStore();
  const tool = machinesTool({ ...base(s), ssh, adds });
  const made = await tool.call("s1", "main", { action: "create_vm", name: "dev" }, FULL);
  assert.match(made.output, /dev@orb/);
  const r = await tool.call("s1", "main", { action: "link", host: "dev@orb" }, FULL);
  assert.ok(!r.isError, r.output);
  assert.match(r.output, /Linked dev@orb as dev \(a systemd service\)\. It is one of the person's computers now.*computer "dev"/);
  assert.equal(new Set(s.cards.map((c) => c.id)).size, 1, "the VM and its link: one card this turn");
  const end = s.last().card;
  assert.equal(end.title, "Linked dev@orb");
  assert.deepEqual(
    end.events!.map((e) => e.when),
    ["Done", "Done", "Done", "Done", "Done", "Done", "Done", "Done"],
    JSON.stringify(end.events),
  );
  assert.ok(end.events!.some((e) => /Linked as dev/.test(e.title)));
  assert.ok(s.cards.some((c) => c.card.events!.some((e) => e.when === "Now" && /Linking it to this computer/.test(e.title))), "the link step was seen in progress");

  // A new turn: a card of its own.
  s.newTurn();
  await tool.call("s1", "main", { action: "ssh_check", host: "dev@orb" }, FULL);
  assert.equal(new Set(s.cards.map((c) => c.id)).size, 2);
});

test("link to a host that wants a password stops at the check: nothing installed, said so", async () => {
  let jobs = 0;
  const ssh: SshScript = async () => ({ code: 255, out: "arun@box: Permission denied (publickey,password,keyboard-interactive)." });
  const adds = { add: () => (jobs++, { error: "should not be called" }), job: () => null };
  const s = fakeStore();
  const r = await machinesTool({ ...base(s), ssh, adds }).call("s1", "main", { action: "link", host: "arun@box" }, FULL);
  assert.ok(r.isError);
  assert.match(r.output, /asks for a password, and Friday never types one/);
  assert.equal(jobs, 0);
  assert.equal(s.last().card.events![0]!.when, "Failed");
});

/** A linked computer's terminal, as its runner answers: the line typed echoed, then what sh prints, with a colour or two. */
function fakeTerm(run: (command: string) => { out: string; code: number }): TermLinks & { opened: string[]; closed: number } {
  const pages = new Map<string, (m: unknown) => void>();
  const t = {
    opened: [] as string[],
    closed: 0,
    termOpen: (id: string, owner: string, send: (m: unknown) => void) => void (t.opened.push(id), pages.set(owner, send)),
    termClose: () => void t.closed++,
    termSend: (_id: string, owner: string, m: Record<string, unknown>) => {
      const send = pages.get(owner)!;
      if (m.op === "start") setTimeout(() => send({ kind: "term", op: "started", owner, req: m.req, result: { ok: true, shell: "/bin/zsh", cwd: "/home/arun" } }), 5);
      if (m.op === "write") {
        const data = String(m.data);
        const b64 = /printf %s (\S+) \| base64 -d/.exec(data)![1]!;
        const nonce = /BEGIN_([0-9a-f]+)/.exec(data)![1]!;
        const r = run(Buffer.from(b64, "base64").toString("utf8"));
        setTimeout(() => send({ kind: "term", op: "data", owner, id: m.id, data: `\x1b[32m%\x1b[0m ${data}\n` }), 5);
        setTimeout(() => send({ kind: "term", op: "data", owner, id: m.id, data: `__FRIDAY_BEGIN_${nonce}\r\n${r.out.replace(/\n/g, "\r\n")}\r\n__FRIDAY_END_${nonce} ${r.code}\r\n` }), 10);
      }
    },
  };
  return t;
}

test("run on a linked computer through its terminal link: the output and exit code, the owner only, offline and Windows said", async () => {
  const term = fakeTerm((cmd) => (cmd === "uname -a && nproc" ? { out: "Linux dev 6.8.0 aarch64 GNU/Linux\n4", code: 0 } : { out: "nope: not found", code: 127 }));
  const computers: MachineComputer[] = [
    { id: "abcdef0123456789", name: "dev", connected: true, platform: "linux" },
    { id: "1111111111111111", name: "old-mini", connected: false, platform: "darwin" },
    { id: "2222222222222222", name: "gamer", connected: true, platform: "win32" },
  ];
  const s = fakeStore();
  const tool = machinesTool({ ...base({ store: s.store, computers }), links: term });
  const r = await tool.call("s1", "main", { action: "run", computer: "dev", command: "uname -a && nproc" }, FULL);
  assert.ok(!r.isError, r.output);
  assert.equal(r.output, "Exit 0.\nLinux dev 6.8.0 aarch64 GNU/Linux\n4");
  assert.deepEqual(term.opened, ["abcdef0123456789"]);
  assert.equal(term.closed, 1, "its shell closed after");
  const bad = await tool.call("s1", "main", { action: "run", computer: "dev", command: "nope" }, FULL);
  assert.ok(bad.isError);
  for (const step of s.last().card.events!) assert.match(step.tag ?? "", /^\d+(?:\.\d+)? (ms|s)$/);
  assert.match(bad.output, /^Exit 127\.\nnope: not found/);
  assert.match((await tool.call("s1", "main", { action: "run", computer: "old-mini", command: "ls" }, FULL)).output, /old-mini isn't connected right now/);
  assert.match((await tool.call("s1", "main", { action: "run", computer: "gamer", command: "dir" }, FULL)).output, /Windows computer/);
  assert.match((await tool.call("s1", "main", { action: "run", computer: "nobody", command: "ls" }, FULL)).output, /No linked computer is called "nobody"\. There are: dev, old-mini, gamer/);
  assert.match((await tool.call("s1", "main", { action: "run", computer: "dev", command: "ls" }, { mine: false, mode: "full" })).output, /someone else's/);
  const card = s.last().card;
  assert.equal(card.title, "On dev");
});

test("the line typed there is sound sh: quotes, variables and several lines come through whole, the exit code with them", { skip: process.platform === "win32" && "the line is for a linked macOS or Linux computer's sh, and Windows has no /bin/sh to run it here" }, () => {
  const cmd = `X='it'"'"'s'; echo "$X"; printf 'a\\nb\\n'\nexit 3`;
  const line = runLine(cmd, "abc123");
  assert.ok(line.startsWith("exec /bin/sh -c '") && line.endsWith("'\r"));
  assert.ok(!line.includes("__FRIDAY_BEGIN_abc123"), "the echo of what was typed never holds a whole marker");
  const out = execFileSync("/bin/sh", ["-c", line.slice("exec ".length, -1)], { encoding: "utf8" });
  const got = runOutput(`$ ${line}\n${out}`, "abc123");
  assert.deepEqual(got, { code: 3, out: "it's\na\nb", ended: true });
});

test("unlink: a computer by name through Settings' own removal, or a host by its name", async () => {
  const gone: string[] = [];
  const computers: MachineComputer[] = [{ id: "abcdef0123456789", name: "dev", connected: true, platform: "linux" }];
  const removed: string[] = [];
  const hosts = { list: async () => [{ id: "aaaaaaaaaaaa", label: "Hetzner", ssh: "hetzner", port: 4401, addedAt: 0, url: "http://127.0.0.1:4401", link: "up" as const }], add: () => ({ error: "no" }), job: () => null, remove: async (id: string) => (removed.push(id), { ok: true as const, left: "Its sessions stay there." }) };
  const s = fakeStore();
  const tool = machinesTool({ ...base({ store: s.store, computers }), forget: async (id) => void gone.push(id), hosts });
  assert.match((await tool.call("s1", "main", { action: "unlink", computer: "dev" }, FULL)).output, /Unlinked dev/);
  assert.deepEqual(gone, ["abcdef0123456789"]);
  assert.match((await tool.call("s1", "main", { action: "unlink", host: "hetzner" }, FULL)).output, /Removed the host Hetzner\. Its sessions stay there\./);
  assert.deepEqual(removed, ["aaaaaaaaaaaa"]);
  assert.match((await tool.call("s1", "main", { action: "unlink", computer: "ghost" }, FULL)).output, /Nothing linked here is called "ghost"/);
});

test("offered to a lone coding session too, and the ⌘⇧Space box sends machine work to a coding tool", () => {
  assert.equal(MACHINES_TOOL.name, "manage_machines");
  assert.deepEqual(slimTools([{ name: "manage_machines" }, { name: "list_agents" }]).map((x) => x.name), ["manage_machines"]);
  for (const said of ["make a Linux VM and link it", "link my VM", "set up a VM", "link this computer to Friday", "make my box a headless Friday host", "ssh into the build server and check disk"]) assert.equal(helperFor(said, null), "code", said);
  assert.equal(helperFor("book a flight to Lima", null), "mate");
});
