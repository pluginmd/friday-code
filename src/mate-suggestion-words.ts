/**
 * What the suggestion card says, apart from mate-suggestions.ts (which reads files) so the client can carry these few lines and not
 * the server's code (spec 28, behaviour 2).
 */
export type SuggestionKind = "routine" | "wake" | "fact" | "lesson" | "skill" | "rule" | "change" | "offer";
export type SuggestionState = "open" | "added" | "dismissed" | "expired";

/** What the card's button says, by kind. */
export const SUGGESTION_ACT: Record<SuggestionKind, string> = { routine: "Add", wake: "Add", fact: "Save", lesson: "Keep", skill: "Keep", rule: "Add", change: "Update", offer: "Go ahead" };
/** The card's head, by kind (mock 02). */
export const SUGGESTION_HEAD: Record<SuggestionKind, string> = { routine: "Suggested routine", wake: "Suggested wake", fact: "Save to memory?", lesson: "Lesson", skill: "Suggested skill", rule: "Suggested rule", change: "Suggested change", offer: "Take this on?" };

/** How long "Not now" holds: the same suggestion isn't offered again before. */
export const COOLDOWN_MS = 14 * 86_400_000;
/** A suggestion nobody answered in this long goes stale: it is Expired, and may be offered again. */
export const EXPIRE_MS = 7 * 86_400_000;

/** Ask before saving facts: never, about people and money (the default), always (mate-suggestions.ts factNeedsAsk). */
export type FactsAsk = "never" | "people" | "always";
export const FACTS_ASK_DEFAULT: FactsAsk = "people";
export const factsAskOf = (t: { factsAsk?: FactsAsk }): FactsAsk => t.factsAsk ?? FACTS_ASK_DEFAULT;
