/**
 * One suggestion card for everything a crew mate learns or wants to automate (spec 28, behaviour 2; Arun, 2026-12-12: "make the
 * Crew mates work like Grok Bot ... they learn how you work and show you what they learned"): a routine, a wake, a fact, a lesson,
 * a rule or a change to something that exists, as one row under the mate's reply with "Not now" and Add, Save, Keep or Update.
 *
 * What is here: the record kept on the mate (Teammate.suggestions, the last 50, answered ones kept so "Not now" is remembered for
 * 14 days), the rule for when a fact is asked about before it is saved (Teammate.factsAsk), the memory file's own lines (add under a
 * section, list, forget), and the mate's tools (propose_routine, propose_memory, propose_rule, list_memory, forget) with the
 * person's answer (Add, Not now). The app gives it the crew (app.ts), as crew-knowledge.ts is given it.
 *
 * The seam with rules (crew-bot-a owns the Rule type): propose_rule stores a RuleSuggestion, and Add calls acceptRuleSuggestion,
 * which hands it to the rules store once that binds itself (bindRuleAcceptor). Until then a rule with no scope that allows a kind of
 * go-ahead is saved as the mate's trust (what a rule with no scope is migrated to); anything scoped says it can't be saved yet.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { GoAhead } from "./guardrails.js";
import { grantedInChat, suggestedRule } from "./mate-rules.js";
import { parseSections, plainNote, sectionOf, SECTIONS, type ChangeBy, type MemoryChange, type SectionName } from "./mate-memory.js";
import { COOLDOWN_MS, EXPIRE_MS, FACTS_ASK_DEFAULT, factsAskOf, SUGGESTION_ACT, SUGGESTION_HEAD, type FactsAsk, type SuggestionKind, type SuggestionState } from "./mate-suggestion-words.js";
import type { EventBody } from "./types.js";
import type { Teammate } from "./teammates.js";

export { SUGGESTION_ACT, SUGGESTION_HEAD, type SuggestionKind, type SuggestionState };

export interface Suggestion {
  id: string;
  kind: SuggestionKind;
  /** The card's head. */
  title: string;
  /** The one quiet line under it: what would be added. */
  line: string;
  /** What Add does (by kind: a routine, a fact's text and section, a rule, a change). */
  payload: Record<string, unknown>;
  state: SuggestionState;
  /** What makes it the same suggestion again (suggestionKey). */
  key: string;
  at: number;
  /** When the person answered it. */
  answered?: number;
}

export const SUGGESTION_CAP = 50;
export { COOLDOWN_MS, EXPIRE_MS };

// ── Facts: which are asked about first ─────────────────────────────────────────────────────────────────────────────────────────

export { FACTS_ASK_DEFAULT, factsAskOf, type FactsAsk };
export const cleanFactsAsk = (v: unknown): FactsAsk | undefined => (v === "never" || v === "people" || v === "always" ? v : undefined);

export type FactRisk = "low" | "people" | "money" | "access" | "deadline";

