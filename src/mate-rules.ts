import type { GoAhead } from "./guardrails.js";
import { cleanScope, readAsk, riskyPush, urlHosts } from "./overnight.js";
import { MAIN_LANE, type SessionEvent } from "./types.js";

/**
 * A crew mate's rules (spec 28 wave 1, "Trust you can read"; Arun, 2026-12-12: "ask little, ask clearly, and let always mean
 * always"). They replace the flat `Teammate.trust` list: a rule is { what, where, answer }, `what` one of the go-aheads
 * (guardrails.ts), `where` the one place it holds (a site, a channel, a repository, a folder, a person, an email domain, a branch)
 * or nowhere in particular, `answer` allow or ask. A mate with no rule for something asks. When two rules fit, ask wins. The
 * locked kinds (money, keys, deleting, a merge, a sign-in, the person's own rule, a safety check) never allow, whatever is saved.
 *
 * Pure: the app reads a mate's rules, matches each go-ahead it asks, and says yes as the person for an allow (app.ts trustAnswer).
 * Away keeps its own layer on top (overnight.ts).
 */

export type RuleAnswer = "allow" | "ask";
export type ScopeKind = "site" | "channel" | "repo" | "folder" | "person" | "domain" | "branch";
export interface Scope {
  kind: ScopeKind;
  value: string;
}
export interface Rule {
  id: string;
  what: GoAhead;
  /** Where it holds; absent: anywhere (what an old trust meant). */
  where?: Scope;
  answer: RuleAnswer;
  /** The person's own words, for a rule they wrote ("Reply to Zendesk tickets under 2 lines"). */
  words?: string;
  at: number;
  /** Where it came from: a card's Always allow, the page, or a migrated trust. */
  from?: "card" | "page" | "trust";
}

/**
 * The person granting a scope in chat, in their own words ("yes to all the free submissions", "reply to Reddit comments without
 * asking", "I SAID YES TO THEM ALL"): a go-ahead that should become a standing rule rather than one card per send (crew audit,
 * 2026-12-16: about a dozen times the person had to say it again).
 */
