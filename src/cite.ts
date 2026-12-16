/**
 * Quote, Cite and Side chat on a selection (Arun's brief, 2026-12-13; the idea, not the code, is from T3 Code's selection
 * toolbar, MIT: select words in a reply or lines in a file, and put them in the box or ask about them).
 *
 * Pure on purpose: the page works out what was selected and where it came from (client/cite-pick.ts), this turns that into the
 * text that goes in the box, the small question the side chat asks, and the note that comes back. Nothing here reads a disk,
 * the page or a model.
 */

/** Where a selection came from. */
export type CiteSource =
  /** Words in a reply or message in the feed: `seq` is the event's number in the session, `who` the agent's or person's name. */
  | { kind: "message"; seq: number; who?: string }
  /** Lines of a file, 1-based and inclusive. */
  | { kind: "file"; path: string; from: number; to: number }
  /** Lines of a change, by the line numbers the file has now. */
  | { kind: "diff"; path: string; from: number; to: number };

export interface Picked {
  source: CiteSource;
  text: string;
}

/** The most a selection carries into the box or a question: a whole file selected by accident is cut, and said so. */
export const MAX_PICKED = 6000;
export const MAX_QUESTION = 2000;
export const MAX_TURNS = 8;
/** What a cite of a reply keeps of it: enough for the agent to find the place, not the whole of it. */
const CITE_EXCERPT = 90;

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** A selection with its edges trimmed and a runaway one cut, with the cut said. */
export function clampPicked(text: string, max = MAX_PICKED): { text: string; cut: boolean } {
  const t = text.replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "");
  return t.length > max ? { text: `${t.slice(0, max)}\n...`, cut: true } : { text: t, cut: false };
}

/** "12-18", or "12" for one line. */
const range = (from: number, to: number) => (to > from ? `${from}-${to}` : `${from}`);

/** The place, as a person reads it: "src/a.ts:12-18", "the change to src/a.ts:12-18", "Claude's reply". */
export function sourceLabel(s: CiteSource): string {
  if (s.kind === "file") return `${s.path}:${range(s.from, s.to)}`;
  if (s.kind === "diff") return `the change to ${s.path}:${range(s.from, s.to)}`;
  return s.who ? `${s.who}'s message` : "an earlier message";
}

const LANGUAGE: Record<string, string> = { ts: "ts", tsx: "tsx", js: "js", jsx: "jsx", mjs: "js", cjs: "js", json: "json", css: "css", html: "html", md: "md", py: "python", rs: "rust", go: "go", sh: "sh", yml: "yaml", yaml: "yaml", swift: "swift", java: "java", rb: "ruby", sql: "sql" };
const languageOf = (path: string) => LANGUAGE[path.split(".").pop()?.toLowerCase() ?? ""] ?? "";

