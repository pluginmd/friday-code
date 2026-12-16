/**
 * What a working agent is doing, in the few words a sidebar row has room for (Arun, 2026-11-03, after Orca's row line: the most
 * telling thing first, so a cut line loses the detail and keeps the state). Shared by the server, which keeps each agent's latest
 * step (projection.ts doing), and the page, which says it.
 */

/** How long a working agent may go unheard before its row says so: a slow build or test run says nothing for minutes, but ten
 * minutes of silence is worth a look, and is said as "no update in 12m", never as done (Orca's honest decay). */
export const QUIET_AFTER_MS = 10 * 60_000;

const base = (p: string) => p.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? p;
const host = (u: string) => {
  try {
    // "localhost:5199" without its scheme reads as a scheme of its own, with no host.
    return new URL(/^[a-z][\w+.-]*:\/\//i.test(u) ? u : `http://${u}`).hostname.replace(/^www\./, "") || u;
  } catch {
    return u;
  }
};
/**
 * An artifact as its name (artifacts.ts makes its id from its title cut to 32 characters, and 8 of hex): "friday-directory-submission-
 * trac-1b043ae4" is "friday directory submission", its last word dropped when the cut may have halved it. A title is said as it is.
 */
export function artifactName(ref: string): string {
  const m = /^([a-z0-9]+(?:-[a-z0-9]+)*)-[0-9a-f]{8}$/.exec(ref.trim());
  if (!m) return ref.trim();
  const slug = m[1]!.length >= 32 && m[1]!.includes("-") ? m[1]!.slice(0, m[1]!.lastIndexOf("-")) : m[1]!;
  return slug.replace(/-/g, " ");
}
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** A tool call as what it touches, for "Editing Sidebar.tsx" on a row: the file, command, pattern or address it names, short. */
export function callDoing(call: { name: string; arguments: string }): { name: string; target?: string; about?: string } {
  let args: Record<string, unknown> = {};
  try {
    const v = JSON.parse(call.arguments) as unknown;
    if (v && typeof v === "object") args = v as Record<string, unknown>;
  } catch {
    // Arguments still being written, or not JSON: the verb alone.
  }
  // What a search looks for before the folder it looks in: "Searching for “severity-colors”", not the folder cut short.
  const pick = ["file_path", "pattern", "query", "path", "command", "url", "name", "description", "artifact", "title", "skill"].map((k) => args[k]).find((v): v is string => typeof v === "string" && !!v.trim());
  // A command is kept whole, its lines too (to a cap): cut to its first line at 120, a `cd <long folder>;` lost its `;` and was said
  // as the cd, and a loop whose `do` is on its own line was said as the loop.
  const cmd = typeof args.command === "string" && pick === args.command;
  const target = cmd ? pick.trim().slice(0, 600) : pick?.trim().split(/\r?\n/)[0]!.slice(0, 120);
  // The tool's own words for a command (Claude Code's `description`), said in its place when the command reads as code; a command
  // of several lines is said by them too.
  const lines = cmd ? pick.split(/\r?\n/).filter((l) => l.trim()).length : 0;
  const about = cmd && typeof args.description === "string" && (lines > 1 || scripty(pick)) ? args.description.trim().slice(0, 120) : "";
  return { name: call.name.slice(0, 60), ...(target ? { target } : {}), ...(about ? { about } : {}) };
}

/** "Editing Sidebar.tsx", "Running npm test", "Searching the web": a step as it happens, from its tool's common name. */
export function doingWords(d: { name: string; target?: string; about?: string }): string {
  const t = d.target?.trim() ?? "";
  switch (d.name) {
    case "edit":
    case "edit_file":
      return t ? `Editing ${base(t)}` : "Editing";
    case "write":
    case "write_file":
      return t ? `Writing ${base(t)}` : "Writing";
    case "read":
    case "read_file":
      return t ? `Reading ${base(t)}` : "Reading";
    case "shell":
    case "run_command":
      return d.about ? runWords("", d.about) : t ? runWords(t) : "Running a command";
    case "run_background":
      return d.about ? runWords("", d.about, 40) : t && !scripty(t, 40) ? `Starting ${commandGist(t)} in the background` : "Starting a background command";
    case "read_background":
    case "BashOutput":
    case "TaskOutput":
      return "Checking on a background command";
    case "stop_background":
    case "TaskStop":
    case "KillShell":
    case "KillBash":
      return "Stopping a background command";
    // Claude Code's own tools, by their own names (they said "Working", and "Using ToolSearch" in the history).
    case "Monitor":
      // Its description names what it watches ("Qwen download progress"), not a step to take.
      return d.about ? wordCut(`Watching ${d.about.replace(/\.$/, "")}`, 58) : t ? runWords(t, undefined, 44, "Watching") : "Watching a command";
    case "AskUserQuestion":
      return "Asking you";
    case "ToolSearch":
      return "Loading its tools";
    case "Skill":
      return t ? `Using the ${cut(t, 40)} skill` : "Using a skill";
    case "ScheduleWakeup":
      return "Scheduling its next check";
    case "SendMessage":
      return "Messaging a subagent";
    case "ListAgents":
      return "Checking on its agents";
    case "claim_task":
      return "Taking a task from the board";
    case "EnterPlanMode":
    case "ExitPlanMode":
      return "Writing its plan";
    case "search":
    case "search_code":
      return t ? `Searching for “${cut(t, 40)}”` : "Searching";
    case "list_files":
    case "tree":
      return "Looking through the files";
    case "web_search":
      return "Searching the web";
    case "web_fetch":
    case "fetch_url":
      return t ? `Reading ${host(t)}` : "Reading a page";
    case "todo":
    case "update_plan":
    case "TodoWrite":
      return "Planning";
    case "ask_human":
      return "Asking you";
    case "hand_off":
      return "Handing off";
    case "deploy_agent":
      return "Deploying a specialist";
    case "show_preview":
      return "Starting a preview";
    case "remember":
      return "Making a note";
    case "use_skill":
      return t ? `Using ${cut(t, 40)}` : "Using a skill";
    default: {
      // The crew's artifacts (artifacts.ts), as what the mate is doing in one.
      const art = artifactAct(d.name);
      const a = t ? artifactName(t) : "";
      if (art === "make") return a ? `Making ${wordCut(a, 40)}` : "Making an artifact";
      if (art === "edit") return a ? `Changing ${wordCut(a, 40)}` : "Changing an artifact";
      if (art === "read") return a ? `Reading ${wordCut(a, 40)}` : "Reading an artifact";
      if (art === "note") return a ? `Writing a note on ${wordCut(a, 36)}` : "Writing a note";
      if (art === "list") return "Looking at the room's work";
      if (/(?:^|__)room_plan$/.test(d.name)) return "Planning the room's work";
      // Friday's browser (browser-driver.ts): "Browsing github.com", not "Using friday"; Codex names it friday_browser.
      if (/(?:^|__|\.|_)browser$/i.test(d.name)) return t && /^(?:https?:\/\/\S|localhost\b|[\w-]+(\.[\w-]+)+)/i.test(t) ? `Browsing ${host(t)}` : "Browsing";
      if (d.name.startsWith("mcp__")) return `Using ${d.name.split("__")[1] ?? "a tool"}`;
      // Codex names Friday's own tools friday_<tool>, where Claude Code has mcp__friday__<tool>.
      if (/^friday_\w+$/.test(d.name)) return "Using friday";
      if (SUBAGENT.test(d.name)) return t ? `Sending off a subagent: ${cut(t, 40)}` : "Sending off a subagent";
      return "Working";
    }
  }
}

/** The names coding tools give the call that sends a subagent off (client/Subagents.tsx SUBAGENT_CALL). */
export const SUBAGENT = /^(task|agent|spawn_agent|subagent)$/i;

/**
 * Where a working agent is between steps, said the same in every place that says it (spec 13 polish; Arun, 2026-11-24: "Go all out
 * and fix these problems"): the sidebar's row, the side panel's agent, the thread card, the Agent Board and the reply's own live
 * line. Started and nothing heard yet; its step back and it deciding what next; or only writing its answer, with no step under way.
 */
export type LivePhase = "starting" | "thinking" | "writing" | "drafting";
export const LIVE_WORDS: Record<LivePhase, string> = { starting: "Getting started", thinking: "Thinking about what to do next", writing: "Writing its answer", drafting: "Writing its next step" };

/**
 * What a lane's agent is streaming of its current message now: its words, its thinking, a step it is still writing out ("tool:" and
 * what that step is, in words: draftingWords), or nothing (bus.ts streamingNow).
 */
export type Streaming = "text" | "reasoning" | `tool:${string}` | null;

/** The step a streaming agent is writing out, in words ("Writing instructions for 9 subagents"), or "" when it isn't writing one. */
export const draftingOf = (s: Streaming | undefined): string => (s?.startsWith("tool:") ? s.slice(5) : "");

/** Where a working agent with no step under way is: writing words, writing out a step, thinking (aloud, or with its step back), or not heard from yet. */
export function livePhase(spoke: boolean, streaming: Streaming): LivePhase {
  return streaming === "text" ? "writing" : draftingOf(streaming) ? "drafting" : streaming === "reasoning" || spoke ? "thinking" : "starting";
}

/** A working agent's words: its step under way, else where it is between steps (LIVE_WORDS). The one wording every place reads. */
export function liveWords(a: { doing?: { name: string; target?: string } | undefined; phase?: LivePhase | undefined; drafting?: string | undefined; /** Its last step, back: said as it going over what came back while it thinks (goingOver). */ over?: { name: string; target?: string } | undefined }): string {
  if (a.doing) return doingWords(a.doing);
  if (a.phase === "drafting" && a.drafting) return a.drafting;
  const over = a.phase === "thinking" && a.over ? goingOver(doingWords(a.over)) : "";
  return over || LIVE_WORDS[a.phase ?? "starting"];
}

/** A step it took, said as it going over what came back: "Reading a.ts" is "Going over a.ts". "" when that wouldn't read right. */
export function goingOver(step: string): string {
  const m = /^(?:Reading|Looking at|Opening) (.+)$/.exec(step);
  if (m) return `Going over ${m[1]}`;
  const r = /^Running (.+)$/.exec(step);
  if (r) return `Going over what ${r[1]} printed`;
  const q = /^Searching (?:the code |the web )?for (.+)$/.exec(step);
  if (q) return `Going over the results for ${q[1]}`;
  const ed = /^(?:Editing|Changing|Updating|Writing to|Creating) (.+)$/.exec(step);
  if (ed) return `Checking the change to ${ed[1]}`;
  return "";
}


/**
 * A step a coding tool is still writing out, in words, from its tool's name and the part of its input streamed so far (Arun,
 * 2026-11-29: "we need better working states instead of just thinking about what to do next"). A model writes a long step's input
 * for minutes (nine subagents' instructions, a whole new file) and nothing reaches the log until it is done, so the line said
 * "Thinking about what to do next" all that time. `n` is how many subagents this message has sent off so far, this one included.
 * Only steps that can take a while to write are said; a read or a search is written in a moment and then said as itself. "" for those.
 */
export function draftingWords(tool: string, partial: string, n = 1): string {
  const field = (k: string) => {
    const m = new RegExp(`"${k}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(partial);
    if (!m) return "";
    try {
      return (JSON.parse(`"${m[1]}"`) as string).replace(/\s+/g, " ").trim();
    } catch {
      return "";
    }
  };
  const file = () => (field("file_path") || field("notebook_path") || field("path")).split(/[\\/]/).filter(Boolean).pop() ?? "";
  // Each tool's own names for the same steps: Claude Code's, Codex's and Pi's (lower case), and the ACP kinds.
  const t = tool.toLowerCase();
  if (/^(write|write_file|create_file)$/.test(t)) tool = "Write";
  else if (/^(edit|multiedit|notebookedit|edit_file|str_replace|apply_patch|patch)$/.test(t)) tool = tool === "NotebookEdit" ? tool : "Edit";
  else if (/^(bash|powershell|shell|run_command|execute)$/.test(t)) tool = "Bash";
  else if (/^(subagent|spawn_agent)$/.test(t)) tool = "Agent";
  if (/^(task|agent)$/i.test(tool)) {
    if (n > 1) return `Writing instructions for ${n} subagents`;
    const what = field("description");
    return what ? `Briefing a subagent: ${cut(what, 40)}` : "Writing instructions for a subagent";
  }
  const art = artifactAct(tool);
  if (art) {
    const name = field("title") || field("artifact");
    if (art === "make") return name ? `Making ${cut(name, 44)}` : "Making an artifact";
    if (art === "edit") return name ? `Changing ${cut(name, 44)}` : "Changing an artifact";
    if (art === "note") return name ? `Writing a note on ${cut(name, 36)}` : "Writing a note";
    return "";
  }
  if (tool === "Write") return file() ? `Writing ${cut(file(), 48)}` : "Writing a file";
  if (tool === "Edit" || tool === "MultiEdit" || tool === "NotebookEdit") return file() ? `Writing a change to ${cut(file(), 40)}` : "Writing a change";
  if (tool === "Bash" || tool === "PowerShell") return "Writing a command";
  if (tool === "TodoWrite") return "Updating its plan";
  if (tool === "ExitPlanMode") return "Writing its plan";
  return "";
}

/** A change a tool is still writing to these files, in words: "Writing a change to cart.ts", "Writing changes to 3 files". */
export function draftingFiles(paths: readonly string[]): string {
  const names = [...new Set(paths.map((p) => p.split(/[\\/]/).filter(Boolean).pop() ?? "").filter(Boolean))];
  if (names.length > 1) return `Writing changes to ${names.length} files`;
  return names[0] ? `Writing a change to ${cut(names[0], 40)}` : "Writing a change";
}

/**
 * A command as the part worth reading on a working line (Arun, 2026-12-15: "show what is being ran or done"): its first line, without
 * the `cd <folder> &&` in front, the `FOO=1` settings before it, or the `2>&1 | tail -40` after it. "cd app && CI=1 npm test 2>&1 |
 * tail -n 40" is "npm test".
 */
export function commandGist(cmd: string): string {
  const lines = unwrapShell(cmd).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // Its first line that runs something: not a line that only moves to a folder, sets the shell's options, sets a variable or is a comment.
  let c = lines.find((l) => !SETUP_LINE.test(l)) ?? lines[0] ?? "";
  for (let i = 0; i < 6; i++) {
    const was = c;
    c = c
      .replace(/^(?:cd|pushd|Set-Location)\s+(?:\/d\s+)?(?:"[^"]*"|'[^']*'|\S+?)\s*(?:&&|;)\s*/i, "")
      .replace(/^(?:export\s+)?[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s;&]*)\s*(?:&&|;)\s*/, "")
      .replace(/^set\s+[-+][a-z]+(?:\s+\w+)?\s*(?:&&|;)\s*/, "")
      .replace(/^(?:[A-Z_][A-Z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/, "");
    if (c === was) break;
  }
  c = c
    .replace(/\s+2>&1\b/g, "")
    .replace(/\s+[12&]?>\s*\/dev\/null\b/g, "")
    .replace(/(?:\s*\|\s*(?:tail|head)(?:\s+-n)?(?:\s+-?\d+)?\s*)+$/, "")
    // `git -C <folder>`: the folder says nothing a row has room for.
    .replace(/^git\s+-C\s+(?:"[^"]*"|'[^']*'|\S+)\s+/, "git ");
  return shortPaths(c.replace(/\s+/g, " ").trim()) || cmd.trim();
}

/** A line of a script that only sets up: a cd, the shell's options, a variable, a comment. */
const SETUP_LINE = /^(?:(?:cd|pushd|Set-Location)\s+(?:\/d\s+)?(?:"[^"]*"|'[^']*'|\S+)|set\s+[-+][a-z]+(?:\s+\w+)?|(?:export\s+)?[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)|#.*)\s*;?$/i;

/** `/bin/zsh -lc "…"`, `bash -c '…'`, `pwsh -Command "…"` (Codex runs each command so): the command inside. */
function unwrapShell(cmd: string): string {
  const m = /^\s*(?:\S*[\\/])?(?:ba|z|da)?sh(?:\.exe)?\s+-[a-z]*c\s+(["'])([\s\S]*)\1\s*$/i.exec(cmd) ?? /^\s*(?:\S*[\\/])?(?:pwsh|powershell)(?:\.exe)?\s+(?:-NoProfile\s+)?-(?:c|Command)\s+(["'])([\s\S]*)\1\s*$/i.exec(cmd);
  if (!m) return cmd;
  // Inside double quotes the shell reads \" as ", and '"'"' is how a single quote is said inside single ones.
  return m[1] === '"' ? m[2]!.replace(/\\(["\\$`])/g, "$1") : m[2]!.replace(/'"'"'/g, "'");
}

/**
 * A path from the top of the disk (/Users/…, ~/…, C:\…) as its last two parts: "/Users/a/app/src/cart.ts" is "src/cart.ts"; a deep
 * path from here to a file the same (".venv/lib/python3.12/site-packages/mlx_lm/tuner/trainer.py" is "tuner/trainer.py"), but not an
 * address that isn't a file ("repos/acme/shop/releases/tags/v1"). The program itself by its name: "~/.cargo/bin/cargo" is "cargo".
 */
function shortPaths(c: string): string {
  const seg = `[^\\s"'\\\\/;|&()]`;
  const deep = new RegExp(`(^|[\\s"'=(])((?:[A-Za-z]:[\\\\/]|~[\\\\/]|\\/)(?:${seg}+[\\\\/]){2,}${seg}*|(?:${seg}+[\\\\/]){3,}${seg}*\\.[A-Za-z]\\w{0,5})(?=$|[\\s"';|&()])`, "g");
  const out = c.replace(deep, (_m, pre: string, p: string) => {
    const sep = p.includes("\\") && !p.includes("/") ? "\\" : "/";
    return `${pre}${p.split(/[\\/]/).filter(Boolean).slice(-2).join(sep)}`;
  });
  return out.replace(/^(?:sudo\s+)?\S*[\\/](?=[\w.-]+(?:\s|$))/, (m) => (m.startsWith("sudo") ? "sudo " : ""));
}

/** A command's parts between `&&`, `||`, `;` and `|`, read outside its quotes: `grep "a\|b" x | head` is one command and a pipe. */
function chainParts(c: string): string[] {
  const out: string[] = [];
  let q = "";
  let at = 0;
  for (let i = 0; i < c.length; i++) {
    const ch = c[i]!;
    if (ch === "\\" && q !== "'") {
      i++;
      continue;
    }
    if (q) {
      if (ch === q) q = "";
      continue;
    }
    if (ch === '"' || ch === "'") q = ch;
    else if (ch === ";" || ch === "|" || (ch === "&" && c[i + 1] === "&")) {
      out.push(c.slice(at, i));
      if ((ch === "|" || ch === "&") && c[i + 1] === ch) i++;
      at = i + 1;
    }
  }
  out.push(c.slice(at));
  return out.map((s) => s.trim()).filter(Boolean);
}

/**
 * A command that reads as code, not words, once cut to a line (Arun, 2026-12-16, of "Running for f in src/client/handsfree.ts
 * src/client/HandsFreeStrip…": "this is being cutoff... it doesnt look good"): a loop or test, several lines, a subshell or
 * `$(…)`, a here-doc, or more than the line holds.
 */
export function scripty(cmd: string, room = 48): boolean {
  const g = commandGist(cmd);
  return g.length > room || /^(for|while|until|if|case|function)\b|^[({]|\$\(|<<|`/.test(g) || cmd.trim().split(/\r?\n/).filter((l) => l.trim()).length > 1;
}

/** Cut at the last whole word that fits, never mid-word: "src/client/HandsFreeStrip…" reads as a fault, "Map the imports…" doesn't. */
export function wordCut(s: string, n: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= n) return t;
  const head = t.slice(0, n - 1);
  const at = head.lastIndexOf(" ");
  // One long token (a file name, a path): cut where its own parts meet ("drafts-first…", "python3.12/site…"), not mid-part.
  const part = Math.max(head.lastIndexOf("/"), head.lastIndexOf("\\"), head.lastIndexOf("-"), head.lastIndexOf("_"), head.lastIndexOf("."));
  const end = at > n * 0.5 ? at : part > n * 0.5 ? part : head.length;
  return `${head.slice(0, end).replace(/[\s,;:&|_./\\-]+$/, "")}…`;
}

/**
 * A shell call said on a working line: "Running npm test" while the command reads well; otherwise the tool's own words for it
 * (Claude Code's `description`, "Map imports of the hands-free modules"), and without those, the command's first word ("Running a
 * git script"), never a cut-off loop.
 */
export function runWords(cmd: string, about?: string, room = 48, lead = "Running"): string {
  const words = (about ?? "").replace(/\s+/g, " ").trim().replace(/\.$/, "");
  if (!cmd.trim()) return words ? wordCut(words.charAt(0).toUpperCase() + words.slice(1), room + lead.length + 1) : `${lead} a command`;
  if (!scripty(cmd, room)) return `${lead} ${commandGist(cmd)}`;
  if (words) return wordCut(words.charAt(0).toUpperCase() + words.slice(1), room + lead.length + 1);
  // Its lines read as one, so a loop whose `do` has a line of its own reads as the one-line loop does.
  const flat = unwrapShell(cmd).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).join("; ").replace(/\b(do|then|else)\s*;\s*/g, "$1 ");
  const g = commandGist(flat);
  const body = g.match(/^(?:for|while|until)\b.*?;\s*do\s+(.+)/)?.[1] ?? g.match(/^if\b.*?;\s*then\s+(.+)/)?.[1] ?? g.replace(/^[({]\s*/, "");
  const first = commandGist(chainParts(body)[0] ?? "");
  const code = /^(for|while|until|if|case|function|echo|printf|do|done|then|fi|true|false)\b|\$\(|`/;
  if (first && first.length <= room && !code.test(first)) return `${lead} ${first}`;
  // One long plain command (no loop, chain, here-doc or code of its own): its words, cut at a word.
  if (body === g && chainParts(g).length === 1 && !code.test(g) && !/<<|\s-[ec]\s+['"]/.test(g)) return `${lead} ${wordCut(g, room)}`;
  const tool = (body.match(/^(?:sudo\s+)?([a-z][\w.-]*)/i)?.[1] ?? "").toLowerCase();
  return tool && tool.length <= 16 && !code.test(tool) ? `${lead} a ${tool} script` : `${lead} a script`;
}

/**
 * What an agent is thinking about, in a line, from its thinking as it streams (Arun, 2026-12-15: "give the working states more info …
 * rather than just getting started"): Codex's summaries head each thought in bold ("**Checking the cart totals**"), so the last head;
 * otherwise the last sentence it has finished, never the one still coming, so the line changes a sentence at a time. "" before one.
 */
export function thoughtLine(reasoning: string, max = 90): string {
  const tail = reasoning.length > 2000 ? reasoning.slice(-2000) : reasoning;
  const heads = [...tail.matchAll(/\*\*([^*\n]{4,120})\*\*/g)];
  const plain = (s: string) => s.replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim().replace(/[.:]$/, "");
  if (heads.length) return cut(plain(heads.at(-1)![1]!), max);
  // Sentences it has finished: each ends in . ! or ? with a space after it ("format.js" is no end), or a blank line after it; the last
  // piece is still coming.
  const done = tail.split(/(?<=[.!?])\s+|\n\s*\n/).slice(0, -1);
  for (let i = done.length - 1; i >= 0; i--) {
    const s = plain(done[i]!);
    if (s.length >= 12 && /[a-z]/i.test(s)) return cut(s, max);
  }
  return "";
}

/** "4m", "1h 5m": how long something has been quiet, rounded down so it never says more than it knows. */
export function quietFor(since: number, now = Date.now()): string {
  const m = Math.floor((now - since) / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 && h < 10 ? `${h}h ${m % 60}m` : `${h}h`;
}

/** How long a run has been going, counted up in place: "14s", "2m 14s", "1h 5m" (the board's cards, the sidebar's working rows). */
export function runClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/**
 * What a session's agent at work is doing, in the words a row says it ("Editing Sidebar.tsx", "Writing its answer"), from its crew
 * (attention.ts crewOf): the first working agent with a step under way, else the first working one where it is between steps. Null
 * when none is working.
 */
export function workingStep(agents: readonly { state: string; doing?: { name: string; target?: string }; phase?: LivePhase }[] | undefined): string | null {
  const a = agents?.find((x) => x.state === "working" && x.doing) ?? agents?.find((x) => x.state === "working");
  return a ? liveWords(a) : null;
}

/** Which of the artifacts' tools (artifacts.ts) a tool is, by its name as any coding tool gives it ("mcp__friday__edit_artifact"). */
export function artifactAct(tool: string): "make" | "edit" | "note" | "read" | "list" | null {
  const m = /(?:^|__|\.|\/)(make|edit|note|read)_artifact$/i.exec(tool) ?? /(?:^|__|\.|\/)(list)_artifacts$/i.exec(tool);
  if (!m && /(?:^|__|\.|\/)update_table$/i.test(tool)) return "edit";
  return m ? (m[1]!.toLowerCase() as "make" | "edit" | "note" | "read" | "list") : null;
}

/**
 * An artifact a mate is writing into right now, from the part of its tool call streamed so far, for its pointer in the Work panel
 * (Arun, 2026-11-30: "agent cursors... crews can work together on this"): which artifact (`ref`, its id or title), the passage it
 * is changing once quoted whole (`find`), and the end of what it is typing (`typing`), letter by letter as it comes.
 */
export interface ArtifactDraft {
  act: "make" | "edit" | "note";
  ref: string;
  /** Making one: its kind, once said. */
  kind?: string;
  find?: string;
  typing?: string;
  /** A table's cell it is setting (update_table): its row (number or first cell) and column. */
  cell?: { row: string; column: string };
  /**
   * What it is making or changing drawn as the thing itself while it streams (Arun, 2026-11-30: "show the agents actually working
   * and components appearing real time instead of just code being written"; client/work-live.tsx): a table's view as it will open
   * (making one), the edits already written out whole, the one under way in full (`replace`, still coming while `open`), or the
   * whole of it written anew (`content`).
   */
  view?: { view?: string; groupBy?: string; dateCol?: string; chart?: { x?: string; y?: string[]; type?: string } };
  edits?: { find: string; replace: string }[];
  replace?: string;
  open?: boolean;
  content?: string;
}

/** How much of what it is making or writing anew is carried with each draft: a page or a canvas whole, as the summary's head is (artifacts.ts). */
export const DRAFT_MAX = 120_000;

/** A string field's value in partial JSON: whole, or as far as it has come (`open` true), or null when its key hasn't come yet. */
export function partialString(json: string, key: string, from = 0): { value: string; open: boolean; end: number } | null {
  const re = new RegExp(`"${key}"\\s*:\\s*"`, "g");
  re.lastIndex = from;
  let m: RegExpExecArray | null = null;
  for (let x = re.exec(json); x; x = re.exec(json)) m = x;
  if (!m) return null;
  let i = m.index + m[0].length;
  let raw = "";
  for (; i < json.length; i++) {
    const c = json[i]!;
    if (c === "\\") {
      if (i + 1 >= json.length) break;
      raw += c + json[i + 1];
      i++;
      continue;
    }
    if (c === '"') {
      try {
        return { value: JSON.parse(`"${raw}"`) as string, open: false, end: i };
      } catch {
        return null;
      }
    }
    raw += c;
  }
  // Unfinished: an escape cut in half is dropped, the rest read as it is.
  const safe = raw.replace(/\\u[0-9a-fA-F]{0,3}$/, "").replace(/\\$/, "");
  try {
    return { value: JSON.parse(`"${safe}"`) as string, open: true, end: json.length };
  } catch {
    return null;
  }
}

/** What a mate is writing into an artifact, from its streamed call (null when it isn't one, or hasn't named it yet). */
export function artifactDraft(tool: string, partial: string): ArtifactDraft | null {
  const act = artifactAct(tool);
  if (act !== "make" && act !== "edit" && act !== "note") return null;
  const ref = partialString(partial, act === "make" ? "title" : "artifact");
  if (!ref || ref.open || !ref.value.trim()) return null;
  const tail = (s: string) => (s.length > 600 ? s.slice(-600) : s);
  if (act === "make") {
    const c = partialString(partial, "content");
    const k = partialString(partial, "kind");
    // A table's view, as it will open: its kind of view and what it groups, dates or charts by.
    const v = partialString(partial, "view");
    const g = partialString(partial, "groupBy");
    const dc = partialString(partial, "dateCol");
    // (Its chart's columns are read in live-draft.ts withDraftParts, which the runner adds: this module loads with every page.)
    const view = {
      ...(v && !v.open ? { view: v.value } : {}),
      ...(g && !g.open ? { groupBy: g.value } : {}),
      ...(dc && !dc.open ? { dateCol: dc.value } : {}),
    };
    // The whole of it so far, not its tail: it is drawn as it will read, from the top (Work.tsx, work-live.tsx).
    return { act, ref: ref.value, ...(k && !k.open ? { kind: k.value } : {}), ...(c ? { typing: c.value.length > DRAFT_MAX ? c.value.slice(0, DRAFT_MAX) : c.value } : {}), ...(Object.keys(view).length ? { view } : {}) };
  }
  if (act === "note") {
    const q = partialString(partial, "quote");
    const t = partialString(partial, "text");
    return { act, ref: ref.value, ...(q && !q.open ? { find: q.value } : {}), ...(t ? { typing: tail(t.value) } : {}) };
  }
  // A table's cells: the last one named whole, and its value so far.
  if (/update_table$/i.test(tool)) {
    const row = partialString(partial, "row");
    const col = partialString(partial, "column");
    const v = partialString(partial, "value");
    return { act, ref: ref.value, ...(row && col && !row.open && !col.open ? { cell: { row: row.value, column: col.value } } : {}), ...(v ? { typing: tail(v.value) } : {}) };
  }
  // An edit: the last passage quoted whole, and what is replacing it so far; the ones before it whole, to be drawn landed.
  const f = partialString(partial, "find");
  if (f && !f.open) {
    const r = partialString(partial, "replace", f.end);
    // (The edits before it, whole, are read in live-draft.ts withDraftParts, which the runner adds.)
    return { act, ref: ref.value, find: f.value, ...(r ? { typing: tail(r.value), replace: r.value.length > DRAFT_MAX ? r.value.slice(0, DRAFT_MAX) : r.value, open: r.open } : {}) };
  }
  const c = partialString(partial, "content");
  return { act, ref: ref.value, ...(c ? { typing: tail(c.value), content: c.value.length > DRAFT_MAX ? c.value.slice(0, DRAFT_MAX) : c.value } : {}) };
}
