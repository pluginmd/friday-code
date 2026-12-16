import { ChevronRightIcon, MoonIcon, ShieldCheckIcon, ShieldIcon, ShieldXIcon } from "lucide-react";
import { ENGINE_NAMES, MAIN_LANE, type SessionEvent } from "../../types.js";
import { GO_AHEAD_WORDS } from "../../guardrails.js";
import { Icon } from "../icons.js";
import { PinnedLine, useDocked } from "../decision-dock-store.js";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { agentNameFor } from "../agent-name.js";
import { api } from "../api.js";
import { approvers } from "../../agent-state.js";
import { cn } from "@/lib/utils";
import { headlineClass } from "../../command-class.js";
import { refreshTeam, useTeamNow } from "../Teammates.js";
import { plainRisk } from "../../plain-risk.js";
import { taskAllowApplies } from "../../session/projection.js";
import { useNow } from "../presence.js";
import { Ctx, Ev } from "./fold.js";
import { Notice, Stamp } from "./notices.js";
import { answerRights, riskOf, runKey, useAllowRules } from "./diff-card.js";
import { AskCard } from "./plan-queue.js";
import { KitApprovalCard } from "./shared.js";

// A crew mate's go-ahead card, its Expired state and the line after Always allow load where a crew mate asks, not with the session
// screen: their rule words are a chunk of their own (mate-permission.tsx; test/client-bundle.test.ts).
const MatePermission = lazy(() => import("./mate-permission.js").then((m) => ({ default: m.MatePermission })));
const ExpiredCard = lazy(() => import("./mate-permission.js").then((m) => ({ default: m.ExpiredCard })));
export const RuleSavedLine = lazy(() => import("./mate-permission.js").then((m) => ({ default: m.RuleSavedLine })));

/**
 * A permission request once answered: one quiet line where the card was, saying who said what to which command, and when
 * (Arun, 2026-11-03, after Orca's resolution receipts). The card used to go, so nothing in the chat said a command had been let
 * through, or by whom; in a session several people drive, that is the line people look for.
 */
export function ApprovalReceipt({ ask, said, ctx }: { ask: Ev<"engine.approval">; said: Ev<"instruction">; ctx: Ctx }) {
  const b = ask.body;
  const yes = !!said.body.approval?.approve;
  // A yes leaves nothing in the chat (Arun, 2026-11-13: "get rid of this stuff in the chat please for crew and coding sessions"):
  // a crew mate let through twenty commands drew twenty lines of shell. A no stays: it says why an agent stopped short.
  if (yes) return null;
  const by = said.actor.id === ctx.me.id ? "You" : said.actor.name.split(/\s+/)[0];
  const agent = agentNameFor(ctx.state, ask.lane ?? MAIN_LANE);
  const what =
    b.scope !== "commands" ? null
    : b.items.length === 1 ? <code>{b.items[0]}</code>
    : <span title={b.items.join("\n")}>{b.items.length} commands</span>;
  return (
    <Notice ev={said} icon={yes ? ShieldCheckIcon : ShieldXIcon}>
      {what ? (
        <>
          {by} {yes ? "let" : "didn't let"} {agent} run {what}
          {yes && said.body.approval?.task ? ", and commands like it for this task" : ""}
        </>
      ) : (
        <>
          {yes ? `${by} let ${agent} ${b.live ? "go on" : "change things"}` : b.live ? `${by} told ${agent} not to go ahead` : `${by} told ${agent} not to make the change`}
        </>
      )}
    </Notice>
  );
}

/**
 * What a go-ahead a crew mate was trusted with did, in plain words: "clicked “Submit” on mcpservers.org" for a click in Chrome
 * (chrome-safety.ts goAheadItem), "ran “git push”" for a command. Said after its name.
 */
export function didWords(item: string): string {
  const click = /^Click “(.+)” on (\S+) in Chrome$/.exec(item.trim());
  if (click) return `clicked “${click[1]}” on ${click[2]!.replace(/^www\./, "")}`;
  const said = item.replace(/\s+/g, " ").trim();
  return said ? `ran “${said.length > 60 ? `${said.slice(0, 59).trimEnd()}…` : said}”` : "went ahead";
}

