import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { MeshResult } from "../agent-mesh.js";
import type { TimelineEvent, UiCard } from "../gen-ui-model.js";
import type { GoAhead } from "../guardrails.js";
import { objectShape, readJson, updateJson } from "../safe-file.js";
import { laneName } from "../session/core.js";
import { runOf } from "../session/projection.js";
import type { SessionStore } from "../session/store.js";
import type { EngineMode } from "../types.js";
import { joinSshResult, runSshScript, SSH_HOST, sshHostsFrom, type JoinJob, type SshScript } from "./add-computer.js";
import type { AddJob, HostView } from "./hosts.js";

/**
 * manage_machines: any coding session (Claude Code, Codex, a crew mate) sets up the person's machines by itself (Arun, 2026-12-15:
 * "making friday so dynamic and advanced that the coding sessions/coding tools can help configure and set up VMs, linking
 * machines, ssh etc"). Nothing new underneath: a local Linux VM through whichever VM tool is installed (OrbStack, Colima, Lima,
 * Multipass), linking a computer over SSH (add-computer.ts ComputerAdds), a headless Friday host (hosts.ts), and a command on a
 * linked computer through the terminal link it already holds (computers.ts, runner/terminals.ts there).
 *
 * The rules: a host is only what ssh takes as one (SSH_HOST, never an option); no private key is read or printed (a VM made by
 * Multipass is given the person's *public* key, the only one it could use); no password is ever typed (a host that wants one is
 * said so, and it stops). On Full access it all runs; in Ask (Manual) everything but list and ssh_check goes through the go-ahead
 * card (the runner asks, as for a Chrome click: MeshResult.goAhead); in Plan only those two. Each step is drawn on one card in the
 * chat that updates as it goes, one card a turn however many calls it takes.
 */

export type VmTool = "orbstack" | "colima" | "lima" | "multipass";
export const VM_TOOLS: readonly { tool: VmTool; bin: string; name: string }[] = [
  { tool: "orbstack", bin: "orb", name: "OrbStack" },
  { tool: "colima", bin: "colima", name: "Colima" },
  { tool: "lima", bin: "limactl", name: "Lima" },
  { tool: "multipass", bin: "multipass", name: "Multipass" },
];
const toolName = (t: VmTool) => VM_TOOLS.find((x) => x.tool === t)!.name;

export interface Vm {
  name: string;
  tool: VmTool;
  /** As its tool says it, lower-cased: running, stopped, starting… */
  state: string;
  /** What ssh (and link) takes to reach it; "" when it has no address yet. */
  ssh: string;
  cpus?: number;
  memoryGb?: number;
  diskGb?: number;
}

export type Exec = (bin: string, args: string[], ms: number) => Promise<{ code: number | null; out: string }>;

/** A VM tool's command, run as itself (no shell), its output kept to the last 20 KB. */
export const runExec: Exec = (bin, args, ms) =>
  new Promise((resolve) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    const take = (d: Buffer) => void (out = (out + d.toString("utf8")).slice(-20_000));
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    const timer = setTimeout(() => child.kill("SIGTERM"), ms);
    child.on("error", (e: Error) => (clearTimeout(timer), resolve({ code: null, out: `${out}\n${e.message}` })));
    child.on("close", (code: number | null) => (clearTimeout(timer), resolve({ code, out })));
  });

/** Where VM tools live besides the PATH: the desktop app's PATH is often only the system's. */
export const VM_DIRS = ["/opt/homebrew/bin", "/usr/local/bin", path.join(homedir(), ".orbstack", "bin"), "/snap/bin", "/usr/bin"];

/** The VM tools installed here, in the order they are preferred, each by its full path. */
export function vmTools(dirs: readonly string[] = VM_DIRS, env: NodeJS.ProcessEnv = process.env): { tool: VmTool; bin: string }[] {
  // FRIDAY_VM_DIRS: only there (a test's stand-ins, so a real VM tool on the machine is never reached).
  const only = env.FRIDAY_VM_DIRS;
  const where = only !== undefined ? only.split(path.delimiter).filter(Boolean) : [...(env.PATH ?? "").split(path.delimiter).filter(Boolean), ...dirs];
  const out: { tool: VmTool; bin: string }[] = [];
  for (const t of VM_TOOLS) {
    for (const d of where) {
      const f = path.join(d, process.platform === "win32" ? `${t.bin}.exe` : t.bin);
      try {
        if (statSync(f).isFile()) {
          out.push({ tool: t.tool, bin: f });
          break;
        }
      } catch {
        // Not there.
      }
    }
  }
  return out;
}

/** Which VM tool to install, in plain words, when none is. */
export function noVmTool(platform = process.platform): string {
  if (platform === "darwin") return "No VM tool is installed on this Mac. Install OrbStack (brew install orbstack) or Lima (brew install lima), then try again.";
  if (platform === "linux") return "No VM tool is installed here. Install Multipass (sudo snap install multipass) or Lima, then try again.";
  return "No VM tool is installed here. Local VMs need OrbStack, Colima or Lima on macOS, or Multipass or Lima on Linux.";
}

const gb = (bytes: unknown) => (typeof bytes === "number" && bytes > 0 ? Math.round(bytes / 2 ** 30) : undefined);
const lines = (out: string) => out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const jsonLines = (out: string): Record<string, unknown>[] =>
  lines(out).flatMap((l) => {
    try {
      const v = JSON.parse(l) as unknown;
      return Array.isArray(v) ? (v as Record<string, unknown>[]) : v && typeof v === "object" ? [v as Record<string, unknown>] : [];
    } catch {
      return [];
    }
  });

/** The ssh host a VM is reached by: OrbStack's and Lima's and Colima's own ssh configs name them (add-computer.ts vmSshConfigs). */
export function vmSsh(tool: VmTool, name: string, ip?: string): string {
  if (tool === "orbstack") return `${name}@orb`;
  if (tool === "colima") return name === "default" ? "colima" : `colima-${name}`;
  if (tool === "lima") return `lima-${name}`;
  return ip ? `ubuntu@${ip}` : "";
}