const GRANT = /\b(?:yes to (?:all|every|each|them|the lot)|(?:to |for )?(?:all|every one) of them|without (?:asking|checking)(?: me)?|no need to (?:ask|check)|(?:don'?t|do not|never) (?:need to )?(?:ask|check with) me|stop asking|go ahead (?:with|and) (?:all|every|them)|(?:all|every|any)(?: of)? (?:the|these|those|them)?\s*\w*\s*(?:are|is) (?:fine|ok|okay|approved|a yes)|i said yes)\b/i;
export const grantsScope = (said: string): boolean => GRANT.test(said);

const plainWords = (s: string) => s.toLowerCase().replace(/[^a-z0-9@#./\s-]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * Whether `said` (what a mate quotes as the person's go-ahead) is in one of the person's own messages and grants a scope. Quoted
 * exactly, or near enough (case, quotes, punctuation): a mate can't grant itself a rule with words the person never wrote.
 */
export function grantedInChat(said: string, messages: readonly string[]): boolean {
  const q = plainWords(said);
  if (q.length < 8 || !grantsScope(said)) return false;
  return messages.some((m) => plainWords(m).includes(q));
}

/** The most rules one mate keeps. */
export const MAX_RULES = 30;
/** Kinds no rule ever allows: money, keys, deleting, a sign-in, the person's own "ask me", a switched-off safety check. A merge is locked too (below). */
export const LOCKED_KINDS: readonly GoAhead[] = ["money", "keys", "delete", "takeover", "rule", "safety"];
const KINDS: readonly GoAhead[] = ["outside", "ship", "computer", "delete", "money", "keys", "takeover", "safety", "rule"];

/** A go-ahead's facts, as the app has them. */
export interface AskFacts {
  guard: string;
  items: readonly string[];
  /** The runner's read of a connector call's input: "slack:updates", "github:owner/name", "mail:dana@x.co". */
  target?: string | undefined;
}

/** A merge of a pull request, as the tools write it: `gh pr merge 12`, or a merge button clicked on a pull request's page. */
export const mergesPr = (items: readonly string[] = []) => items.some((i) => /\bgh\s+pr\s+merge\b/.test(i) || /\b(merge pull request|squash and merge|rebase and merge|confirm merge)\b/i.test(i));

/** A go-ahead no rule may allow: a locked kind, or the merge of a pull request (merged on Full access only once checks pass). */
export function isLocked(a: AskFacts): boolean {
  if (LOCKED_KINDS.includes(a.guard as GoAhead)) return true;
  return a.guard === "ship" && mergesPr(a.items);
}

/**
 * Whether a room on "Run on its own" may say yes to a go-ahead for Friday: not for a locked kind (money, keys, deleting, a sign-in,
 * the person's own rule, a safety check, a merge), not for one the mate's own rules say to ask about, not for a command Friday
 * can't read (its guard is "safety"). Those wait for the person, run on its own or not.
 */
export function selfRunMayAnswer(m: { rules?: readonly Rule[] | undefined; trust?: readonly GoAhead[] | undefined } | null | undefined, ask: { guard?: string | undefined; items?: readonly string[] | undefined; target?: string | undefined }): boolean {
  const facts: AskFacts = { guard: ask.guard ?? "", items: ask.items ?? [], target: ask.target };
  if (isLocked(facts)) return false;
  return !m || verdict(rulesOf(m), facts).answer !== "ask";
}

/** Old trust kinds as allow rules with no scope (read-time migration: nothing is rewritten until the person changes it). */
export function migrate(trust: readonly GoAhead[] | undefined, at = 0): Rule[] {
  return (trust ?? []).map((what) => ({ id: `trust-${what}`, what, answer: "allow" as const, at, from: "trust" as const }));
}

/**
 * The rules left when the Decisions page changes what a mate does on its own (its trust list): the migrated trust is replaced by the
 * new list, and a kind taken off it ("Ask me again") also loses the allow rules a card or the Rules page saved for it, so it really
 * asks again (spec 28 audit N-010). Asks stay.
 */
export function revokedTrust(rules: readonly Rule[], trust: readonly GoAhead[]): Rule[] {
  const was = new Set(rules.filter((r) => r.answer === "allow" && !r.where).map((r) => r.what));
  const revoked = new Set([...was].filter((k) => !trust.includes(k)));
  return rules.filter((r) => r.from !== "trust" && !(r.answer === "allow" && revoked.has(r.what)));
}

/** A mate's rules: the ones it has, else its old trust read as rules. */
export const rulesOf = (m: { rules?: readonly Rule[] | undefined; trust?: readonly GoAhead[] | undefined }): readonly Rule[] => m.rules ?? migrate(m.trust);

const host = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/:?#].*$/, "");
const EMAIL = /^[^\s@<>"']+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i;

/** What one item of a go-ahead touches, as scopes a rule can name. */
export function scopesOf(guard: string, item: string, target?: string): Scope[] {
  const out: Scope[] = [];
  const add = (kind: ScopeKind, value: string) => value && !out.some((s) => s.kind === kind && s.value === value) && out.push({ kind, value });
  const [svc, where = ""] = (target ?? "").split(":", 2) as [string, string?];
  if (svc === "mail" && where) {
    // Every recipient (askTarget lists to, cc and bcc, comma apart): a rule must cover each one.
    for (const addr of where.split(",")) {
      const m = EMAIL.exec(addr.trim());
      if (m) {
        add("person", addr.trim().toLowerCase());
        add("domain", m[1]!.toLowerCase());
      }
    }
  }
  const read = readAsk({ guard, item, ...(target ? { target } : {}) });
  if (read) {
    if (read.kind === "form") add("site", read.place);
    else if (read.kind === "post") add("channel", read.place);
    else if (read.kind === "reply") add("repo", read.place);
    else for (const b of read.places ?? [read.place]) add("branch", b);
  }
  if (guard === "outside") {
    // Every address in the command, read the way a browser reads it (new URL().hostname); one with a user:pass@ part, or that
    // doesn't parse, is a site no rule names.
    const u = urlHosts(item);
    for (const h of u.hosts) add("site", h);
    if (u.bad) add("site", "!unreadable-address");
  }
  return out;
}

const hostCovers = (rule: string, place: string) => place === rule || place.endsWith(`.${rule}`);
const globMatch = (pattern: string, s: string) => (pattern.endsWith("*") ? s.startsWith(pattern.slice(0, -1)) : s === pattern);

/**
 * Whether a rule's place holds for what an item touches. Every place the item touches must be covered, not any one: a command that
 * posts to zendesk.com and also to evil.example, or an email to dana@ok.co with bcc to someone else, is not covered by a rule for one.
 */
function placeHolds(w: Scope, scopes: readonly Scope[]): boolean {
  const of = (k: ScopeKind) => scopes.filter((s) => s.kind === k);
  if (w.kind === "site") {
    const sites = of("site");
    return sites.length > 0 && sites.every((s) => hostCovers(w.value, s.value));
  }
  if (w.kind === "person") {
    const to = of("person");
    return to.length > 0 && to.every((s) => s.value === w.value);
  }
  if (w.kind === "domain") {
    const to = of("person");
    if (to.length) return to.every((s) => s.value.endsWith(`@${w.value}`));
    return of("domain").some((s) => s.value === w.value);
  }
  if (w.kind === "branch") {
    const b = of("branch");
    return b.length > 0 && b.every((s) => globMatch(w.value, s.value));
  }
  if (w.kind === "folder") return of("folder").some((s) => s.value === w.value || s.value.startsWith(`${w.value.replace(/\/+$/, "")}/`));
  return of(w.kind).some((s) => s.value === w.value);
}

/**
 * Whether a rule covers one item. A rule with no place is "anywhere", but an unscoped ship allow still never covers a force-push or
 * a push to a shared branch (main, master, release, prod): that stays a decision each time.
 */
export const covers = (r: Rule, guard: string, item: string, target?: string): boolean => {
  if (r.what !== guard) return false;
  if (!r.where) return !(guard === "ship" && r.answer === "allow" && riskyPush(item));
  return placeHolds(r.where, scopesOf(guard, item, target));
};

export interface Verdict {
  /** allow: say yes without asking; ask: a rule says ask (it beats allow, and Full access); null: no rule, so it asks as it always has. */
  answer: RuleAnswer | null;
  rule?: Rule;
}

/**
 * How the rules answer a go-ahead. Ask beats allow; no rule means ask; a locked kind never allows. With several items (commands in
 * one go-ahead) it allows only when every one is allowed.
 */
export function verdict(rules: readonly Rule[], a: AskFacts): Verdict {
  const items = a.items.length ? a.items : [""];
  let allowed: Rule | undefined;
  let all = true;
  for (const item of items) {
    const fit = rules.filter((r) => covers(r, a.guard, item, a.target));
    const ask = fit.find((r) => r.answer === "ask");
    if (ask) return { answer: "ask", rule: ask };
    const allow = fit.find((r) => r.answer === "allow");
    if (allow) allowed ??= allow;
    else all = false;
  }
  if (isLocked(a) || !allowed || !all) return { answer: null };
  return { answer: "allow", rule: allowed };
}

/** Services a draft names by name ("Reddit", "X"), as the site a rule holds to. */
const SEND_SITES: Record<string, string> = { reddit: "reddit.com", x: "x.com", twitter: "x.com", linkedin: "linkedin.com", "hacker news": "news.ycombinator.com", "product hunt": "producthunt.com", discord: "discord.com", zendesk: "zendesk.com", notion: "notion.so", linear: "linear.app" };

/** What a draft to send (propose_send: where it goes and to whom) touches, as scopes a rule can name. */
export function sendScopes(via: string, to: string): Scope[] {
  const out: Scope[] = [];
  const add = (kind: ScopeKind, value: string) => value && !out.some((s) => s.kind === kind && s.value === value) && out.push({ kind, value });
  const emails = to.match(/[^\s@<>"',;:]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi) ?? [];
  for (const e of emails) {
    add("person", e.toLowerCase());
    add("domain", e.slice(e.lastIndexOf("@") + 1).toLowerCase());
  }
  const rest = `${via} ${to}`.replace(/[^\s@<>"',;:]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi, " ");
  const channel = /(?:^|\s)#([\w.-]{1,80})/.exec(to)?.[1];
  if (channel) add("channel", channel.toLowerCase());
  for (const m of rest.matchAll(/(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#]\S*)?/gi)) if (!/^\d+(\.\d+)*$/.test(m[1]!)) add("site", host(m[1]!));
  const repo = /\b([\w.-]+\/[\w.-]+)\b/.exec(to.replace(/https?:\/\/\S+/g, ""))?.[1];
  if (repo && /github|issue|pull|\bpr\b/i.test(`${via} ${to}`) && !/^r\//i.test(repo)) add("repo", repo.toLowerCase());
  if (!out.some((s) => s.kind === "site")) for (const [name, site] of Object.entries(SEND_SITES)) if (new RegExp(`\\b${name}\\b`, "i").test(via)) add("site", site);
  return out;
}

/**
 * How the mate's rules answer a draft it would send (propose_send): allow when a standing rule covers where it goes, so it goes
 * out without a card (crew audit, 2026-12-16: a card per item after "yes to them all"); ask when a rule says ask; null otherwise.
 */
export function sendVerdict(rules: readonly Rule[], send: { via: string; to: string }): Verdict {
  const scopes = sendScopes(send.via, send.to);
  const fit = rules.filter((r) => r.what === "outside" && (r.where ? placeHolds(r.where, scopes) : true));
  const ask = fit.find((r) => r.answer === "ask");
  if (ask) return { answer: "ask", rule: ask };
  const allow = fit.find((r) => r.answer === "allow");
  return allow ? { answer: "allow", rule: allow } : { answer: null };
}

/** The place a rule saved from a card would name, as plain as the card can say it; null when there is no one place to name. */
export function ruleFor(a: AskFacts): { what: GoAhead; where: Scope } | null {
  if (isLocked(a) || (a.guard !== "outside" && a.guard !== "ship") || !a.items.length) return null;
  const per = a.items.map((i) => scopesOf(a.guard, i, a.target));
  // Mail to several people has no one person to name; neither has a command that touches several sites or branches.
  if (per.some((s) => s.filter((x) => x.kind === "person" || x.kind === "site" || x.kind === "branch").some((x, _, all) => all.filter((y) => y.kind === x.kind).length > 1))) return null;
  const order: ScopeKind[] = ["person", "channel", "repo", "branch", "site"];
  for (const kind of order) {
    const first = per[0]!.find((s) => s.kind === kind);
    if (first && per.every((s) => s.some((x) => x.kind === kind && x.value === first.value))) return { what: a.guard, where: first };
  }
  return null;
}

/** What a rule does, in plain words after the mate's name: "email dana@yourteam.co", "post in #launch". */
export function doesWords(r: Pick<Rule, "what" | "where">): string {
  const w = r.where;
  if (!w) {
    return { outside: "send things outside", ship: "ship its work", computer: "change the computer's settings", delete: "delete", money: "spend money", keys: "use keys", takeover: "sign in", safety: "switch off a safety check", rule: "go past your rule" }[r.what];
  }
  switch (w.kind) {
    case "person":
      return `email ${w.value}`;
    case "domain":
      return `email anyone at ${w.value}`;
    case "channel":
      return `post in #${w.value}`;
    case "repo":
      return `comment on GitHub in ${w.value}`;
    case "site":
      return `send to ${w.value}`;
    case "branch":
      return w.value.endsWith("*") ? `push to ${w.value}` : `push ${w.value}`;
    case "folder":
      return `change files in ${w.value}`;
  }
}

/** A rule as a sentence: "Ivy may email dana@yourteam.co without asking" / "Ivy asks first before emailing …". */
export const ruleSentence = (name: string, r: Pick<Rule, "what" | "where" | "answer" | "words">) => (r.words ? r.words : r.answer === "allow" ? `${name} may ${doesWords(r)} without asking` : `${name} asks before it does: ${doesWords(r)}`);

/** A rule as a short row title for the page: "Email dana@yourteam.co". */
export const ruleTitle = (r: Pick<Rule, "what" | "where" | "words">) => r.words ?? doesWords(r).replace(/^./, (c) => c.toUpperCase());

/** The graded risk line a go-ahead's chip says, in plain words, and its tone. */
export function riskOf(a: AskFacts): { label: string; tone: "bad" | "warn" } {
  switch (a.guard) {
    case "money":
      return { label: "Spends money", tone: "bad" };
    case "delete":
      return { label: "Can't be undone", tone: "bad" };
    case "keys":
      return { label: "Shares your data outside this chat", tone: "bad" };
    case "safety":
      return { label: "Turns off a safety check", tone: "bad" };
    case "computer":
      return { label: "Changes your computer's settings", tone: "warn" };
    case "ship": {
      if (a.items.every((i) => /\bgit\s+push\b/.test(i) && !/\b(main|master|release|prod)/.test(i))) return { label: "Changes files in your project", tone: "warn" };
      return { label: "Can't be undone", tone: "bad" };
    }
    case "outside": {
      const outside = a.items.some((i) => /@|\bmail|\bsend_message\b|\bsend_email\b/i.test(i)) || /^mail:/.test(a.target ?? "");
      return outside ? { label: "Sends to someone outside your company", tone: "warn" } : { label: "Shares your data outside this chat", tone: "warn" };
    }
    default:
      return { label: "Asks first", tone: "warn" };
  }
}

/**
 * Whether the phone may offer Always allow for this go-ahead (spec 28 decisions, question 1): only when the rule would be scoped
 * and the action can be undone (a branch pushed, a file changed in one folder). Never for what is seen outside, spent or deleted.
 */
export function phoneMayAlways(a: AskFacts): boolean {
  const r = ruleFor(a);
  return !!r && r.what === "ship" && (r.where.kind === "branch" || r.where.kind === "folder");
}

/** How long a phone-saved rule shows Undo. */
export const PHONE_UNDO_MS = 10 * 60_000;
/** How long a go-ahead from a background run waits before it expires. */
export const EXPIRE_MS = 30 * 60_000;

/**
 * When a go-ahead expires: half an hour after it was asked (`at`, the time its card was logged), from a background run (a routine,
 * a wake, a check-in) or a chat alike. A chat's used to wait for good, and a card nobody answered held the mate's whole task (crew
 * audit, 2026-12-16). Read from the log, so a restart counts on from the ask, not from the restart.
 */
export const expiresAt = (at: number, ms = EXPIRE_MS): number => at + ms;

/** What a mate is told when its go-ahead expires: skip that one step, never stop the task. */
export const NOT_APPROVED_IN_TIME = "Not approved in time: skip that step and do the rest of your task. Say in one line what you skipped, so the person can ask for it later.";

/** The go-ahead's age as the card says it of Expired ("30 minutes"). */
export const waitedWords = (ms: number): string => (ms < 90_000 ? "a minute" : ms < 3_600_000 ? `${Math.round(ms / 60_000)} minutes` : ms < 5_400_000 ? "an hour" : `${Math.round(ms / 3_600_000)} hours`);

/** Rules as the page sends them: known kinds, a scope each when named, ask or allow, locked kinds never allow, at most MAX_RULES. */
export function cleanRules(v: unknown, now = Date.now()): Rule[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: Rule[] = [];
  const SCOPES: ScopeKind[] = ["site", "channel", "repo", "folder", "person", "domain", "branch"];
  for (const x of v) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const what = r.what as GoAhead;
    if (!KINDS.includes(what)) continue;
    const answer: RuleAnswer = r.answer === "ask" ? "ask" : "allow";
    // A locked kind never allows: only an ask is kept for it.
    if (answer === "allow" && LOCKED_KINDS.includes(what)) continue;
    let where: Scope | undefined;
    const w = r.where as Record<string, unknown> | undefined;
    if (w && typeof w === "object" && SCOPES.includes(w.kind as ScopeKind) && typeof w.value === "string") {
      const kind = w.kind as ScopeKind;
      let value = w.value.trim().toLowerCase().slice(0, 120);
      if (kind === "site" || kind === "domain") value = host(value);
      else if (kind === "channel") value = value.replace(/^#/, "");
      else if (kind === "folder") value = w.value.trim().slice(0, 200);
      if (value) where = { kind, value };
    }
    const id = typeof r.id === "string" && /^[\w-]{2,40}$/.test(r.id) ? r.id : `r-${now.toString(36)}${out.length}`;
    const words = typeof r.words === "string" && r.words.trim() ? r.words.replace(/\s+/g, " ").trim().slice(0, 160) : undefined;
    const from = r.from === "card" || r.from === "page" || r.from === "trust" ? r.from : undefined;
    // An allow for sending outside or shipping always names one place; only an old migrated trust is unscoped.
    if (answer === "allow" && !where && (what === "outside" || what === "ship") && from !== "trust") continue;
    out.push({ id, what, ...(where ? { where } : {}), answer, ...(words ? { words } : {}), at: typeof r.at === "number" ? r.at : now, ...(from ? { from } : {}) });
    if (out.length >= MAX_RULES) break;
  }
  return out;
}

/** Whether `a` and `b` are the same rule (the same kind, place and answer): adding it twice changes nothing. */
export const sameRule = (a: Pick<Rule, "what" | "where" | "answer">, b: Pick<Rule, "what" | "where" | "answer">) => a.what === b.what && a.answer === b.answer && a.where?.kind === b.where?.kind && a.where?.value === b.where?.value;

/**
 * The person's words as a rule ("Reply to Zendesk tickets under 2 lines", "Never post on weekends", "Ask before emailing anyone
 * outside the company"): a deterministic read of what they asked for, with a safe fallback. Returns null when it can't tell what
 * kind of action it is about; the caller then keeps the words as one of the mate's own rules, told to it with every message.
 */
export function parseRule(text: string): Pick<Rule, "what" | "where" | "answer" | "words"> | null {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return null;
  const answer: RuleAnswer = /\b(ask|check with me|confirm|never|don'?t|do not|must not|before)\b/i.test(t) ? "ask" : "allow";
  const words = t.slice(0, 160);
  const email = /[^\s@<>"']+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/i.exec(t)?.[0]?.toLowerCase();
  const channel = /(?:^|\s)#([\w.-]{1,80})/.exec(t)?.[1]?.toLowerCase();
  const repo = /\b([\w.-]+\/[\w.-]+)\b/.exec(t.replace(/https?:\/\/\S+/g, ""))?.[1]?.toLowerCase();
  const url = /(?:https?:\/\/)?((?:[a-z0-9-]+\.)+(?:com|io|co|org|net|dev|app|ai|so|xyz))\b/i.exec(t)?.[1]?.toLowerCase();
  const tool = /\b(slack|zendesk|github|gmail|linear|notion|x|twitter|linkedin)\b/i.exec(t)?.[1]?.toLowerCase();
  const sites: Record<string, string> = { zendesk: "zendesk.com", linkedin: "linkedin.com", twitter: "x.com", x: "x.com", notion: "notion.so", linear: "linear.app" };
  if (/\b(money|pay|spend|purchase|buy|charge|refund)\b/i.test(t)) return { what: "money", answer: "ask", words };
  if (/\b(delete|remove|erase|wipe)\b/i.test(t)) return { what: "delete", answer: "ask", words };
  if (/\b(key|password|passwords|token|secret|credential)s?\b/i.test(t)) return { what: "keys", answer: "ask", words };
  // Plain words never become an allow with no place: "Reply to customers by email" is kept as the person's own words instead.
  if (/\b(push|commit|branch|deploy|publish|release|merge)\b/i.test(t)) return answer === "allow" ? null : { what: "ship", answer, words, ...(repo ? { where: { kind: "repo" as const, value: repo } } : {}) };
  if (/\b(email|mail|send|reply|respond|post|message|comment|tweet|share|submit|file|form|ticket)/i.test(t)) {
    const where: Scope | undefined = email ? { kind: "person", value: email } : channel ? { kind: "channel", value: channel } : repo && /github|issue|pull/i.test(t) ? { kind: "repo", value: repo } : url ? { kind: "site", value: url } : tool && sites[tool] ? { kind: "site", value: sites[tool]! } : undefined;
    if (answer === "allow" && !where) return null;
    return { what: "outside", answer, words, ...(where ? { where } : {}) };
  }
  return null;
}

/** The person whose message started the run a go-ahead came from (spec 28: only they answer it in a room with others); null for a background run. */
export function requesterOf(events: readonly SessionEvent[], lane: string): { id: string; name: string } | null {
  const started = events.findLast((e) => (e.lane ?? MAIN_LANE) === lane && e.body.type === "run.started");
  const sb = started?.body;
  const cause = sb?.type === "run.started" ? events.find((e) => e.seq === sb.causedBy) : undefined;
  return cause && cause.actor.kind === "human" ? { id: cause.actor.id, name: cause.actor.name.split(/\s+/)[0]! } : null;
}

/**
 * A place a mate names in a suggested rule ("#launch", "dana@northwind.co", "@northwind.co", "northwind.co", "acme/web", "~/code",
 * for a ship rule a branch like "friday/*") as a scope. One email is one person, never its whole domain; only "@northwind.co" is a
 * domain. undefined when it names nothing a rule can hold to.
 */
export function scopeOfPlace(raw: string | undefined, what?: GoAhead): Scope | undefined {
  const v = (raw ?? "").trim();
  if (!v) return undefined;
  if (what === "ship") {
    const b = cleanScope("push", v);
    return b ? { kind: "branch", value: b } : undefined;
  }
  if (v.startsWith("#")) return v.length > 1 ? { kind: "channel", value: v.slice(1).toLowerCase() } : undefined;
  if (/^\*?@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(v)) return { kind: "domain", value: v.slice(v.lastIndexOf("@") + 1).toLowerCase() };
  if (EMAIL.test(v)) return { kind: "person", value: v.toLowerCase() };
  if (v.includes("@")) return undefined;
  if (/^[\w-]+(\.[\w-]+)+$/.test(v)) return { kind: "site", value: v.toLowerCase() };
  if (/^[\w.-]+\/[\w.-]+$/.test(v)) return { kind: "repo", value: v };
  if (/^[~/]/.test(v)) return { kind: "folder", value: v };
  return undefined;
}

/**
 * A suggested rule as it would be saved: the kind, the one place and the answer, and the sentence the card shows built from exactly
 * those (never the mate's own wording, which can promise less than what is saved). An allow with no place a rule can hold to is
 * refused, and so is any allow for sending outside or shipping that names none: "may do it" is never saved as "may do it anywhere".
 */
export function suggestedRule(name: string, s: { what: GoAhead; where?: string | undefined; answer: RuleAnswer }): { ok: true; what: GoAhead; where?: Scope; answer: RuleAnswer; words: string } | { ok: false; error: string } {
  const where = scopeOfPlace(s.where, s.what);
  if (s.answer === "allow" && !where) {
    return { ok: false, error: `An always-allow rule names the one place it holds: a channel (#launch), a person (dana@northwind.co), a site (zendesk.com), a repository (acme/web) or, for shipping, a branch (friday/*). "${s.where || "anywhere"}" isn't one. Name the place, or suggest "ask".` };
  }
  const rule = { what: s.what, ...(where ? { where } : {}), answer: s.answer };
  return { ok: true, ...rule, words: ruleSentence(name, rule) };
}
