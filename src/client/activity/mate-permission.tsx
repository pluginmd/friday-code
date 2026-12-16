import { ShieldIcon } from "lucide-react";
import { useState } from "react";
import { MAIN_LANE } from "../../types.js";
import { ENGINE_NAMES } from "../../types.js";
import { api } from "../api.js";
import { cn } from "@/lib/utils";
import { refreshTeam, useTeamNow } from "../Teammates.js";
import { plainRisk } from "../../plain-risk.js";
import { doesWords, requesterOf, riskOf as graded, ruleFor, rulesOf, waitedWords } from "../../mate-rules.js";
import { taskAllowApplies } from "../../session/projection.js";
import { Ctx, Ev } from "./fold.js";
import { Notice } from "./notices.js";
import { riskOf, runKey } from "./diff-card.js";
import { WaitedFor, restatesKind, useAskKeys } from "./permissions.js";

// A crew mate's go-ahead card, its Expired state and the line after Always allow: a chunk of their own, drawn only where a crew mate
// asks (permissions.tsx loads it), so a session link doesn't wait on the rule words (test/client-bundle.test.ts).
export function MatePermission({ ev, ctx, who, waiting, may, hostWait, busy, answer }: { ev: Ev<"engine.approval">; ctx: Ctx; who: string; waiting: boolean; may: boolean; hostWait: string | null; busy: boolean; answer: (approve: boolean, task?: boolean) => Promise<void> }) {
  const b = ev.body;
  const lane = ev.lane ?? MAIN_LANE;
  const words = b.scope === "commands" ? plainRisk(b.items) : { does: b.live ? "go on with what it's doing" : "change files and run commands for this turn", risk: b.live ? "" : `${b.tool ? ENGINE_NAMES[b.tool] : "Its coding tool"} can't ask about one thing at a time, so a yes lets it try the whole turn again with permission.`, careful: true, named: false };
  // A go-ahead (guardrails.ts) says its own reason in plain words ("Publishes a release."): said, unless the command is one these
  // words name better. A tool's own reason only when it says more than the kind does.
  const guardWhy = b.guard && b.why ? b.why.replace(/^[^:]+:\s*/, "") : "";
  const why = b.guard ? (words.named ? "" : guardWhy) : b.why && !words.named && !(b.scope === "commands" && restatesKind(b.why, b.items)) ? b.why : "";
  const careful = words.careful || !!b.guard;
  // As the session's card and the Board ask (the redesign of 2026-11-27): the risk as a coloured chip, Deny quiet on the left with
  // Esc, Allow once the main answer at the end of the row with ⌘↵, both keys working from the feed or an empty box (useAskKeys).
  // A go-ahead (guardrails.ts) has its risk as the chip in plain graded words (mate-rules.ts riskOf: "Can't be undone", "Spends
  // money", "Sends to someone outside your company"), red where it can't be taken back.
  const facts = { guard: b.guard ?? "", items: b.items, target: b.target };
  const risk = b.guard ? graded(facts) : b.scope === "commands" ? riskOf(b.items) : null;
  // Whose answer counts: in a room with several people, only whoever asked for the work (spec 28); the rest see the card read-only.
  const requester = ctx.state.options.team && Object.keys(ctx.state.members).length > 1 ? requesterOf(ctx.events, lane) : null;
  const blocked = !!requester && requester.id !== ctx.me.id;
  const mayAnswer = may && !blocked;
  const { card, keys } = useAskKeys(waiting && mayAnswer && !hostWait);
  keys.current = { yes: () => void answer(true), no: () => void answer(false) };
  // Always allow saves the rule the card names, scoped in words, and answers this one yes (server: /api/teammates/always-allow).
  const rule = b.guard && ctx.me.role === "owner" ? ruleFor(facts) : null;
  const [saving, setSaving] = useState(false);
  const alwaysAllow = async () => {
    if (saving || !ctx.identity) return;
    setSaving(true);
    await api(ctx.identity, "/api/teammates/always-allow", { method: "POST", body: JSON.stringify({ sid: ctx.sid, id: b.id }), headers: { "Content-Type": "application/json" } })
      .then(() => refreshTeam(ctx.identity))
      .catch((e: Error) => ctx.notify(e.message || "Couldn't save that rule."));
    setSaving(false);
  };
  return (
    <div
      ref={card}
      className={cn("mp", careful && "careful", !waiting && "done")}
      data-needs={waiting && mayAnswer ? lane : undefined}
      role="group"
      aria-label={`${who} wants to ${words.does}`}
      tabIndex={waiting && mayAnswer ? 0 : -1}
      onKeyDown={(e) => {
        if (!waiting || !mayAnswer || busy || hostWait) return;
        if (e.key === "Escape") return void (e.preventDefault(), e.stopPropagation(), void answer(false));
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) return void (e.preventDefault(), e.stopPropagation(), void answer(true));
        if (e.target !== e.currentTarget) return;
        if (e.key === "a" || e.key === "A") (e.preventDefault(), void answer(true));
        else if (e.key === "d" || e.key === "D") (e.preventDefault(), void answer(false));
      }}
    >
      <div className="mp-head">
        <ShieldIcon className="mp-icon" aria-hidden />
        <b>
          {who} wants to {words.does}
        </b>
        {risk && (
          <span className="apv-risk" data-tone={risk.tone || undefined}>
            {risk.label}
          </span>
        )}
      </div>
      {(words.risk || why) && <p className="mp-risk">{b.guard && !words.named ? why : [words.risk, why].filter(Boolean).join(" ")}</p>}
      {b.items.length > 0 && (
        <div className="mp-cmds">
          {b.items.map((i) => (
            <code key={i}>{i}</code>
          ))}
        </div>
      )}
      {waiting &&
        (mayAnswer && !hostWait ? (
          <div className="mp-acts">
            <span className="mp-wait">
              {who} waits here
              <WaitedFor since={ev.ts} />
            </span>
            {/* Deny quiet on the left, the yeses after it, Allow once the main one at the end of the row. */}
            <button type="button" className="mp-btn quiet" disabled={busy} title="Don't do it" aria-keyshortcuts="Escape D" onClick={() => void answer(false)}>
              Deny<kbd aria-hidden="true">Esc</kbd>
            </button>
            {/* A rule, scoped in words (mate-rules.ts): never offered for money, keys, deleting, a merge or anything with no one place to name. */}
            {rule && (
              <button type="button" className="mp-btn" disabled={busy || saving} title={`From now on ${who} may ${doesWords(rule)} without asking. Take it back from ${who}'s page, under Rules.`} onClick={() => void alwaysAllow()}>
                Always allow
              </button>
            )}
            {/* Only where it does what it says (taskAllowApplies): the host of its computer, in a session they own. */}
            {!b.guard && taskAllowApplies(ctx.state, lane, ctx.me.id) && (
              <button type="button" className="mp-btn" disabled={busy} title={`Let ${who} run commands like this without asking until it next stops`} onClick={() => void answer(true, true)}>
                Allow for this task
              </button>
            )}
            <button type="button" className="mp-btn primary" disabled={busy || saving} aria-keyshortcuts="Meta+Enter Control+Enter A" title="Let it do this once" onClick={() => void answer(true)}>
              Allow once<kbd aria-hidden="true">{runKey()}</kbd>
            </button>
          </div>
        ) : (
          <p className="mp-wait solo">{blocked ? `Only ${requester!.name} can answer this.` : `Waiting for ${hostWait ?? ctx.state.laneDrivers[lane]?.name ?? ctx.state.driver?.name ?? "whoever is driving"} to answer.`}</p>
        ))}
    </div>
  );
}