const MONEY = /[$€£¥]\s?\d|\b(usd|eur|gbp|inr|cad|aud)\s?\d|\b\d[\d,.]*\s?(usd|eur|gbp|inr|cad|aud|dollars?|euros?|pounds?|bucks?|quid|grand)\b|\bwire\b|\b(invoices?|salary|salaries|payroll|budget|pricing|prices?|payments?|pays|paid|refunds?|bank|iban|account number|credit card|revenue|fees?|tax(es)?|net \d+)\b/i;
const ACCESS = /\b(passwords?|passcodes?|tokens?|api keys?|secrets?|credentials?|log ?in|sign ?in|ssh|vpn|2fa|two-factor|permissions?|admin|private key|pin code)\b/i;
const DEADLINE = /\b(due|deadline|expires?|expiry|renew(?:als?|s)?|asap|tomorrow|tonight|by (?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat|sun)[a-z]*|by (?:the )?\d{1,2}(?:st|nd|rd|th)?|before (?:the )?\d{1,2}|(?:on|by) (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}|next (?:week|month|quarter))\b/i;
const PEOPLE = /[^\s@<>"']+@[a-z0-9-]+(?:\.[a-z0-9-]+)+|\b(mum|mom|dad|wife|husband|partner|girlfriend|boyfriend|son|daughter|brother|sister|friend|boss|manager|colleague|coworker|client|customer|landlord|doctor|neighbou?r|birthday|phone number|home address|lives (?:in|at)|married|children|kids|health|medical|diagnos\w+)\b|(?:^|[.;]\s)[A-Z][\p{L}'’-]+(?:'s|’s)\s|(?<![\p{L}])\p{Lu}[\p{L}'’-]{2,} (?:is|was|has|likes|prefers|approves|pays|works|manages|leads|owns|lives|wants|needs|said|asked|reports|handles)\b/u;

/** What a fact is about, for whether to ask before saving it: money, access, a deadline or a person asks; anything else is low risk. */
export function factRisk(text: string): FactRisk {
  if (MONEY.test(text)) return "money";
  if (ACCESS.test(text)) return "access";
  if (DEADLINE.test(text)) return "deadline";
  if (PEOPLE.test(text)) return "people";
  return "low";
}

/** Whether a fact is asked about before it is saved, under the mate's setting. */
export function factNeedsAsk(setting: FactsAsk, risk: FactRisk): boolean {
  if (setting === "always") return true;
  if (setting === "never") return false;
  return risk !== "low";
}

/** The memory section a fact belongs under, when the mate didn't say. */
export function factSection(text: string, risk: FactRisk): SectionName {
  if (risk === "people") return "People";
  if (/\b(prefers?|likes?|dislikes?|tone|voice|short|brief|concise|always|never|wants? (?:it|them|me))\b/i.test(text) && risk === "low") return "About you";
  if (/\b(process|workflow|before (?:you|we)|after (?:you|we)|when (?:you|we)|ask first|run the|deploy)\b/i.test(text) && risk === "low") return "How we work";
  return "Facts";
}

// ── The record on the mate ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** What makes a suggestion the same one again: its kind and its words, lower case, without punctuation. */
export function suggestionKey(kind: SuggestionKind, ...parts: string[]): string {
  return `${kind}:${parts.join("|").toLowerCase().replace(/[^\p{L}\p{N}\s|$.]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 160)}`;
}

/** A suggestion nobody answered for EXPIRE_MS is Expired. */
export function expireOld(list: readonly Suggestion[], now: number): Suggestion[] {
  return list.map((s) => (s.state === "open" && now - s.at > EXPIRE_MS ? { ...s, state: "expired" as const } : s));
}

/** Why a suggestion isn't offered now, or null when it may be: one like it is waiting, was added, or was said "Not now" to within 14 days. */
export function whyNot(list: readonly Suggestion[], key: string, now: number): "open" | "added" | "cooling" | null {
  for (const s of expireOld(list, now)) {
    if (s.key !== key) continue;
    if (s.state === "open") return "open";
    if (s.state === "added") return "added";
    if (s.state === "dismissed" && now - (s.answered ?? s.at) < COOLDOWN_MS) return "cooling";
  }
  return null;
}

/** One more on the list, the last 50 kept: answered ones go first, oldest first, then the oldest of the rest. */
export function addSuggestion(list: readonly Suggestion[], s: Suggestion): Suggestion[] {
  const next = [...list, s];
  while (next.length > SUGGESTION_CAP) {
    const i = next.findIndex((x) => x.state !== "open" && x !== s);
    next.splice(i >= 0 ? i : 0, 1);
  }
  return next;
}

/** A suggestion answered. */
export function answerIn(list: readonly Suggestion[], id: string, state: "added" | "dismissed", now: number): Suggestion[] {
  return list.map((s) => (s.id === id ? { ...s, state, answered: now } : s));
}

/** A record read back from disk, kept only as far as it is one. */
export function cleanSuggestions(v: unknown): Suggestion[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: Suggestion[] = [];
  for (const x of v as Partial<Suggestion>[]) {
    if (!x || typeof x.id !== "string" || typeof x.kind !== "string" || typeof x.key !== "string" || typeof x.at !== "number") continue;
    if (!(x.kind in SUGGESTION_ACT)) continue;
    const state = x.state === "added" || x.state === "dismissed" || x.state === "expired" ? x.state : "open";
    out.push({ id: x.id.slice(0, 40), kind: x.kind, title: String(x.title ?? "").slice(0, 120), line: String(x.line ?? "").slice(0, 400), payload: x.payload && typeof x.payload === "object" ? (x.payload as Record<string, unknown>) : {}, state, key: x.key.slice(0, 200), at: x.at, ...(typeof x.answered === "number" ? { answered: x.answered } : {}) });
  }
  return out.slice(-SUGGESTION_CAP);
}

// ── The memory file's own lines ─────────────────────────────────────────────────────────────────────────────────────────────────

const isHeading = (l: string) => /^#{1,6}\s+\S/.test(l);
const headingName = (l: string) => l.replace(/^#+\s*/, "").replace(/[*_`]/g, "").trim();

/** A memory with one more line under a section's heading, the heading made if it isn't there. */
export function addMemoryLine(md: string, section: SectionName, line: string): string {
  const clean = line.replace(/\s+/g, " ").trim().replace(/^[-*+]\s+/, "");
  const lines = md.length ? md.replace(/\s+$/, "").split("\n") : [];
  let head = -1;
  for (let i = 0; i < lines.length; i++) if (isHeading(lines[i]!) && sectionOf(lines[i]!) === section && headingName(lines[i]!).length) (head = head < 0 ? i : head);
  if (head < 0) return `${lines.length ? `${lines.join("\n")}\n\n` : ""}## ${section}\n- ${clean}\n`;
  let end = head + 1;
  for (let i = head + 1; i < lines.length && !isHeading(lines[i]!); i++) if (lines[i]!.trim()) end = i + 1;
  lines.splice(end, 0, `- ${clean}`);
  return `${lines.join("\n")}\n`;
}

/** A memory without the one line a word names; the lines that match more than one are named back instead. */
export function forgetMemoryLine(md: string, what: string): { text: string; removed: string } | { many: string[] } | null {
  const want = plainNote(what).toLowerCase();
  if (!want) return null;
  const lines = md.split("\n");
  const hits: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (!/^\s*(?:[-*+]|\d+[.)])\s+\S/.test(l)) continue;
    if (plainNote(l).toLowerCase().includes(want)) hits.push(i);
  }
  if (!hits.length) return null;
  if (hits.length > 1) {
    const exact = hits.filter((i) => plainNote(lines[i]!).toLowerCase() === want);
    if (exact.length !== 1) return { many: hits.slice(0, 8).map((i) => plainNote(lines[i]!)) };
    hits.splice(0, hits.length, exact[0]!);
  }
  const at = hits[0]!;
  // Its indented lines carry it on.
  let to = at + 1;
  while (to < lines.length && /^\s{2,}\S/.test(lines[to]!) && !/^\s*(?:[-*+]|\d+[.)])\s/.test(lines[to]!)) to++;
  const removed = plainNote(lines[at]!);
  lines.splice(at, to - at);
  return { text: lines.join("\n"), removed };
}