/** One tool's VMs, from its own list. */
export async function listVms(exec: Exec, t: { tool: VmTool; bin: string }): Promise<Vm[]> {
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  if (t.tool === "orbstack") {
    const r = await exec(t.bin, ["list", "-f", "json"], 20_000);
    const rows = jsonLines(r.out);
    if (r.code === 0 && rows.length) return rows.filter((m) => str(m.name)).map((m) => ({ name: str(m.name), tool: t.tool, state: str(m.state).toLowerCase() || "unknown", ssh: vmSsh(t.tool, str(m.name)) }));
    // An older OrbStack: its table, NAME STATE … on each line.
    const text = r.code === 0 ? r.out : (await exec(t.bin, ["list"], 20_000)).out;
    return lines(text)
      .filter((l) => !/^NAME\s/i.test(l) && !/^no machines/i.test(l))
      .map((l) => l.split(/\s+/))
      .filter(([n]) => !!n && /^[\w.-]+$/.test(n))
      .map(([n, s]) => ({ name: n!, tool: t.tool, state: (s ?? "unknown").toLowerCase(), ssh: vmSsh(t.tool, n!) }));
  }
  if (t.tool === "colima" || t.tool === "lima") {
    const r = await exec(t.bin, t.tool === "colima" ? ["list", "--json"] : ["list", "--json"], 20_000);
    return jsonLines(r.out)
      .filter((m) => str(m.name))
      .map((m) => ({ name: str(m.name), tool: t.tool, state: str(m.status).toLowerCase() || "unknown", ssh: vmSsh(t.tool, str(m.name)), ...(typeof m.cpus === "number" ? { cpus: m.cpus } : {}), ...(gb(m.memory) ? { memoryGb: gb(m.memory) } : {}), ...(gb(m.disk) ? { diskGb: gb(m.disk) } : {}) }));
  }
  const r = await exec(t.bin, ["list", "--format", "json"], 20_000);
  const all = jsonLines(r.out)[0]?.list;
  return (Array.isArray(all) ? (all as Record<string, unknown>[]) : [])
    .filter((m) => str(m.name))
    .map((m) => {
      const ip = Array.isArray(m.ipv4) ? str(m.ipv4[0]) : "";
      return { name: str(m.name), tool: t.tool, state: str(m.state).toLowerCase() || "unknown", ssh: vmSsh(t.tool, str(m.name), /^[\d.]+$/.test(ip) ? ip : undefined) };
    });
}

/** The person's public key, for a Multipass VM to let them in by: never a private one. */
export function publicKey(home = homedir()): string | null {
  for (const f of ["id_ed25519.pub", "id_ecdsa.pub", "id_rsa.pub"]) {
    const p = path.join(home, ".ssh", f);
    if (!existsSync(p)) continue;
    const k = readFileSync(p, "utf8").trim().split(/\r?\n/)[0] ?? "";
    if (/^(ssh-(ed25519|rsa)|ecdsa-sha2-[\w-]+) [A-Za-z0-9+/=]+( [^\n]*)?$/.test(k)) return k;
  }
  return null;
}

/** The last lines of a failed command, for the person. */
const why = (out: string) => lines(out).filter((l) => !/^(time=|level=)?\s*$/.test(l)).slice(-2).join(" ").slice(0, 300) || "it said nothing";

export interface VmSpec {
  name: string;
  cpus: number;
  memoryGb: number;
  diskGb: number;
}

