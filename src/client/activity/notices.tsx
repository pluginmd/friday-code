import { type Attachment, ENGINE_NAMES, MAIN_LANE, type SessionEvent } from "../../types.js";
import { Checkpoint, CheckpointIcon } from "@/components/ai-elements/checkpoint";
import { GitPullRequestIcon, HistoryIcon, type LucideIcon, PlayIcon, PlugIcon, ShieldCheckIcon, SquareIcon, UnplugIcon } from "lucide-react";
import { Icon } from "../icons.js";
import { PictureFrame } from "../ChatPictures.js";
import { Lightbox } from "../Lightbox.js";
import { MessageAttachments } from "@/components/ai-elements/message";
import { REACH_NAME, type Reach, modeOf } from "../smartReach.js";
import { type ReactNode, useEffect, useState } from "react";
import { type RuleCheck } from "../../rules.js";
import { RuleForm, RuleHow, RuleText } from "../RuleForm.js";
import { agentNameFor } from "../agent-name.js";
import { api, fileUrl } from "../api.js";
import { cn } from "@/lib/utils";
import { hostApi } from "../local.js";
import { isLocal } from "../edition.js";
import { loadRecents } from "../storage.js";
import { CONNECT_QUIET_MS, connectFailed, connectView, connecting, useLaneConnect } from "../lane-connect.js";
import { quickConnect } from "../quickConnect.js";
import { reconnectTeammate, refreshTeam } from "../Teammates.js";
import { runOf } from "../../session/projection.js";
import { visitOn } from "../crew-add-local.js";
import { wakeOf } from "../../teammate-checkins.js";
import { nudgeLabel } from "../../nudge-label.js";
import { dateAndTime, time } from "./feed.js";
import { Ctx, Ev } from "./fold.js";

export function Stamp({ ev }: { ev: SessionEvent }) {
  return (
    <span className="stamp" title={`#${ev.seq} · ${dateAndTime.format(ev.ts)}`}>
      {time(ev.ts)}
    </span>
  );
}

/**
 * Bring an agent that went offline back, from the notice that says so.
 *
 * Nothing else did: the agent picker only rewires an agent that is online, and "bring your own" is hidden from someone who
 * already has one here, so a runner that died with its server left its owner reading "instructions wait until it
 * reconnects" with no way to make it. The same start the picker sends, on the same folder, lane, mode and model.
 */
export function Reconnect({ ev, ctx }: { ev: SessionEvent; ctx: Ctx }) {
  const lane = ev.lane ?? MAIN_LANE;
  const e = ctx.state.engines[lane];
  const [busy, setBusy] = useState(false);
  // Only the person whose machine it is, only while it is still offline, and only on the newest notice.
  if (!e || e.online || e.hostId !== ctx.me.id || e.sinceSeq !== ev.seq) return null;
  const start = async () => {
    setBusy(true);
    await reconnectLane(ctx, lane);
    setBusy(false);
  };
  return (
    <button type="button" className="btn small" disabled={busy} onClick={() => void start()}>
      {busy ? "Reconnecting…" : "Reconnect"}
    </button>
  );
}

/**
 * A coding tool of mine that went offline: nothing while the page brings it back by itself (Activity's quiet reconnect), a quiet
 * "Connecting" once that takes a while, and "went offline" with Reconnect, and why, only once the tries by itself have failed.
 * Someone else's tool still reads "went offline" at once: it comes back from their computer, not from here.
 */
export function OfflineNotice({ ev, ctx, tool }: { ev: SessionEvent; ctx: Ctx; tool: string }) {
  const lane = ev.lane ?? MAIN_LANE;
  const e = ctx.state.engines[lane];
  const c = useLaneConnect(ctx.sid, lane);
  const [, redraw] = useState(0);
  const view = connectView(c);
  // Drawn again as the quiet wait runs out, so a slow start shows "Connecting" then rather than at the next event.
  useEffect(() => {
    if (c?.phase !== "connecting" || view !== "none") return;
    const t = setTimeout(() => redraw((x) => x + 1), Math.max(0, c.at + CONNECT_QUIET_MS - Date.now()) + 20);
    return () => clearTimeout(t);
  }, [c, view]);
  const mine = !!e && e.hostId === ctx.me.id && !!e.tool && !!e.cwd;
  if (mine && view === "none") return null;
  if (mine && view === "connecting")
    return (
      <Notice ev={ev} icon={PlugIcon} tone="control">
        Connecting {tool}…
      </Notice>
    );
  return (
    <Notice ev={ev} icon={UnplugIcon} tone="warn">
      {ev.actor.id === ctx.me.id ? "Your" : `${ev.actor.name}'s`} {tool} went offline. Instructions wait until it reconnects.
      {mine && c?.phase === "failed" && c.why ? ` ${c.why.replace(/\.?$/, ".")}` : ""} <Reconnect ev={ev} ctx={ctx} />
    </Notice>
  );
}

