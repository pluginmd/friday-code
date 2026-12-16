/**
 * Teach by showing (spec 28, behaviour 5; Arun, 2026-12-12: "Teach Ivy a task"): the person does a task once in the mate's own
 * browser, Friday writes down what they did as steps in plain words, they change what isn't right, and it becomes a normal crew
 * skill plus a routine that calls it. No Node in here: the page records with it and the server replays with it.
 *
 * What is kept, and what never is. A step is the page (its address without any query, and its title), what was clicked or typed in
 * by its own accessible label, a choice taken, a download, a sign-in the person did themselves. A value typed is never kept, not
 * even to look at: the recorder is only told that something was typed in a field, never what. A password field, a code, a card or a
 * key becomes "you do this part". A typed field is a named blank ("the refund amount") that is asked for each time. Nothing
 * leaves this computer but the step words, to the cheapest model, once, to tidy them (and not even that when it is unavailable).
 */
import { labelsIn } from "./browser-steps.js";
import { SIGN_IN_MARK } from "./browser-mark.js";
import type { BrowserAnswer, BrowserAsk } from "./browser-driver.js";
import type { GoAhead } from "./guardrails.js";
import { rulesOf, verdict } from "./mate-rules.js";
import { hideSecrets } from "./secrets.js";

/** How long a recording runs: ten minutes, then it stops by itself. */
export const TEACH_MAX_MS = 10 * 60_000;
/** The most steps one recording keeps. */
export const MAX_STEPS = 60;

export type StepKind = "open" | "click" | "type" | "choose" | "download" | "handover";

/** One step of what the person did, as it is kept and shown. */
export interface TeachStep {
  id: string;
  kind: StepKind;
  /** The step in plain words, which the person can change. */
  words: string;
  /** For an open: the page's address, without a query or a fragment. */
  url?: string;
  /** The page's title, as it was. */
  page?: string;
  /** What was clicked, typed in or chosen from, by its accessible label or field name. */
  label?: string;
  /** For a choice: the option taken. A choice a person marks as changing each time has a blank instead. */
  choice?: string;
  /** Changes each time: the blank's name ("the refund amount"), asked for at each run. */
  blank?: string;
  /** For a click that went to another page: where (path only). */
  to?: string;
  /** The kind of go-ahead the step needs at replay, when it is one (money, delete, outside, ship). */
  asks?: GoAhead;
}

/** What the page's recorder reports. It never carries a value that was typed. */
export type RawEvent =
  | { t: "open"; url: string; title?: string }
  | { t: "click"; label: string; download?: string }
  | { t: "type"; label: string; field?: FieldFacts }
  | { t: "choose"; label: string; choice: string; field?: FieldFacts };

export interface FieldFacts {
  type?: string;
  name?: string;
  id?: string;
  autocomplete?: string;
}

// ── What is never kept ────────────────────────────────────────────────────────────────────────────────────────────────────────

const SECRET_NAME = /pass(word|wd|code|phrase)?\b|secret|token|api[-_ ]?key|private[-_ ]?key|credential|\bcard\b|card[-_ ]?(number|no)|\bcc[-_ ]?(num|number|csc|exp)|\bcvv\b|\bcvc\b|\bcsc\b|\bssn\b|social security|\biban\b|\bpin\b|\botp\b|one[-_ ]?time|verification code|security code|routing number|account number|2fa|\bmfa\b/i;
const CARD = /\b(?:\d[ -]?){13,19}\b/;

/** A field that takes a secret: a password, a code, a card, a key. Typed in, it is never a step with a blank: it is the person's. */
export function sensitiveField(f: FieldFacts | undefined, label = ""): boolean {
  if (f?.type === "password") return true;
  if (/(^|\s)(cc-|one-time-code|current-password|new-password)/i.test(f?.autocomplete ?? "")) return true;
  return SECRET_NAME.test(`${f?.name ?? ""} ${f?.id ?? ""} ${f?.autocomplete ?? ""} ${label}`);
}

