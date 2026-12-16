/**
 * The morning brief, per mate (spec 28, behaviour 10; mock 12): what each did, what it skipped and why, and what waits on the person,
 * with the notes and offers it kept while they were away. Read from the same stretch of the logs as the brief itself (team-away.ts
 * teamBrief), so it needs no store of its own. A step a mate parked for the person (a sign-in, a robot check) leads what waits.
 *
 * No Node and no React: the card reads the same lines.
 */
import { MAIN_LANE, type SessionEvent, type TeamBrief } from "./types.js";

export interface MateBriefLine {
  text: string;
  seq?: number;
  sid?: string;
}

/** What waits on the person, by what it is: a step it parked, a question, or an offer of work it kept (answered from the card). */
export interface MateBriefWait extends MateBriefLine {
  kind: "handover" | "question" | "offer";
  offer?: { id: string; mate: string };
}

export interface MateBrief {
  lane: string;
  name: string;
  did: MateBriefLine[];
  skipped: MateBriefLine[];
  waits: MateBriefWait[];
  /** Notes it wrote first while they were away, and what it assumed. */
  noticed: MateBriefLine[];
}

const SKIP: Record<string, { verb: string; why: (name: string) => string }> = {
  outside: { verb: "send", why: (n) => `That goes outside your team, so ${n} waited for you.` },
  ship: { verb: "ship", why: () => "Shipping waits for you." },
  delete: { verb: "delete", why: () => "Deleting always waits for you." },
  money: { verb: "pay", why: () => "Money always waits for you." },
  keys: { verb: "use keys for", why: () => "Keys and access wait for you." },
  computer: { verb: "change", why: () => "Changes to your computer wait for you." },
  takeover: { verb: "sign in to", why: () => "Only you can sign in." },
};

/** What an outside step was, by where it went: a message in a channel is posted, a comment on a repository replied, an email emailed. */
const OUTSIDE_VERB: Record<string, string> = { slack: "post", github: "reply", mail: "email", email: "email" };

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const sentence = (s: string) => s.replace(/\s+/g, " ").trim().replace(/^./, (c) => c.toUpperCase());

/** Where a go-ahead was aimed, in words: "slack:updates" is "in #updates", "github:owner/name" is "on owner/name", "mail:Northwind" is "Northwind". */
function aimOf(target: string | undefined, item: string | undefined): { aim: string; kind: string } {
  const [kind = "", rest] = (target ?? "").split(/:(.*)/s);
  if (kind === "slack" && rest) return { aim: `in #${rest.replace(/^#/, "")}`, kind };
  if (kind === "github" && rest) return { aim: `on ${rest}`, kind };
  if (rest) return { aim: rest, kind };
  return { aim: item ? clip(item.replace(/\s+/g, " ").trim(), 48) : "that", kind: "" };
}

/** "Did not pay Brightline. Money always waits for you.": one step a mate left alone and the reason, from a go-ahead nobody said yes to. */
/** Reads what a go-ahead was, in overnight trust's terms (overnight.ts readAsk): given by the server, so this file stays light for the page. */
export type ReadAsk = (a: { guard: string; item: string; target?: string }) => { kind: string; place: string } | null;

export function skipLine(name: string, guard: string, target?: string, item?: string, readAsk?: ReadAsk): string {
  const s = SKIP[guard] ?? { verb: "do", why: () => "That waits for you." };
  // A step overnight trust can read (a reply on an issue, a post, a form, a push) says what it was in its own words.
  const read = readAsk?.({ guard, item: item ?? "", ...(target ? { target } : {}) });
  if (read) {
    const what = read.kind === "reply" ? `reply${read.place ? ` on ${read.place}` : ""}` : read.kind === "post" ? `post in #${read.place}` : read.kind === "form" ? `submit a form on ${read.place}` : `push ${read.place}`;
    return `Did not ${what}. ${s.why(name)}`;
  }
  const { aim, kind } = aimOf(target, item);
  const verb = guard === "outside" ? (OUTSIDE_VERB[kind] ?? s.verb) : s.verb;
  return `Did not ${verb} ${aim}. ${s.why(name)}`;
}

