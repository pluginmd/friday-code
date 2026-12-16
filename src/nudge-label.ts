/**
 * What one of Friday's own messages to a coding tool was, as the one quiet line the chat shows for it (client/activity/notices.tsx
 * SystemAsk, Tui.tsx), with its full text a press away. Every Friday message that wasn't one of a few named kinds read "Friday asked
 * the agent to carry on": a failed check, a steer off a loop, a retry after an error and a real carry-on all looked alike, and all
 * read as Friday pushing finished work on (session engine audit, 2026-12-14). Pure, for the page and the server alike.
 */
export function nudgeLabel(text: string, o: { keepGoing?: boolean } = {}): string {
  const t = text.trim();
  if (t.startsWith("[Friday] Before you finish:")) return "Friday checked it got to what you sent mid-task";
  if (t.startsWith("Keep going: the task isn't done yet")) return "Friday sent it back: the task isn't done yet";
  if (t.startsWith("[Friday] The person is away, so nobody will answer")) return "Friday answered for you while you're away: use the recommended option";
  if (/^\[Friday\] You said .*, but `/.test(t) || t.startsWith("[Friday] Friday ran `")) return "Friday sent back a check that failed";
  if (t.startsWith("[Friday] Nothing has happened on your turn")) return "Friday checked on a quiet turn";
  if (/^\[Friday\] You (was refused|ran `|edited `|did `|saw `)/.test(t)) return "Friday steered it off a step it kept repeating";
  if (/^\[Friday\] Your last turn stopped on an error/.test(t)) return "Friday tried the turn again after an error";
  if (/^\[Friday\] Your (tool hit a short rate limit|usage limit has (reset|lifted))/.test(t)) return "Friday carried the turn on after a usage limit";
  if (t.startsWith("Continue where you left off. Your last turn was cut short")) return "Friday carried on a turn cut short by a restart";
  // A wake it set going off (agent-mesh wakeNote, 2026-12-16): what happened, as the note's first sentence says it.
  const woke = /^\[Friday\] Woken: (.+?)\.?(?= You said you'd:| Your last turn ended waiting:|\n|$)/.exec(t);
  if (woke) return `Friday woke it: ${woke[1]}`;
  // A parent told about its linked threads (app.ts split.act, groups.ts): what about, in the line itself, never a bare "a note".
  if (t.startsWith("[Friday] The person started the linked threads")) return "Friday told it the linked threads started";
  const cross = /^\[Friday\] Linked thread "(.+?)"(?: \[id [^\]]+\])? changed (\S+)/.exec(t);
  if (cross) return `Friday told it "${cross[1]}" changed ${cross[2]!.replace(/,$/, "")}`;
  const twice = /^\[Friday\] Linked thread "(.+?)"(?: \[id [^\]]+\])? failed its checks twice/.exec(t);
  if (twice) return `Friday asked it for a hint: "${twice[1]}" failed its checks twice`;
  if (/^\[Friday\] Linked threads? ended:/.test(t)) return "Friday told it a linked thread ended";
  // Two linked threads changed one file while one still works (groups.ts settleText): which file, and whose.
  const both = /^\[Friday\] Linked threads both changed the same file:\n- (\S+): "(.+?)" \[id [^\]]+\] and "(.+?)"/.exec(t);
  if (both) return `Friday asked it how ${both[1]!.replace(/:$/, "")} fits: "${both[2]}" and "${both[3]}" both changed it`;
  const settle = /^\[Friday\] Bringing the threads together, (\S+) conflicts/.exec(t);
  if (settle) return `Friday asked it to settle ${settle[1]}`;
  if (t.startsWith("[Friday] You said this was done, so Friday ran the project's checks")) return "Friday sent back a check that failed";
  // A file claim in a shared worktree (groups.ts claimText): which file and whose, in the line itself.
  const claim = /^\[Friday\] (\S+) is being changed by the linked thread "(.+?)"/.exec(t);
  if (claim) return `Friday told it ${claim[1]} is being changed by "${claim[2]}"`;
  const m = /^Keep going: (.+?)\. Nobody asked you to stop/s.exec(t);
  if (m) return `Friday asked it to carry on: ${reasons(m[1]!)}`;
  if (o.keepGoing) return "Friday asked it to carry on";
  // Any other: its own first sentence, rather than a bare "sent the agent a note" that said nothing (Arun, 2026-12-16).
  const said = t.replace(/^\[Friday\]\s*/, "").split(/(?<=[.!?:])\s|\n/)[0]!.replace(/[.:]$/, "").trim();
  return said && t.startsWith("[Friday]") ? `Friday: ${said.length > 90 ? `${said.slice(0, 89).trimEnd()}…` : said}` : "Friday sent the agent a note";
}

/** keep-going.ts's reasons, said about the agent rather than to it, the first one only. */
function reasons(why: string): string {
  const first = why.split("; ")[0]!.trim();
  const plan = /^your plan still has (\d+) steps? open$/.exec(first);
  if (plan) return `its plan has ${plan[1]} step${plan[1] === "1" ? "" : "s"} open`;
  if (first.startsWith("you asked whether to go on")) return "it asked whether to go on";
  if (first.startsWith("you said what you would do next")) return "it said what it would do next, then stopped";
  if (first.startsWith("you said the task is only partly done")) return "it said the task is only partly done";
  const board = /^the board task "(.+)" isn't finished/.exec(first);
  if (board) return `the board task "${board[1]}" isn't marked finished`;
  return first;
}