/** Lanes being started again from this page, so a second press doesn't start a second runner on top of the first. */
export const reconnecting = new Set<string>();

/** Start my own agent on its lane again: the start the picker sends, on the same folder, mode and model. `quiet`: nobody pressed anything, so a failure says nothing. */
export async function reconnectLane(ctx: Ctx, lane: string, quiet = false): Promise<void> {
  const e = ctx.state.engines[lane];
  const key = `${ctx.sid}|${lane}`;
  if (!e || reconnecting.has(key)) return;
  reconnecting.add(key);
  connecting(ctx.sid, lane);
  try {
    // A teammate (teammates.ts) is brought back by its own record: its kept conversation, its folders, its account.
    if (ctx.state.options.team) return void (await reconnectTeammate(ctx.identity, ctx.sid, lane, quiet));
    // A crew mate brought into this session (crew-code.ts) comes back by its record too, with the conversation it has here.
    const mate = isLocal() && lane !== MAIN_LANE ? visitOn(await refreshTeam(ctx.identity).catch(() => null), ctx.sid, lane) : null;
    if (mate) return void (await api(ctx.identity, `/api/teammates/${mate.id}/reconnect`, { method: "POST", body: JSON.stringify({ sid: ctx.sid, lane, quiet }) }));
    await hostApi(ctx.identity, "/api/runner/start", {
      method: "POST",
      // Brought back by itself (quiet): only if this computer doesn't already have it on the way back. Every window showing the
      // session asked, and each start took the lane from the one before mid-turn (Edge Defense, 2026-10-25: Codex attached
      // three times in six seconds, its turn stopped each time).
      body: JSON.stringify({ sid: ctx.sid, invite: ctx.invite, ...(e.tool ? { tool: e.tool } : {}), cwd: e.cwd, mode: modeOf(e), ...(e.handMode ? { handMode: e.handMode } : {}), ...(e.fullAccess ? { fullAccess: true } : {}), lane, ...(e.model ? { model: e.model } : {}), ...(e.account ? { account: e.account.id } : {}), ...(e.copyOf ? { copyOf: e.copyOf } : {}), ...(e.shared ? { share: true } : {}), ...(quiet ? { ifOffline: true } : {}), restore: true }),
    });
  } catch (err) {
    // Said on the notice itself, with why, once the tries by itself are over; a press says it at once too.
    connectFailed(ctx.sid, lane, (err as Error).message);
    if (!quiet) ctx.notify(`Couldn't reconnect: ${(err as Error).message}`);
  } finally {
    reconnecting.delete(key);
  }
}

/** A message for an agent from outside the composer, answered when it has gone (or hasn't): see "friday:ask-lane". */
export interface AskLane {
  lane: string;
  text: string;
  reply: (r: { ok: boolean; error?: string }) => void;
  /** The one session it is for; without it, whichever session takes it first. */
  sid?: string;
  /** Wait for the lane's run to be over before sending. */
  whenIdle?: boolean;
  /** Set by the session that took it; nobody did, and the caller sends it itself. */
  handled?: boolean;
  /** Instead of a message: run this with the session's state as it is whenever it is read (ide/hand-on.ts). */
  run?: (get: () => Ctx, connect: typeof quickConnect) => void;
}

/**
 * Send to an agent as the composer does: my own agent that isn't running here is started first (offline, or, on this computer,
 * said to be attached with no runner behind it: `ifOffline` leaves one that is really there alone), then given the words, in the
 * mode its person picked.
 */