/** A VM made and started with its tool: its ssh host, or why not. */
export async function createVm(exec: Exec, t: { tool: VmTool; bin: string }, s: VmSpec, home = homedir()): Promise<{ ok: true; note?: string } | { ok: false; error: string }> {
  const LONG = 15 * 60_000;
  if (t.tool === "orbstack") {
    const r = await exec(t.bin, ["create", "ubuntu", s.name], LONG);
    // OrbStack shares one CPU and memory setting across its machines: said, not set behind the person's back.
    return r.code === 0 ? { ok: true, note: "OrbStack machines share OrbStack's own CPU and memory settings (orb config), so those weren't set for this one." } : { ok: false, error: `OrbStack couldn't make it: ${why(r.out)}` };
  }
  if (t.tool === "colima") {
    const r = await exec(t.bin, ["start", s.name, "--cpu", String(s.cpus), "--memory", String(s.memoryGb), "--disk", String(s.diskGb)], LONG);
    return r.code === 0 ? { ok: true } : { ok: false, error: `Colima couldn't start it: ${why(r.out)}` };
  }
  if (t.tool === "lima") {
    // Lima 1.0 named its templates template:default; older ones template://default.
    const v = /(\d+)\.\d+/.exec((await exec(t.bin, ["--version"], 10_000)).out)?.[1];
    const template = Number(v) >= 1 ? "template:default" : "template://default";
    const r = await exec(t.bin, ["start", `--name=${s.name}`, `--cpus=${s.cpus}`, `--memory=${s.memoryGb}`, `--disk=${s.diskGb}`, "--tty=false", template], LONG);
    return r.code === 0 ? { ok: true } : { ok: false, error: `Lima couldn't start it: ${why(r.out)}` };
  }
  // Multipass: let in by the person's public key (cloud-init), else it can't be linked over SSH.
  const key = publicKey(home);
  let dir = "";
  const args = ["launch", "--name", s.name, "--cpus", String(s.cpus), "--memory", `${s.memoryGb}G`, "--disk", `${s.diskGb}G`];
  if (key) {
    dir = await mkdtemp(path.join(tmpdir(), "friday-vm-"));
    const file = path.join(dir, "cloud-init.yaml");
    await writeFile(file, `#cloud-config\nssh_authorized_keys:\n  - ${key}\n`, { mode: 0o600 });
    args.push("--cloud-init", file);
  }
  try {
    const r = await exec(t.bin, args, LONG);
    if (r.code !== 0) return { ok: false, error: `Multipass couldn't make it: ${why(r.out)}` };
    return { ok: true, ...(key ? {} : { note: "There's no public key in ~/.ssh, so it can't be reached over SSH yet: make one with ssh-keygen, then add it there (multipass transfer) to link it." }) };
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** A VM deleted with its tool, and its disk with it. */
export async function deleteVm(exec: Exec, t: { tool: VmTool; bin: string }, name: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const args = t.tool === "multipass" ? ["delete", "--purge", name] : ["delete", "-f", name];
  const r = await exec(t.bin, args, 5 * 60_000);
  return r.code === 0 ? { ok: true } : { ok: false, error: `${toolName(t.tool)} couldn't delete it: ${why(r.out)}` };
}

// ── ssh_check ──

/** What a host is asked over SSH: its system, Node, git, and whether Friday is there already. Read by sshCheckResult. */
export const SSH_CHECK = `printf 'FRIDAY_OS %s\\n' "$(uname -srm 2>/dev/null)"
LOGIN_PATH=$("\${SHELL:-/bin/sh}" -lc 'printf %s "$PATH"' 2>/dev/null || true)
[ -n "$LOGIN_PATH" ] && PATH="$LOGIN_PATH:$PATH"
NV=$(node -v 2>/dev/null || true)
[ -n "$NV" ] || for f in "$HOME"/.friday-node/node-v*/bin/node "$HOME"/.nvm/versions/node/*/bin/node; do [ -x "$f" ] && NV=$("$f" -v); done
printf 'FRIDAY_NODE %s\\n' "$NV"
printf 'FRIDAY_GIT %s\\n' "$(git --version 2>/dev/null | awk '{print $3}')"
printf 'FRIDAY_CURL %s\\n' "$(command -v curl || command -v wget || true)"
[ -e "$HOME/.friday-linked/node_modules/.bin/friday" ] && echo "FRIDAY_HAS linked"
[ -e "$HOME/.friday-host/node_modules/.bin/friday" ] && echo "FRIDAY_HAS host"
exit 0
`;

export type SshCheck = { ok: true; os: string; node: string; git: string; has: string[]; missing: string[]; text: string } | { ok: false; password?: true; error: string };

/** What ssh_check found, in plain words: what's there, and what's missing and what fills it. */
export function sshCheckResult(code: number | null, out: string, host: string): SshCheck {
  // Turned away with a password on offer: Friday's own ssh never types one (BatchMode), so the person puts their key there.
  if (/Permission denied \([^)]*\b(password|keyboard-interactive)\b/i.test(out) && code !== 0)
    return { ok: false, password: true, error: `${host} asks for a password, and Friday never types one. Put your key there once in a terminal (ssh-copy-id ${host} asks for the password itself), then try again.` };
  const os = /^FRIDAY_OS (.+)$/m.exec(out)?.[1]?.trim() ?? "";
  if (code !== 0 || !os) {
    if (/is not recognized as an internal or external command|^(MINGW|MSYS|CYGWIN|Windows)/im.test(out)) return { ok: false, error: `${host} is a Windows machine. Over SSH sets up macOS and Linux; on Windows, use the command from Settings › Your computers instead.` };
    const r = joinSshResult(code, out, host);
    return { ok: false, error: "error" in r ? r.error : `Couldn't check ${host}.` };
  }
  const node = /^FRIDAY_NODE (v[\d.]+)\s*$/m.exec(out)?.[1] ?? "";
  const git = /^FRIDAY_GIT ([\d.]+)\s*$/m.exec(out)?.[1] ?? "";
  const fetcher = /^FRIDAY_CURL \S+/m.test(out);
  const has = [...out.matchAll(/^FRIDAY_HAS (linked|host)$/gm)].map((m) => m[1]!);
  const major = Number(/^v(\d+)/.exec(node)?.[1] ?? 0);
  const missing: string[] = [];
  if (major < 22) missing.push(fetcher ? `Node 22 (${node ? `it has ${node}` : "it has none"}): Friday fetches it there itself when it links or hosts` : `Node 22 (${node ? `it has ${node}` : "it has none"}), and no curl or wget for Friday to fetch it with: install Node 22 there`);
  if (!git) missing.push("git, which installing Friday needs: install it there (sudo apt install git, or the Xcode tools on a Mac)");
  const text = [`${host} is reachable with your key: ${os}.`, `Node ${node || "none"} · git ${git || "none"}${has.length ? ` · Friday already there (${has.join(", ")})` : ""}.`, missing.length ? `Missing: ${missing.join("; ")}.` : "Nothing missing: it can be linked or made a host."].join(" ");
  return { ok: true, os, node, git, has, missing, text };
}

// ── run, on a linked computer ──

/** What `run` needs of the links (computers.ts LocalLinks): a terminal there, as the Terminal panel opens one. */
export interface TermLinks {
  termOpen(id: string, owner: string, send: (m: unknown) => void, gone?: (why: string) => void): void;
  termSend(id: string, owner: string, m: Record<string, unknown>): void;
  termClose(id: string, owner: string): void;
}

/** The most of a command's output an agent is handed: its end, where the answer usually is. */
export const RUN_CAP = 8_000;

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][\w]|\r/g;

/**
 * The line typed into a fresh shell there: sh (whatever the login shell is), the command handed over in base64 so no quote of it
 * can end the line, its output between two markers made of halves (the echo of what was typed never holds them whole).
 */
export function runLine(command: string, nonce: string): string {
  const b64 = Buffer.from(command, "utf8").toString("base64");
  const script = `printf "%s%s\\n" __FRIDAY_ BEGIN_${nonce}; ( eval "$(printf %s ${b64} | base64 -d 2>/dev/null || printf %s ${b64} | base64 -D)" ) </dev/null 2>&1; printf "%s%s %s\\n" __FRIDAY_ END_${nonce} "$?"`;
  return `exec /bin/sh -c '${script}'\r`;
}

/** What ran, read from what the terminal showed: between the markers, its exit code at the end. */
export function runOutput(raw: string, nonce: string): { code: number | null; out: string; ended: boolean } {
  const text = raw.replace(ANSI, "");
  const begin = text.indexOf(`__FRIDAY_BEGIN_${nonce}`);
  if (begin < 0) return { code: null, out: "", ended: false };
  const body = text.slice(text.indexOf("\n", begin) + 1);
  const end = new RegExp(`__FRIDAY_END_${nonce} (\\d+)`).exec(body);
  const out = (end ? body.slice(0, end.index) : body).replace(/\n$/, "");
  return { code: end ? Number(end[1]) : null, out: out.length > RUN_CAP ? `…${out.slice(-RUN_CAP)}` : out, ended: !!end };
}

/** A command run on linked computer `id` in a shell of its own there, waited for up to `ms`. */
export function termRun(links: TermLinks, id: string, command: string, ms: number): Promise<{ code: number | null; out: string; timedOut?: true; error?: string }> {
  const owner = `machines-${randomBytes(6).toString("hex")}`;
  const term = `machines-${randomBytes(4).toString("hex")}`;
  const req = randomBytes(4).toString("hex");
  const nonce = randomBytes(5).toString("hex");
  let raw = "";
  return new Promise((resolve) => {
    let over = false;
    const finish = (r: { code: number | null; out: string; timedOut?: true; error?: string }) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      links.termSend(id, owner, { op: "kill", id: term });
      links.termClose(id, owner);
      resolve(r);
    };
    const timer = setTimeout(() => {
      const got = runOutput(raw, nonce);
      finish({ code: null, out: got.out, timedOut: true });
    }, ms);
    links.termOpen(
      id,
      owner,
      (m) => {
        const msg = m as { op?: string; req?: string; id?: string; data?: string; code?: number; result?: { ok: boolean; error?: string } };
        if (msg.op === "started" && msg.req === req) {
          if (!msg.result?.ok) return finish({ code: null, out: "", error: msg.result?.error ?? "Its terminal didn't start." });
          links.termSend(id, owner, { op: "write", id: term, data: runLine(command, nonce) });
        } else if (msg.op === "data" && msg.id === term && typeof msg.data === "string") {
          raw = (raw + msg.data).slice(-400_000);
          const got = runOutput(raw, nonce);
          if (got.ended) finish({ code: got.code, out: got.out });
        } else if (msg.op === "exit" && msg.id === term) {
          const got = runOutput(raw, nonce);
          finish(got.ended ? { code: got.code, out: got.out } : { code: msg.code ?? null, out: got.out });
        }
      },
      (gone) => finish({ code: null, out: runOutput(raw, nonce).out, error: gone }),
    );
    links.termSend(id, owner, { op: "start", req, id: term, cols: 200, rows: 50 });
  });
}

// ── the tool's arguments ──