/** The memory as the mate reads it back: each section with its lines, numbered by nothing, in the words it was saved in. */
export function listMemory(md: string): string {
  const secs = parseSections(md, true).filter((s) => s.notes.length);
  if (!secs.length) return "Your memory is empty.";
  return secs.map((s) => `${s.name}:\n${s.notes.map((n) => `- ${plainNote(n)}`).join("\n")}`).join("\n\n");
}

// ── Rules: the seam ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A rule a mate suggests, in the minimal shape this file needs: what it is about (a kind of go-ahead), where it applies (a site, a
 * channel, a repo, a folder, a person, an email domain, or nothing for everywhere), and whether it says allow or ask. The real
 * Rule type belongs to the rules store (crew-bot-a); this is what the card keeps until Add.
 */
export interface RuleSuggestion {
  what: GoAhead;
  where?: string;
  answer: "allow" | "ask";
  /** The rule in the plain words the card shows: "Ivy may post in #launch". */
  words: string;
}

const GO_AHEADS: readonly GoAhead[] = ["outside", "ship", "delete", "money", "keys", "computer", "takeover", "safety", "rule"];
export const isGoAhead = (v: unknown): v is GoAhead => typeof v === "string" && (GO_AHEADS as readonly string[]).includes(v);
/** The go-aheads a rule may never allow on its own: money, keys, deleting, shipping and safety stay a decision each time. */
export const LOCKED_FOR_RULES: readonly GoAhead[] = ["money", "keys", "delete", "ship", "safety", "takeover"];

