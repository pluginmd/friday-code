/**
 * A crew mate that speaks first, and only when it is worth it (spec 28, behaviour 1; Arun, 2026-12-12: "the function of them needs to
 * be better ... so advanced and easy to use and actually helpful"). A check-in by judgment, per mate: on a slow timer (every 30
 * minutes while the person is at the computer, hourly away) and on any wake, it reads only what changed since last time (the room,
 * wakes that fired, goals, routines, the mate's memory and, in the person's own chat, the connected apps) and hashes it. The same
 * hash as last time skips the pass entirely: no model call, no cost. Otherwise one small call on the cheapest model answers
 * `nothing`, `note` or `offer`, at most NOTES_PER_DAY a day per mate.
 *
 * A note is one message in the mate's own chat. An offer is a message plus a "Take this on?" card (Go ahead, Not now): it never acts
 * by itself, Go ahead hands the offer to the mate as a normal turn, and Not now is remembered for 14 days (mate-suggestions.ts).
 * Nothing posts while the person is typing to that mate or while it is mid-turn; away, notes and offers are kept for the morning
 * brief (`held`) and not said in the chat. In a room several people share, nothing from the person's own apps is read or said, and
 * only the mate's owner can say Go ahead (spec decision 2).
 *
 * Pure but for what the app gives it (deps): this file reads no store and starts no model; tests give stand-ins.
 */
import { createHash } from "node:crypto";
import type { CrewSuggestions, Suggestion } from "./mate-suggestions.js";
import { suggestionKey, whyNot } from "./mate-suggestions.js";
import { hintAfterMs, lookEveryMs, NOTES_PER_DAY, initiativeOf, type Initiative } from "./mate-initiative-words.js";
import type { EventBody } from "./types.js";
import type { Teammate } from "./teammates.js";

export { NOTES_PER_DAY, initiativeOf, type Initiative };

// ── What it reads ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The parts of what changed, each already in short plain lines. `apps` is the person's own apps (inbox, calendar): never shared. */
export interface Inputs {
  room: string;
  wakes: string;
  goals: string;
  routines: string;
  memory: string;
  apps: string;
}

export const EMPTY_INPUTS: Inputs = { room: "", wakes: "", goals: "", routines: "", memory: "", apps: "" };

/** Where a pass would speak: the person's own chat, or a room others share (where nothing from their own apps is read or said). */
export interface Place {
  sid: string;
  lane: string;
  shared: boolean;
}

/** What goes into the hash and the prompt: a shared room has none of the person's own apps in it. */
export const inputsFor = (i: Inputs, shared: boolean): Inputs => (shared ? { ...i, apps: "" } : i);

/** A hash of what changed, as the same words in the same parts always give the same one; nothing to read gives "". */
export function hashOf(i: Inputs): string {
  if (!Object.values(i).some((v) => v.trim())) return "";
  return createHash("sha1").update(JSON.stringify([i.room, i.wakes, i.goals, i.routines, i.memory, i.apps])).digest("hex").slice(0, 16);
}

// ── Its record ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What is kept between two passes, per mate (Redis in the app). */
export interface State {
  /** Hash of the inputs at the last pass that read them. */
  hash: string;
  /** When that pass ran. */
  at: number;
  /** The local day the count below is for (YYYY-MM-DD). */
  day: string;
  /** Notes and offers said that day. */
  notes: number;
  /** What it said lately, so it never says the same thing twice. */
  said: string[];
}

export const NEW_STATE: State = { hash: "", at: 0, day: "", notes: 0, said: [] };

export const dayKey = (ts: number, tz?: string): string => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(ts);
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
};

/** The count of notes for `now`'s day: a new day starts from none. */
export const notesToday = (s: State, now: number, tz?: string): number => (s.day === dayKey(now, tz) ? s.notes : 0);

/** Whether a pass is due: the slow timer's look, sooner when something woke it. */
export const lookDue = (s: State, now: number, present: boolean, woke = false): boolean => woke || now - s.at >= lookEveryMs(present);

// ── What it asks, and what it may answer ───────────────────────────────────────────────────────────────────────────────────────

export type Answer = { say: "nothing" } | { say: "note"; text: string } | { say: "offer"; text: string; task: string };

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** No dash for a pause, in what it says to the person (the house voice). */
export const plainSay = (s: string) => s.replace(/\s*[\u2014\u2013]\s*/g, ", ").replace(/\s+/g, " ").trim();

