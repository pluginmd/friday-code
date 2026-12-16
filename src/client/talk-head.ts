/**
 * The head of a folded stretch of the agents' talk (Teammates.tsx TalkGroup, Arun 2026-12-15 picked mock A: "one card, result first"):
 * what kind of message it is, the thread it is about, and how it came out, read from its words, so the line leads with those
 * instead of a sentence cut off at the edge. Nothing found, and the line is who said it and their words, as before.
 */
export interface TalkHead {
  /** What kind of message: "Overlap check". Null when it is just talk. */
  kind: string | null;
  /** The thread it is about, named in quotes in it: "Detection gaps (run 2)". */
  about: string | null;
  /** How it came out, for the badge: green for nothing to do, amber for something to settle. */
  result: { text: string; tone: "success" | "warning" } | null;
  /** The words left to show after what the head already says. */
  rest: string;
}

const QUOTED = /[“"]([^”"]{2,80})[”"]/;
const OVERLAP = /\boverlap|\bboth changed\b|\bthe same (file|lines)\b/i;
const FITS = /\bno (conflict|clash|overlap)s?\b|\bfit(s)? (together|fine|cleanly)\b|\bchanges fit\b|\bdon'?t (clash|conflict)\b|\bnothing to (change|settle|fix)\b|\bcompatible\b/i;
const CLASH = /\bconflict|\bclash|\bsettle\b|\bkeep (yours|theirs|its|both)\b/i;

/** The first sentence, and what follows it. */
function firstSentence(text: string): [string, string] {
  const m = text.match(/^(.+?[.!?])(\s+|$)([\s\S]*)$/);
  return m ? [m[1]!, m[3]!.trim()] : [text, ""];
}

export function talkHead(text: string): TalkHead {
  const t = text.replace(/\s+/g, " ").trim();
  const about = t.match(QUOTED)?.[1]?.trim() ?? null;
  if (OVERLAP.test(t)) {
    const [, after] = firstSentence(t);
    const result = FITS.test(t) ? { text: "No conflict", tone: "success" as const } : CLASH.test(t) ? { text: "To settle", tone: "warning" as const } : null;
    return { kind: "Overlap check", about, result, rest: after || t };
  }
  return { kind: null, about: null, result: null, rest: t };
}