/** Each mate's part of the brief over [since, until] in the places it works. */
export function mateBriefs(
  places: readonly { sid: string; room: string | null; events: readonly SessionEvent[]; lanes: Record<string, string> }[],
  mates: readonly { id: string; name: string; lane: string }[],
  brief: Pick<TeamBrief, "done" | "failed" | "waiting" | "assumptions" | "overnight" | "stops">,
  handovers: readonly { lane: string; text: string; seq: number; sid?: string }[],
  since: number,
  until: number,
  readAsk?: ReadAsk,
): MateBrief[] {
  const by = new Map<string, MateBrief>();
  const of = (lane: string, name: string) => by.get(lane) ?? by.set(lane, { lane, name, did: [], skipped: [], waits: [], noticed: [] }).get(lane)!;
  const at = (x: { seq?: number; sid?: string }) => ({ ...(x.seq !== undefined ? { seq: x.seq } : {}), ...(x.sid ? { sid: x.sid } : {}) });
  for (const h of handovers) of(h.lane, mates.find((m) => m.lane === h.lane)?.name ?? "").waits.push({ kind: "handover", text: h.text, ...at(h) });
  for (const w of brief.waiting) if (!handovers.some((h) => h.seq === w.seq && h.lane === w.lane)) of(w.lane, w.name).waits.push({ kind: "question", text: sentence(w.text), ...at(w) });
  for (const d of brief.done) of(d.lane, d.name).did.push({ text: sentence(d.title) + (d.pr ? ` (${/\/pull\/(\d+)/.exec(d.pr)?.[1] ? `pull request #${/\/pull\/(\d+)/.exec(d.pr)![1]}` : "pull request"})` : ""), ...at(d) });
  for (const o of brief.overnight ?? []) of(o.lane, o.name).did.push({ text: sentence(o.text), ...at(o) });
  for (const f of brief.failed) of(f.lane, f.name).skipped.push({ text: `Did not finish: ${f.title.replace(/[.\s]+$/, "")}. ${clip(f.why.replace(/\s+/g, " ").trim(), 140)}`, ...at(f) });
  for (const s of brief.stops ?? []) if (s.lane) of(s.lane, s.name).skipped.push({ text: sentence(s.text), ...at(s) });
  for (const a of brief.assumptions) of(a.lane, a.name).noticed.push({ text: `Assumed: ${a.text.replace(/\s+/g, " ").trim()}`, ...at(a) });
  // What each place's log says: go-aheads nobody said yes to, and the notes and offers a mate kept while they were away.
  for (const p of places) {
    const mateOn = new Map(Object.entries(p.lanes).flatMap(([id, lane]) => ((m) => (m ? [[lane, m] as const] : []))(mates.find((x) => x.id === id))));
    const yes = new Set<string>();
    const answered = new Set<string>();
    for (const e of p.events) {
      const b = e.body;
      if (b.type === "instruction" && b.approval?.approve) yes.add(b.approval.id);
      else if (b.type === "goahead.trusted") yes.add(b.id);
      else if (b.type === "mate.suggestion.answered") answered.add(b.id);
    }
    const where = p.room === null ? {} : { sid: p.sid };
    for (const e of p.events) {
      if (e.ts < since || e.ts > until) continue;
      const m = mateOn.get(e.lane ?? MAIN_LANE);
      if (!m) continue;
      const b = e.body;
      if (b.type === "engine.approval" && b.guard && !yes.has(b.id)) of(m.lane, m.name).skipped.push({ text: skipLine(m.name, b.guard, b.target, b.items[0], readAsk), seq: e.seq, ...where });
      else if (b.type === "mate.note" && b.held) {
        if (b.offer) {
          if (!answered.has(b.offer.id)) of(m.lane, m.name).waits.push({ kind: "offer", text: b.text, seq: e.seq, ...where, offer: { id: b.offer.id, mate: m.id } });
        } else of(m.lane, m.name).noticed.push({ text: b.text, seq: e.seq, ...where });
      }
    }
  }
  const order = new Map(mates.map((m, i) => [m.lane, i]));
  return [...by.values()]
    .filter((m) => m.did.length || m.skipped.length || m.waits.length || m.noticed.length)
    .map((m) => ({ ...m, waits: [...m.waits.filter((w) => w.kind === "handover"), ...m.waits.filter((w) => w.kind !== "handover")] }))
    .sort((a, b) => (order.get(a.lane) ?? 99) - (order.get(b.lane) ?? 99));
}