/** The one small question: who it is, what changed, and the rule that silence is the usual answer. */
export function checkAsk(t: Pick<Teammate, "name" | "role">, mode: Initiative, i: Inputs, now: number): { system: string; prompt: string } {
  const may = mode === "offers" ? '{"say":"nothing"}, {"say":"note","text":"..."} or {"say":"offer","text":"...","task":"..."}' : '{"say":"nothing"} or {"say":"note","text":"..."}';
  const rule =
    mode === "offers"
      ? "A note is something worth knowing now. An offer is work you could take on and the person has not asked for: say it in `text` and give the complete instruction you would work from in `task`. You never start the work yourself."
      : "Say a note only when something needs the person: a task failed, a deadline is close, or you need their go-ahead. Never offer work.";
  const system = [
    `You are ${t.name}, a crew mate${t.role ? ` (${clip(t.role, 200)})` : ""}. You are deciding whether to speak up to the person you work for.`,
    "Silence is the usual answer: speak only when it is worth their time and they would thank you for it. Never repeat what you already said. Never restate what they already know.",
    rule,
    "`text` is one or two short sentences, plain words, no greetings, no dashes, no emoji, written to them as you.",
    `Reply with one line of JSON only: ${may}.`,
  ].join("\n");
  const part = (name: string, v: string) => (v.trim() ? `## ${name}\n${clip(v.trim(), 1500)}\n` : "");
  const prompt = [
    `[Friday check-in] It is ${new Date(now).toString().slice(0, 21)}. What changed since you last looked:\n`,
    part("The chat", i.room),
    part("Wakes that fired", i.wakes),
    part("Your goals", i.goals),
    part("Your routines", i.routines),
    part("Your memory", i.memory),
    part("Their apps (inbox, calendar)", i.apps),
  ]
    .filter(Boolean)
    .join("\n");
  return { system, prompt };
}

/** The model's answer as one the pass can use: lenient about fences and prose around the JSON; anything unreadable is nothing. */
export function parseAnswer(raw: string | null | undefined, mode: Initiative): Answer {
  const none: Answer = { say: "nothing" };
  if (!raw || mode === "asked") return none;
  const m = /\{[\s\S]*\}/.exec(raw);
  if (!m) return none;
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(m[0]) as Record<string, unknown>;
  } catch {
    return none;
  }
  const text = typeof j.text === "string" ? plainSay(j.text) : "";
  if (j.say === "note" && text.length >= 8) return { say: "note", text: clip(text, 400) };
  if (j.say === "offer" && mode === "offers" && text.length >= 8) {
    const task = typeof j.task === "string" ? j.task.replace(/\s+/g, " ").trim() : "";
    return task.length >= 8 ? { say: "offer", text: clip(text, 400), task: clip(task, 1200) } : { say: "note", text: clip(text, 400) };
  }
  return none;
}

/** Whether the person's Go ahead counts: only the mate's owner can start work from an offer, in a shared room or anywhere. */
export const mayGoAhead = (viewer: string, owner: string): boolean => !!viewer && viewer === owner;

/** The same thing said again: the same words, ignoring case and punctuation, as one of the last few. */
export const saidBefore = (s: State, text: string): boolean => {
  const k = suggestionKey("lesson", text);
  return s.said.some((x) => x === k);
};

// ── The offer to turn offers on ────────────────────────────────────────────────────────────────────────────────────────────────

export const OFFERS_HINT_KEY = suggestionKey("change", "initiative offers");

/**
 * Whether the one quiet card "Ivy has learned enough to suggest work. Turn it on?" is due: about three days of use, a memory with
 * something in it, one connected app or a goal, still on "When something needs me", and never one before (answered or not).
 */
export function hintDue(t: Pick<Teammate, "created" | "initiative" | "goals" | "apps" | "suggestions">, o: { now: number; memoryLines: number; apps: number }): boolean {
  if (initiativeOf(t) !== "needs") return false;
  if (o.now - t.created < hintAfterMs()) return false;
  if (o.memoryLines < 1) return false;
  if (!(o.apps > 0 || (t.goals ?? []).some((g) => !g.done && !g.off))) return false;
  return !(t.suggestions ?? []).some((s) => s.key === OFFERS_HINT_KEY);
}