/** Text that looks like a secret or a card number: not kept. */
export const looksSecret = (s: string): boolean => hideSecrets(s).hidden > 0 || CARD.test(s);

// ── Words ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const tidy = (s: string, n = 80) => clip(hideSecrets(s.replace(/\s+/g, " ").trim()).text, n);

/** An address without a query, a fragment or a login in it; null when it isn't a web page. */
export function cleanUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const path = u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "");
    return hideSecrets(`${u.protocol}//${u.host}${path}`).text;
  } catch {
    return null;
  }
}

const siteOf = (url: string): string => {
  try {
    const u = new URL(url);
    return `${u.host.replace(/^www\./, "")}${u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return url;
  }
};
const pathOf = (url: string): string => {
  try {
    return new URL(url).pathname || "/";
  } catch {
    return url;
  }
};

/** A blank's name from the field it fills: "Refund amount" becomes "refund amount". */
export const blankFor = (label: string): string => tidy(label.replace(/^(the|a|an)\s+/i, "").replace(/[:*]+$/, ""), 40).toLowerCase() || "text";

const dropThe = (b: string) => b.replace(/^the\s+/i, "");

/** Plain words for a step, in the one way each kind is said (so a reworded step can be read back, reword below). */
export function wordsFor(s: Pick<TeachStep, "kind" | "url" | "label" | "choice" | "blank" | "page">): string {
  switch (s.kind) {
    case "open":
      return `Open ${s.url ? siteOf(s.url) : (s.page ?? "the page")}`;
    case "click":
      return `Click ${s.label || "the button"}`;
    case "download":
      return `Download ${s.label || "the file"}`;
    case "type":
      return `Type ${s.blank ? `the ${dropThe(s.blank)}` : "the text"}${s.label ? ` in ${s.label}` : ""}`;
    case "choose":
      return s.blank ? `Choose ${dropThe(s.blank)}${s.label ? ` in ${s.label}` : ""}` : `Choose ${s.choice || "the option"}${s.label ? ` in ${s.label}` : ""}`;
    case "handover":
      return "Sign in, or enter a code (you do this part)";
  }
}

/**
 * A step after the person rewrote its words: what it targets follows the words where they say it ("Click Confirm" now clicks
 * Confirm), so editing changes what is done and not only what is read. Words that fit no pattern are kept as the person wrote them.
 */
export function reword(s: TeachStep, words: string): TeachStep {
  const w = tidy(words, 160);
  if (!w) return s;
  const next: TeachStep = { ...s, words: w };
  let m: RegExpExecArray | null;
  if (s.kind === "click" && (m = /^(?:click|press|tap|select)\s+(.+)$/i.exec(w))) next.label = tidy(m[1]!, 80);
  else if (s.kind === "download" && (m = /^download\s+(.+)$/i.exec(w))) next.label = tidy(m[1]!, 80);
  else if (s.kind === "type" && (m = /^type\s+(.+?)(?:\s+in\s+(.+))?$/i.exec(w))) {
    if (m[2]) next.label = tidy(m[2], 80);
    if (s.blank && !/^the text$/i.test(m[1]!)) next.blank = blankFor(m[1]!);
  } else if (s.kind === "choose" && (m = /^choose\s+(.+?)(?:\s+in\s+(.+))?$/i.exec(w))) {
    if (m[2]) next.label = tidy(m[2], 80);
    if (s.blank) next.blank = blankFor(m[1]!);
    else next.choice = tidy(m[1]!, 80);
  } else if (s.kind === "open" && (m = /^open\s+(.+)$/i.exec(w))) {
    const u = cleanUrl(/^https?:\/\//i.test(m[1]!) ? m[1]! : `https://${m[1]}`);
    if (u) next.url = u;
  }
  return next;
}

