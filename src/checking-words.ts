/**
 * Checking's words and clock (checking-now.ts says when a thread is being checked): kept apart, with nothing imported, so the sidebar
 * and the first screen take only these few lines, not the check reading behind them (client-bundle budget).
 */
export interface CheckingNow {
  /** Friday's own check of the turn, or the agent's own test run. */
  by: "friday" | "agent";
  /** When it began, for the clock. */
  since: number;
  /** What runs, in words: its command or its description ("Run full test suite"). */
  what: string;
}

/** The word for it everywhere, with its clock: "Checking · 0:42". */
export function checkingWord(c: CheckingNow, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - c.since) / 1000));
  const clock = s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return `Checking · ${clock}`;
}

/** Its tooltip: what runs, plainly. */
export function checkingTitle(c: CheckingNow): string {
  return c.by === "agent" ? `Running ${c.what || "its tests"}` : c.what ? `Friday is checking its work: ${c.what}` : "Friday is checking its work";
}