export async function askLane(ctx: Ctx, lane: string, text: string): Promise<{ ok: boolean; error?: string }> {
  const e = ctx.state.engines[lane];
  if (e?.tool && e.hostId === ctx.me.id && e.cwd && !ctx.replaying && runOf(ctx.state, lane).status !== "running" && (!e.online || isLocal())) {
    await reconnectLane(ctx, lane, e.online);
  }
  return ctx.send({ type: "instruct", text, ...(lane !== MAIN_LANE ? { lane } : {}) });
}

/** The last mode each lane was switched to by itself, and why, by `${sid}|${lane}`: the mode pill's hover says it. */
export const switchedWhy = new Map<string, string>();

/**
 * What the mode pill's hover says after a switch Friday made by itself: why it is in a mode other than the one you picked, and
 * nothing once it is back in yours, which needs no reason. "Auto, the run it was switched for is over" stayed on the pill after
 * every question-only run (2026-11-04 retest).
 */
export function switchNote(to: { mode: string; why: string }, hand: string, name: string): string | null {
  return to.mode === hand ? null : `${name}, ${to.why}`;
}

/**
 * Back to the mode picked by hand, for a lane an older Friday switched by itself (smartReach.ts revertTo). Friday no longer picks a
 * mode from the words (Arun, 2026-11-30: "do not auto switch modes"), so this only ever puts the person's own choice back.
 */
export async function smartSwitch(ctx: Ctx, lane: string, want: Reach | null, _settled = false, quiet = false): Promise<void> {
  // A teammate always runs in full, and a restart in another mode would lose its kept conversation (teammates.ts).
  if (ctx.state.options.team) return;
  const e = ctx.state.engines[lane];
  const key = `${ctx.sid}|${lane}`;
  if (!e?.online || e.hostId !== ctx.me.id || reconnecting.has(key)) return;
  if (runOf(ctx.state, lane).status === "running") return;
  const to = want;
  if (!to || to.mode === modeOf(e)) return;
  // Said to be automatic, with the mode picked by hand: only my own turn runs in it, and it goes back when that run ends.
  const hand = e.handMode ?? modeOf(e);
  reconnecting.add(key);
  try {
    await hostApi(ctx.identity, "/api/runner/start", {
      method: "POST",
      body: JSON.stringify({ sid: ctx.sid, invite: ctx.invite, ...(e.tool ? { tool: e.tool } : {}), cwd: e.cwd, mode: to.mode, ...(to.mode !== hand ? { handMode: hand } : {}), ...(to.mode === "full" && !e.guarded ? { fullAccess: true } : {}), lane, ...(e.model ? { model: e.model } : {}), ...(e.account ? { account: e.account.id } : {}), ...(e.copyOf ? { copyOf: e.copyOf } : {}), ...(e.shared ? { share: true } : {}) }),
    });
    // Said, in a line: a mode that changed by itself, unannounced, was how a lane came to sit in Plan with nobody knowing why.
    // Beside what was pressed when something was; always on the mode pill's hover.
    const note = switchNote(to, hand, REACH_NAME[to.mode]);
    if (note) switchedWhy.set(key, note);
    else switchedWhy.delete(key);
    if (!quiet) ctx.notify(`${agentNameFor(ctx.state, lane)}: ${REACH_NAME[to.mode]}, ${to.why}`);
  } catch (err) {
    ctx.notify(`Couldn't switch to ${REACH_NAME[to.mode]}, so it stays on ${REACH_NAME[e.mode]}: ${(err as Error).message}`);
  } finally {
    reconnecting.delete(key);
  }
}

/** What Friday or the reviewer told the agent, in a line: SystemAsk's, and its row in a settled turn's steps (run-line.tsx). */
export function askLabel(ev: Ev<"instruction">): string {
  const t = ev.body.text;
  return (
    ev.actor.id === "reviewer"
      ? "The second review's findings went back to the agent"
      : t.startsWith("[ci]")
        ? "Friday handed the failing checks to the agent"
        : t.startsWith("[review]")
          ? "Friday passed the new review comments to the agent"
          : ev.body.verify
            ? `Friday sent its check back to the agent · try ${/\(try (\d+) of/.exec(t)?.[1] ?? "2"} of 3`
          : t.startsWith("The check failed: ")
            ? "The Captain sent the failing check back to the agent"
            : t.startsWith("[Friday] The parts of ")
              ? "The Captain asked the agent to look over the parts together"
              : wakeOf(t)
                ? `Friday woke it: ${wakeOf(t)!.reason}`
                : t.startsWith("[Goal] ")
                  ? `Goal check: ${/^\[Goal\] Check on your goal "(.+?)"/.exec(t)?.[1] ?? "its goal"}`
                  : t.startsWith("[Check-in] ")
                  ? "Friday ran its routine"
                  : nudgeLabel(t, { keepGoing: !!ev.body.keepGoing })
  );
}

