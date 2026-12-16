/** The thread's driver changed (driver.swapped, spec 31): one quiet line, "Codex took over from Claude Code: usage limit". */
export const SWAP_WHY: Record<string, string> = { limit: "usage limit", "signed-out": "signed out", safeguards: "its provider's safeguards", switch: "it kept missing", person: "you picked it" };
export const swapLine = (b: { fromName: string; toName: string; why: string }) => `${b.toName} took over from ${b.fromName}: ${SWAP_WHY[b.why] ?? b.why}`;
