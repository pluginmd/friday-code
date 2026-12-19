// Cut by what a reader sees as one character, never inside an emoji: "newsletter \ud83d…" was half of one (QA, 2026-10-28; Arun:
// "TEST EVERYTHING… EVERY INTERACTION, EVERY VISUAL").
const graphemes = (t: string): string[] => (typeof Intl !== "undefined" && "Segmenter" in Intl ? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(t), (g) => g.segment) : Array.from(t));
export const clip = (s: string, n: number): string => {
  const t = s.replace(/\s+/g, " ").trim();
  const g = graphemes(t);
  return g.length > n ? `${g.slice(0, n - 1).join("")}…` : t;
};