/** A step with its words and the go-ahead it would need, made once. */
function made(id: string, s: Omit<TeachStep, "id" | "words" | "asks">): TeachStep {
  const step: TeachStep = { id, ...s, words: "" };
  step.words = wordsFor(step);
  const asks = askKindOf(step);
  if (asks) step.asks = asks;
  return step;
}

// ── Go-aheads at replay ───────────────────────────────────────────────────────────────────────────────────────────────────────

const ASK_MONEY = /\b(pay|payment|pay now|buy|purchase|place (an? )?order|check ?out|refund|transfer|send money|donate|subscribe|upgrade|top up|wire)\b/i;
const ASK_DELETE = /\b(delete|remove|erase|destroy|discard|close (the |my )?account|cancel (the |my )?(subscription|account|order|plan))\b/i;
const ASK_SHIP = /\b(merge|deploy|release|ship|go live|push to (prod|production|main))\b/i;
const ASK_OUTSIDE = /\b(send|post|publish|tweet|reply|share|invite|email|submit|announce|confirm|approve|authori[sz]e|book|unsubscribe)\b/i;
const ASK_KEYS = /\b(api key|secret|token|private key|credentials?)\b/i;

/** The kind of go-ahead a step needs when it is replayed, from what it says it does: null for a step that is only looking around. */
export function askKindOf(s: Pick<TeachStep, "kind" | "label" | "choice" | "words">): GoAhead | null {
  if (s.kind !== "click" && s.kind !== "choose" && s.kind !== "download") return null;
  const t = `${s.label ?? ""} ${s.choice ?? ""}`;
  if (ASK_DELETE.test(t)) return "delete";
  if (ASK_MONEY.test(t)) return "money";
  if (ASK_KEYS.test(t)) return "keys";
  if (ASK_SHIP.test(t)) return "ship";
  if (ASK_OUTSIDE.test(t)) return "outside";
  return null;
}

// ── Recording ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A click that takes the page somewhere within this long is that click's own doing, not a step of its own. */
const FOLLOW_MS = 4000;

/**
 * What is seen while the person works, kept as steps. It never holds a typed value, because it is never told one: the page's recorder
 * sends the field and not its contents, and a field that takes a secret becomes "you do this part". At the ten-minute mark it stops
 * and says so (`capped`).
 */
export class Recorder {
  readonly steps: TeachStep[] = [];
  /** Stopped by the time limit, or by the most steps. */
  capped: "time" | "steps" | null = null;
  private n = 0;
  private begun: number;
  private spent = 0;
  private since: number | null;
  private lastClick: { id: string; at: number } | null = null;
  private done = false;

  constructor(now = Date.now()) {
    this.begun = now;
    this.since = now;
  }

  /** Time recorded so far, not counting while paused. */
  elapsed(now = Date.now()): number {
    return this.spent + (this.since === null ? 0 : now - this.since);
  }
  get paused(): boolean {
    return this.since === null && !this.done;
  }
  get stopped(): boolean {
    return this.done;
  }
  pause(now = Date.now()): void {
    if (this.since !== null) (this.spent += now - this.since), (this.since = null);
  }
  resume(now = Date.now()): void {
    if (!this.done && this.since === null) this.since = now;
  }
  stop(now = Date.now()): void {
    this.pause(now);
    this.done = true;
  }
  /** True once the limit has passed (and stops it). */
  check(now = Date.now()): boolean {
    if (!this.done && this.elapsed(now) >= TEACH_MAX_MS) {
      this.capped ??= "time";
      this.stop(now);
    }
    return this.done;
  }

  /** The page's title, which arrives after its address: put on the last open step (or the click that led there) when it has none. */
  title(t: string): void {
    const page = tidy(t, 80);
    if (!page) return;
    const last = this.steps.findLast((s) => s.kind === "open" || s.to);
    if (last && !last.page) last.page = page;
  }

