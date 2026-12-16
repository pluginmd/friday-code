import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

/**
 * An extra machine, easily (Arun, 2026-11-03: "also look into easy extra machine running too"; docs/plans/dev-essentials.md §4).
 *
 * A computer joined this Friday only by installing the Friday app there and pasting a link. A spare Mac mini, a Linux box or a
 * cloud VM shouldn't need the app, a screen, or a trip to it, so it can now be added two more ways from Settings › Your computers:
 *
 * - over SSH, with this computer's own ssh (its ~/.ssh/config, keys and agent): Friday installs the open-source Friday there in a
 *   folder of its own, pairs it with this one, and leaves it running as a service (systemd, launchd) that comes back after a
 *   restart, and stops for good when it is removed here;
 * - with one command to paste in a terminal there, any system with Node.js 22: `npx -y github:splashxmoon/friday-code --join '…'`.
 *
 * Either way the machine runs headless and holds a link here, pinned to this computer's certificate, over Wi-Fi or Tailscale, as
 * a computer paired by the app does: its coding tools show up in "runs on" for Code sessions and teammates. One that can reach
 * neither (a cloud VM, another network) links through Friday's relay, which carries only the TLS inside (reach.ts relayRoute).
 * The link's code works once, for ten minutes.
 */

/** A pairing link as Settings › Your computers makes it: checked before it goes into a command or a script, so it can't end a quote. */
export const JOIN_LINK = /^friday:\/\/computer\?[\w=&%.:,~+-]{10,1500}$/;

/** The package the extra machine runs: the open-source Friday, from its repository. */
export const PACKAGE = "github:splashxmoon/friday-code";

/**
 * The one command to paste on the other machine, for its shell. On Windows npx.cmd, not npx: PowerShell runs `npx` as npx.ps1,
 * which a new Windows refuses ("running scripts is disabled on this system"); the .cmd runs in PowerShell and cmd alike.
 */
export function joinCommand(link: string): { unix: string; windows: string } {
  if (!JOIN_LINK.test(link)) throw new Error("That isn't a link from Your computers.");
  return { unix: `npx -y ${PACKAGE} --join '${link}'`, windows: `npx.cmd -y ${PACKAGE} --join "${link}"` };
}

/**
 * On Linux, before asking for systemd's user manager: where it lives (a plain `ssh host sh -s` can arrive without
 * XDG_RUNTIME_DIR), and linger turned on first, which starts that manager for a user who has no login session holding it (a
 * fresh cloud VM): asked the other way round, such a VM fell back to running in the background and was gone after a restart.
 * LINGER is set when it took; the service part warns only when it didn't.
 */
export const LINUX_USER_SYSTEMD = `if [ "$(uname -s)" = "Linux" ]; then
  [ -n "\${XDG_RUNTIME_DIR:-}" ] || { XDG_RUNTIME_DIR="/run/user/$(id -u)"; export XDG_RUNTIME_DIR; }
  LINGER=""
  command -v loginctl >/dev/null 2>&1 && loginctl enable-linger "$(id -un)" >/dev/null 2>&1 && LINGER=1
  [ -n "$LINGER" ] && [ ! -S "$XDG_RUNTIME_DIR/systemd/private" ] && sleep 2
fi
`;

/**
 * Node.js 22 fetched into ~/.friday-node, for a machine without it (a fresh cloud VM or local Linux VM, where "Install Node 22
 * there, then try again" was the first thing everyone met): the official build for its system from nodejs.org, checked against
 * nodejs.org's own SHA-256 list before it's unpacked. No sudo, nothing outside that folder. Needs curl or wget; without either,
 * or offline, the old "no Node" answer stands.
 */
