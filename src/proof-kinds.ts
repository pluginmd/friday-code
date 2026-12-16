import type { SessionEvent } from "./types.js";
import { MAIN_LANE } from "./types.js";

/**
 * Honest done for every kind of work (spec 28 behaviour 7; Arun, 2026-12-12: "this will cover coding and everyday tasks and other
 * tasks as well"). post_proof says what kind of work it was and attaches what shows it: a sent message's id from the app that sent
 * it, a posted link, a booking number, a file. A claim with no evidence gets one nudge to attach it, then the result shows as Not
 * checked, never as Done. Code stays as it was (team-proof.ts: the checks that ran).
 *
 * Pure but for `loads`, the one look at a link.
 */

export type WorkKind = "code" | "message" | "post" | "booking" | "file" | "report";
export const WORK_KINDS: readonly WorkKind[] = ["code", "message", "post", "booking", "file", "report"];

/** What shows the work, by kind: message (id, to), post (url), booking (reference, when), file and report (file or url). */
export interface Evidence {
  /** The sent message's id, from the connected app that sent it. */
  id?: string;
  /** Who it went to. */
  to?: string;
  url?: string;
  /** A booking's confirmation number. */
  reference?: string;
  when?: string;
  file?: string;
}

/** How a non-code result stands, in the app's own words plus Sent, Posted and Booked. */
export type Standing = "sent" | "posted" | "booked" | "done" | "not-checked";
export const STANDING_WORDS: Record<Standing, string> = { sent: "Sent", posted: "Posted", booked: "Booked", done: "Done", "not-checked": "Not checked" };

const PLACEHOLDER = /^(?:n\/?a|none|null|undefined|unknown|pending|tbd|todo|not sent|-+|\?+|test|example|xxx+|123|0)$/i;
const text = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 300) : "");
const real = (s: string) => s.length >= 3 && !PLACEHOLDER.test(s);

/** The evidence as the tool sent it: known fields, plain text, nothing else. */
export function cleanEvidence(v: unknown): Evidence {
  if (!v || typeof v !== "object") return {};
  const r = v as Record<string, unknown>;
  const out: Evidence = {};
  for (const k of ["id", "to", "url", "reference", "when", "file"] as const) {
    const t = text(r[k]);
    if (t) out[k] = t;
  }
  return out;
}

const linkOf = (s: string): URL | null => {
  try {
    const u = new URL(s);
    return /^https?:$/.test(u.protocol) && (u.hostname.includes(".") || u.hostname === "localhost") ? u : null;
  } catch {
    return null;
  }
};

/** What the claim needs, in the words the mate is nudged with. */
export const NEEDS: Record<WorkKind, string> = {
  code: "",
  message: "the sent message's id from the app that sent it (evidence.id) and who it went to (evidence.to)",
  post: "the link to what was posted (evidence.url)",
  booking: "the booking's confirmation number (evidence.reference)",
  file: "the file it made (evidence.file, its path)",
  report: "the file or the link of the report (evidence.file or evidence.url)",
};

export interface Checked {
  ok: boolean;
  standing: Standing;
  /** What is missing, when it isn't ok. */
  need?: string;
  /** The proof line, one sentence: "Sent to dana@yourteam.co (message 18c4f2)". */
  line: string;
}

/**
 * Whether a non-code claim has what it needs, and whether what it names is real (spec 28 audit N-009, N-011). `recorded`: the log
 * shows a send the mate made through a connected app (an equivalent to the id: some apps don't say one). `seen`: whether a text
 * is in what the run's tools gave back (a message id, a booking number must have come from somewhere, not from the mate's own
 * claim; undefined: not checked). `loads`: whether a link opens (null: couldn't tell, accepted; false: it doesn't). `exists`:
 * whether a file is where it says (null: couldn't tell, accepted).
 */