/** A go-ahead let through because the person trusts its mate with that kind (Teammate.trust): one plain line, the details on hover. */
export function TrustedLine({ ev, trusted, ctx }: { ev: Ev<"engine.approval">; trusted: { name: string; rule?: string; step?: string; full?: true; overnight?: { rule: string; did: string; undo?: true } }; ctx: Ctx }) {
  const b = ev.body;
  if (trusted.overnight) return <OvernightLine ev={ev} name={trusted.name} overnight={trusted.overnight} ctx={ctx} />;
  const kind = b.guard ? GO_AHEAD_WORDS[b.guard] : undefined;
  return (
    <div className="allowed-one" title={[b.items[0], trusted.rule ? `Allowed by a rule: ${trusted.rule}.` : trusted.full ? `${trusted.name} is on Full access and no rule of yours says to ask first about this.` : kind ? `You let ${trusted.name} do this on its own: ${kind.toLowerCase()}.` : ""].filter(Boolean).join("\n")}>
      <Notice ev={ev} icon={ShieldCheckIcon}>
        {trusted.step ? <>{trusted.name} went on with “{trusted.step}” · you said go on</> : <>{trusted.name} {didWords(b.items[0] ?? "")} · {trusted.full ? "Full access, no rule says ask" : "you allowed it"}</>}
      </Notice>
    </div>
  );
}

/**
 * An outside action a crew mate took while the person was away, under its overnight trust (overnight.ts; spec 24 wave 2, Arun
 * 2026-12-08): one quiet line, "Sage clicked “Submit” on futuretools.io · allowed overnight", the rule on hover, and Undo where the
 * action has one (the mate is asked to take it back).
 */
export function OvernightLine({ ev, name, overnight, ctx }: { ev: Ev<"engine.approval">; name: string; overnight: { rule: string; did: string; undo?: true }; ctx: Ctx }) {
  const undone = ctx.events.some((e) => e.body.type === "overnight.undo" && e.body.id === ev.body.id);
  const [busy, setBusy] = useState(false);
  const undo = () => {
    if (!ctx.identity || busy) return;
    setBusy(true);
    void api(ctx.identity, "/api/teammates/overnight-undo", { method: "POST", body: JSON.stringify({ sid: ctx.sid, id: ev.body.id }), headers: { "Content-Type": "application/json" } })
      .catch((e: Error) => ctx.notify(e.message || "Couldn't ask for that to be undone."))
      .finally(() => setBusy(false));
  };
  return (
    <div className="allowed-one overnight-one" title={`${overnight.rule}, while you're away\n${ev.body.items[0] ?? ""}`}>
      <Notice ev={ev} icon={MoonIcon}>
        <span className="ovn-said">
          {name} {overnight.did} · allowed overnight{overnight.undo && undone ? " · undo asked" : ""}
        </span>
        {overnight.undo && !undone && (
          <button type="button" className="btn small stop-again" disabled={busy || !ctx.identity} onClick={undo}>
            Undo
          </button>
        )}
      </Notice>
    </div>
  );
}

/**
 * After a yes by day to something overnight trust could cover (overnight.ts offerFor): "Allow this overnight from now on", once per
 * kind for that mate. Pressed, the rule goes on its list (its page, Permissions › While away), where it is taken back.
 */
export function OvernightOffer({ ev, ctx }: { ev: Ev<"overnight.offer">; ctx: Ctx }) {
  const b = ev.body;
  const team = useTeamNow();
  const m = team?.teammates.find((x) => x.id === b.mate);
  const has = !!m?.overnight?.some((r) => r.kind === b.kind && (r.scope === b.scope || r.scope === "*"));
  const [busy, setBusy] = useState(false);
  if (!m) return null;
  const allow = () => {
    if (!ctx.identity || busy) return;
    setBusy(true);
    void api(ctx.identity, `/api/teammates/${b.mate}`, { method: "PATCH", body: JSON.stringify({ overnight: [...(m.overnight ?? []), { kind: b.kind, scope: b.scope }] }), headers: { "Content-Type": "application/json" } })
      .then(() => ctx.identity && refreshTeam(ctx.identity))
      .catch((e: Error) => ctx.notify(e.message || "That didn't save."))
      .finally(() => setBusy(false));
  };
  return (
    <div className="overnight-one" title={`Let ${b.name} do this on its own while you're away. Take it back from its profile, under Permissions.`}>
      <Notice ev={ev} icon={MoonIcon}>
        {has ? (
          <span className="ovn-said">
            {b.rule} · {b.name} may do it while you're away
          </span>
        ) : (
          <>
            <span className="ovn-said">{b.rule} while you're away?</span>
            <button type="button" className="btn small stop-again" disabled={busy || !ctx.identity} onClick={allow}>
              Allow overnight
            </button>
          </>
        )}
      </Notice>
    </div>
  );
}

