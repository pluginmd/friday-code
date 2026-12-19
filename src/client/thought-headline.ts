/**
 * The agent's thought as a headline for the one-line status over a working turn (run-line.tsx; Arun, 2026-12-18: the line was cut
 * off mid-sentence, "how can we design this better so it doesnt get cutoff"). The thought is its last finished sentence, said in the
 * first person with its reason ("I'm checking whether X, since Y"); the line keeps what it is doing ("Checking whether X"): its first
 * sentence, without the opener ("I'm", "Let me") or the reason (", since", " because"), cut at a whole word past MAX characters.
 * The whole thought stays on the line's hover. Pure, so it is tested on its own.
 */
const MAX = 72;
const OPENER = /^(?:(?:now|next|okay|ok|alright|so|first|then),?\s+)?(?:i'm going to|i am going to|i'm|i am|i'll|i will|i should|we should|let me|i need to|we need to|i want to)\s+/i;
// A reason after a comma, or one of the unmistakable ones without it; never at the start, so a thought that is only a reason stays.
const REASON = /(?:,\s*(?:since|because|so that|so|which|as|in case|to make sure|in order to)|\s+(?:because|so that|to make sure|to see|in order to))\s.*$/i;

export function headlineOf(thought: string): string {
  let t = thought.replace(/\s+/g, " ").trim();
  if (!t) return "";
  // Its first sentence: a stop or colon followed by a space (or the end), so "app.ts" and "v1.2" stay whole.
  t = t.split(/[.!?:](?:\s|$)/)[0]!.trim();
  t = t.replace(OPENER, "");
  const cut = t.replace(REASON, "");
  if (cut.trim()) t = cut;
  t = t.replace(/[\s,;.!?:]+$/, "");
  if (t.length > MAX) {
    const at = t.lastIndexOf(" ", MAX);
    t = `${t.slice(0, at > 0 ? at : MAX).replace(/[\s,;]+$/, "")}…`;
  }
  return t ? t[0]!.toUpperCase() + t.slice(1) : t;
}