/** What binds in a rules store: given the mate and the rule, saves it or says why not. */
export type RuleAcceptor = (mate: Teammate, rule: RuleSuggestion) => Promise<{ ok: true; /** The rule as saved (or the same one it had). */ ruleId?: string } | { ok: false; error: string }>;
let acceptor: RuleAcceptor | null = null;
/** The rules store calls this once with the function that saves a RuleSuggestion as one of its rules. */
export const bindRuleAcceptor = (fn: RuleAcceptor | null): void => void (acceptor = fn);

/** What Add does for a rule suggestion: the rules store's, when it is bound; otherwise the mate's trust, for an unscoped allow. */
export async function acceptRuleSuggestion(mate: Teammate, rule: RuleSuggestion, trust: (id: string, fn: (t: Teammate) => Teammate | null) => Promise<Teammate | null>): Promise<{ ok: true; ruleId?: string } | { ok: false; error: string }> {
  if (acceptor) return acceptor(mate, rule);
  if (rule.where || rule.answer !== "allow") return { ok: false, error: "Saving a rule for one place, or one that asks first, needs the Rules page, which isn't here yet." };
  if (LOCKED_FOR_RULES.includes(rule.what)) return { ok: false, error: "That one is a decision each time: it can't be a standing rule." };
  const next = await trust(mate.id, (t) => (t.trust?.includes(rule.what) ? null : { ...t, trust: [...(t.trust ?? []), rule.what] }));
  return next || mate.trust?.includes(rule.what) ? { ok: true } : { ok: false, error: `${mate.name} isn't in the crew any more.` };
}

// ── The crew's side ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SuggestDeps {
  /** The mate on a lane of the crew's sessions. */
  mateOn: (sid: string, lane: string) => Promise<Teammate | null>;
  get: (id: string) => Promise<Teammate | null>;
  update: (id: string, fn: (t: Teammate) => Teammate | null) => Promise<Teammate | null>;
  /** One change to a mate's memory at a time. */
  lock: <T>(id: string, fn: () => Promise<T>) => Promise<T>;
  /** Said in a session, as Friday, on a lane. */
  say: (sid: string, lane: string, body: EventBody) => Promise<{ seq: number } | void>;
  /** The memory change just made, kept as one (mate-memory.ts recordChange). */
  record: (t: Teammate, by: ChangeBy) => Promise<MemoryChange | null>;
  /** A routine as the mate's page keeps it: checked and described, or why it isn't one. */
  describeRoutine: (t: Teammate, given: Record<string, unknown>) => { ok: true; routine: Record<string, unknown>; line: string; wake: boolean } | { ok: false; error: string };
  /** A routine put on the mate's list, or why it can't be (the limit, a name taken). */
  addRoutine: (t: Teammate, routine: Record<string, unknown>) => Promise<string | null>;
  /** A change to a routine it has, or why it can't be. */
  changeRoutine: (t: Teammate, routineId: string, patch: Record<string, unknown>) => Promise<string | null>;
  /** Go ahead on an offer: its task started as a normal turn; null when it started, else why not (mate-initiative.ts). */
  goAhead?: (t: Teammate, s: Suggestion, at: { sid: string; lane: string }) => Promise<string | null>;
  memoryFile: string;
  /** What the person wrote lately where this mate hears it (its chat, its room), newest last: a go-ahead they gave in chat. */
  personSaid?: (sid: string, lane: string) => Promise<string[]>;
  now?: () => number;
  id?: () => string;
}