/**
 * Several go-aheads in a row a crew mate was trusted with, as one line that opens to each: "Sage did 5 things you allowed" (Arun,
 * 2026-12-08: five "Allowed on its own" rows in a row in the room).
 */
export function AllowedLine({ evs, ctx }: { evs: Ev<"engine.approval">[]; ctx: Ctx }) {
  const [open, setOpen] = useState(false);
  const who = agentNameFor(ctx.state, evs[0]!.lane ?? MAIN_LANE);
  return (
    <div className="notes-line allowed-line">
      <button type="button" className="notes-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <ShieldCheckIcon className="size-3.5 shrink-0" />
        <span className="notes-said">
          {who} did {evs.length} things you allowed
        </span>
        <ChevronRightIcon className={`allowed-chev size-3.5 shrink-0 ${open ? "rotate-90" : ""}`} />
        <span className="notes-stamp">
          <Stamp ev={evs.at(-1)!} />
        </span>
      </button>
      {open && (
        <div className="notes-list allowed-list">
          {evs.map((ev) => (
            <PermissionCard key={ev.seq} ev={ev} ctx={ctx} />
          ))}
        </div>
      )}
    </div>
  );
}

/** What each kind of command is, in the words a tool's own reason for it would use: such a reason only says the kind again. */
export const KIND_WORDS: Partial<Record<ReturnType<typeof headlineClass>, RegExp>> = {
  destructive: /\b(?:delet|remov|overwrit|eras|wip|destroy)/i,
  install: /\binstall/i,
  deploy: /\bdeploy/i,
  publish: /\b(?:push|publish|release)/i,
  checks: /\b(?:test|check|lint)/i,
  build: /\bbuild/i,
};

export const restatesKind = (why: string, items: string[]): boolean =>
  why.length <= 80 && items.length > 0 && items.every((i) => !!KIND_WORDS[headlineClass(i)]?.test(why));

/** "7s", "4m", "2h": how long a card has waited on somebody, counted up while it does. */
export function WaitedFor({ since }: { since: number }) {
  const now = useNow(1000);
  const ms = Math.max(0, now - since);
  return <span className="apv-waited"> · {ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : ms < 3_600_000 ? `${Math.floor(ms / 60_000)}m` : `${Math.floor(ms / 3_600_000)}h`}</span>;
}

/**
 * Esc and ⌘↵ answer a permission card while it is the latest one asking, not only while it has focus (the keys show on its
 * buttons): from the feed, or from an empty message box, never while a menu or dialog is open or something is being typed. The
 * handlers change every render; the listener reads the latest. The card's own key handler answers while focus is inside it.
 */
export function useAskKeys(on: boolean): { card: React.RefObject<HTMLDivElement | null>; keys: React.MutableRefObject<{ yes: () => void; no: () => void } | null> } {
  const card = useRef<HTMLDivElement>(null);
  const keys = useRef<{ yes: () => void; no: () => void } | null>(null);
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      const yes = e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
      if ((e.key !== "Escape" && !yes) || e.defaultPrevented || e.isComposing) return;
      // The kit's card too (.apv-kit, the one in use since 2026-11-28): left out, Esc and ⌘↵ from the feed never reached it.
      const cards = document.querySelectorAll(".apv[data-needs], .mp[data-needs], .apv-kit[data-needs]");
      if (cards[cards.length - 1] !== card.current || document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      const at = document.activeElement as HTMLElement | null;
      if (at && card.current?.contains(at)) return;
      if (at && (at.matches("input, select, [contenteditable='true']") || (at instanceof HTMLTextAreaElement && at.value.trim() !== ""))) return;
      e.preventDefault();
      if (yes) keys.current?.yes();
      else keys.current?.no();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [on]);
  return { card, keys };
}

