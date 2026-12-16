import { execFile } from "node:child_process";

/**
 * A check a coding tool left running when its turn ended (Arun, 2026-12-14: "add codex and cursor background test detection too +
 * every model as well"). Claude Code says so itself (its `local_bash` task notifications); Codex, Cursor and the rest don't, so their
 * thread read Done while the suite they started was still going. Read from the processes instead, the same for every tool and model:
 * a test, type check, lint or build under the tool's process (by parent, or by its process group once the tool itself has exited),
 * said as a background command as the turn ends and as finished when it exits, so checking-now.ts says Checking until then.
 */

export interface BgProc {
  pid: number;
  ppid: number;
  /** Its process group; 0 where there are none (Windows). */
  pgid: number;
  cmd: string;
}

/** `ps -A -o pid=,ppid=,pgid=,command=` as rows. */
export function parsePsGroups(out: string): BgProc[] {
  return out.split(/\r?\n/).flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), cmd: m[4]!.trim() }] : [];
  });
}

/** Windows' process list ("pid ppid command line") as rows, with no process groups. */
export function parseWinProcs(out: string): BgProc[] {
  return out.split(/\r?\n/).flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), pgid: 0, cmd: m[3]!.trim() }] : [];
  });
}

/** A shell running a command (`/bin/zsh -lc "npm test"`, `cmd.exe /c …`, `powershell -Command …`): the command it runs. */
const SHELL = /^(?:\S*[\\/])?(?:ba|z|da|fi)?sh(?:\.exe)?\s+(?:-\w+\s+)*-\w*c\s+(.+)$|^(?:\S*[\\/])?cmd(?:\.exe)?\s+\/[cs]\s+(.+)$|^(?:\S*[\\/])?(?:powershell|pwsh)(?:\.exe)?\s+(?:-\w+\s+)*-(?:c|command)\s+(.+)$/i;

/** A command line as a person would say it: the shell's own command, quotes off, a program's folder off, one line, 120 at most. */
export function shownCommand(cmd: string): string {
  const s = SHELL.exec(cmd.trim());
  let out = (s ? (s[1] ?? s[2] ?? s[3] ?? "") : cmd).trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
  const [first = "", ...rest] = out.split(/\s+/);
  out = [first.replace(/^.*[\\/]/, ""), ...rest].join(" ");
  return out.replace(/\s+/g, " ").trim().slice(0, 120);
}

const CHECK = /\b(?:tests?|suite|specs?|e2e|vitest|jest|pytest|mocha|playwright|cargo\s+(?:test|check|clippy|build)|go\s+(?:test|vet|build)|tsc|typecheck|type-check|lint|eslint|biome|ruff|mypy|pyright|rspec|phpunit|gradle\w*\s+\S*(?:test|check|build)|mvn\w*\s+\S*(?:test|verify|package)|xcodebuild|swift\s+(?:test|build)|dotnet\s+(?:test|build)|make\s+(?:test|check)|npm\s+run\s+build|build)\b/i;
/** A server, a watcher or a log tail: left running on purpose, never a check. */
const LONG_LIVED = /\b(?:dev|serve|server|watch|--watch|start|tail|logs?|metro|storybook|preview)\b/i;
/** The coding tools and their helpers themselves: never taken for the check they run. */
const TOOL = /(?:^|[\\/\s])(?:claude|codex|cursor-agent|cursor|agent|amp|opencode|gemini|copilot|kilo|pi|aider|crush|droid|qwen|goose|antigravity)(?:\.exe)?(?:\s|$)|mcp|friday-guard|app-server/i;

/** Whether a process's command line is a check of the work (its suite, types, lint, a build). */
export function checkLine(cmd: string): boolean {
  const shown = shownCommand(cmd);
  if (!shown || TOOL.test(cmd.split(/\s+/)[0] ?? "")) return false;
  if (/\bmcp\b|friday-guard|app-server/i.test(cmd)) return false;
  if (LONG_LIVED.test(shown) && !/\btests?\b/i.test(shown)) return false;
  return CHECK.test(shown);
}

/**
 * The checks running under `root` (the coding tool's process): each the highest one in its tree that reads as a check (the shell
 * running `npm test`, not its node and workers again), found by parent, or by `root`'s process group when the tool has exited and
 * left it to the system. The tool itself never counts.
 */