// ── The crew's side ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface InitiativeDeps {
  list: () => Promise<Teammate[]>;
  get: (id: string) => Promise<Teammate | null>;
  update: (id: string, fn: (t: Teammate) => Teammate | null) => Promise<Teammate | null>;
  /** Where it would speak: its own chat, or null when it has none here. */
  place: (t: Teammate) => Promise<Place | null>;
  /** What changed in this mate's world since `since` (ms), in short lines; the apps part only when `shared` is false. */
  read: (t: Teammate, since: number, shared: boolean) => Promise<Inputs>;
  /** One small question on the cheapest model: its answer's text, or null when none could be asked. */
  ask: (t: Teammate, q: { system: string; prompt: string }) => Promise<{ text: string; tokens: number } | null>;
  /** The call counted against the mate's budget (an estimate of what it used). */
  spend: (t: Teammate, tokens: number) => Promise<void>;
  say: (place: Place, body: EventBody) => Promise<unknown>;
  state: (id: string) => Promise<State>;
  save: (id: string, s: State) => Promise<void>;
  /** The person is away (notes are kept for the morning brief). */
  away: () => Promise<boolean>;
  /** The person is at the computer. */
  present: () => boolean;
  /** The person is writing to this mate now, or the mate is mid-turn or holds work: not a moment to speak. */
  busy: (t: Teammate) => Promise<boolean>;
  /** The mate's budget or hours hold it, or the crew is paused: no call is made. */
  held: (t: Teammate) => Promise<boolean>;
  /** How many lines its memory has, and how many apps it has: for the one quiet suggestion. */
  facts: (t: Teammate) => Promise<{ memoryLines: number; apps: number }>;
  /** Go ahead: the offer's task handed to the mate as a normal turn in its own chat. */
  start: (t: Teammate, task: string, at: Place) => Promise<boolean>;
  suggest: () => CrewSuggestions | null;
  now?: () => number;
  tz?: () => string | undefined;
}

export type PassResult = { did: "skipped"; why: string } | { did: "nothing" } | { did: "note"; text: string; held: boolean } | { did: "offer"; text: string; held: boolean };