export const INSTALL_NODE = `if [ -z "$MAJOR" ] || [ "$MAJOR" -lt 22 ] 2>/dev/null; then
  case "$(uname -s)" in Linux) OS=linux ;; Darwin) OS=darwin ;; *) OS="" ;; esac
  case "$(uname -m)" in x86_64|amd64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; *) ARCH="" ;; esac
  GET=""
  if command -v curl >/dev/null 2>&1; then GET="curl -fsSL"; elif command -v wget >/dev/null 2>&1; then GET="wget -qO-"; fi
  SUM=""
  if command -v sha256sum >/dev/null 2>&1; then SUM="sha256sum"; elif command -v shasum >/dev/null 2>&1; then SUM="shasum -a 256"; fi
  if [ -n "$OS" ] && [ -n "$ARCH" ] && [ -n "$GET" ] && [ -n "$SUM" ]; then
    say "FRIDAY_STEP node"
    BASE="\${FRIDAY_NODE_DIST:-https://nodejs.org/dist/latest-v22.x}"
    LINE=$($GET "$BASE/SHASUMS256.txt" 2>/dev/null | grep " node-v22[.0-9]*-$OS-$ARCH.tar.gz$" | head -n 1 || true)
    FILE=$(printf '%s' "$LINE" | awk '{print $2}')
    WANT=$(printf '%s' "$LINE" | awk '{print $1}')
    if [ -n "$FILE" ] && [ -n "$WANT" ]; then
      ND="$HOME/.friday-node"
      mkdir -p "$ND"
      $GET "$BASE/$FILE" > "$ND/$FILE" 2>/dev/null || true
      GOT=$($SUM "$ND/$FILE" 2>/dev/null | awk '{print $1}')
      if [ "$GOT" = "$WANT" ] && tar -xzf "$ND/$FILE" -C "$ND" 2>/dev/null && [ -x "$ND/\${FILE%.tar.gz}/bin/node" ]; then
        NODE="$ND/\${FILE%.tar.gz}/bin/node"
        MAJOR=22
        say "FRIDAY_NODE \${FILE%.tar.gz}"
      fi
      rm -f "$ND/$FILE"
    fi
  fi
fi
`;

/**
 * The lines of a script run over SSH that find Node.js 22 there (the login shell's PATH, nvm, fnm, volta, mise, Homebrew) and npm
 * beside it, as $NODE and $NPM; a missing or old one ends the script with FRIDAY_ERROR (joinSshResult). A `say` function first.
 * Shared by an extra machine's setup (joinScript) and a host's (hosts.ts).
 */
export const FIND_NODE = `LOGIN_PATH=$("\${SHELL:-/bin/sh}" -lc 'printf %s "$PATH"' 2>/dev/null || true)
[ -n "$LOGIN_PATH" ] && PATH="$LOGIN_PATH:$PATH"
export PATH
NODE=$(command -v node || true)
if [ -z "$NODE" ]; then
  for f in "$HOME"/.nvm/versions/node/*/bin/node "$HOME"/.local/share/fnm/node-versions/*/installation/bin/node "$HOME"/Library/Application\\ Support/fnm/node-versions/*/installation/bin/node "$HOME"/.fnm/node-versions/*/installation/bin/node "$HOME"/.volta/bin/node "$HOME"/.local/share/mise/installs/node/*/bin/node "$HOME"/.local/share/mise/shims/node /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node; do [ -x "$f" ] && NODE="$f"; done
fi
MAJOR=""
[ -n "$NODE" ] && MAJOR=$("$NODE" -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)
if [ -z "$MAJOR" ] || [ "$MAJOR" -lt 22 ] 2>/dev/null; then
  for f in "$HOME"/.friday-node/node-v*/bin/node; do [ -x "$f" ] && NODE="$f" && MAJOR=22; done
fi
${INSTALL_NODE}[ -n "$NODE" ] || { say "FRIDAY_ERROR no-node"; exit 20; }
[ "$MAJOR" -ge 22 ] 2>/dev/null || { say "FRIDAY_ERROR old-node \${MAJOR:-0}"; exit 21; }
NPM="$(dirname "$NODE")/npm"
[ -x "$NPM" ] || NPM=$(command -v npm || true)
[ -n "$NPM" ] || { say "FRIDAY_ERROR no-npm"; exit 23; }
`;