/**
 * A go-ahead from a background run that nobody answered in half an hour (spec 28; the mock's "Expired"): the card says so and who
 * did not act, and Ask again tells the mate, which kept the draft, to ask now. One from a chat never gets here: it waits.
 */
export function ExpiredCard({ ev, expired, ctx, who }: { ev: Ev<"engine.approval">; expired: Ev<"goahead.expired">; ctx: Ctx; who: string }) {
  const b = ev.body;
  const words = b.scope === "commands" ? plainRisk(b.items) : { does: "go on", risk: "", careful: true, named: false };
  const risk = b.guard ? graded({ guard: b.guard, items: b.items, target: b.target }) : null;
  const again = ctx.events.some((e) => e.body.type === "goahead.reasked" && e.body.id === b.id);
  const [busy, setBusy] = useState(false);
  const ask = () => {
    if (busy || !ctx.identity) return;
    setBusy(true);
    void api(ctx.identity, "/api/teammates/ask-again", { method: "POST", body: JSON.stringify({ sid: ctx.sid, id: b.id }), headers: { "Content-Type": "application/json" } })
      .catch((e: Error) => ctx.notify(e.message || "Couldn't ask again."))
      .finally(() => setBusy(false));
  };
  return (
    <div className="mp careful done" role="group" aria-label={`${who} wanted to ${words.does}: expired`}>
      <div className="mp-head">
        <ShieldIcon className="mp-icon" aria-hidden />
        <b>
          {who} wants to {words.does}
        </b>
        <span className="apv-risk">Expired</span>
      </div>
      {risk && <p className="mp-risk">{b.guard && b.why ? b.why.replace(/^[^:]+:\s*/, "") : risk.label}</p>}
      {b.items.length > 0 && (
        <div className="mp-cmds">
          {b.items.map((i) => (
            <code key={i}>{i}</code>
          ))}
        </div>
      )}
      <div className="mp-acts">
        <span className="mp-wait">
          Nobody answered in {waitedWords(expired.body.after)}, so {who} did not do it
        </span>
        {again ? (
          <span className="mp-wait">Asked again</span>
        ) : (
          <button type="button" className="mp-btn" disabled={busy || !ctx.identity} onClick={ask}>
            Ask again
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * "Saved as a rule: Ivy may email dana@yourteam.co without asking", with Undo (spec 28; the mock's line under the answered card): where
 * Always allow was pressed. Undo takes the rule back; once it is gone the line says so.
 */
export function RuleSavedLine({ ev, ctx }: { ev: Ev<"rule.saved">; ctx: Ctx }) {
  const b = ev.body;
  const team = useTeamNow();
  const m = team?.teammates.find((x) => x.id === b.mate);
  const has = !!m && rulesOf(m).some((r) => r.id === b.ruleId);
  const [busy, setBusy] = useState(false);
  const undo = () => {
    if (!ctx.identity || busy) return;
    setBusy(true);
    void api(ctx.identity, "/api/teammates/rule-undo", { method: "POST", body: JSON.stringify({ mate: b.mate, ruleId: b.ruleId }), headers: { "Content-Type": "application/json" } })
      .then(() => ctx.identity && refreshTeam(ctx.identity))
      .catch((e: Error) => ctx.notify(e.message || "Couldn't take that rule back."))
      .finally(() => setBusy(false));
  };
  return (
    <div className="overnight-one" title={`Take it back from ${b.name}'s page, under Rules.`}>
      <Notice ev={ev} icon={ShieldIcon}>
        <span className="ovn-said">
          <b>{team && !has ? "Rule taken back" : "Saved as a rule"}</b> {b.rule}
        </span>
        {has && (
          <button type="button" className="btn small stop-again" disabled={busy || !ctx.identity} onClick={undo}>
            Undo
          </button>
        )}
      </Notice>
    </div>
  );
}