/** A fence longer than any run of backticks inside the text, so a quoted fence can't end the quote early. */
function fenceFor(text: string): string {
  let longest = 2;
  for (const m of text.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  return "`".repeat(longest + 1);
}

/**
 * Quote: the words themselves, with their place, for the box. A reply is a block quote; code keeps its lines in a fence. It ends
 * on a blank line, so what the person types next is under it.
 */
export function formatQuote(p: Picked): string {
  const { text, cut } = clampPicked(p.text);
  if (!text) return "";
  const tail = cut ? "\n(cut short)" : "";
  if (p.source.kind === "message") {
    const lead = p.source.who ? `${p.source.who} said:` : "Earlier:";
    return `${lead}\n${text.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n")}${tail}\n\n`;
  }
  const fence = fenceFor(text);
  return `From ${sourceLabel(p.source)}:\n${fence}${languageOf(p.source.path)}\n${text}\n${fence}${tail}\n\n`;
}

/**
 * Cite: a pointer, not the words. A file's lines are named by path and range (the agent reads them itself, for a handful of
 * tokens); a reply, which the agent can't look up by number, keeps the start of what was picked. Ends on a space, to be
 * written on from.
 */
export function formatCite(p: Picked): string {
  const { text } = clampPicked(p.text);
  if (!text) return "";
  if (p.source.kind === "file") return `\`${p.source.path}:${range(p.source.from, p.source.to)}\` `;
  if (p.source.kind === "diff") return `\`${p.source.path}:${range(p.source.from, p.source.to)}\` (in the change) `;
  const flat = squash(text);
  const excerpt = flat.length > CITE_EXCERPT ? `${flat.slice(0, CITE_EXCERPT).trimEnd()}...` : flat;
  return `[${p.source.who ? `${p.source.who}'s message` : "earlier message"}: "${excerpt}"] `;
}

/** One question and its answer in a side chat. */
export interface Turn {
  q: string;
  a: string;
}

/** What a side chat is told: only the selection and a little around it, never the session. */
export interface SideChatInput {
  picked: Picked;
  /** The reply the words are from, or the lines around the picked ones, when the page had it. */
  around?: string;
  turns: Turn[];
  question: string;
}

export const SIDE_SYSTEM = `You answer a quick side question about words someone picked from their coding session: a reply from an agent, or lines of a file or a change.

Answer the question directly in a few short sentences. Use only what you are shown; if it is not enough, say what is missing in one line. Do not suggest running anything, do not offer to change files, and do not repeat the question. This is a note beside the session, so the agent working in it will not see it unless the person passes it on.`;

/** The side chat's whole prompt: the picked words, what is around them, the turns so far and the new question. */
export function sideChatPrompt(i: SideChatInput): { system: string; prompt: string } {
  const picked = clampPicked(i.picked.text).text;
  const around = i.around ? clampPicked(i.around, 4000).text : "";
  const parts = [`Picked from ${sourceLabel(i.picked.source)}:`, `<picked>\n${picked}\n</picked>`];
  if (around && around !== picked) parts.push(`Around it:\n<around>\n${around}\n</around>`);
  for (const t of i.turns.slice(-MAX_TURNS)) parts.push(`Question: ${t.q.slice(0, MAX_QUESTION)}\nAnswer: ${t.a.slice(0, 3000)}`);
  parts.push(`Question: ${i.question.slice(0, MAX_QUESTION)}`);
  return { system: SIDE_SYSTEM, prompt: parts.join("\n\n") };
}

/**
 * Sent back: the side chat as a note for the main box, so the agent hears it only when the person sends it. The picked place and
 * each question with its answer, the answers kept to a short length.
 */
export function sideNote(picked: Picked, turns: Turn[]): string {
  const done = turns.filter((t) => t.a.trim());
  if (!done.length) return "";
  const lines = done.map((t) => `Q: ${squash(t.q).slice(0, 400)}\nA: ${t.a.trim().slice(0, 1500)}`);
  return `Side note on ${sourceLabel(picked.source)}:\n${lines.join("\n\n")}\n\n`;
}

/** Whether a request body for the side chat is shaped right, and its parts clamped: the server's check. */
export function cleanSideChat(body: Record<string, unknown>): { ok: true; input: SideChatInput } | { ok: false; error: string } {
  const question = typeof body.question === "string" ? body.question.trim().slice(0, MAX_QUESTION) : "";
  if (!question) return { ok: false, error: "Ask something." };
  const src = body.source as Record<string, unknown> | undefined;
  const text = typeof body.text === "string" ? clampPicked(body.text).text : "";
  if (!text || !src || typeof src !== "object") return { ok: false, error: "Pick some text first." };
  let source: CiteSource;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  const name = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
  if (src.kind === "file" || src.kind === "diff") {
    const path = name(src.path, 400);
    if (!path) return { ok: false, error: "Which file?" };
    const from = Math.max(1, num(src.from));
    source = { kind: src.kind, path, from, to: Math.max(from, num(src.to)) };
  } else if (src.kind === "message") {
    const who = name(src.who, 60);
    source = { kind: "message", seq: num(src.seq), ...(who ? { who } : {}) };
  } else return { ok: false, error: "Pick some text first." };
  const turns = (Array.isArray(body.turns) ? body.turns : [])
    .slice(-MAX_TURNS)
    .flatMap((t) => {
      const r = t as Record<string, unknown>;
      return typeof r?.q === "string" && typeof r?.a === "string" ? [{ q: r.q.slice(0, MAX_QUESTION), a: r.a.slice(0, 3000) }] : [];
    });
  const around = typeof body.around === "string" ? body.around.slice(0, 4000) : "";
  return { ok: true, input: { picked: { source, text }, ...(around ? { around } : {}), turns, question } };
}