export const MACHINE_ACTIONS = ["list", "ssh_check", "create_vm", "link", "host", "run", "unlink", "remove_vm"] as const;
export type MachineAction = (typeof MACHINE_ACTIONS)[number];
/** Read-only: never asked, in any mode. */
export const FREE_ACTIONS: ReadonlySet<MachineAction> = new Set(["list", "ssh_check"]);
const VM_NAME = /^[a-z][a-z0-9-]{0,30}$/;

export interface MachineArgs {
  action: MachineAction;
  host?: string;
  name?: string;
  tool?: VmTool;
  cpus: number;
  memoryGb: number;
  diskGb: number;
  computer?: string;
  command?: string;
  label?: string;
  timeoutMs: number;
}

/** A host as given, checked: what ssh takes as one (a ~/.ssh/config name, a name, user@host), never an option. */
export function checkHost(v: unknown): { host: string } | { error: string } {
  const h = typeof v === "string" ? v.trim() : "";
  if (!h) return { error: "Give host: user@host, a host name, or a name from ~/.ssh/config." };
  if (h.startsWith("-")) return { error: "A host can't start with '-': that would be an ssh option, and Friday never passes those." };
  if (!SSH_HOST.test(h)) return { error: `"${h.slice(0, 80)}" isn't a host ssh takes: user@host, a host name, or a name from ~/.ssh/config (letters, digits, '.', '-', '_').` };
  return { host: h };
}

const int = (v: unknown, def: number, lo: number, hi: number, what: string): number | string => {
  if (v === undefined || v === null || v === "") return def;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || Math.round(n) !== n || n < lo || n > hi) return `${what} is a whole number from ${lo} to ${hi}.`;
  return n;
};

/** The call's arguments, checked: what to do, or why not. */
export function checkMachineArgs(args: Record<string, unknown>): MachineArgs | { error: string } {
  const action = MACHINE_ACTIONS.find((a) => a === args.action);
  if (!action) return { error: `action is one of ${MACHINE_ACTIONS.join(", ")}.` };
  const cpus = int(args.cpus, 2, 1, 16, "cpus");
  const memoryGb = int(args.memory_gb, 4, 1, 64, "memory_gb");
  const diskGb = int(args.disk_gb, 20, 10, 500, "disk_gb");
  const secs = int(args.timeout_seconds, 120, 1, 600, "timeout_seconds");
  for (const v of [cpus, memoryGb, diskGb, secs]) if (typeof v === "string") return { error: v };
  const out: MachineArgs = { action, cpus: cpus as number, memoryGb: memoryGb as number, diskGb: diskGb as number, timeoutMs: (secs as number) * 1000 };
  if (args.tool !== undefined && args.tool !== "") {
    const t = VM_TOOLS.find((x) => x.tool === args.tool || x.bin === args.tool || x.name.toLowerCase() === String(args.tool).toLowerCase());
    if (!t) return { error: `tool is one of ${VM_TOOLS.map((x) => x.tool).join(", ")}.` };
    out.tool = t.tool;
  }
  if (action === "ssh_check" || action === "link" || action === "host") {
    const h = checkHost(args.host);
    if ("error" in h) return h;
    out.host = h.host;
  }
  if (action === "create_vm" || action === "remove_vm") {
    const name = typeof args.name === "string" ? args.name.trim() : action === "create_vm" ? "friday-vm" : "";
    if (!VM_NAME.test(name)) return { error: "name is the VM's: lower-case letters, digits and '-', starting with a letter, up to 31." };
    out.name = name;
  }
  if (action === "run" || action === "unlink") {
    const c = typeof args.computer === "string" ? args.computer.trim().slice(0, 80) : "";
    if (!c && action === "run") return { error: "Give computer: a linked computer's name (list shows them)." };
    if (!c && !(typeof args.host === "string" && args.host.trim())) return { error: "Give computer (a linked computer's name) or host (a Friday host's name)." };
    if (c) out.computer = c;
    if (action === "unlink" && typeof args.host === "string" && args.host.trim()) out.host = args.host.trim().slice(0, 80);
  }
  if (action === "run") {
    const cmd = typeof args.command === "string" ? args.command.trim() : "";
    if (!cmd) return { error: "Give command: what to run there, as you'd type it in its shell." };
    if (cmd.length > 4000) return { error: "That command is too long: keep it under 4,000 characters, or put it in a script there first." };
    out.command = cmd;
  }
  if (typeof args.label === "string" && args.label.trim()) out.label = args.label.replace(/\s+/g, " ").trim().slice(0, 40);
  return out;
}

/** What a mode lets this call do: run it, ask the person first (the go-ahead card), or not at all. */
export function machineVerdict(mode: EngineMode, action: MachineAction): "run" | "ask" | "refuse" {
  if (FREE_ACTIONS.has(action)) return "run";
  if (mode === "plan") return "refuse";
  return mode === "full" ? "run" : "ask";
}

// ── the card ──

type StepState = "waiting" | "doing" | "done" | "failed" | "note";
interface Step {
  key: string;
  state: StepState;
  duration?: string;
  title: string;
  detail?: string;
}
const WHEN: Record<StepState, string> = { waiting: "Next", doing: "Now", done: "Done", failed: "Failed", note: "Note" };
const TONE: Record<StepState, TimelineEvent["tone"]> = { waiting: "neutral", doing: "neutral", done: "good", failed: "bad", note: "neutral" };

/** One card a turn, its steps kept here and the card drawn again as they change. */
class Card {
  steps: Step[] = [];
  title = "Machines";
  note = "";
  private chain: Promise<void> = Promise.resolve();
  constructor(
    readonly id: string,
    private readonly draw: (card: UiCard) => Promise<void>,
  ) {}

  set(key: string, state: StepState, title?: string, detail?: string, duration?: string): void {
    const s = this.steps.find((x) => x.key === key);
    if (s) {
      s.state = state;
      s.duration = duration;
      if (title) s.title = title;
      if (detail !== undefined) s.detail = detail || undefined;
    } else this.steps.push({ key, state, title: title ?? key, ...(detail ? { detail } : {}) });
    this.flush();
  }

  /** Steps of a job (ComputerAdds, Hosts), mirrored under a prefix of their own. */
  mirror(prefix: string, steps: { id: string; state: string; text: string }[]): void {
    let changed = false;
    for (const st of steps) {
      const key = `${prefix}:${st.id}`;
      const state = (["waiting", "doing", "done", "failed"].includes(st.state) ? st.state : "waiting") as StepState;
      const s = this.steps.find((x) => x.key === key);
      if (s && s.state === state && s.title === st.text) continue;
      changed = true;
      if (s) Object.assign(s, { state, title: st.text });
      else this.steps.push({ key, state, title: st.text });
    }
    if (changed) this.flush();
  }

  head(title: string, note = ""): void {
    this.title = title;
    this.note = note;
    this.flush();
  }