export function crewInitiative(d: InitiativeDeps) {
  const now = () => d.now?.() ?? Date.now();

  /** One mate's pass: reads what changed, skips when nothing did, otherwise asks once and says what the answer was. */
  async function pass(t: Teammate, o: { woke?: boolean; force?: boolean } = {}): Promise<PassResult> {
    const mode = initiativeOf(t);
    if (mode === "asked") return { did: "skipped", why: "only when asked" };
    const place = await d.place(t);
    if (!place) return { did: "skipped", why: "no chat" };
    const at = now();
    const st = await d.state(t.id);
    if (!o.force && !lookDue(st, at, d.present(), !!o.woke)) return { did: "skipped", why: "not due" };
    if (notesToday(st, at, d.tz?.()) >= NOTES_PER_DAY) return { did: "skipped", why: "daily cap" };
    if (await d.held(t)) return { did: "skipped", why: "on hold" };
    const inputs = inputsFor(await d.read(t, st.at, place.shared), place.shared);
    const hash = hashOf(inputs);
    // The same as last time, or nothing at all: no question asked, nothing spent. The look is still marked, so the next is a slot on.
    if (!hash || hash === st.hash) {
      await d.save(t.id, { ...st, at });
      return { did: "skipped", why: "nothing changed" };
    }
    // The person is typing to it, or it is working: leave what changed for the next look (the hash is not taken, so it is read again).
    if (await d.busy(t)) return { did: "skipped", why: "busy" };
    const q = checkAsk(t, mode, inputs, at);
    const got = await d.ask(t, q).catch(() => null);
    if (!got) return { did: "skipped", why: "no model" };
    await d.spend(t, got.tokens).catch(() => undefined);
    const day = dayKey(at, d.tz?.());
    const next: State = { ...st, hash, at, day, notes: notesToday(st, at, d.tz?.()) };
    const ans = parseAnswer(got.text, mode);
    if (ans.say === "nothing") {
      await d.save(t.id, next);
      return { did: "nothing" };
    }
    if (saidBefore(st, ans.text)) {
      await d.save(t.id, next);
      return { did: "nothing" };
    }
    const held = await d.away();
    if (ans.say === "offer") {
      const sg = d.suggest();
      const key = suggestionKey("offer", ans.task);
      const fresh = await d.get(t.id);
      if (!sg || !fresh || whyNot(fresh.suggestions ?? [], key, at)) {
        await d.save(t.id, next);
        return { did: "nothing" };
      }
      const made = await sg.offer(place.sid, place.lane, fresh, "offer", ans.task, { task: ans.task, shared: place.shared }, key, "Take this on?", { quiet: true });
      if (made.isError || !made.id) {
        await d.save(t.id, next);
        return { did: "nothing" };
      }
      if (held) await d.say(place, { type: "mate.note", mate: t.id, name: t.name, text: ans.text, held: true, offer: { id: made.id, task: ans.task } });
      else {
        // The message first, then the card under it.
        await d.say(place, { type: "mate.note", mate: t.id, name: t.name, text: ans.text });
        await sg.show(place.sid, place.lane, fresh, made.id);
      }
      await d.save(t.id, { ...next, notes: next.notes + 1, said: [...st.said, suggestionKey("lesson", ans.text)].slice(-8) });
      return { did: "offer", text: ans.text, held };
    }
    await d.say(place, { type: "mate.note", mate: t.id, name: t.name, text: ans.text, ...(held ? { held: true as const } : {}) });
    await d.save(t.id, { ...next, notes: next.notes + 1, said: [...st.said, suggestionKey("lesson", ans.text)].slice(-8) });
    return { did: "note", text: ans.text, held };
  }

  /** The one quiet card, once: after about three days, a memory and a connected app or goal, offer to turn "Offers work too" on. */
  async function hint(t: Teammate): Promise<boolean> {
    const place = await d.place(t);
    const sg = d.suggest();
    if (!place || !sg || place.shared || (await d.away())) return false;
    const f = await d.facts(t);
    const at = now();
    if (!hintDue(t, { now: at, ...f })) return false;
    const made = await sg.offer(place.sid, place.lane, t, "change", `${t.name} has learned enough to suggest work. Turn it on?`, { setting: "initiative", value: "offers", act: "Turn on" }, OFFERS_HINT_KEY, "Offers work too");
    return !made.isError;
  }

  /** Every mate's pass in turn (the slow timer's), then the one quiet card for those it is due for. */
  async function tick(o: { only?: string; woke?: boolean; force?: boolean } = {}): Promise<Record<string, PassResult>> {
    const out: Record<string, PassResult> = {};
    for (const t of await d.list()) {
      if (o.only && t.id !== o.only) continue;
      out[t.id] = await pass(t, { ...(o.woke ? { woke: true } : {}), ...(o.force ? { force: true } : {}) }).catch((e) => ({ did: "skipped" as const, why: `error: ${(e as Error).message}` }));
      await hint(t).catch(() => undefined);
    }
    return out;
  }

  /** offer_work, the mate's own tool: it proposes work in a turn of its own as a card, the same as an offer the check-in makes. */
  async function offerWork(t: Teammate, place: Place, a: Record<string, unknown>): Promise<{ output: string; isError?: boolean }> {
    const text = plainSay(typeof a.text === "string" ? a.text : typeof a.what === "string" ? a.what : "");
    const task = (typeof a.task === "string" ? a.task : "").replace(/\s+/g, " ").trim();
    if (text.length < 8 || task.length < 8) return { output: "Give `text` (what you would tell them, a sentence or two) and `task` (the complete instruction you would work from).", isError: true };
    const sg = d.suggest();
    if (!sg) return { output: "There's no crew here.", isError: true };
    const at = now();
    const st = await d.state(t.id);
    if (initiativeOf(t) === "asked") return { output: "The person set you to speak only when asked: don't offer work. Answer what they ask." };
    if (notesToday(st, at, d.tz?.()) >= NOTES_PER_DAY) return { output: "You have said enough for today: leave it for tomorrow." };
    const key = suggestionKey("offer", task);
    const why = whyNot(t.suggestions ?? [], key, at);
    if (why === "open") return { output: "That offer is already waiting on the person: don't offer it again." };
    if (why === "added") return { output: "The person already said go ahead to that." };
    if (why === "cooling") return { output: "The person said not now to that within the last 14 days. Carry on without it." };
    const r = await sg.offer(place.sid, place.lane, t, "offer", clip(task, 220), { task: clip(task, 1200), shared: place.shared }, key, "Take this on?");
    if (r.isError || !r.id) return r;
    await d.save(t.id, { ...st, day: dayKey(at, d.tz?.()), notes: notesToday(st, at, d.tz?.()) + 1 });
    return { output: "Put to the person as a card: Go ahead or Not now. Don't start the work: it begins only if they say go ahead." };
  }

  /** What Go ahead does: the offer's task becomes a normal turn of the mate's. */
  async function goAhead(t: Teammate, s: Suggestion, at: { sid: string; lane: string }): Promise<string | null> {
    const task = String(s.payload.task ?? "");
    if (!task) return "That offer has nothing in it.";
    const ok = await d.start(t, task, { sid: at.sid, lane: at.lane, shared: false });
    return ok ? null : `${t.name} couldn't start that now.`;
  }

  return { pass, tick, hint, offerWork, goAhead, state: d.state };
}

export type CrewInitiative = ReturnType<typeof crewInitiative>;

/** The mate's note on how to use offer_work (read into its instructions with every turn): short, and the rule that matters. */
export const INITIATIVE_NOTE =
  "When you see work worth doing that nobody asked for, offer it instead of doing it: offer_work (a sentence to tell them, and the complete instruction you would work from). It shows as a card, Go ahead or Not now, and you start only if they say go ahead. Offer rarely, and never the same thing twice.";