/**
 * The script `ssh <host> sh -s` runs to make the machine an extra one: Node.js 22 found (the login shell's PATH, nvm, fnm, volta,
 * mise, Homebrew), the open-source Friday installed into ~/.friday-linked (no sudo), then a service started with the link, its
 * data kept apart from any Friday already there (FRIDAY_HOME), and FRIDAY_SERVICE set so a removal ends it with 0, which neither
 * systemd (Restart=on-failure) nor launchd (KeepAlive SuccessfulExit false) starts again. Lines starting FRIDAY_ are read by
 * joinSshResult; the rest is shown if something goes wrong.
 *
 * In two parts, run one after the other (app.ts): "install", then "service" with a code made only once the install is done, so
 * a slow install can't outlive the code's ten minutes (2026-11-04 linking research). "all" is both at once.
 */
export function joinScript(link: string, name: string, part: "all" | "install" | "service" = "all"): string {
  if (part !== "install" && !JOIN_LINK.test(link)) throw new Error("That isn't a link from Your computers.");
  const label = name.replace(/[^\w.-]/g, "").slice(0, 40) || "this";
  const head = `set -e
${part === "install" ? "" : `LINK='${link}'\n`}say() { printf '%s\\n' "$*"; }
${FIND_NODE}DIR="$HOME/.friday-linked"
`;
  // git itself, not only a git on the PATH: macOS's /usr/bin/git is a placeholder that asks for the developer tools.
  const install = `git --version >/dev/null 2>&1 || { say "FRIDAY_ERROR no-git"; exit 24; }
mkdir -p "$DIR"
chmod 700 "$DIR"
say "FRIDAY_STEP install"
PATH="$(dirname "$NODE"):$PATH" "$NPM" install --prefix "$DIR" --no-audit --no-fund --loglevel=error ${PACKAGE} >"$DIR/install.log" 2>&1 || { tail -n 20 "$DIR/install.log"; say "FRIDAY_ERROR install"; exit 25; }
[ -e "$DIR/node_modules/.bin/friday" ] || { say "FRIDAY_ERROR install"; exit 25; }
say "FRIDAY_INSTALLED"
`;
  const service = `BIN="$DIR/node_modules/.bin/friday"
[ -e "$BIN" ] || { say "FRIDAY_ERROR install"; exit 25; }
LOG="$DIR/friday.log"
ENVS="FRIDAY_HOME=$DIR/data FRIDAY_SERVICE=1 FRIDAY_NO_OPEN=1"
say "FRIDAY_STEP service"
${LINUX_USER_SYSTEMD}if [ "$(uname -s)" = "Linux" ] && command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  UNIT="$HOME/.config/systemd/user/friday-linked.service"
  mkdir -p "$(dirname "$UNIT")"
  {
    printf '[Unit]\\nDescription=Friday, an extra machine for %s\\nAfter=network-online.target\\n\\n' '${label}'
    printf '[Service]\\nEnvironment="PATH=%s" "FRIDAY_HOME=%s/data" "FRIDAY_SERVICE=1" "FRIDAY_NO_OPEN=1"\\nWorkingDirectory=%s\\n' "$(dirname "$NODE"):$PATH" "$DIR" "$HOME"
    # systemd reads % as the start of a specifier: the link's own (%2C) are doubled.
    printf 'ExecStart="%s" "%s" --join "%s"\\n' "$NODE" "$BIN" "$(printf %s "$LINK" | sed 's/%/%%/g')"
    printf 'Restart=on-failure\\nRestartSec=5\\n\\n[Install]\\nWantedBy=default.target\\n'
  } > "$UNIT"
  chmod 600 "$UNIT"
  systemctl --user daemon-reload
  systemctl --user enable --now friday-linked.service >/dev/null 2>&1
  systemctl --user restart friday-linked.service
  [ -n "$LINGER" ] || say "FRIDAY_WARN linger"
  say "FRIDAY_DONE systemd"
elif [ "$(uname -s)" = "Darwin" ]; then
  PLIST="$HOME/Library/LaunchAgents/com.tryfriday.linked.plist"
  mkdir -p "$(dirname "$PLIST")"
  {
    printf '<?xml version="1.0" encoding="UTF-8"?>\\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\\n'
    printf '<plist version="1.0"><dict>\\n<key>Label</key><string>com.tryfriday.linked</string>\\n'
    printf '<key>ProgramArguments</key><array><string>%s</string><string>%s</string><string>--join</string><string>%s</string></array>\\n' "$NODE" "$BIN" "$(printf %s "$LINK" | sed 's/&/\\&amp;/g')"
    printf '<key>EnvironmentVariables</key><dict><key>PATH</key><string>%s</string><key>FRIDAY_HOME</key><string>%s/data</string><key>FRIDAY_SERVICE</key><string>1</string><key>FRIDAY_NO_OPEN</key><string>1</string></dict>\\n' "$(dirname "$NODE"):$PATH" "$DIR"
    printf '<key>WorkingDirectory</key><string>%s</string>\\n<key>RunAtLoad</key><true/>\\n<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>\\n' "$HOME"
    printf '<key>StandardOutPath</key><string>%s</string>\\n<key>StandardErrorPath</key><string>%s</string>\\n</dict></plist>\\n' "$LOG" "$LOG"
  } > "$PLIST"
  chmod 600 "$PLIST"
  launchctl bootout "gui/$(id -u)" "$PLIST" >/dev/null 2>&1 || launchctl unload "$PLIST" >/dev/null 2>&1 || true
  if launchctl bootstrap "gui/$(id -u)" "$PLIST" >/dev/null 2>&1 || launchctl load -w "$PLIST" >/dev/null 2>&1; then say "FRIDAY_DONE launchd"
  else
    env $ENVS nohup "$NODE" "$BIN" --join "$LINK" >> "$LOG" 2>&1 &
    say "FRIDAY_DONE background"
  fi
else
  cd "$HOME"
  env $ENVS nohup "$NODE" "$BIN" --join "$LINK" >> "$LOG" 2>&1 &
  say "FRIDAY_DONE background"
fi
`;
  return head + (part === "service" ? "" : install) + (part === "install" ? "" : service);
}