export function checksUnder(procs: readonly BgProc[], root: number): { pid: number; what: string }[] {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const kids = new Map<number, BgProc[]>();
  for (const p of procs) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p]);
  const under = new Set<number>();
  const walk = (pid: number, depth: number) => {
    if (depth > 40) return;
    for (const k of kids.get(pid) ?? []) if (!under.has(k.pid)) (under.add(k.pid), walk(k.pid, depth + 1));
  };
  walk(root, 0);
  // Left behind by a tool that has exited: still in its group (it was started as a group's leader, spawn-cli.ts).
  for (const p of procs) if (p.pgid && p.pgid === root && p.pid !== root && !under.has(p.pid)) (under.add(p.pid), walk(p.pid, 0));
  const out: { pid: number; what: string }[] = [];
  for (const pid of under) {
    const p = byPid.get(pid)!;
    if (!checkLine(p.cmd)) continue;
    // The highest one: none of its parents under the tool is a check too.
    let up = byPid.get(p.ppid);
    let topmost = true;
    for (let i = 0; up && i < 40 && up.pid !== root; i++, up = byPid.get(up.ppid)) {
      if (under.has(up.pid) && checkLine(up.cmd)) {
        topmost = false;
        break;
      }
    }
    if (topmost) out.push({ pid, what: shownCommand(p.cmd) });
  }
  return out.sort((a, b) => a.pid - b.pid);
}

/** Every process on this computer, with its parent, group and command line; empty when they can't be read. */
export function listProcs(): Promise<BgProc[]> {
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      const ps = "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.CommandLine)\" }";
      execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { timeout: 15_000, maxBuffer: 32 << 20, windowsHide: true }, (err, out) => resolve(err ? [] : parseWinProcs(String(out))));
      return;
    }
    execFile("ps", ["-A", "-o", "pid=,ppid=,pgid=,command="], { timeout: 10_000, maxBuffer: 32 << 20 }, (err, out) => resolve(err ? [] : parsePsGroups(String(out))));
  });
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** What is said of a check: the same `agent.task` a tool that reports its own background commands sends. */
export interface BgTaskBody {
  type: "agent.task";
  id: string;
  status: "running" | "done" | "stopped";
  description?: string;
  agentType?: "command";
  background?: boolean;
}

/** Past this a check is no longer watched (checking-now.ts stops reading one as in progress at 45 minutes too). */
export const BG_WATCH_MS = 60 * 60_000;

/**
 * The checks a runner's tool left running, watched until each exits. `afterTurn` looks once as a turn ends; a look every few seconds
 * then sees each one go (a signal to a pid is all it costs, no process list).
 */
export class BgChecks {
  private watched = new Map<number, { id: string; since: number }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  constructor(
    private readonly say: (body: BgTaskBody) => void,
    private readonly o: { list?: () => Promise<BgProc[]>; alive?: (pid: number) => boolean; now?: () => number; everyMs?: number } = {},
  ) {}

  /** The turn on `roots` (the tool's process, its kept process) has ended: what reads as a check under them is said and watched. */
  async afterTurn(roots: readonly (number | undefined)[]): Promise<number> {
    const ids = [...new Set(roots.filter((r): r is number => !!r && r > 1))];
    if (!ids.length) return 0;
    const procs = await (this.o.list ?? listProcs)();
    const now = (this.o.now ?? Date.now)();
    let n = 0;
    for (const root of ids) {
      for (const c of checksUnder(procs, root)) {
        if (this.watched.has(c.pid)) continue;
        const id = `bg-${c.pid}-${now.toString(36)}`;
        this.watched.set(c.pid, { id, since: now });
        this.say({ type: "agent.task", id, status: "running", description: c.what, agentType: "command", background: true });
        n++;
      }
    }
    if (this.watched.size && !this.timer) {
      this.timer = setInterval(() => this.look(), this.o.everyMs ?? 3000);
      this.timer.unref?.();
    }
    return n;
  }

  /** One look: each check that has exited is said done; one watched past BG_WATCH_MS is let go, said stopped. */
  look(): void {
    const now = (this.o.now ?? Date.now)();
    for (const [pid, w] of this.watched) {
      const gone = !(this.o.alive ?? alive)(pid);
      if (!gone && now - w.since < BG_WATCH_MS) continue;
      this.watched.delete(pid);
      this.say({ type: "agent.task", id: w.id, status: gone ? "done" : "stopped" });
    }
    if (!this.watched.size) this.stop();
  }

  /** How many are being watched (for tests). */
  get size(): number {
    return this.watched.size;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
