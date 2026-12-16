import { type AgentStatus } from "../../agents-hub.js";
import { MAIN_LANE, type SessionEvent } from "../../types.js";
import { PHASE_WORD } from "../../agent-state.js";
import { type ReactNode } from "react";
import { WorkflowRunCard, useRoomRuns } from "../WorkflowRunCard.js";
import { cn } from "@/lib/utils";
import { Ctx } from "./fold.js";

/**
 * An agent's state as a mark on its tab: a pulse while it works, amber when it waits (filled when on you), red when it
 * stopped on an error, orange out of usage, grey offline or paused. Ready and done need no mark: the tab says enough.
 */
export function AgentState({ status, needsYou = false, word: said }: { status: AgentStatus; needsYou?: boolean; /** The selector's words ("Waiting on Ada"), for its label. */ word?: string }) {
  if (status === "ready" || status === "done") return null;
  const word = said ?? (needsYou ? PHASE_WORD.needs : { working: PHASE_WORD.working, waiting: "Waiting", paused: PHASE_WORD.paused, offline: PHASE_WORD.offline, limited: PHASE_WORD.limited, failed: PHASE_WORD.failed }[status]);
  return <span className={cn("agent-state", `is-${status}`, needsYou && "is-needs")} role="img" aria-label={word} />;
}

/** The tool's conversation compacted just before this run's first message (engine/hub.ts shouldCompact), and how big it was. */
export function compactedBefore(events: SessionEvent[], lane: string, item: { key: number; startedTs?: number }): { compacted?: number } {
  if (item.key < 0) return {};
  const e = events.findLast((x) => x.seq < item.key && (x.lane ?? MAIN_LANE) === lane && (x.body.type === "context.compacted" || x.body.type === "run.started"));
  return e?.body.type === "context.compacted" ? { compacted: e.body.before } : {};
}

/**
 * A crew workflow's board in its room: the run's card where the run began, nothing for a later stage of a run that has its card,
 * and the board as it was for an old run the room no longer has (WorkflowRunCard.tsx).
 */
export function FlowBoard({ ev, ctx, fallback }: { ev: SessionEvent; ctx: Ctx; fallback: ReactNode }) {
  const runs = useRoomRuns(ctx.sid);
  const run = runs.find((r) => r.seq0 === ev.seq);
  if (run) return <WorkflowRunCard run={run} identity={ctx.identity ?? null} events={ctx.events} engines={ctx.state.engines} />;
  if (runs.some((r) => r.seq0 < ev.seq && r.at <= ev.ts && (!r.ended || ev.ts <= r.ended + 60_000))) return null;
  return <>{fallback}</>;
}

/** A crew workflow's brief: nothing where its run's card is in the room, else the brief. */
export function FlowBrief({ run, sid, fallback }: { run: string; sid: string; fallback: ReactNode }) {
  const runs = useRoomRuns(sid);
  return runs.some((r) => r.run === run) ? null : <>{fallback}</>;
}

/**
 * An agent's name on its tab, its number kept in sight when the tab is too narrow for all of it: four Claude Codes at 1210 read
 * "Claude Code…" three times over, and which was which was gone (Arun, 2026-11-04). The words before it give way instead.
 */
export function TabName({ name }: { name: string }) {
  const m = /^(.*\S) (\d+)$/.exec(name);
  if (!m) return <>{name}</>;
  return (
    <>
      <span className="lane-tab-base">{m[1]}</span>
      <span className="lane-tab-num">{` ${m[2]}`}</span>
    </>
  );
}