/** The last lines of a machine's Friday log, for setup to show when it set up but didn't link (its service's, else its file). */
export const logTailScript = `journalctl --user -u friday-linked.service -n 12 --no-pager -o cat 2>/dev/null | grep . || tail -n 12 "$HOME/.friday-linked/friday.log" 2>/dev/null || true
`;

export type SshOutcome = { ok: true; how: "systemd" | "launchd" | "background"; warn?: string } | { ok: false; error: string };

/** What `ssh <host> …` may be given as the host: an alias from ~/.ssh/config, a name, or user@host. Never an option (`-o…`). */
export const SSH_HOST = /^(?!-)[\w.-]+(@[\w.-]+)?$/;

/** The host aliases in an ~/.ssh/config, for the host field to suggest. Patterns (*, ?, !) are left out: they aren't one host. */
export function sshConfigHosts(config: string): string[] {
  const out: string[] = [];
  for (const line of config.split(/\r?\n/)) {
    const m = line.match(/^\s*Host\s+(.+)$/i);
    if (!m) continue;
    for (const h of m[1]!.trim().split(/\s+/)) if (h && !/[*?!]/.test(h) && SSH_HOST.test(h) && !out.includes(h)) out.push(h);
  }
  return out;
}

/** What came back from ssh, in words for the person: what was set up, or why it wasn't and what to do about it. */
export function joinSshResult(code: number | null, out: string, host: string): SshOutcome {
  const done = out.match(/^FRIDAY_DONE (systemd|launchd|background)$/m);
  if (done) {
    const how = done[1] as "systemd" | "launchd" | "background";
    const warn = /^FRIDAY_WARN linger$/m.test(out)
      ? `It stops when you log out of ${host}, unless someone with admin rights there runs: sudo loginctl enable-linger $USER`
      : how === "background"
        ? `It runs in the background on ${host}, but won't come back by itself after a restart. Add it again after one.`
        : undefined;
    return { ok: true, how, ...(warn ? { warn } : {}) };
  }
  const node = nodeError(out, host);
  if (node) return { ok: false, error: node };
  if (/^FRIDAY_ERROR no-npm$/m.test(out)) return { ok: false, error: `${host} has Node but no npm beside it. Install Node from nodejs.org there, then try again.` };
  if (/^FRIDAY_ERROR no-git$/m.test(out)) return { ok: false, error: `${host} doesn't have git, which installing Friday needs. Install it there, then try again.` };
  if (/^FRIDAY_ERROR install$/m.test(out)) return { ok: false, error: `Friday couldn't be installed on ${host}: ${out.split("\n").filter((l) => l.trim() && !/^FRIDAY_/.test(l)).slice(-2).join(" ").slice(0, 300) || "npm said no"}` };
  if (/Permission denied|publickey/i.test(out)) return { ok: false, error: `${host} didn't accept your key. If your key has a passphrase, run ssh-add once so it's remembered, then try again. Check you can run ssh ${host} in a terminal.` };
  if (/Could not resolve hostname|Name or service not known/i.test(out)) return { ok: false, error: `Couldn't find ${host}. Check the name, or add it to your ~/.ssh/config.` };
  // Changed since you last connected, said so; never connected before is something else (2026-11-04 linking test: a first-time
  // host was told its identity had changed). Friday's own ssh accepts a new host's key (accept-new), so this is an older run.
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(out)) return { ok: false, error: `${host}'s identity has changed since you last connected, so Friday stopped. If you expected that, update ~/.ssh/known_hosts, then try again.` };
  if (/Host key verification failed/i.test(out)) return { ok: false, error: `You haven't connected to ${host} over SSH before, and its key couldn't be checked. Run ssh ${host} once in a terminal and accept its key, then try again.` };
  if (/timed out|Connection refused|No route to host/i.test(out)) return { ok: false, error: `Couldn't reach ${host}. Check it's on and that SSH is open, then try again.` };
  if (/'sh' is not recognized|is not recognized as an internal or external command/i.test(out)) return { ok: false, error: `${host} looks like a Windows machine. Over SSH works for macOS and Linux; on Windows, paste the command instead.` };
  const last = out.trim().split(/\r?\n/).filter((l) => !l.startsWith("FRIDAY_")).slice(-3).join(" ").slice(0, 300);
  return { ok: false, error: `Setting up ${host} didn't finish${code !== null ? ` (exit ${code})` : ""}${last ? `: ${last}` : "."}` };
}