export function PermissionCard({ ev, ctx, docked = false }: { ev: Ev<"engine.approval">; ctx: Ctx; /** Drawn in the dock over the box (DecisionDock.tsx): the card itself; in the feed then, one thin line. */ docked?: boolean }) {
  const { state, me, send } = ctx;
  // A crew's go-ahead is answered in its reply, never lifted into the dock (DecisionDock.tsx dockItems).
  const pinned = useDocked(ctx.sid) && !docked && !ctx.state.options.team;
  const b = ev.body;
  const lane = ev.lane ?? MAIN_LANE;
  const { waiting, mayDrive, allowedKinds, may, viaInstruct, hostWait } = answerRights(state, me, lane, b);
  const who = agentNameFor(state, lane);
  const [busy, setBusy] = useState(false);
  // Always allow is a box ticked on purpose, then Run it, not a button between the two answers that a quick click lands on
  // (the redesign of 2026-11-27). Only an owner may change the allow list (the session's settings), so only they see it.
  const offerAlways = waiting && may && b.scope === "commands" && mayDrive && me.role === "owner" && !hostWait;
  // "Always in this project" on a go-ahead (Arun, 2026-11-18, as Codex and OpenBot offer it): from now on commands like it go
  // through in every session in this folder. Offered on the asker's own computer alone.
  const offerProject = offerAlways && !!b.guard && state.engines[lane]?.hostId === me.id;
  const [always, setAlways] = useState(false);
  const [inProject, setInProject] = useState(false);
  const rules = useAllowRules(offerAlways);
  // Esc and ⌘↵ from the feed or an empty box too (useAskKeys); a crew mate's card has its own (MatePermission).
  const { card: cardEl, keys } = useAskKeys(waiting && may && !state.options.team);
  // Said yes to by Friday, its crew mate trusted with its kind (Teammate.trust): a receipt that says so, where the card was.
  const trusted = ctx.events.find((e) => e.body.type === "goahead.trusted" && e.body.id === b.id);
  // One quiet line in plain words, "Sage clicked “Submit” on mcpservers.org · you allowed it", with no code styling: the old
  // "you trust Sage to sends something outside" over a block of monospace, five in a row, was the loudest thing in the room (Arun,
  // 2026-12-08: "ensure everything in the crew chat is beautiful and clean and nicely designed and simple").
  if (trusted && trusted.body.type === "goahead.trusted") return <TrustedLine ev={ev} trusted={trusted.body} ctx={ctx} />;
  // A go-ahead from a background run nobody answered in time: Expired, with Ask again (spec 28), not a quiet no.
  const expired = waiting ? undefined : ctx.events.find((e): e is Ev<"goahead.expired"> => e.body.type === "goahead.expired" && e.body.id === b.id);
  if (expired && state.options.team) return (
      <Suspense fallback={null}>
        <ExpiredCard ev={ev} expired={expired} ctx={ctx} who={who} />
      </Suspense>
    );
  const said = waiting ? undefined : ctx.events.find((e): e is Ev<"instruction"> => e.body.type === "instruction" && e.body.approval?.id === b.id);
  // The tool's own question while it waits (live-question.ts): the question card the session draws for one at the end of a turn,
  // its answer going straight to the tool. Answered, the answer is the person's message in the feed, so the card goes.
  if (b.questions?.length) {
    if (!waiting) return null;
    if (pinned && approvers(state, lane)?.ids.includes(me.id)) return <PinnedLine sid={ctx.sid} kind="approval" lane={lane} seq={ev.seq} who={who} what="something" />;
    return <AskCard ctx={ctx} lane={lane} seq={ev.seq} asks={b.questions} live={{ id: b.id, viaInstruct }} />;
  }
  if (said) return <ApprovalReceipt ask={ev} said={said} ctx={ctx} />;
  if (pinned && waiting && may && !hostWait && approvers(state, lane)?.ids.includes(me.id)) return <PinnedLine sid={ctx.sid} kind="approval" lane={lane} seq={ev.seq} who={who} what={b.scope === "commands" ? (b.items.length === 1 ? "to run a command" : `to run ${b.items.length} commands`) : "before it goes on"} />;
  const answer = async (approve: boolean, task = false) => {
    if (approve && hostWait) return;
    setBusy(true);
    const forTask = approve && task && b.scope === "commands";
    const text = approve ? (b.scope === "commands" ? (forTask ? "Yes, run it, and commands like it for the rest of this task." : "Yes, run it.") : "Yes, go ahead.") : "No, don't.";
    const r = await send(viaInstruct ? { type: "instruct", lane, text, approval: { id: b.id, approve, ...(forTask ? { task: true } : {}) }, quiet: true } : { type: "approval.answer", lane, id: b.id, approve, ...(forTask ? { task: true } : {}), quiet: true });
    setBusy(false);
    if (!r.ok) ctx.notify(r.error ?? "Couldn't send that. Check your connection and try again.");
  };
  // A teammate asks in plain words (Arun, 2026-11-11, option 3A of the Crew overhaul, after Oh My Hermes): what it wants to do,
  // what that means, the command, and Allow once, Allow for this task or Deny.
  if (state.options.team)
    return (
      <Suspense fallback={null}>
        <MatePermission ev={ev} ctx={ctx} who={who} waiting={waiting} may={may} hostWait={hostWait} busy={busy} answer={answer} />
      </Suspense>
    );
  const entries = always && rules ? b.items.map(rules.alwaysAllowEntry) : null;
  const allowSaid = rules ? b.items.map(rules.alwaysAllowEntry).map((a) => (a.endsWith("*") ? `“${a.slice(0, -1).trim()} …”` : `“${a}”`)).join(", ") : "";
  // Run it, with what was ticked first: the command is let through only once the allow list (or the project) has taken it, so a
  // refusal of the list never runs it unasked. Nothing is said over the chat after it (Arun, 2026-11-18: "i dont want this too
  // appear after approving the command"): the allow list is in Session settings.
  // `alwaysNow`/`projectNow`: the kit card's checkbox, said with its Approve (state set in the same press isn't read yet).
  const run = async (alwaysNow = always, projectNow = inProject) => {
    if (busy) return;
    if (alwaysNow) {
      const ent = rules ? b.items.map(rules.alwaysAllowEntry) : null;
      if (!ent) return;
      const r = await send({ type: "settings.update", allow: [...new Set([...(state.options.allow ?? []), ...ent])] });
      if (!r.ok) return ctx.notify(r.error ?? "Couldn't add that to the allow list.");
    }
    if (projectNow && offerProject) {
      const okay = await api(ctx.identity, "/api/project-allow", { method: "POST", body: JSON.stringify({ sid: ctx.sid, lane, items: b.items }) }).then(
        () => true,
        (e: Error) => (ctx.notify(e.message || "Couldn't allow that for the project."), false),
      );
      if (!okay) return;
    }
    return answer(true);
  };
  keys.current = { yes: () => void (!hostWait && run()), no: () => void answer(false) };
  // The box names the rule it adds, as the allow list will hold it ("Always allow rm -rf build", "Always allow npm install …").
  const allowName = rules ? [...new Set(b.items.map(rules.alwaysAllowEntry))].map((a) => (a.endsWith("*") ? `${a.slice(0, -1).trim()} …` : a)).join(", ") : "";
  const risk = b.scope === "commands" && !b.guard ? riskOf(b.items) : null;
  // What it touches, under the command: the tool's own reason when it says more than the chip (audit CODE-21 A, Arun 2026-11-04:
  // not a sentence that says the kind again), else what a careful command means for you ("can't be brought back from here").
  const plain = b.scope === "commands" && !b.guard ? plainRisk(b.items) : null;
  const note = b.why && !(b.scope === "commands" && !b.guard && restatesKind(b.why, b.items)) ? (b.guard ? b.why.replace(/^[^:]+:\s*/, "") : b.why) : plain?.careful ? plain.risk : "";
  // A go-ahead you can answer, as the kit's Approval Card (affectUI Pro, rebuilt; kit experiment 2026-11-28): who and what, the
  // risk in its colour, the command, Always allow as its box, Don't and Run it with their keys. The keys from the feed (⌘J, an
  // empty box) still reach it through the wrapper. Read-only, someone else's computer in Manual, or answered: the card below.
  if (waiting && may && !hostWait && b.scope !== "turn") {
    const kitRisk = b.guard ? (b.guard === "delete" || b.guard === "keys" || b.guard === "money" ? "high" : "medium") : risk ? (risk.tone === "bad" ? "high" : risk.tone === "warn" ? "medium" : "low") : undefined;
    const title = b.guard ? `${who} asks first` : `${who} ${b.items.length === 1 ? "wants to run a command" : `wants to run ${b.items.length} commands`}`;
    return (
      <div ref={cardEl} className="apv-kit" data-needs={lane} tabIndex={-1}>
        <Suspense fallback={null}>
          <KitApprovalCard
            title={title}
            {...(kitRisk ? { risk: kitRisk, riskLabel: b.guard ? (GO_AHEAD_WORDS[b.guard] ?? "Asks first") : (risk?.label ?? "") } : {})}
            {...(note ? { description: note } : {})}
            preview={<pre>{b.items.map((i) => `$ ${i}`).join("\n")}</pre>}
            allowAlways={offerAlways && !!rules}
            alwaysLabel={offerProject ? "Always in this project" : `Always allow${allowName ? ` ${allowName}` : ""}`}
            approveLabel="Run it"
            denyLabel="Don't"
            actions="card"
            onApprove={({ always: a }) => run(a && !offerProject, a && offerProject)}
            onDeny={() => void answer(false)}
          />
        </Suspense>
      </div>
    );
  }
  return (
    <div
      ref={cardEl}
      className={cn("apv", !waiting && "done")}
      data-needs={waiting && may ? lane : undefined}
      role="group"
      aria-label="Permission needed"
      tabIndex={waiting && may ? 0 : -1}
      // With focus anywhere on the card (⌘J brings it up with its first button ready), Esc is Don't and ⌘↵ is Run it, as the
      // buttons show; a and d still answer while the card itself has focus.
      onKeyDown={(e) => {
        if (!waiting || !may || busy) return;
        if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), void answer(false));
        else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !hostWait) (e.preventDefault(), e.stopPropagation(), void run());
        else if (e.target !== e.currentTarget) return;
        else if (e.key === "a" || e.key === "A") (e.preventDefault(), void run());
        else if (e.key === "d" || e.key === "D") (e.preventDefault(), void answer(false));
      }}
    >
      <div className="apv-head">
        <Icon name="shield" size={14} />
        {/* A teammate's go-ahead (guardrails.ts): which of the few things it asks before, as a tag, its reason under the item. */}
        {b.guard ? (
          <span>
            {who} asks first <span className="apv-tag" data-guard={b.guard}>{GO_AHEAD_WORDS[b.guard]}</span>
          </span>
        ) : (
          <span>
            {who} {b.scope === "commands" ? (b.items.length === 1 ? "wants to run a command" : `wants to run ${b.items.length} commands`) : b.live ? "is asking before it goes on" : "was stopped from changing things"}
            {/* How long it has waited, in its heading: the "Needs you" and "Waiting for an answer · 7s" over the card are gone (audit CODE-21 A). */}
            {waiting && <WaitedFor since={ev.ts} />}
          </span>
        )}
        {/* The riskiest kind among its commands, one chip at the end of the heading, coloured by the risk. */}
        {risk && (
          <span className="apv-risk" data-tone={risk.tone || undefined}>
            {risk.label}
          </span>
        )}
        {!waiting && (
          <span className="apv-stamp">
            <Stamp ev={ev} />
          </span>
        )}
      </div>
      {/* What will run, as a terminal shows it, and what it touches under it. */}
      <ul className="apv-items">
        {b.items.map((i) => (
          <li key={i}>
            {b.scope === "commands" && (
              <span className="apv-prompt" aria-hidden="true">
                $
              </span>
            )}
            <code>{i}</code>
          </li>
        ))}
      </ul>
      {note && <p className="apv-note">{note}</p>}
      {b.scope === "turn" && !b.live && <p className="apv-note">{b.tool ? ENGINE_NAMES[b.tool] : "This tool"} asks for the whole turn at once: a yes runs it again, able to change files and run commands.</p>}
      {waiting &&
        (may ? (
          <div className="apv-actions">
            {offerAlways && (
              <label className="apv-check" title={allowSaid ? `From now on run ${allowSaid} without asking` : "From now on run commands like it without asking"}>
                <input type="checkbox" checked={always} disabled={busy} onChange={(e) => setAlways(e.target.checked)} />
                <span className="apv-check-text">Always allow{allowName ? ` ${allowName}` : ""}</span>
              </label>
            )}
            {offerProject && (
              <label className="apv-check" title={`From now on let commands like it through in every session in ${(state.engines[lane]?.copyOf ?? state.engines[lane]?.cwd ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "this project"}`}>
                <input type="checkbox" checked={inProject} disabled={busy} onChange={(e) => setInProject(e.target.checked)} />
                Always in this project
              </label>
            )}
            {/* Run it is the main answer, at the end of the row, whatever the command: the chip's colour does the warning
                (the redesign of 2026-11-27, which replaced "Don't" as the main button for careful commands, 2026-11-04 QA). */}
            <button type="button" className="btn small ghost apv-no" disabled={busy} title="Don't run it" aria-keyshortcuts="Escape D" onClick={() => void answer(false)}>
              Don't<kbd aria-hidden="true">Esc</kbd>
            </button>
            {hostWait ? (
              <span className="apv-note" title={`${hostWait}'s computer is in Manual, so only ${hostWait} can say yes to commands on it. Ask ${hostWait}, or ${hostWait} can switch it to Full access.`}>
                Waiting for {hostWait} to say yes: it's {hostWait}'s computer, in Manual.
              </span>
            ) : (
              <button type="button" className="btn small primary apv-yes" disabled={busy || (always && !rules)} title={b.scope === "commands" ? (always ? "Run it, and from now on without asking" : "Run it once") : "Let it go ahead"} aria-keyshortcuts="Meta+Enter Control+Enter A" onClick={() => void run()}>
                {b.scope === "commands" ? "Run it" : "Let it"}
                <kbd aria-hidden="true">{runKey()}</kbd>
              </button>
            )}
          </div>
        ) : (
          <p className="apv-note">
            Waiting for {hostWait ?? state.laneDrivers[lane]?.name ?? state.driver?.name ?? "whoever is driving"} to answer.
            {me.role === "editor" && allowedKinds.length > 0 && b.scope === "commands" && " You can answer commands of the kinds the owner allowed, but not this one."}
          </p>
        ))}
    </div>
  );
}

/**
 * A teammate's permission card (Arun, 2026-11-11, option 3A of the Crew overhaul): "Kit wants to publish a package to npm", what
 * that means for you in a sentence, the command itself, and the answers: Allow once, Allow for this task (commands like it, until
 * this run ends: projection taskAllow) and Deny. A for allow and D for deny while it has focus, as the session's card.
 */
/** Whether this kind of go-ahead on this lane was said yes to the last three times it was asked, with no no among them. */
export function trustOffer(events: readonly SessionEvent[], lane: string, tag: string, before: number): boolean {
  let yes = 0;
  for (let i = events.length - 1; i >= 0 && yes < 3; i--) {
    const e = events[i]!;
    if (e.seq >= before || (e.lane ?? MAIN_LANE) !== lane || e.body.type !== "engine.approval" || e.body.guard !== tag) continue;
    const id = e.body.id;
    const said = events.find((x) => x.seq > e.seq && x.body.type === "instruction" && x.body.approval?.id === id);
    if (!said || said.body.type !== "instruction" || !said.body.approval?.approve) return false;
    yes += 1;
  }
  return yes >= 3;
}