const newId = (at: number) => `g${at.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const arg = (a: Record<string, unknown>, k: string) => (typeof a[k] === "string" ? (a[k] as string).trim() : "");

export type SuggestResult = { output: string; isError?: boolean };

export function crewSuggestions(d: SuggestDeps) {
  const now = () => d.now?.() ?? Date.now();
  const memPath = (t: Teammate) => path.join(t.folder, d.memoryFile);

  /** A suggestion put to the person: kept on the mate and drawn as a card on its lane. */
  const offer = async (sid: string, lane: string, t: Teammate, kind: SuggestionKind, line: string, payload: Record<string, unknown>, key: string, title = SUGGESTION_HEAD[kind], opts?: { quiet?: true }): Promise<SuggestResult & { id?: string }> => {
    const at = now();
    const why = whyNot(t.suggestions ?? [], key, at);
    if (why === "open") return { output: "That is already waiting on the person: don't suggest it again." };
    if (why === "added") return { output: "The person already said yes to that: it is done. Don't suggest it again." };
    if (why === "cooling") return { output: "The person said not now to that within the last 14 days, so it isn't offered again yet. Carry on without it." };
    const id = d.id?.() ?? newId(at);
    const s: Suggestion = { id, kind, title, line: clip(line, 220), payload, state: "open", key, at };
    const kept = await d.update(t.id, (cur) => ({ ...cur, suggestions: addSuggestion(expireOld(cur.suggestions ?? [], at), s) }));
    if (!kept) return { output: `${t.name} isn't in the crew any more.`, isError: true };
    // Kept without the card when the caller draws it itself, after its own message (mate-initiative.ts), or holds it for the brief.
    if (!opts?.quiet) await d.say(sid, lane, { type: "mate.suggestion", id, mate: t.id, name: t.name, kind, title, line: s.line, ...(typeof payload.act === "string" ? { act: payload.act } : {}) });
    return { id, output: `Put to the person as a card: "${s.line}". It happens only if they say ${SUGGESTION_ACT[kind]}; don't act as though it did, and don't suggest it again.` };
  };

  /** The card of a suggestion already kept (offer with `quiet`), drawn now. */
  const show = async (sid: string, lane: string, t: Teammate, id: string): Promise<void> => {
    const s = ((await d.get(t.id)) ?? t).suggestions?.find((x) => x.id === id);
    if (s) await d.say(sid, lane, { type: "mate.suggestion", id, mate: t.id, name: t.name, kind: s.kind, title: s.title, line: s.line, ...(typeof s.payload.act === "string" ? { act: s.payload.act } : {}) });
  };

  /** A line saved to the mate's memory, as the mate or the person's Add would, and kept as a change. */
  const saveFact = async (t: Teammate, text: string, section: SectionName, by: ChangeBy): Promise<MemoryChange | null> =>
    d.lock(t.id, async () => {
      const file = memPath(t);
      const md = await readFile(file, "utf8").catch(() => "");
      // The history starts from what was there, so this change shows as its own.
      await d.record(t, "mate").catch(() => undefined);
      await writeFile(file, addMemoryLine(md, section, text));
      return d.record(t, by);
    });

  const sectionArg = (a: Record<string, unknown>, text: string, risk: FactRisk): SectionName => {
    const given = arg(a, "section");
    const named = SECTIONS.find((s) => s.toLowerCase() === given.toLowerCase());
    return named ?? factSection(text, risk);
  };

  const proposeMemory = async (sid: string, lane: string, t: Teammate, a: Record<string, unknown>): Promise<SuggestResult> => {
    const text = arg(a, "text").replace(/\s+/g, " ");
    if (!text) return { output: "Say what to remember, in a short line.", isError: true };
    if (text.length > 300) return { output: "Keep it to a line or two (300 characters).", isError: true };
    if (/(?:sk|pk|ghp|xox[bp])[-_][A-Za-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY/.test(text)) return { output: "That looks like a key or a secret: never keep one in memory. Name where it lives instead.", isError: true };
    const kind: "fact" | "lesson" = arg(a, "kind") === "lesson" ? "lesson" : "fact";
    const risk = factRisk(text);
    const section = kind === "lesson" ? "How we work" : sectionArg(a, text, risk);
    const key = suggestionKey(kind, text);
    // Already in its memory: nothing to save.
    const md = await readFile(memPath(t), "utf8").catch(() => "");
    if (parseSections(md, true).some((s) => s.notes.some((n) => plainNote(n).toLowerCase() === text.toLowerCase()))) return { output: "That is already in your memory." };
    const mustAsk = kind === "lesson" || factNeedsAsk(factsAskOf(t), risk);
    if (mustAsk) return offer(sid, lane, t, kind, text, { text, section, risk }, key, kind === "lesson" ? SUGGESTION_HEAD.lesson : SUGGESTION_HEAD.fact);
    const c = await saveFact(t, text, section, "mate");
    if (c?.addedCount) await d.say(sid, lane, { type: "mate.learned", mate: t.id, name: t.name, change: c.id, lines: c.added.slice(0, 3), sections: c.sections });
    return { output: `Saved to your memory under ${section}. The person sees it under your reply and can undo it.` };
  };

  const proposeRoutine = async (sid: string, lane: string, t: Teammate, a: Record<string, unknown>): Promise<SuggestResult> => {
    const given: Record<string, unknown> = {};
    if (arg(a, "name")) given.name = arg(a, "name");
    if (arg(a, "does")) given.text = arg(a, "does");
    if (arg(a, "every")) given.every = arg(a, "every");
    if (typeof a.hours === "number") given.hours = a.hours;
    if (arg(a, "at")) given.at = arg(a, "at").padStart(5, "0");
    if (Array.isArray(a.days)) {
      const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
      given.days = a.days.map((x) => DAYS.indexOf(String(x).slice(0, 3).toLowerCase())).filter((x) => x >= 0);
      if (!given.every) given.every = "weekly";
    }
    if (arg(a, "where") === "thread") given.where = "thread";
    if (a.on !== undefined && a.on !== null) given.on = a.on;
    if (!given.name || !given.text) return { output: "Give the routine a name and what it does.", isError: true };
    const r = d.describeRoutine(t, given);
    if (!r.ok) return { output: r.error, isError: true };
    const key = suggestionKey(r.wake ? "wake" : "routine", String(given.name), String(given.text));
    return offer(sid, lane, t, r.wake ? "wake" : "routine", r.line, { routine: r.routine }, key);
  };

  const proposeRule = async (sid: string, lane: string, t: Teammate, a: Record<string, unknown>): Promise<SuggestResult> => {
    const what = arg(a, "what");
    if (!isGoAhead(what)) return { output: `"what" is the kind of go-ahead: ${GO_AHEADS.join(", ")}.`, isError: true };
    const answer = arg(a, "answer") === "ask" ? "ask" : "allow";
    if (answer === "allow" && LOCKED_FOR_RULES.includes(what)) return { output: `${what} is a decision each time: it can't be an always-allow rule. Suggest "ask" if you want it to be explicit.`, isError: true };
    const where = arg(a, "where").slice(0, 120);
    // The card says what Add saves: the sentence is built from the kind and the one place that will be stored, never from the mate's
    // own wording; an always-allow with no place a rule can hold to is refused (mate-rules.ts suggestedRule).
    const made = suggestedRule(t.name, { what, where, answer });
    if (!made.ok) return { output: made.error, isError: true };
    const words = made.words;
    const rule: RuleSuggestion = { what, ...(where ? { where } : {}), answer, words };
    // Granted already, in the person's own words in the chat ("yes to all the free submissions"): saved now, with the line and Undo
    // a card's Always allow leaves, rather than one more card for what they said (crew audit, 2026-12-16).
    // Guards: never a locked kind (refused above); the quote must grant a scope and be the person's own message (no agent's, no
    // approval answer) from the last 24 h on this mate's lane or the room's thread (app.ts personSaid, mate-rules.ts grantedInChat).
    const said = arg(a, "said");
    if (answer === "allow" && said && d.personSaid && grantedInChat(said, await d.personSaid(sid, lane).catch(() => []))) {
      const r = await acceptRuleSuggestion(t, rule, d.update);
      if (!r.ok) return { output: r.error, isError: true };
      if (r.ruleId) await d.say(sid, lane, { type: "rule.saved", mate: t.id, name: t.name, ruleId: r.ruleId, rule: words, via: "desktop" });
      return { output: `Saved as your standing rule, from what the person said: ${words}. Sends it covers go out without a card now: don't show them with propose_send, and don't ask again.` };
    }
    return offer(sid, lane, t, "rule", words, { rule }, suggestionKey("rule", what, where, answer));
  };

  const listMine = async (t: Teammate): Promise<SuggestResult> => ({ output: listMemory(await readFile(memPath(t), "utf8").catch(() => "")) });

  const forget = async (t: Teammate, a: Record<string, unknown>): Promise<SuggestResult> => {
    const what = arg(a, "what");
    if (!what) return { output: "Say what to forget: a few words from the line (list_memory shows them).", isError: true };
    const out = await d.lock(t.id, async () => {
      const file = memPath(t);
      const md = await readFile(file, "utf8").catch(() => "");
      const r = forgetMemoryLine(md, what);
      if (!r) return { output: `Nothing in your memory says "${what}". list_memory shows what is there.`, isError: true } as SuggestResult;
      if ("many" in r) return { output: `More than one line says that: ${r.many.map((x) => `"${clip(x, 80)}"`).join("; ")}. Say a few more words to pick one.`, isError: true } as SuggestResult;
      await d.record(t, "mate").catch(() => undefined);
      await writeFile(file, r.text);
      await d.record(t, "mate");
      return { output: `Forgot: "${clip(r.removed, 120)}". It is in the memory's history, so the person can bring it back from your Knowledge page.` } as SuggestResult;
    });
    return out;
  };

  /** The mate's tools. The person's own request ("remember", "forget that") reaches the same ones. */
  const call = async (name: string, sid: string, lane: string, a: Record<string, unknown>): Promise<SuggestResult> => {
    const t = await d.mateOn(sid, lane);
    if (!t) return { output: "These are a crew mate's tools: there's no crew mate on this lane.", isError: true };
    switch (name) {
      case "propose_routine":
        return proposeRoutine(sid, lane, t, a);
      case "propose_memory":
        return proposeMemory(sid, lane, t, a);
      case "propose_rule":
        return proposeRule(sid, lane, t, a);
      case "list_memory":
        return listMine(t);
      case "forget":
        return forget(t, a);
    }
    return { output: "Not one of the suggestion tools.", isError: true };
  };

  /** A routine suggestion in place of a routine: what manage_routine does for a mate that isn't trusted to make one itself. */
  const asRoutine = async (sid: string, lane: string, t: Teammate, given: Record<string, unknown>): Promise<SuggestResult> => {
    const r = d.describeRoutine(t, given);
    if (!r.ok) return { output: r.error, isError: true };
    const key = suggestionKey(r.wake ? "wake" : "routine", String(given.name ?? ""), String(given.text ?? ""));
    return offer(sid, lane, t, r.wake ? "wake" : "routine", r.line, { routine: r.routine }, key);
  };

  /** What Add does, by kind. */
  const apply = async (t: Teammate, s: Suggestion, trust: SuggestDeps["update"]): Promise<{ ok: true; note?: string } | { ok: false; error: string }> => {
    const p = s.payload;
    if (s.kind === "routine" || s.kind === "wake") {
      const failed = await d.addRoutine(t, (p.routine ?? {}) as Record<string, unknown>);
      return failed ? { ok: false, error: failed } : { ok: true };
    }
    if (s.kind === "fact" || s.kind === "lesson") {
      const text = String(p.text ?? "");
      if (!text) return { ok: false, error: "That suggestion has nothing in it." };
      const section = (SECTIONS as readonly string[]).includes(String(p.section)) ? (p.section as SectionName) : "Facts";
      await saveFact(t, text, section, "you");
      return { ok: true };
    }
    if (s.kind === "rule") {
      const r = await acceptRuleSuggestion(t, p.rule as RuleSuggestion, trust);
      return r.ok ? { ok: true } : r;
    }
    // The one quiet card that turns "Offers work too" on (mate-initiative.ts hintDue).
    if (s.kind === "change" && p.setting === "initiative") {
      const next = await d.update(t.id, (cur) => ({ ...cur, initiative: p.value === "offers" ? "offers" : "needs" }));
      return next ? { ok: true } : { ok: false, error: `${t.name} isn't in the crew any more.` };
    }
    if (s.kind === "change") {
      const failed = await d.changeRoutine(t, String(p.routine ?? ""), (p.patch ?? {}) as Record<string, unknown>);
      return failed ? { ok: false, error: failed } : { ok: true };
    }
    return { ok: false, error: "That kind of suggestion is answered where it was made." };
  };

  /**
   * The person's answer: Add (save, keep, update) or Not now, from the card. Answered once; a stale one says so. The answer is said
   * on the lane it was made on, so the card turns into what happened.
   */
  const answer = async (t: Teammate, id: string, act: "add" | "dismiss", at: { sid: string; lane: string }): Promise<{ ok: true; state: "added" | "dismissed" } | { ok: false; error: string }> => {
    const s = (t.suggestions ?? []).find((x) => x.id === id);
    if (!s) return { ok: false, error: "That suggestion isn't there any more." };
    if (s.state !== "open" && s.state !== "expired") return { ok: false, error: s.state === "added" ? "That was added already." : "That was set aside already." };
    let state: "added" | "dismissed" = "dismissed";
    let note: string | undefined;
    if (act === "add" && s.kind === "offer") {
      // Go ahead: the offer's task is handed to the mate as a normal turn (mate-initiative.ts goAhead).
      const failed = d.goAhead ? await d.goAhead(t, s, at) : "Starting work from an offer isn't set up here.";
      if (failed) return { ok: false, error: failed };
      state = "added";
    } else if (act === "add") {
      const r = await apply(t, s, d.update);
      if (!r.ok) return r;
      state = "added";
      note = r.note;
    }
    await d.update(t.id, (cur) => ({ ...cur, suggestions: answerIn(cur.suggestions ?? [], id, state, now()) }));
    await d.say(at.sid, at.lane, { type: "mate.suggestion.answered", id, state, ...(note ? { note } : {}) });
    return { ok: true, state };
  };

  /** The routes under /api/teammates/:id: suggestions (GET), suggestions/:id/add and /dismiss (POST {sid, lane}), facts-ask (POST {mode}). */
  const http = async (t: Teammate, method: string, sub: string, body: Record<string, unknown>): Promise<{ status: number; body: unknown }> => {
    if (sub === "suggestions" && method === "GET") return { status: 200, body: { suggestions: expireOld(t.suggestions ?? [], now()) } };
    const one = /^suggestions\/([\w-]{3,40})\/(add|dismiss)$/.exec(sub);
    if (one && method === "POST") {
      const sid = typeof body.sid === "string" ? body.sid : "";
      const lane = typeof body.lane === "string" ? body.lane : "";
      if (!sid || !lane) return { status: 400, body: { error: "Say where the card is: sid and lane." } };
      const r = await answer(t, one[1]!, one[2] === "add" ? "add" : "dismiss", { sid, lane });
      return r.ok ? { status: 200, body: { state: r.state } } : { status: 400, body: { error: r.error } };
    }
    if (sub === "facts-ask" && method === "POST") {
      const mode = cleanFactsAsk(body.mode);
      if (!mode) return { status: 400, body: { error: "mode is never, people or always." } };
      const next = await d.update(t.id, (cur) => ({ ...cur, factsAsk: mode === FACTS_ASK_DEFAULT ? undefined : mode }));
      return next ? { status: 200, body: { factsAsk: factsAskOf(next) } } : { status: 404, body: { error: "That teammate isn't in your crew any more." } };
    }
    return { status: 405, body: { error: "Not allowed" } };
  };

  return { call, asRoutine, answer, http, offer, show };
}

export type CrewSuggestions = ReturnType<typeof crewSuggestions>;

/** The mate's note on how to use these (read into its instructions with every turn): short, and the rule that matters. */
export const SUGGEST_NOTE =
  "When you notice something worth keeping or automating, put it to the person as a card instead of doing it or only saying it: propose_routine (work you'd do on a schedule or on an event), propose_memory (a fact, a preference or a lesson about how they work: small preferences save at once, anything about a person, money, access or a deadline asks them first), propose_rule (something they keep approving, so you can stop asking). Never suggest the same thing twice. list_memory shows what you remember and forget removes one line, when they ask you to forget something.";