  private push(s: Omit<TeachStep, "id" | "words" | "asks">, now: number): TeachStep | null {
    if (this.steps.length >= MAX_STEPS) {
      this.capped ??= "steps";
      this.stop(now);
      return null;
    }
    const step = made(`s${++this.n}`, s);
    this.steps.push(step);
    return step;
  }

  /** One thing the person did. Returns the step it made or changed, or null when it was nothing to keep. */
  add(ev: RawEvent, now = Date.now()): TeachStep | null {
    if (this.check(now) || this.since === null) return null;
    const last = this.steps.at(-1);
    if (ev.t === "open") {
      const url = cleanUrl(ev.url);
      if (!url) return null;
      // The page a click led to: said by the click, not a step of its own.
      if (this.lastClick && now - this.lastClick.at < FOLLOW_MS) {
        const c = this.steps.find((x) => x.id === this.lastClick!.id);
        if (c) {
          c.to = pathOf(url);
          if (ev.title) c.page = tidy(ev.title, 80);
          this.lastClick = null;
          return c;
        }
      }
      if (last?.kind === "open" && last.url === url) return null;
      return this.push({ kind: "open", url, ...(ev.title ? { page: tidy(ev.title, 80) } : {}) }, now);
    }
    const label = tidy(ev.label || "", 80);
    if (ev.t === "click") {
      if (!label && !ev.download) return null;
      if (looksSecret(ev.label || "")) return null;
      const file = ev.download ? tidy(ev.download.replace(/[?#].*$/, "").split("/").pop() ?? "", 80) : "";
      const step = this.push(file ? { kind: "download", label: file } : { kind: "click", label }, now);
      this.lastClick = step ? { id: step.id, at: now } : null;
      return step;
    }
    this.lastClick = null;
    if (ev.t === "type") {
      if (sensitiveField(ev.field, label)) return last?.kind === "handover" ? null : this.push({ kind: "handover" }, now);
      // Typing in the same field again is the same step.
      if (last?.kind === "type" && last.label === label) return null;
      return this.push({ kind: "type", ...(label ? { label } : {}), blank: blankFor(label || "text") }, now);
    }
    // A choice: kept by its label only when it can't be a secret; otherwise it is a blank.
    const choice = tidy(ev.choice || "", 80);
    if (sensitiveField(ev.field, label)) return last?.kind === "handover" ? null : this.push({ kind: "handover" }, now);
    if (last?.kind === "choose" && last.label === label) {
      const same = last;
      if (!choice || looksSecret(ev.choice || "")) same.blank = blankFor(label || "choice");
      else same.choice = choice;
      same.words = wordsFor(same);
      return same;
    }
    return this.push({ kind: "choose", ...(label ? { label } : {}), ...(!choice || looksSecret(ev.choice || "") ? { blank: blankFor(label || "choice") } : { choice }) }, now);
  }
}

// ── The draft ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Draft {
  name: string;
  when: string;
  /** The steps' words, one for each step, in order. */
  steps: string[];
}

/** The draft with no model: the steps in plain words as they were seen, named for where it started. */
export function draftFallback(steps: readonly TeachStep[]): Draft {
  const first = steps.find((s) => s.url);
  const where = first?.url ? siteOf(first.url).split("/")[0]! : "";
  return { name: where ? `Do a task on ${where}` : "A task I was shown", when: where ? `When the same task needs doing on ${where}, the way it was shown.` : "When the same task needs doing, the way it was shown.", steps: steps.map((s) => s.words) };
}

export const DRAFT_SYSTEM =
  'You tidy a list of steps a person did once in a browser into a short skill a crew mate can repeat. Reply with JSON only: {"name": a short title of the task (under 6 words), "when": one line on when to use it, "steps": an array with exactly one plain-words line per step given, in the same order, keeping what it says (names of buttons stay as they are)}. No values, no secrets, no new steps.';

/** What the model is asked: the step words, numbered. */
export const draftPrompt = (steps: readonly TeachStep[]): string => `The steps, in order:\n${steps.map((s, i) => `${i + 1}. ${s.words}${s.blank ? " (changes each time)" : ""}`).join("\n")}`;

/** The model's answer as a draft: its title and when, and its step words only when it kept every step (else the seen words stay). */
export function readDraft(said: string | null | undefined, steps: readonly TeachStep[]): Draft {
  const base = draftFallback(steps);
  if (!said) return base;
  try {
    const j = JSON.parse(/\{[\s\S]*\}/.exec(said)?.[0] ?? "") as { name?: unknown; when?: unknown; steps?: unknown };
    const name = typeof j.name === "string" ? tidy(j.name, 60) : "";
    const when = typeof j.when === "string" ? tidy(j.when, 200) : "";
    const words = Array.isArray(j.steps) && j.steps.length === steps.length && j.steps.every((x) => typeof x === "string" && x.trim()) ? (j.steps as string[]).map((x) => tidy(x, 160)) : null;
    return { name: name || base.name, when: when || base.when, steps: words ?? base.steps };
  } catch {
    return base;
  }
}

/** The blanks of a recording, in order, each once. */
export const blanksOf = (steps: readonly TeachStep[]): string[] => [...new Set(steps.flatMap((s) => (s.blank ? [s.blank] : [])))];

/** The skill's steps, as a crew mate reads them: numbered, the blanks named, the go-aheads marked. */
export function skillSteps(steps: readonly TeachStep[]): string {
  const lines = steps.map((s, i) => `${i + 1}. ${s.words}${s.kind === "open" && s.url ? ` (${s.url})` : ""}${s.asks ? ` [ask the person first: ${s.asks}]` : ""}${s.kind === "handover" ? " [the person does this: wait for them]" : ""}`);
  return [
    "Do these in your own browser (the browser tool), one step at a time, reading the page before each click or typing. They were shown by the person doing the task once.",
    ...lines,
    "If a step fails (the page changed, a button isn't there), stop at once and say which step and why. Never guess another way. A step marked to ask first waits for the person's go-ahead.",
  ].join("\n");
}

/** What the skill takes: its blanks, said in words ("the refund amount; the ticket number"). */
export const skillInputs = (steps: readonly TeachStep[]): string => blanksOf(steps).map((b) => `the ${dropThe(b)}`).join("; ");

// ── Replay ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ReplayDeps {
  /** One action in the mate's own browser (the browser tool's call). */
  act(ask: BrowserAsk): Promise<BrowserAnswer>;
  /** The mate's rules (Teammate.rules or trust), for the go-aheads. */
  mate?: { rules?: Parameters<typeof rulesOf>[0]["rules"]; trust?: Parameters<typeof rulesOf>[0]["trust"] };
  /** A step that needs a go-ahead no rule gives: asked of the person. false stops the run there. */
  approve?(step: TeachStep, kind: GoAhead, index: number): Promise<boolean>;
  /** The values of the blanks, by name, for this run only. */
  values?: Record<string, string>;
  onStep?(index: number, state: "now" | "done" | "failed" | "waiting"): void;
  signal?: AbortSignal;
}

export interface ReplayResult {
  state: "succeeded" | "failed" | "needs";
  /** The step that stopped it, counting from 1. */
  failedAt?: number;
  /** In plain words: which step and why. */
  reason?: string;
}

/** What the answer to an action says went wrong: its first line, short; null when it went through. */
export function trouble(a: BrowserAnswer): { why: string; needs?: true } | null {
  const out = a.output ?? "";
  if (out.startsWith(SIGN_IN_MARK) || a.signIn) return { why: "the page wants you to sign in or pass a check, which only you do", needs: true };
  if (/^(The person|Your browsing is paused|Still waiting for the person)/.test(out)) return { why: "the page was in your hands", needs: true };
  if (a.isError) return { why: clip(out.split("\n")[0]!.replace(/\s*\(.*$/, "").trim() || "it didn't work", 140) };
  return null;
}

/**
 * The element a label names on a read page: the exact label, nothing close to it. "Continue" is never "Continue and pay $40"
 * (spec 28 audit N-007): a step that finds no exact match stops and says so, and the person fixes the step.
 */
export function findLabel(readOutput: string, label: string): number | null {
  const norm = (x: string) => x.replace(/\s+/g, " ").trim().toLowerCase();
  const want = norm(label);
  if (!want) return null;
  for (const [ref, l] of labelsIn(readOutput)) if (norm(l) === want) return ref;
  return null;
}

/** The label of one element on a read page (what the click would press); null when it isn't there. */
const labelOf = (readOutput: string, ref: number): string | null => labelsIn(readOutput).get(ref) ?? null;

/**
 * The recorded steps done again in the mate's own browser, one at a time. A step that fails stops the run there and says which and
 * why, and nothing after it is tried (never a guess at another way); a step that needs a go-ahead asks the way every other does
 * (the mate's rules: ask beats allow, a locked kind always asks); a page that wants the person stops it as needs-you.
 */
export async function replay(steps: readonly TeachStep[], d: ReplayDeps): Promise<ReplayResult> {
  const stop = (i: number, why: string, needs?: true): ReplayResult => {
    d.onStep?.(i, "failed");
    return { state: needs ? "needs" : "failed", failedAt: i + 1, reason: `Step ${i + 1}, ${steps[i]!.words}: ${why}` };
  };
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    if (d.signal?.aborted) return stop(i, "it was stopped");
    d.onStep?.(i, "now");
    if (s.kind === "handover") {
      d.onStep?.(i, "done");
      continue;
    }
    // A go-ahead the rules don't give is asked of the person; false stops the run there.
    const gate = async (kind: GoAhead, item: string): Promise<boolean> => {
      if (verdict(rulesOf(d.mate ?? {}), { guard: kind, items: [item] }).answer === "allow") return true;
      d.onStep?.(i, "waiting");
      if (!(await d.approve?.(s, kind, i))) return false;
      d.onStep?.(i, "now");
      return true;
    };
    const kind = s.asks ?? askKindOf(s);
    if (kind && !(await gate(kind, `${s.words}${s.url ? ` ${s.url}` : ""}`))) return stop(i, "it needs your go-ahead and didn't get it", true);
    if (s.kind === "open") {
      if (!s.url) return stop(i, "it has no page to open");
      const a = await d.act({ action: "open", url: s.url });
      const t = trouble(a);
      if (t) return stop(i, t.why, t.needs);
      d.onStep?.(i, "done");
      continue;
    }
    const page = await d.act({ action: "read" });
    const pt = trouble(page);
    if (pt) return stop(i, pt.why, pt.needs);
    if (s.kind === "type") {
      const field = s.label ? findLabel(page.output, s.label) : null;
      if (field === null) return stop(i, `couldn't find ${s.label ? `“${s.label}”` : "the field"} on the page`);
      const value = s.blank ? d.values?.[s.blank] : undefined;
      if (value === undefined || value === "") return stop(i, `it needs ${s.blank ? `the ${dropThe(s.blank)}` : "a value"}, which wasn't given`);
      const a = await d.act({ action: "type", ref: field, text: value });
      const t = trouble(a);
      if (t) return stop(i, t.why, t.needs);
      d.onStep?.(i, "done");
      continue;
    }
    // A click, a download, a choice: the element named by its label (a choice by the option, else the field).
    const name = s.kind === "choose" ? (s.blank ? (d.values?.[s.blank] ?? "") : (s.choice ?? "")) : (s.label ?? "");
    if (s.kind === "choose" && !name) return stop(i, `it needs ${s.blank ? `the ${dropThe(s.blank)}` : "an option"}, which wasn't given`);
    const ref = findLabel(page.output, name);
    if (ref === null) return stop(i, `couldn't find “${name}” on the page`);
    // The element it is about to press is checked as well, as the step was: what is on the page now, not only what was recorded.
    const pressed = labelOf(page.output, ref) ?? name;
    const now = askKindOf({ kind: s.kind, label: pressed, words: "" });
    if (now && now !== kind && !(await gate(now, `Click ${pressed}`))) return stop(i, "it needs your go-ahead and didn't get it", true);
    const a = await d.act({ action: "click", ref });
    const t = trouble(a);
    if (t) return stop(i, t.why, t.needs);
    d.onStep?.(i, "done");
  }
  return { state: "succeeded" };
}

// ── Steps from the page, checked again ────────────────────────────────────────────────────────────────────────────────────────

const KINDS: readonly StepKind[] = ["open", "click", "type", "choose", "download", "handover"];

/**
 * Steps as the page sends them to be drafted, tested or saved, made safe again here whatever came: a kind that exists, words and
 * labels cut and hidden of secrets, an address cleaned, a step that holds a secret dropped, the go-ahead worked out afresh.
 */
export function cleanSteps(v: unknown): TeachStep[] {
  if (!Array.isArray(v)) return [];
  const out: TeachStep[] = [];
  for (const x of v.slice(0, MAX_STEPS)) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const kind = KINDS.find((k) => k === r.kind);
    if (!kind) continue;
    const text = (k: string, n: number) => (typeof r[k] === "string" ? (r[k] as string) : "").slice(0, n * 3);
    if ([text("label", 80), text("choice", 80), text("words", 160)].some(looksSecret)) continue;
    const url = typeof r.url === "string" ? cleanUrl(r.url) : null;
    const step: TeachStep = { id: tidy(text("id", 12), 12) || `s${out.length + 1}`, kind, words: tidy(text("words", 160), 160) };
    if (url) step.url = url;
    for (const k of ["page", "label", "choice", "blank"] as const) {
      const t = tidy(text(k, 80), k === "blank" ? 40 : 80);
      if (t) step[k] = t;
    }
    if (typeof r.to === "string" && r.to.startsWith("/")) step.to = tidy(r.to, 120);
    if (!step.words) step.words = wordsFor(step);
    const asks = askKindOf(step);
    if (asks) step.asks = asks;
    out.push(step);
  }
  return out;
}