/** Why Node.js isn't there, when that's what stopped it: Friday fetched Node 22 itself if it could (INSTALL_NODE), so what's left. */
export function nodeError(out: string, host: string): string | null {
  const old = out.match(/^FRIDAY_ERROR old-node (\d+)$/m);
  const fix = "Friday couldn't fetch Node 22 there itself (it needs curl or wget and nodejs.org in reach). Install Node 22 or newer there, then try again.";
  if (old && old[1] !== "0") return `${host} has Node ${old[1]}. ${fix}`;
  if (old || /^FRIDAY_ERROR no-node$/m.test(out)) return `${host} doesn't have Node. ${fix}`;
  return null;
}

// ── ssh as this computer's own, local Linux VMs included ──

/**
 * Where local Linux VMs keep the ssh config that reaches them (Lima, Colima, OrbStack): `limactl` and `colima` write one per VM
 * but never add it to ~/.ssh/config, so `ssh lima-default` failed and Friday never offered them. Only the ones there now.
 */
export function vmSshConfigs(home = homedir(), env = process.env): string[] {
  const lima = env.LIMA_HOME || path.join(home, ".lima");
  const out: string[] = [];
  try {
    for (const d of readdirSync(lima)) if (!d.startsWith("_") && existsSync(path.join(lima, d, "ssh.config"))) out.push(path.join(lima, d, "ssh.config"));
  } catch {
    // No Lima here.
  }
  for (const f of [path.join(env.COLIMA_HOME || path.join(home, ".colima"), "ssh_config"), path.join(home, ".orbstack", "ssh", "config")]) if (existsSync(f)) out.push(f);
  return out.slice(0, 40);
}