/** An instruction Friday or the reviewer gave the agent: one line saying what it was, and the text itself on request. */
export function SystemAsk({ ev }: { ev: Ev<"instruction"> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="sys-ask">
      <Notice ev={ev} icon={ev.actor.id === "reviewer" ? ShieldCheckIcon : ev.body.keepGoing ? PlayIcon : GitPullRequestIcon} tone="control">
        {askLabel(ev)}
        <button type="button" className="link-btn cp-action" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "Hide" : "What it was told"}
        </button>
      </Notice>
      {open && <pre className="sys-ask-text">{ev.body.text}</pre>}
    </div>
  );
}

/** A stop square, filled, in the event's own colour: a stop marker, never an empty box (audit CODE-22 A). */
export const StopFilled = ((props: React.ComponentProps<typeof SquareIcon>) => <SquareIcon {...props} fill="currentColor" strokeWidth={0} className={cn(props.className, "stop-filled")} />) as unknown as LucideIcon;

/** The seq of the newest commit that opened a pull request: the one a "see it through" offer goes on. */
export const newestPr = (events: SessionEvent[]): number | undefined => events.findLast((e) => e.body.type === "folder.committed" && !!e.body.prUrl && !!e.body.prCreated)?.seq;

/** The newest commit in the session, where the commit line offers what comes next (fix 13). */
export const newestCommit = (events: SessionEvent[]): number | undefined => events.findLast((e) => e.body.type === "folder.committed")?.seq;

export function Notice({ ev, icon: I, tone = "", children }: { ev: SessionEvent; icon: LucideIcon; tone?: string; children: ReactNode }) {
  return (
    <Checkpoint className={cn("cp-notice", tone)}>
      <CheckpointIcon>
        <I className="size-3.5 shrink-0" />
      </CheckpointIcon>
      <span className="cp-text">{children}</span>
      <span className="cp-stamp">
        <Stamp ev={ev} />
      </span>
    </Checkpoint>
  );
}

/**
 * A rule offered from a person's own correction (rules.ts; Arun, 2026-11-03: "Rules that stick"): what it says, how every change
 * will be checked for it, and one press to keep it, a look to put it right first, or no. Answered, the card says so in place.
 */