// ── What the page itself reports ──────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Runs inside the page being recorded (the mate's own browser, never anything else): reports a click, that something was typed in a
 * field (which field, never what), a choice taken and a download, by the accessible label of each. Self-contained on purpose: it is
 * sent to the page as its own text (collectorSource), so it uses nothing from here.
 */
export function collector(root: Document | HTMLElement, emit: (e: RawEvent) => void): () => void {
  const doc: Document = (root as Document).nodeType === 9 ? (root as Document) : ((root as HTMLElement).ownerDocument as Document);
  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const labelOf = (el: Element): string => {
    const aria = clean(el.getAttribute("aria-label"));
    if (aria) return aria;
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = clean(by.split(/\s+/).map((id) => doc.getElementById(id)?.textContent ?? "").join(" "));
      if (t) return t;
    }
    const id = el.getAttribute("id");
    if (id) {
      const l = Array.from(doc.querySelectorAll("label")).find((x) => x.getAttribute("for") === id);
      if (l) return clean(l.textContent);
    }
    const wrap = el.closest("label");
    if (wrap) return clean(wrap.textContent);
    const own = clean((el as HTMLElement).innerText || el.textContent);
    if (own && !/^(input|textarea|select)$/i.test(el.tagName)) return own;
    return clean(el.getAttribute("placeholder")) || clean(el.getAttribute("title")) || clean((el as HTMLInputElement).value && /^(submit|button)$/i.test((el as HTMLInputElement).type) ? (el as HTMLInputElement).value : "") || clean(el.getAttribute("name"));
  };
  const field = (el: Element): FieldFacts => ({ type: (el as HTMLInputElement).type || undefined, name: el.getAttribute("name") || undefined, id: el.getAttribute("id") || undefined, autocomplete: el.getAttribute("autocomplete") || undefined });
  const FILE = /\.(csv|pdf|xlsx?|docx?|pptx?|zip|json|txt|png|jpe?g|dmg|exe|tsv)$/i;
  const onClick = (e: Event) => {
    const t = e.target as Element | null;
    if (!t || !t.closest) return;
    if (t.closest("input:not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]), textarea, select, option, [contenteditable]")) return;
    const el = t.closest("button, a, [role=button], [role=link], [role=tab], [role=menuitem], summary, input[type=submit], input[type=button], input[type=checkbox], input[type=radio], label") ?? t;
    const a = el.closest("a");
    const href = a?.getAttribute("href") ?? "";
    const download = a && (a.hasAttribute("download") || FILE.test(href.replace(/[?#].*$/, ""))) ? a.getAttribute("download") || href : undefined;
    emit({ t: "click", label: labelOf(el), ...(download ? { download } : {}) });
  };
  const onInput = (e: Event) => {
    const t = e.target as Element | null;
    if (!t || !/^(input|textarea)$/i.test(t.tagName)) return;
    const type = ((t as HTMLInputElement).type || "").toLowerCase();
    if (/^(checkbox|radio|submit|button|file|range|color)$/.test(type)) return;
    emit({ t: "type", label: labelOf(t), field: field(t) });
  };
  const onChange = (e: Event) => {
    const t = e.target as HTMLSelectElement | null;
    if (!t || !/^select$/i.test(t.tagName)) return;
    emit({ t: "choose", label: labelOf(t), choice: clean(t.selectedOptions?.[0]?.textContent), field: field(t) });
  };
  root.addEventListener("click", onClick, true);
  root.addEventListener("input", onInput, true);
  root.addEventListener("change", onChange, true);
  return () => {
    root.removeEventListener("click", onClick, true);
    root.removeEventListener("input", onInput, true);
    root.removeEventListener("change", onChange, true);
  };
}

/** What a recorded page prints to its own console for the app to read: a line starting with this, then one event as JSON. */
export const COLLECT_MARK = "__friday_teach__";

/** The page-side recorder as the text to run in the page: it reports through the page's console, which stays on this computer. */
export const collectorSource = (): string => `if (!window.__fridayTeach) { window.__fridayTeach = 1; (${collector.toString()})(document, function (e) { console.debug(${JSON.stringify(COLLECT_MARK)} + JSON.stringify(e)); }); }`;

/** One event read from a page's console line, checked: a page is not trusted to send only what the recorder would. */
export function readRaw(j: unknown): RawEvent | null {
  if (!j || typeof j !== "object") return null;
  const r = j as Record<string, unknown>;
  const s = (v: unknown, n = 300) => (typeof v === "string" ? v.slice(0, n) : "");
  const f = (v: unknown): FieldFacts | undefined => {
    if (!v || typeof v !== "object") return undefined;
    const o = v as Record<string, unknown>;
    return { type: s(o.type, 30), name: s(o.name, 60), id: s(o.id, 60), autocomplete: s(o.autocomplete, 60) };
  };
  if (r.t === "open") return typeof r.url === "string" ? { t: "open", url: s(r.url, 2000), ...(s(r.title) ? { title: s(r.title) } : {}) } : null;
  if (r.t === "click") return { t: "click", label: s(r.label, 120), ...(s(r.download, 500) ? { download: s(r.download, 500) } : {}) };
  if (r.t === "type") return { t: "type", label: s(r.label, 120), ...(f(r.field) ? { field: f(r.field)! } : {}) };
  if (r.t === "choose") return { t: "choose", label: s(r.label, 120), choice: s(r.choice, 120), ...(f(r.field) ? { field: f(r.field)! } : {}) };
  return null;
}