  card(): UiCard {
    // The card holds twenty: the oldest finished ones go first.
    let shown = this.steps;
    while (shown.length > 20) {
      const i = shown.findIndex((s) => s.state === "done" || s.state === "note");
      shown = shown.filter((_, k) => k !== (i < 0 ? 0 : i));
    }
    const events: TimelineEvent[] = shown.map((s) => ({ when: WHEN[s.state], title: s.title.slice(0, 120), ...(s.detail ? { detail: s.detail.slice(0, 240) } : {}), tone: TONE[s.state], ...(s.state === "doing" ? { tag: "live" } : s.duration ? { tag: s.duration } : {}) }));
    return { kind: "timeline", title: this.title.slice(0, 120), ...(this.note ? { note: this.note.slice(0, 300) } : {}), events: events.length ? events : [{ when: "Now", title: "Starting", tone: "neutral" }] };
  }

  flush(): void {
    const card = this.card();
    this.chain = this.chain.then(() => this.draw(card)).catch(() => {});
  }

  settled(): Promise<void> {
    return this.chain;
  }
}

// ── the tool ──

export interface MachineComputer {
  id: string;
  name: string;
  connected: boolean;
  platform?: string;
}

export interface MachinesDeps {
  store: Pick<SessionStore, "state" | "append">;
  /** Friday's own folder here: the VMs Friday made are kept in machines.json there. */
  home: string;
  exec?: Exec;
  /** Where VM tools are looked for besides the PATH (VM_DIRS). */
  dirs?: readonly string[];
  ssh?: SshScript;
  /** The person's other computers, linked now or paired and offline. */
  computers: () => Promise<MachineComputer[]>;
  /** The terminal link to a linked computer (computers.ts LocalLinks). */
  links: TermLinks | null;
  /** A computer unlinked: its pairing and its link (the same as Settings › Your computers › Remove). */
  forget: ((id: string) => Promise<void>) | null;
  adds: { add(host: string): JoinJob | { error: string }; job(id: string): JoinJob | null } | null;
  hosts: { list(): Promise<HostView[]>; add(ssh: string, label?: string): AddJob | { error: string }; job(id: string): AddJob | null; remove(id: string, o?: { forget?: boolean }): Promise<{ ok: true; left?: string } | { ok: false; error: string; unreachable?: boolean }> } | null;
  sshHosts?: () => Promise<string[]>;
  /** How long a call waits for a link or a host to finish before it answers (its card keeps going). */
  waitMs?: number;
  poll?: number;
  log?: (line: string) => void;
}

type Made = { made?: { tool: VmTool; name: string; at: number }[] };