export function RuleOffer({ ev, ctx }: { ev: Ev<"brain.check.proposed">; ctx: Ctx }) {
  const b = ev.body;
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const answer = ctx.events.find((e) => e.seq > ev.seq && e.body.type === "brain.check.answered" && e.body.entry === b.entry);
  const took = answer?.body.type === "brain.check.answered" ? answer.body.take : null;
  const check: RuleCheck = { how: b.how!, pattern: b.pattern ?? "", ...(b.only?.length ? { only: b.only } : {}), ...(b.except?.length ? { except: b.except } : {}) };
  const go = async (path: string, body: unknown) => {
    setBusy(true);
    setError("");
    try {
      await api(ctx.identity, `${path}?repo=${encodeURIComponent(b.repo)}&id=${encodeURIComponent(b.entry)}`, { method: "POST", body: JSON.stringify(body) });
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={cn("rule-offer", took !== null && "answered")} role="group" aria-label="A rule offered">
      <div className="rule-offer-head">
        <ShieldCheckIcon className="size-3.5 shrink-0" />
        <span className="rule-offer-title">{took === true ? `Kept as a rule for ${b.repoName}` : took === false ? "Not kept as a rule" : `Make this a rule for ${b.repoName}?`}</span>
        {took === null && !editing && (
          <span className="rule-offer-acts">
            <button type="button" className="btn ghost small" disabled={busy || !!ctx.replaying} onClick={() => void go("/api/brain/check", { take: false })}>
              No
            </button>
            <button type="button" className="btn ghost small" disabled={busy || !!ctx.replaying} onClick={() => setEditing(true)}>
              Edit
            </button>
            <button type="button" className="btn primary small" disabled={busy || !!ctx.replaying} onClick={() => void go("/api/brain/check", { take: true })}>
              Keep it
            </button>
          </span>
        )}
        <span className="cp-stamp">
          <Stamp ev={ev} />
        </span>
      </div>
      {editing ? (
        <RuleForm start={{ text: b.why, ...check }} busy={busy} saveWord="Keep the rule" onCancel={() => setEditing(false)} onSave={(r) => void go("/api/brain/rule", r)} />
      ) : (
        <div className="rule-offer-body">
          <span className="rule-offer-rule">
            <RuleText text={b.why} />
          </span>
          {took !== false && (
            <span className="rule-offer-how">
              {took === true ? "Every agent's change there is checked: " : "Checked on every change, in every session and teammate: "}
              <RuleHow check={check} />
            </span>
          )}
        </div>
      )}
      {error && <p className="rule-offer-error">{error}</p>}
    </div>
  );
}

/**
 * A mistake agents were corrected for came back after they had been told (brain.ts): Friday offers the command that would catch
 * it, run after every change in the repository from then on. One press each way; the answer is said in the session (and closes
 * the Needs you item), so the card shows it once answered, wherever that was.
 */
export function CheckOffer({ ev, ctx }: { ev: Ev<"brain.check.proposed">; ctx: Ctx }) {
  const b = ev.body;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const answered = ctx.events.some((e) => e.seq > ev.seq && e.body.type === "brain.check.answered" && e.body.entry === b.entry);
  const answer = async (take: boolean) => {
    setBusy(true);
    setError("");
    try {
      await api(ctx.identity, `/api/brain/check?repo=${encodeURIComponent(b.repo)}&id=${encodeURIComponent(b.entry)}`, { method: "POST", body: JSON.stringify({ take }) });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Checkpoint className="cp-notice control check-offer">
      <CheckpointIcon>
        <ShieldCheckIcon className="size-3.5 shrink-0" />
      </CheckpointIcon>
      <span className="cp-text">
        Agents were corrected {b.times === 2 ? "twice" : `${b.times} times`} on {b.repoName} for the same mistake, and it came back after they were told: {b.why}
        {answered ? null : (
          <>
            {" "}
            Add <code>{b.command}</code> as a check Friday runs after every change there?
            <span className="check-offer-acts">
              <button type="button" className="btn primary small" disabled={busy || !!ctx.replaying} onClick={() => void answer(true)}>
                Add the check
              </button>
              <button type="button" className="btn ghost small" disabled={busy || !!ctx.replaying} onClick={() => void answer(false)}>
                No
              </button>
            </span>
            {error && <span className="check-offer-error">{error}</span>}
          </>
        )}
      </span>
      <span className="cp-stamp">
        <Stamp ev={ev} />
      </span>
    </Checkpoint>
  );
}

/**
 * A conversation brought in from somebody's coding tool, or carried over by a fork.
 *
 * Its messages are in the log for every agent here, so they are readable here too: the notice used to tell people they could
 * work from a conversation nothing on the page ever showed them. How many came along is said the way it is known: all of them,
 * the last few of a known count, or only the latest of one too long to read to its start.
 */
export function ImportedNotice({ ev }: { ev: Ev<"session.imported"> }) {
  const b = ev.body;
  // Open or shut as it was left, on this device: it shut again at every reload (2026-10-27 audit).
  const key = `friday.imported.open:${ev.seq}:${ev.ts}`;
  const [open, setOpenState] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  const setOpen = (v: boolean) => {
    setOpenState(v);
    try {
      if (v) localStorage.setItem(key, "1");
      else localStorage.removeItem(key);
    } catch {
      // A preference: losing it shuts the list again, nothing more.
    }
  };
  const n = b.turns.length;
  const title = b.title.length > 48 ? `${b.title.slice(0, 47)}…` : b.title;
  const which = b.partial ? `its latest ${n}` : b.total > n ? `the last ${n} of ${b.total}` : `all ${b.total}`;
  return (
    <>
      <Notice ev={ev} icon={HistoryIcon} tone="control">
        {b.fork ? `Forked from “${title}” with its last ${n === 1 ? "message" : `${n} messages`}; from here it goes its own way. ` : `Brought in “${title}”: ${which} messages of an earlier ${ENGINE_NAMES[b.tool]} conversation, for every agent here. `}
        {/* A button that looks like one, with the way it opens (2026-10-27 audit: it read as plain text). */}
        <button type="button" className="btn ghost small imported-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide them" : "Show them"}
          <Icon name="chevronDown" size={12} className={open ? "rotate-180" : undefined} />
        </button>
      </Notice>
      {open && <div className="thinking-body">{b.turns.map((t) => `${t.role === "user" ? "They said" : b.fork ? "The agent" : ENGINE_NAMES[b.tool]}: ${t.text}`).join("\n\n")}</div>}
    </>
  );
}

/**
 * A folder in a message is one thing, the way it was one thing in the
 * composer: two hundred thumbnails of source files is not a message anybody
 * reads. The files are all there — in the tree, where a folder belongs — so
 * this says which folder and how much of it, and points at the tree.
 */
export function FolderChip({ name, files, onOpen }: { name: string; files: number; onOpen?: () => void }) {
  return (
    <button type="button" className="att-card att-folder" onClick={onOpen} title={`${files} files in ${name}`}>
      <span className="att-tile">
        <Icon name="folder" size={16} />
      </span>
      <span className="att-text">
        <span className="att-card-name">{name}</span>
        <span className="att-card-kind">
          {files} file{files === 1 ? "" : "s"}
          {onOpen && <span className="att-folder-open"> · Open the tree</span>}
        </span>
      </span>
    </button>
  );
}

/** "PDF · 240 KB": what a file is, and how big, in the words people use for it. */
export function kindOf(a: Attachment): string {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(a.name)?.[1]?.toUpperCase();
  const size = a.size >= 1_048_576 ? `${(a.size / 1_048_576).toFixed(1)} MB` : a.size >= 1024 ? `${Math.round(a.size / 1024)} KB` : `${a.size} B`;
  return `${ext ?? "File"} · ${size}`;
}

export function AttachmentList({ atts, ctx, align }: { atts: Attachment[]; ctx: Ctx; align: "start" | "end" }) {
  // A picture opens in front of the page, not in a window of its own (Lightbox).
  const [big, setBig] = useState<Attachment | null>(null);
  // A picture that can't be drawn shows as the file it is, never as a broken image (audit CODE-7, Arun 2026-11-04).
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  if (!atts.length) return null;
  // Anything with a path came from a folder pick; the rest are files somebody
  // chose one at a time, and those still show as themselves.
  const folders = new Map<string, number>();
  const loose: Attachment[] = [];
  for (const a of atts) {
    if (a.name.includes("/")) folders.set(a.name.split("/")[0]!, (folders.get(a.name.split("/")[0]!) ?? 0) + 1);
    else loose.push(a);
  }
  return (
    <MessageAttachments className={align === "start" ? "ml-0" : ""}>
      {[...folders].map(([name, n]) => (
        <FolderChip key={name} name={name} files={n} onOpen={() => ctx.onOpen?.("tree")} />
      ))}
      {loose.map((a) =>
        a.type.startsWith("image/") && !broken.has(a.id) ? (
          <PictureFrame key={a.id} src={fileUrl(ctx.sid, ctx.invite, a.id)} name={a.name} onOpen={() => setBig(a)} onGone={() => setBroken((b) => new Set(b).add(a.id))} />
        ) : (
          <a key={a.id} className="att-card" href={fileUrl(ctx.sid, ctx.invite, a.id)} target="_blank" rel="noopener" title={`Open ${a.name}`}>
            <span className="att-tile">
              <Icon name="file" size={16} />
            </span>
            <span className="att-text">
              <span className="att-card-name">{a.name}</span>
              <span className="att-card-kind">{kindOf(a)}</span>
            </span>
          </a>
        ),
      )}
      {big && <Lightbox src={fileUrl(ctx.sid, ctx.invite, big.id)} alt={big.name} onClose={() => setBig(null)} />}
    </MessageAttachments>
  );
}

// ── messages between sessions (peers.ts) ─────────────────────────────

/** Opens another session from its card, when this browser knows the way in (it's in the person's list). */
export function OpenSession({ sid }: { sid: string }) {
  if (!loadRecents().some((r) => r.sid === sid)) return null;
  return (
    <button type="button" className="link-btn" onClick={() => window.dispatchEvent(new CustomEvent("friday:open-session", { detail: { sid } }))}>
      Open
    </button>
  );
}