/**
 * The ssh config Friday's ssh runs with. FRIDAY_SSH_CONFIG (a test's) as it is. Otherwise, when there are local VMs, a file of its
 * own in Friday's folder that takes in the person's own config first, then each VM's, then the system's (ssh -F skips the system
 * one, so it is named last, where ssh would read it anyway). With no VMs, none: plain ssh, exactly as before.
 */
export function sshConfigFile(o: { dir?: string; home?: string; env?: NodeJS.ProcessEnv } = {}): string | null {
  const env = o.env ?? process.env;
  if (env.FRIDAY_SSH_CONFIG) return env.FRIDAY_SSH_CONFIG;
  const home = o.home ?? homedir();
  const vms = vmSshConfigs(home, env);
  if (!vms.length) return null;
  const q = (f: string) => `"${f.replace(/\\/g, "/")}"`;
  const body = ["# Written by Friday: your own ssh config, then your local VMs'. Changes here are written over.", `Include ${q(path.join(home, ".ssh", "config"))}`, ...vms.map((f) => `Include ${q(f)}`), ...(process.platform === "win32" ? [] : ["Include /etc/ssh/ssh_config"]), ""].join("\n");
  const dir = o.dir ?? env.FRIDAY_HOME ?? path.join(home, ".friday");
  const file = path.join(dir, "ssh_config");
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, body, { mode: 0o600 });
    return file;
  } catch {
    return null;
  }
}