export async function checkProof(
  kind: WorkKind,
  e: Evidence,
  o: { recorded?: boolean; seen?: (text: string) => boolean; loads?: (url: string) => Promise<boolean | null>; exists?: (path: string) => Promise<boolean | null> } = {},
): Promise<Checked> {
  const need = NEEDS[kind];
  const miss = (): Checked => ({ ok: false, standing: "not-checked", need, line: "Not checked: nothing shows it was done" });
  const unreal = (what: string): Checked => ({ ok: false, standing: "not-checked", need: `${what} that Friday can see in what your tools returned: that one isn't there`, line: `Not checked: ${what} isn't in anything the work returned` });
  switch (kind) {
    case "code":
      return { ok: true, standing: "done", line: "" };
    case "message": {
      const idOk = real(e.id ?? "");
      if (!idOk && !o.recorded) return miss();
      if (!real(e.to ?? "") && !idOk) return miss();
      // An id must be one the sending app gave back (in the log), unless a send through a connected app is recorded.
      const known = idOk && (!o.seen || o.seen(e.id!));
      if (idOk && !known && !o.recorded) return unreal("that message id");
      return { ok: true, standing: "sent", line: `Sent${e.to ? ` to ${e.to}` : ""}${known ? ` (message ${e.id})` : ""}` };
    }
    case "post": {
      const u = linkOf(e.url ?? "");
      if (!u) return miss();
      if ((await o.loads?.(u.href)) === false) return { ok: false, standing: "not-checked", need: "a link that opens: that one didn't", line: "Not checked: the link doesn't open" };
      return { ok: true, standing: "posted", line: `Posted at ${u.host}${u.pathname.length > 1 ? u.pathname : ""}` };
    }
    case "booking": {
      if (!real(e.reference ?? "")) return miss();
      if (o.seen && !o.seen(e.reference!)) return unreal("that confirmation number");
      return { ok: true, standing: "booked", line: `Booked, confirmation ${e.reference}${e.when ? ` for ${e.when}` : ""}` };
    }
    case "file":
    case "report": {
      const f = text(e.file);
      const u = linkOf(e.url ?? "");
      if (!real(f) && !(kind === "report" && u)) return miss();
      if (real(f) && (await o.exists?.(f)) === false) return { ok: false, standing: "not-checked", need: "a file that is there: that path isn't", line: "Not checked: that file isn't there" };
      if (!real(f) && u && (await o.loads?.(u.href)) === false) return { ok: false, standing: "not-checked", need: "a link that opens: that one didn't", line: "Not checked: the link doesn't open" };
      return { ok: true, standing: "done", line: f ? `Saved as ${f}` : `Report at ${u!.host}` };
    }
  }
}

/** Whether a text is among what a lane's tools gave back since a run began: the one place a real message id or booking number comes from. */
export function seenInResults(events: readonly SessionEvent[], lane: string, from = 0): (needle: string) => boolean {
  const outs: string[] = [];
  for (const e of events) if (e.seq > from && (e.lane ?? MAIN_LANE) === lane && e.body.type === "tool.result" && !e.body.isError && !/post_proof$/.test(e.body.name)) outs.push(e.body.output.toLowerCase());
  return (needle) => {
    const n = needle.trim().toLowerCase();
    return !!n && outs.some((o) => o.includes(n));
  };
}

/** A send a mate made through a connected app, as the log records it: a send-like tool called, and its result not an error. */
const SEND_TOOL = /(?:^|__)(?:send|reply|post_message|chat_post_?message|create_message|send_email|send_message|publish)\w*$/i;
export function recordedSend(events: readonly SessionEvent[], lane: string, from = 0): boolean {
  const sent = new Set<string>();
  for (const e of events) {
    if (e.seq <= from || (e.lane ?? MAIN_LANE) !== lane) continue;
    const b = e.body;
    if (b.type === "agent.message") {
      for (const c of b.toolCalls ?? []) if (/^mcp__/i.test(c.name) && SEND_TOOL.test(c.name)) sent.add(c.id);
    } else if (b.type === "tool.result" && sent.has(b.callId) && !b.isError) return true;
  }
  return false;
}

/** The nudge a claim with no evidence gets once, in the mate's own tool result. */
export const nudge = (kind: WorkKind) => `That proof says it was a ${kind === "message" ? "message sent" : kind === "post" ? "post" : kind === "booking" ? "booking" : kind === "file" ? "file made" : "report"}, but nothing shows it. Attach ${NEEDS[kind]} and call post_proof again. If you truly can't, call it again as it is: it will show as Not checked, not as done.`;

/** Claims already nudged, by place and task: a second post_proof without evidence is kept, as Not checked. Cleared once one holds. */
const nudged = new Map<string, number>();
export const wasNudged = (key: string, now = Date.now()) => {
  for (const [k, at] of nudged) if (now - at > 6 * 3_600_000) nudged.delete(k);
  return nudged.has(key);
};
export const markNudged = (key: string, now = Date.now()) => void nudged.set(key, now);
export const clearNudged = (key: string) => void nudged.delete(key);
