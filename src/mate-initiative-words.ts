/**
 * When a crew mate speaks up, and what it says about it (spec 28, behaviour 1), apart from mate-initiative.ts (which reads files and
 * asks a model) so the client carries these few lines and not the server's code.
 */
export type Initiative = "asked" | "needs" | "offers";

/** A new mate writes first only when something needs the person; an old record with none reads the same, which is today's quiet. */
export const INITIATIVE_DEFAULT: Initiative = "needs";
export const initiativeOf = (t: { initiative?: Initiative }): Initiative => t.initiative ?? INITIATIVE_DEFAULT;
export const cleanInitiative = (v: unknown): Initiative | undefined => (v === "asked" || v === "needs" || v === "offers" ? v : undefined);

/** The three choices' names (mock 08), for the row on the mate's page. */
export const INITIATIVE_NAMES: Record<Initiative, string> = { asked: "Only when asked", needs: "When something needs me", offers: "Offers work too" };
/** The one line under each, on the page that sets it. */
export const INITIATIVE_BLURBS: Record<Initiative, (name: string) => string> = {
  asked: (n) => `${n} waits for you. It answers, and never starts a chat on its own.`,
  needs: (n) => `${n} writes first when a task fails, a deadline is close, or it needs your go-ahead.`,
  offers: (n) => `${n} also suggests things worth doing, like a routine for something you keep repeating.`,
};

/** Notes (and offers) one mate may post in a day. */
export const NOTES_PER_DAY = 6;
/** How often the check-in looks while the person is at the computer, and while they are away. */
export const LOOK_EVERY_MS = 30 * 60_000;
export const LOOK_EVERY_AWAY_MS = 60 * 60_000;
/** A mate is told it has learned enough to offer work after this long. */
export const OFFERS_HINT_AFTER_MS = 3 * 86_400_000;
/** The same, for a test that can't wait three days (FRIDAY_INITIATIVE_LOOK_MS, FRIDAY_INITIATIVE_HINT_MS). */
export const lookEveryMs = (present: boolean): number => (Number(process.env.FRIDAY_INITIATIVE_LOOK_MS) > 0 ? Number(process.env.FRIDAY_INITIATIVE_LOOK_MS) : present ? LOOK_EVERY_MS : LOOK_EVERY_AWAY_MS);
export const hintAfterMs = (): number => (Number(process.env.FRIDAY_INITIATIVE_HINT_MS) > 0 ? Number(process.env.FRIDAY_INITIATIVE_HINT_MS) : OFFERS_HINT_AFTER_MS);