/** ssh as this computer's own: its config (and its local VMs', sshConfigFile), keys and agent; never a password prompt. */
export function sshArgs(): string[] {
  const cfg = sshConfigFile();
  return [...(cfg ? ["-F", cfg] : []), "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "StrictHostKeyChecking=accept-new"];
}

/** The `Include` lines of an ssh config, as paths: ~ and paths relative to ~/.ssh as ssh reads them, and one * or ? per name. */
function includes(config: string, home: string): string[] {
  const out: string[] = [];
  for (const line of config.split(/\r?\n/)) {
    const m = line.match(/^\s*Include\s+(.+)$/i);
    if (!m) continue;
    for (const raw of m[1]!.trim().match(/"[^"]*"|\S+/g) ?? []) {
      const p = raw.replace(/^"|"$/g, "").replace(/^~(?=\/|$)/, home);
      const abs = path.isAbsolute(p) ? p : path.join(home, ".ssh", p);
      const base = path.basename(abs);
      if (!/[*?]/.test(base)) out.push(abs);
      else {
        const re = new RegExp(`^${base.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
        try {
          for (const f of readdirSync(path.dirname(abs)).sort()) if (re.test(f)) out.push(path.join(path.dirname(abs), f));
        } catch {
          // Nothing there.
        }
      }
    }
  }
  return out;
}

/** The hosts an ssh config names, its Includes followed (a few deep): OrbStack's `orb` comes in through one, as do many people's. */
export async function sshHostsFrom(file: string | null = sshConfigFile() ?? path.join(homedir(), ".ssh", "config"), home = homedir(), depth = 0, seen = new Set<string>()): Promise<string[]> {
  if (!file || depth > 4 || seen.has(file)) return [];
  seen.add(file);
  const text = await readFile(file, "utf8").catch(() => "");
  const out = sshConfigHosts(text);
  for (const inc of includes(text, home)) for (const h of await sshHostsFrom(inc, home, depth + 1, seen)) if (!out.includes(h)) out.push(h);
  return out.slice(0, 100);
}

// ── Adding a computer over SSH, as a job the page follows ──

export type JoinStep = { id: "connect" | "install" | "service" | "link"; state: "waiting" | "doing" | "done" | "failed"; text: string };
export interface JoinJob {
  id: string;
  host: string;
  steps: JoinStep[];
  done: boolean;
  ok?: boolean;
  error?: string;
  warn?: string;
  how?: "systemd" | "launchd" | "background";
  /** What it's called here, once it linked. */
  linked?: string;
  /** It's a Windows machine: the command to paste is the way there. */
  windows?: true;
}

/** `ssh <host> sh -s` with a script on stdin, as the person's own ssh (sshArgs). */
export type SshScript = (host: string, script: string, ms: number) => Promise<{ code: number | null; out: string }>;

export const runSshScript: SshScript = (host, script, ms) =>
  new Promise((resolve) => {
    const child = spawn("ssh", [...sshArgs(), "--", host, "sh -s"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let out = "";
    const take = (d: Buffer) => void (out = (out + d.toString("utf8")).slice(-20_000));
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    const timer = setTimeout(() => child.kill("SIGTERM"), ms);
    child.on("error", (e: Error) => (clearTimeout(timer), resolve({ code: null, out: `${out}\n${e.message}` })));
    child.on("close", (code: number | null) => (clearTimeout(timer), resolve({ code, out })));
    child.stdin.on("error", () => {});
    child.stdin.end(script);
  });

/**
 * "Help this Mac" over SSH (Settings › Other computers), as a job: it was one request that held the page for up to seventeen
 * minutes saying only "Setting up…", lost if the dialog closed. Now each step is said as it goes, and the page follows it (or
 * comes back to it): connected (a Windows machine said so at once, with the command to paste instead), Friday installed there
 * (Node 22 too, if it's missing), started as a service with a code made only now, and linked here, waited for.
 */
export class ComputerAdds {
  private readonly jobs = new Map<string, JoinJob>();
  constructor(
    private readonly o: {
      /** A fresh pairing link for it (phone.ts pairCode("computer")). */
      code: () => Promise<{ link?: string; error?: string }>;
      /** The computers linked now, by id and name. */
      linked: () => { id: string; label: string }[];
      /** Where this computer can be reached, for the words when it set up but never linked. */
      where?: () => Promise<string>;
      ssh?: SshScript;
      /** How long it is waited for to link, once its service runs (FRIDAY_LINK_WAIT_MS). */
      waitMs?: number;
      onChange?: () => void;
      log?: (line: string) => void;
    },
  ) {}

  job(id: string): JoinJob | null {
    return this.jobs.get(id) ?? null;
  }

  /** The job for `host`: one already running for it is that one, not a second. */
  add(host: string): JoinJob | { error: string } {
    host = host.trim();
    if (!SSH_HOST.test(host)) return { error: "That isn't a host ssh can take: a name from your ~/.ssh/config, a host name, or user@host." };
    const running = [...this.jobs.values()].find((j) => j.host === host && !j.done);
    if (running) return running;
    for (const [k, j] of this.jobs) if (j.done && this.jobs.size > 20) this.jobs.delete(k);
    const job: JoinJob = {
      id: randomBytes(8).toString("hex"),
      host,
      done: false,
      steps: [
        { id: "connect", state: "doing", text: `Connecting to ${host} over SSH` },
        { id: "install", state: "waiting", text: "Installing Friday there" },
        { id: "service", state: "waiting", text: "Starting it as a service, so it comes back after a restart" },
        { id: "link", state: "waiting", text: "Linking it to this computer" },
      ],
    };
    this.jobs.set(job.id, job);
    void this.run(job).catch((e: Error) => this.fail(job, e.message));
    return job;
  }

  /** The job run to its end: what the old one-request way answered (kept for pages that still ask that way). */
  async finished(job: JoinJob): Promise<JoinJob> {
    while (!job.done) await new Promise((r) => setTimeout(r, 250));
    return job;
  }

  private step(job: JoinJob, id: JoinStep["id"], state: JoinStep["state"], text?: string): void {
    const s = job.steps.find((x) => x.id === id)!;
    s.state = state;
    if (text) s.text = text;
    this.o.onChange?.();
  }

  private fail(job: JoinJob, error: string): void {
    const s = job.steps.find((x) => x.state === "doing");
    if (s) s.state = "failed";
    job.error = error;
    job.ok = false;
    job.done = true;
    this.o.log?.(`[computers] adding ${job.host} over SSH stopped: ${error}`);
    this.o.onChange?.();
  }

  private async run(job: JoinJob): Promise<void> {
    const ssh = this.o.ssh ?? runSshScript;
    const host = job.host;
    // 1. Connected, and what it is: Windows is said now, not after a fifteen-minute install that couldn't start.
    const hello = await ssh(host, "uname -sm\n", 30_000);
    if (/is not recognized|^(MINGW|MSYS|CYGWIN|Windows)/im.test(hello.out)) {
      job.windows = true;
      return this.fail(job, `${host} is a Windows machine. Over SSH sets up macOS and Linux; on Windows, paste the command instead.`);
    }
    if (hello.code !== 0) return this.fail(job, (joinSshResult(hello.code, hello.out, host) as { error?: string }).error ?? `Couldn't connect to ${host}.`);
    const [kernel = "", arch = ""] = hello.out.trim().split(/\r?\n/).pop()!.trim().split(/\s+/);
    this.step(job, "connect", "done", `Connected to ${host} (${[kernel === "Darwin" ? "macOS" : kernel, arch].filter(Boolean).join(", ")})`);
    // 2. Installed, before any code is made: a slow install outlived the code's ten minutes (2026-11-04 linking research).
    this.step(job, "install", "doing");
    const installed = await ssh(host, joinScript("", host, "install"), 15 * 60_000);
    if (!/^FRIDAY_INSTALLED$/m.test(installed.out)) return this.fail(job, (joinSshResult(installed.code, installed.out, host) as { error?: string }).error ?? "Friday couldn't be installed there.");
    const node = installed.out.match(/^FRIDAY_NODE (\S+)$/m)?.[1];
    this.step(job, "install", "done", node ? `Friday installed there, with Node ${node.replace(/^node-v|-.*$/g, "")}` : "Friday installed there");
    // 3. A service, with a fresh code.
    this.step(job, "service", "doing");
    const fresh = await this.o.code();
    if (!fresh.link) return this.fail(job, fresh.error ?? "Couldn't make a code for it.");
    const before = new Set(this.o.linked().map((c) => c.id));
    const ran = await ssh(host, joinScript(fresh.link, host, "service"), 2 * 60_000);
    const got = joinSshResult(ran.code, ran.out, host);
    if (!got.ok) return this.fail(job, got.error);
    job.how = got.how;
    if (got.warn) job.warn = got.warn;
    this.step(job, "service", "done", got.how === "systemd" ? "Running as a systemd service" : got.how === "launchd" ? "Running as a launchd service" : "Running in the background");
    // 4. Linked here: set up is not linked (a VM that can't reach this computer was said to be set up, and never showed up).
    this.step(job, "link", "doing");
    const wait = this.o.waitMs ?? (Number(process.env.FRIDAY_LINK_WAIT_MS) || 45_000);
    for (const at = Date.now(); Date.now() - at < wait; await new Promise((r) => setTimeout(r, 500))) {
      const c = this.o.linked().find((x) => !before.has(x.id));
      if (c) {
        job.linked = c.label;
        job.ok = true;
        job.done = true;
        this.step(job, "link", "done", `Linked as ${c.label}`);
        this.o.log?.(`[computers] ${host} added over SSH and linked as ${c.label}`);
        return;
      }
    }
    // Its own lines about linking, where it has them; Node's warnings and the start banner say nothing about why.
    const lines = (await ssh(host, logTailScript, 20_000)).out.split(/\r?\n/).filter((l) => l.trim() && !/Warning|--trace-|^Kept in |^Friday is running/.test(l));
    const said = lines.filter((l) => l.startsWith("[computers]"));
    const tail = (said.length ? said : lines).slice(-2).join(" / ").slice(0, 400);
    const where = (await this.o.where?.().catch(() => "")) ?? "";
    this.fail(job, `${host} is set up, but it hasn't reached this computer${where ? ` ${where}` : ""}. It keeps trying, through Friday's relay too, and shows up here when it does.${tail ? ` Its log: ${tail}` : ""}`);
  }
}