export function machinesTool(d: MachinesDeps) {
  const exec = d.exec ?? runExec;
  const ssh = d.ssh ?? runSshScript;
  const waitMs = d.waitMs ?? (Number(process.env.FRIDAY_MACHINES_WAIT_MS) || 10 * 60_000);
  const poll = d.poll ?? 500;
  const madeFile = path.join(d.home, "machines.json");
  const log = d.log ?? ((l: string) => console.log(l));
  /** Passes for a go-ahead, given only to the runner that asks it (runner.ts goAheadTurn): one use, for that call, fifteen minutes. */
  const passes = new Map<string, { sid: string; lane: string; key: string; at: number }>();
  /** This turn's card on a lane, by its run's start. */
  const cards = new Map<string, { since: number; card: Card }>();

  const cardFor = async (sid: string, lane: string): Promise<Card> => {
    const state = await d.store.state(sid);
    const since = runOf(state, lane).sinceSeq;
    const k = `${sid}|${lane}`;
    const kept = cards.get(k);
    if (kept && kept.since === since) return kept.card;
    const name = laneName(state, lane);
    const card = new Card(`machines-${randomBytes(4).toString("hex")}`, async (c) => {
      await d.store.append(sid, { id: "agent", name, kind: "agent" }, { type: "ui.card", id: card.id, card: c }, { lane });
    });
    cards.set(k, { since, card });
    for (const [key, v] of cards) if (v.card !== card && cards.size > 50) cards.delete(key);
    return card;
  };

  const made = async (): Promise<Made["made"]> => (await readJson(madeFile, (v) => objectShape<Made>(v), () => ({}) as Made)).made ?? [];
  const keepMade = (tool: VmTool, name: string, on: boolean) =>
    updateJson(madeFile, { shape: (v) => objectShape<Made>(v), empty: () => ({}) as Made, mode: 0o600 }, (m) => {
      m.made = [...(m.made ?? []).filter((x) => !(x.tool === tool && x.name === name)), ...(on ? [{ tool, name, at: Date.now() }] : [])].slice(-50);
    });

  const allVms = async (): Promise<{ tools: { tool: VmTool; bin: string }[]; vms: Vm[] }> => {
    const tools = vmTools(d.dirs ?? VM_DIRS);
    const vms = (await Promise.all(tools.map((t) => listVms(exec, t).catch(() => [] as Vm[])))).flat();
    return { tools, vms };
  };

  const findComputer = async (want: string, connectedOnly: boolean): Promise<MachineComputer | { error: string }> => {
    const all = await d.computers();
    const low = want.toLowerCase();
    const pool = connectedOnly ? all.filter((c) => c.connected) : all;
    const c = pool.find((x) => x.id === want) ?? pool.find((x) => x.name.toLowerCase() === low) ?? (pool.filter((x) => x.name.toLowerCase().includes(low)).length === 1 ? pool.find((x) => x.name.toLowerCase().includes(low)) : undefined);
    if (c) return c;
    const off = connectedOnly ? all.find((x) => x.name.toLowerCase() === low || x.id === want) : undefined;
    if (off) return { error: `${off.name} isn't connected right now, so nothing can run there. It links again when Friday runs there.` };
    return { error: `No linked computer is called "${want}". ${all.length ? `There are: ${all.map((x) => x.name).join(", ")}.` : "None is linked yet: link one with action link."}` };
  };

  /** The words on the go-ahead card for a call, and the key a pass is for. */
  const askFor = (a: MachineArgs, toolLabel?: string): { item: string; why: string; key: string } => {
    const key = JSON.stringify([a.action, a.host ?? "", a.name ?? "", a.tool ?? "", a.cpus, a.memoryGb, a.diskGb, a.computer ?? "", a.command ?? "", a.label ?? ""]);
    switch (a.action) {
      case "create_vm":
        return { key, item: `Make a Linux VM "${a.name}"${toolLabel ? ` with ${toolLabel}` : ""}: ${a.cpus} CPUs, ${a.memoryGb} GB memory, ${a.diskGb} GB disk`, why: "It runs on this computer, using its memory and disk while it's on." };
      case "link":
        return { key, item: `Link ${a.host} to Friday over SSH`, why: `Friday installs itself on ${a.host} in ~/.friday-linked (no sudo) and runs it there as a service, so coding tools can work on it.` };
      case "host":
        return { key, item: `Make ${a.host} a Friday host`, why: `Friday installs itself on ${a.host} in ~/.friday-host and runs there on its own, opened here through an SSH tunnel.` };
      case "run":
        return { key, item: `Run on ${a.computer}: ${a.command!.slice(0, 200)}`, why: `A command in a shell on ${a.computer}, as you.` };
      case "unlink":
        return { key, item: `Unlink ${a.computer ?? a.host}`, why: "It stops being one of your computers here; whatever runs on it stops reaching Friday." };
      case "remove_vm":
        return { key, item: `Delete the VM "${a.name}" and everything on it`, why: "Its disk goes with it, and that can't be undone." };
      default:
        return { key, item: a.action, why: "" };
    }
  };

  const goAhead = (sid: string, lane: string, a: MachineArgs, toolLabel?: string, why?: string): MeshResult => {
    const ask = askFor(a, toolLabel);
    const pass = randomBytes(12).toString("hex");
    for (const [k, p] of passes) if (Date.now() - p.at > 15 * 60_000) passes.delete(k);
    passes.set(pass, { sid, lane, key: ask.key, at: Date.now() });
    const tag: GoAhead = "computer";
    return { output: `${ask.item}: that waits for the person's go-ahead, and Friday couldn't ask them from here, so it wasn't done. Tell them what you were about to do.`, isError: true, goAhead: { tag, item: ask.item, why: why ? `${ask.why} ${why}` : ask.why, pass } };
  };

  /** A job (ComputerAdds or Hosts) followed onto the card until it ends: waited for up to waitMs, then left to the card. */
  const follow = async <J extends { done: boolean; steps: { id: string; state: string; text: string }[] }>(card: Card, prefix: string, get: () => J | null, signal?: AbortSignal): Promise<J | null> => {
    const until = Date.now() + waitMs;
    let j = get();
    while (j && !j.done && Date.now() < until && !signal?.aborted) {
      card.mirror(prefix, j.steps);
      await new Promise((r) => setTimeout(r, poll));
      j = get();
    }
    if (j) card.mirror(prefix, j.steps);
    // Still going: the card goes on following it by itself.
    if (j && !j.done)
      void (async () => {
        let k = get();
        while (k && !k.done) {
          card.mirror(prefix, k.steps);
          await new Promise((r) => setTimeout(r, poll));
          k = get();
        }
        if (k) {
          card.mirror(prefix, k.steps);
          card.head(card.title, (k as { error?: string }).error ? `Stopped: ${(k as { error?: string }).error}` : "Done");
        }
      })();
    return j;
  };

  const check = async (card: Card, host: string): Promise<SshCheck> => {
    card.set(`check:${host}`, "doing", `Checking ${host} over SSH`);
    const got = await ssh(host, SSH_CHECK, 30_000);
    const r = sshCheckResult(got.code, got.out, host);
    if (r.ok) card.set(`check:${host}`, "done", `${host} answers: ${r.os}`, `Node ${r.node || "none"} · git ${r.git || "none"}${r.missing.length ? ` · missing ${r.missing.map((m) => m.split(" ")[0]).join(", ")}` : ""}`);
    else card.set(`check:${host}`, "failed", r.password ? `${host} wants a password` : `Couldn't use ${host}`, r.error);
    return r;
  };

  const list = async (): Promise<MeshResult> => {
    const [computers, hostList, sshHosts, { tools, vms }] = await Promise.all([
      d.computers().catch(() => [] as MachineComputer[]),
      d.hosts ? d.hosts.list().catch(() => [] as HostView[]) : Promise.resolve([] as HostView[]),
      (d.sshHosts ?? (() => sshHostsFrom()))().catch(() => [] as string[]),
      allVms(),
    ]);
    const ours = new Set(((await made().catch(() => [])) ?? []).map((m) => `${m.tool}|${m.name}`));
    const out = [
      `Linked computers: ${computers.length ? `\n${computers.map((c) => `- ${c.name}${c.platform ? ` (${({ darwin: "macOS", linux: "Linux", win32: "Windows" } as Record<string, string>)[c.platform] ?? c.platform})` : ""} · ${c.connected ? "connected" : "not connected"} [id ${c.id}]`).join("\n")}` : "none."}`,
      `Friday hosts: ${hostList.length ? `\n${hostList.map((h) => `- ${h.label} (ssh ${h.ssh}) · ${h.link}${h.error ? `: ${h.error}` : ""}`).join("\n")}` : "none."}`,
      `Local VMs: ${vms.length ? `\n${vms.map((v) => `- ${v.name} (${toolName(v.tool)}) · ${v.state}${v.ssh ? ` · ssh ${v.ssh}` : ""}${v.cpus ? ` · ${v.cpus} CPUs` : ""}${v.memoryGb ? ` · ${v.memoryGb} GB` : ""}${ours.has(`${v.tool}|${v.name}`) ? " · made by Friday" : ""}`).join("\n")}` : "none."}`,
      `VM tools here: ${tools.length ? tools.map((t) => toolName(t.tool)).join(", ") : `none. ${noVmTool()}`}`,
      `Hosts in ~/.ssh/config: ${sshHosts.length ? sshHosts.slice(0, 40).join(", ") : "none."}`,
    ];
    return { output: out.join("\n") };
  };

  async function act(sid: string, lane: string, a: MachineArgs, card: Card, signal?: AbortSignal): Promise<MeshResult> {
    switch (a.action) {
      case "ssh_check": {
        card.head(`Checking ${a.host}`);
        const r = await check(card, a.host!);
        card.head(`Checked ${a.host}`, r.ok ? (r.missing.length ? "Something is missing there" : "Ready to link or host") : r.error);
        return r.ok ? { output: r.text } : { output: r.error, isError: true };
      }
      case "create_vm": {
        card.head(`Linux VM ${a.name}`, "Working");
        card.set(`vm:${a.name}:tool`, "doing", "Finding a VM tool");
        const { tools, vms } = await allVms();
        const t = a.tool ? tools.find((x) => x.tool === a.tool) : tools[0];
        if (!t) {
          const error = a.tool ? `${toolName(a.tool)} isn't installed here.${tools.length ? ` ${tools.map((x) => toolName(x.tool)).join(", ")} is.` : ` ${noVmTool()}`}` : noVmTool();
          card.set(`vm:${a.name}:tool`, "failed", "No VM tool here", error);
          card.head(`Linux VM ${a.name}`, "Stopped");
          return { output: error, isError: true };
        }
        card.set(`vm:${a.name}:tool`, "done", `Using ${toolName(t.tool)}`);
        const there = vms.find((v) => v.name === a.name && v.tool === t.tool);
        if (there) {
          const error = `There's already a ${toolName(t.tool)} VM called ${a.name} (${there.state}). Pick another name${there.ssh ? `, or link that one: host ${there.ssh}` : ""}.`;
          card.set(`vm:${a.name}:make`, "failed", `${a.name} is taken`, error);
          card.head(`Linux VM ${a.name}`, "Stopped");
          return { output: error, isError: true };
        }
        card.set(`vm:${a.name}:make`, "doing", `Making ${a.name}: Ubuntu, ${a.cpus} CPUs, ${a.memoryGb} GB memory, ${a.diskGb} GB disk`, "This takes a few minutes the first time: the image is downloaded.");
        const r = await createVm(exec, t, { name: a.name!, cpus: a.cpus, memoryGb: a.memoryGb, diskGb: a.diskGb });
        if (!r.ok) {
          card.set(`vm:${a.name}:make`, "failed", `${a.name} wasn't made`, r.error);
          card.head(`Linux VM ${a.name}`, "Stopped");
          return { output: r.error, isError: true };
        }
        await keepMade(t.tool, a.name!, true).catch(() => {});
        card.set(`vm:${a.name}:make`, "done", `Made ${a.name} with ${toolName(t.tool)}`, r.note ?? "");
        card.set(`vm:${a.name}:up`, "doing", "Waiting for it to run");
        let vm: Vm | undefined;
        for (let i = 0; i < 60 && !signal?.aborted; i++) {
          vm = (await listVms(exec, t).catch(() => [] as Vm[])).find((v) => v.name === a.name);
          if (vm?.state === "running" && vm.ssh) break;
          await new Promise((res) => setTimeout(res, poll));
        }
        if (!vm || vm.state !== "running") {
          const error = `${a.name} was made, but ${toolName(t.tool)} says it is ${vm?.state ?? "missing"}. Start it with ${t.tool === "lima" ? "limactl start" : t.tool === "multipass" ? "multipass start" : t.tool === "colima" ? "colima start" : "orb start"} ${a.name}.`;
          card.set(`vm:${a.name}:up`, "failed", `${a.name} isn't running`, error);
          card.head(`Linux VM ${a.name}`, "Stopped");
          return { output: error, isError: true };
        }
        card.set(`vm:${a.name}:up`, "done", `${a.name} is running`, vm.ssh ? `Reached over SSH as ${vm.ssh}` : r.note ?? "");
        card.head(`Linux VM ${a.name}`, "Made and running");
        log(`[machines] made the VM ${a.name} with ${toolName(t.tool)}`);
        return { output: `Made the Linux VM ${a.name} with ${toolName(t.tool)}: running${vm.ssh ? `, reached over SSH as ${vm.ssh}` : ""}.${r.note ? ` ${r.note}` : ""}${vm.ssh ? ` To link it to Friday, call manage_machines with action link and host ${vm.ssh}.` : ""}` };
      }
      case "remove_vm": {
        card.head(`Removing ${a.name}`);
        const { tools, vms } = await allVms();
        const hits = vms.filter((v) => v.name === a.name && (!a.tool || v.tool === a.tool));
        if (!hits.length) return { output: `There's no local VM called ${a.name}.${vms.length ? ` There are: ${vms.map((v) => `${v.name} (${toolName(v.tool)})`).join(", ")}.` : ""}`, isError: true };
        if (hits.length > 1) return { output: `More than one VM is called ${a.name} (${hits.map((v) => toolName(v.tool)).join(", ")}): say which with tool.`, isError: true };
        const vm = hits[0]!;
        const t = tools.find((x) => x.tool === vm.tool)!;
        card.set(`rm:${a.name}`, "doing", `Deleting ${a.name} (${toolName(vm.tool)})`);
        const r = await deleteVm(exec, t, vm.name);
        if (!r.ok) {
          card.set(`rm:${a.name}`, "failed", `${a.name} wasn't deleted`, r.error);
          card.head(`Removing ${a.name}`, "Stopped");
          return { output: r.error, isError: true };
        }
        await keepMade(vm.tool, vm.name, false).catch(() => {});
        card.set(`rm:${a.name}`, "done", `Deleted ${a.name}`);
        card.head(`Removed ${a.name}`, "Done");
        log(`[machines] deleted the VM ${a.name} (${toolName(vm.tool)})`);
        return { output: `Deleted the ${toolName(vm.tool)} VM ${a.name} and its disk.` };
      }
      case "link": {
        if (!d.adds) return { output: "This Friday can't link other computers (it is itself linked to another, or a host).", isError: true };
        card.head(`Linking ${a.host}`, "Working");
        const pre = await check(card, a.host!);
        if (!pre.ok) {
          card.head(`Linking ${a.host}`, "Stopped");
          return { output: pre.error, isError: true };
        }
        const job = d.adds.add(a.host!);
        if (!("id" in job)) {
          card.set(`link:${a.host}`, "failed", `Couldn't link ${a.host}`, job.error);
          return { output: job.error, isError: true };
        }
        const end = await follow(card, `link:${a.host}`, () => d.adds!.job(job.id), signal);
        if (!end) return { output: "The link job went missing.", isError: true };
        if (!end.done) {
          card.head(`Linking ${a.host}`, "Still going");
          const now = end.steps.find((s) => s.state === "doing")?.text ?? "working";
          return { output: `Still linking ${a.host}: ${now}. The card in the chat keeps updating; call manage_machines list later to see it linked.` };
        }
        if (!end.ok) {
          card.head(`Linking ${a.host}`, "Stopped");
          return { output: end.error ?? `${a.host} wasn't linked.`, isError: true };
        }
        card.head(`Linked ${a.host}`, end.warn ? end.warn : `Linked as ${end.linked}`);
        log(`[machines] linked ${a.host} as ${end.linked}`);
        return { output: `Linked ${a.host} as ${end.linked} (${end.how === "systemd" ? "a systemd service" : end.how === "launchd" ? "a launchd service" : "in the background"}). It is one of the person's computers now: coding sessions and teammates can run there, and manage_machines run with computer "${end.linked}" runs commands on it.${end.warn ? ` ${end.warn}` : ""}` };
      }
      case "host": {
        if (!d.hosts) return { output: "This Friday can't keep hosts (it is itself a host, or linked to another Friday).", isError: true };
        card.head(`${a.host} as a Friday host`, "Working");
        const pre = await check(card, a.host!);
        if (!pre.ok) {
          card.head(`${a.host} as a Friday host`, "Stopped");
          return { output: pre.error, isError: true };
        }
        const job = d.hosts.add(a.host!, a.label);
        if (!("id" in job)) {
          card.set(`host:${a.host}`, "failed", `Couldn't make ${a.host} a host`, job.error);
          return { output: job.error, isError: true };
        }
        const end = await follow(card, `host:${a.host}`, () => d.hosts!.job(job.id), signal);
        if (!end) return { output: "The host job went missing.", isError: true };
        if (!end.done) {
          card.head(`${a.host} as a Friday host`, "Still going");
          return { output: `Still setting up ${a.host} as a host: ${end.steps.find((s) => s.state === "doing")?.text ?? "working"}. The card keeps updating; call manage_machines list later.` };
        }
        if (end.error || !end.host) {
          card.head(`${a.host} as a Friday host`, "Stopped");
          return { output: end.error ?? `${a.host} wasn't made a host.`, isError: true };
        }
        card.head(`${end.host.label} is a Friday host`, end.warn ?? "Open it from the host switcher");
        log(`[machines] made ${a.host} a host`);
        return { output: `${a.host} is a Friday host now, "${end.host.label}": its own Friday runs there as a service and opens here through an SSH tunnel at ${end.host.url}. The person opens it from the host switcher.${end.warn ? ` ${end.warn}` : ""}` };
      }
      case "run": {
        if (!d.links) return { output: "There are no linked computers here to run on.", isError: true };
        const c = await findComputer(a.computer!, true);
        if ("error" in c) return { output: c.error, isError: true };
        if (c.platform === "win32") return { output: `${c.name} is a Windows computer; run works on macOS and Linux ones.`, isError: true };
        card.head(`On ${c.name}`, "Working");
        const key = `run:${randomBytes(3).toString("hex")}`;
        card.set(key, "doing", `Running on ${c.name}`, a.command!.slice(0, 200));
        const start = performance.now();
        const r = await termRun(d.links, c.id, a.command!, a.timeoutMs);
        const elapsed = Math.round(performance.now() - start);
        const duration = elapsed < 1000 ? `${elapsed} ms` : `${(elapsed / 1000).toFixed(1)} s`;
        const tail = r.out.split("\n").filter((l) => l.trim()).slice(-2).join(" · ").slice(0, 200);
        if (r.error) {
          card.set(key, "failed", `Couldn't run on ${c.name}`, r.error, duration);
          card.head(`On ${c.name}`, "It failed");
          return { output: `Couldn't run it on ${c.name}: ${r.error}`, isError: true };
        }
        card.set(key, r.code === 0 ? "done" : "failed", r.timedOut ? `Stopped after ${Math.round(a.timeoutMs / 1000)} s on ${c.name}` : `Ran on ${c.name}${r.code ? `: exit ${r.code}` : ""}`, tail || a.command!.slice(0, 200), duration);
        card.head(`On ${c.name}`, r.code === 0 ? "Done" : "It failed");
        return { output: `${r.timedOut ? `Still running after ${Math.round(a.timeoutMs / 1000)} seconds, so it was stopped.` : `Exit ${r.code ?? "unknown"}.`}\n${r.out || "(no output)"}`, ...(r.code === 0 ? {} : { isError: true }) };
      }
      case "unlink": {
        if (a.computer) {
          const c = await findComputer(a.computer, false);
          if (!("error" in c)) {
            if (!d.forget) return { output: "Computers can't be unlinked from here.", isError: true };
            card.head(`Unlinking ${c.name}`);
            card.set(`unlink:${c.id}`, "doing", `Unlinking ${c.name}`);
            await d.forget(c.id);
            card.set(`unlink:${c.id}`, "done", `Unlinked ${c.name}`, "Friday there stops for good; its folder stays.");
            card.head(`Unlinked ${c.name}`, "Done");
            return { output: `Unlinked ${c.name}. Friday's service there stops; ~/.friday-linked stays on it until removed by hand.` };
          }
          if (!a.host && !d.hosts) return { output: c.error, isError: true };
        }
        const want = (a.host ?? a.computer ?? "").toLowerCase();
        const h = d.hosts ? (await d.hosts.list()).find((x) => x.id === want || x.label.toLowerCase() === want || x.ssh.toLowerCase() === want) : undefined;
        if (!h) return { output: `Nothing linked here is called "${a.host ?? a.computer}". list shows the linked computers and hosts.`, isError: true };
        card.head(`Removing the host ${h.label}`);
        card.set(`unhost:${h.id}`, "doing", `Removing the host ${h.label}`);
        const r = await d.hosts!.remove(h.id);
        if (!r.ok) {
          card.set(`unhost:${h.id}`, "failed", `${h.label} wasn't removed`, r.error);
          return { output: r.error, isError: true };
        }
        card.set(`unhost:${h.id}`, "done", `Removed the host ${h.label}`, r.left ?? "");
        card.head(`Removed ${h.label}`, "Done");
        return { output: `Removed the host ${h.label}. ${r.left ?? ""}`.trim() };
      }
      default:
        return list();
    }
  }

  return {
    /**
     * A manage_machines call by the agent on `lane`. `mine`: the run is its computer's owner's own (agent-mesh ownersRun): only theirs
     * changes their machines. `mode`: the lane's (Full runs, Ask asks first, Plan only looks).
     */
    async call(sid: string, lane: string, args: Record<string, unknown>, ctx: { mine: boolean; mode: EngineMode }, signal?: AbortSignal): Promise<MeshResult> {
      const a = checkMachineArgs(args);
      if ("error" in a) return { output: a.error, isError: true };
      if (a.action === "list") return list();
      if (!FREE_ACTIONS.has(a.action) && !ctx.mine) return { output: "Only the person whose computer this is can have an agent set up or change their machines, and this run is someone else's. Ask them, or leave it to them.", isError: true };
      // A yes from the person (the pass only the runner was given), for exactly this call.
      let approved = false;
      if (typeof args.__pass === "string") {
        const p = passes.get(args.__pass);
        passes.delete(args.__pass);
        if (!p || p.sid !== sid || p.lane !== lane || p.key !== askFor(a).key || Date.now() - p.at > 15 * 60_000) return { output: "That go-ahead was used already, is too old, or was for something else. Call it again to be asked again.", isError: true };
        approved = true;
      }
      const verdict = machineVerdict(ctx.mode, a.action);
      if (verdict === "refuse") return { output: `You're in Plan mode: manage_machines can list and ssh_check, not ${a.action.replace("_", " ")}. Say what you'd set up, and let the person switch mode or do it.`, isError: true };
      // A VM Friday didn't make is the person's own (Colima's default holds their Docker): deleting it is put to them, in any mode.
      let theirs = "";
      if (a.action === "remove_vm" && !approved) {
        const ours = ((await made().catch(() => [])) ?? []).some((m) => m.name === a.name && (!a.tool || m.tool === a.tool));
        if (!ours) theirs = "Friday didn't make this VM, so it asks before deleting it.";
      }
      if (!approved && (verdict === "ask" || theirs)) return goAhead(sid, lane, a, a.action === "create_vm" ? (a.tool ? toolName(a.tool) : vmTools(d.dirs ?? VM_DIRS)[0] ? toolName(vmTools(d.dirs ?? VM_DIRS)[0]!.tool) : undefined) : undefined, theirs || undefined);
      const card = await cardFor(sid, lane);
      try {
        const r = await act(sid, lane, a, card, signal);
        await card.settled();
        return r;
      } catch (e) {
        card.head(card.title, `Stopped: ${(e as Error).message}`);
        await card.settled();
        return { output: `manage_machines ${a.action} stopped: ${(e as Error).message}`, isError: true };
      }
    },
  };
}
