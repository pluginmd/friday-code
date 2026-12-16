import { type AccountChoice, type EffortChoice } from "../AgentModelPicker.js";
import { AccountPill, useAccountChoice, usePreferredAccount } from "../Accounts.js";
import { ENGINE_EFFORT_INFO, ENGINE_NAMES, type EngineEffort, type EngineInfo, type EngineMode, type EngineTool, MAIN_LANE, type Member, type SessionEvent, type Thinking, effortLevelsOf, modeRefusal } from "../../types.js";
import { EngineModelPill, useEngineModelInfo } from "../EngineModelPill.js";
import { ExperimentalTag, FREEHAND_HELP, useFreehandDefault } from "../freehand.js";
import { FULL_ACCESS, MODE_ICON } from "../StartControls.js";
import { Icon, type IconName } from "../icons.js";
import { MenuButton, type MenuItem } from "../ui.js";
import { type MenuModel, type MenuReach } from "../AgentChip.js";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type Send } from "../useSession.js";
import { type SessionState, canDriveLane, driverOf, laneOf, runOf } from "../../session/projection.js";
import { WORK_MODE_BLURB } from "../WorkMode.js";
import { commandFailed } from "../../receipt.js";
import { defaultLabel } from "../../model-label.js";
import { freehandOf } from "../../freehand-of.js";
import { friday } from "../Terminal.js";
import { hostApi, useMachine } from "../local.js";
import { isLocal } from "../edition.js";
import { isOwnModel } from "../../own-model-id.js";
import { keptFold } from "../log-memo.js";
import { laneOwnModel } from "../../model-lane.js";
import { modeOf } from "../smartReach.js";
import { refreshToolLimits } from "../toolLimits.js";
import { useContextDrops } from "../contextDrop.js";
import { useOwnModels } from "../ownModelStore.js";
import { usePromptInputAttachments } from "@/components/ai-elements/prompt-input";
import { Ctx, Ev, group } from "./fold.js";
import { switchedWhy } from "./notices.js";

/**
 * What the run did, in one line.
 *
 * The tool calls used to be the response: forty cards for six files read and
 * three commands run, with the actual answer somewhere underneath. Folded away,
 * they need a line that is worth reading on its own — so this counts the kinds
 * of work rather than the calls, which is how a person would describe it.
 */
export function workSummary(msgs: Ev<"agent.message">[], ctx: Ctx, active: boolean): string {
  const calls = msgs.flatMap((m) => m.body.toolCalls);
  if (!calls.length) return active ? "Working" : "No tools used";
  const n = (names: string[]) => calls.filter((c) => names.includes(c.name)).length;
  const bits: string[] = [];
  const read = n(["read", "read_file", "list_files", "search", "search_code", "tree"]);
  const wrote = n(["write", "edit", "write_file", "edit_file"]);
  const ran = n(["shell", "run_command"]);
  const looked = n(["web_search", "web_fetch", "fetch_url"]);
  const doc = n(["write_section", "delete_section"]);
  const other = calls.length - read - wrote - ran - looked - doc;
  if (read) bits.push(`read ${read}`);
  if (wrote) bits.push(`edited ${wrote}`);
  if (ran) bits.push(`ran ${ran}`);
  if (looked) bits.push(`looked up ${looked}`);
  if (doc) bits.push(`wrote ${doc} section${doc === 1 ? "" : "s"}`);
  if (other > 0) bits.push(`${other} other`);
  const failed = calls.filter((c) => {
    const r = ctx.results.get(c.id);
    return !!r && commandFailed(r.body) === true;
  }).length;
  return `${active ? "Working" : "Its work"} · ${bits.join(", ")}${failed ? ` · ${failed} failed` : ""}`;
}

/**
 * What the agent may do in the folder, said as three choices people recognise.
 *
 * The underlying modes are the machine's, and they are about reach: read, or
 * write, or write and run. These are the same three said as intentions —
 * think about it, do it, or do it and let me look before anything runs —
 * because that is the decision somebody is actually making mid-task.
 *
 * Only the person whose machine it is can change this. It is their laptop,
 * and the change is a restart of the runner they are hosting.
 */
export const REACH: { id: EngineMode; label: string; hint: string }[] = [
  { id: "plan", label: "Plan", hint: "Reads and proposes, and asks before it runs a command. Changes nothing." },
  { id: "edits", label: "Manual", hint: "Edits files, and asks you before it runs a command." },
  // No Auto between Manual and Full access (Arun, 2026-11-30: "get rid of auto mode and only have full access"): a person's full mode is Full access.
  { id: "full", label: FULL_ACCESS.name, hint: FULL_ACCESS.blurb },
];

/** A full-mode lane still held to the go-ahead list: a crew mate's, or a Captain's own agent, acting on its own (runner.ts autoGuarded). */
export const HELD_FULL = { label: "Full, with go-aheads", hint: "Edits and runs commands without asking, except the go-ahead list: shipping, sending out, deleting what isn't its own, money and keys." };

/**
 * Changing what this lane's machine allows, from where the work is.
 *
 * A restart of the host's own runner, on the same folder: the server can't
 * widen a machine's reach on its own, and shouldn't be able to.
 */
/**
 * Who has the wheel of the agent you are writing to, and the one place to take it, ask for it or let it go.
 *
 * It was a button in the page header, far from the box you type in and about a different agent whenever there were several.
 * Here it belongs to the lane the composer is aimed at: driving shows "You're driving" with the way to release it or hand
 * it to somebody; with somebody else at the wheel it names them and asks; with nobody, it takes it.
 */
export function DrivePill({ ctx, lane }: { ctx: Pick<Ctx, "state" | "me" | "send" | "solo" | "soloSure" | "events" | "presence">; lane: string }) {
  const { state, me, send } = ctx;
  const driver = driverOf(state, lane);
  const driving = driver?.id === me.id;
  const may = canDriveLane(state, me.id, lane);
  // On Solo the agents are all yours: picking one to write to takes its wheel, with no button to press first. A wheel left
  // with an old sign-in of yours, or after a drop, is taken back the same way.
  // Only once the session's own workspace has said it is Solo: a teammate arriving from their own Solo home was guessed Solo,
  // pressed into a takeover they may not force, and lost Request control (Marketing, 2026-10-22).
  // A crew's chat is the same: a teammate's lane is its keeper's alone to drive (hosted-crew.ts), so writing to your own takes it.
  const own = ctx.soloSure || !!state.options.team;
  useEffect(() => {
    if (!own || driving || !may) return;
    void send(driver ? { type: "control.force", lane } : { type: "control.claim", lane });
  }, [own, lane, driver?.id, driving, may]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!may || ctx.solo || state.options.team) return null;
  // A lane can set its own handoff mode; the main lane uses the session's (as the server decides it, core.ts control.request).
  const takeover = (laneOf(state, lane)?.controlMode ?? state.options.controlMode) === "takeover";
  const requested = state.pendingRequests.some((r) => r.id === me.id && r.lane === lane);
  const mayForce = me.role === "owner" || state.engines[lane]?.hostId === me.id;
  const first = (n: string) => n.split(/\s+/)[0] ?? n;

  if (!driver) {
    return (
      <button type="button" className="menu-pill drive-pill take" title="Take the wheel of this agent" onClick={() => void send({ type: "control.claim", lane })}>
        Take control
      </button>
    );
  }

  if (!driving) {
    return (
      <span className={`drive-group ${requested ? "waiting" : ""}`}>
        <span className="drive-who">
          <b>{first(driver.name)}</b> is driving
        </span>
        <button type="button" className="drive-ask" disabled={requested} title={takeover ? `Takes the wheel from ${first(driver.name)} now` : `${first(driver.name)} is asked, and can hand it over`} onClick={() => void send({ type: "control.request", lane })}>
          {requested ? `Asked ${first(driver.name)}` : takeover ? "Take control" : "Request control"}
        </button>
        {/* Without asking: the session's owner, or the person whose computer this coding tool runs on (core.ts control.force). */}
        {!takeover && mayForce && (
          <button type="button" className="drive-ask drive-force" title={`Takes the wheel from ${first(driver.name)} now, without asking`} onClick={() => void send({ type: "control.force", lane })}>
            Force take over
          </button>
        )}
      </span>
    );
  }

  // Only people here now: a wheel handed to somebody who is away only comes back after the grace, with the agent waiting on them.
  const here = (id: string) => ctx.presence?.some((p) => p.id === id && p.online) ?? true;
  const others = Object.entries(state.members).filter(([id, m]) => id !== me.id && !m.removed && here(id) && canDriveLane(state, id, lane));
  const items = (): MenuItem[] => [
    { label: "Release control", icon: "hand", sub: "Nobody is driving until someone takes it", onSelect: () => void send({ type: "control.yield", lane }) },
    ...(others.length ? [{ heading: "Hand it to" } as MenuItem, ...others.map(([id, m]) => ({ label: m.name, icon: "user" as IconName, onSelect: () => void send({ type: "control.yield", to: id, lane }) }))] : []),
  ];

  // How long you have had the wheel: a quiet nudge to pass it on, once it has been a while.
  const took = keptFold<SessionEvent | undefined>(`took:${ctx.state.id}:${me.id}:${lane}`, ctx.events, () => undefined, (was, e) => (e.body.type === "control.granted" && e.body.to === me.id && (e.lane ?? MAIN_LANE) === lane ? e : was));
  const mins = took ? Math.floor((Date.now() - took.ts) / 60_000) : 0;
  const text = mins >= 10 ? `You're driving · ${mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`}` : "You're driving";
  return <MenuButton className="drive-pill mine" label="You are driving this agent" text={text} items={items} above />;
}

export function ReachPill({ ctx, lane }: { ctx: Ctx; lane: string }) {
  const { state, me, identity, notify } = ctx;
  const engine = state.engines[lane];
  const [busy, setBusy] = useState(false);
  const freeDefault = useFreehandDefault(identity);
  if (!engine) return null;
  const reach = REACH.find((r) => r.id === engine.mode) ?? REACH[2]!;
  // Full access, unless the lane is a crew mate's or a Captain's own (held to the go-ahead list); an older runner that doesn't say
  // fullAccess is Full access too once it comes back.
  const held = engine.mode === "full" && (engine.guarded || !!state.options.team);
  const bypass = engine.mode === "full" && !held;
  const now = held ? { ...reach, ...HELD_FULL } : reach;
  // Freehand (freehand.tsx): the session's own switch, else the person's default; the chip says so while it's on.
  const free = freehandOf(state.options, !!freeDefault);
  // Its computer away for a moment: the pill stays where it is, saying what it will run as, rather than vanishing from the row
  // (Arun, 2026-11-19: "the mode selector disappears.... as i resize the window when im chatting"). It changes once it's back.
  if (!engine.online) {
    return (
      <span className="menu-pill agent-pill reach-pill model-pill-static" title={`${now.label}: ${now.hint} It can be changed once ${engine.tool ? "the coding tool" : "this agent"} is connected again.`}>
        {now.label}
        {free ? " · Freehand" : ""}
      </span>
    );
  }
  // Everybody in the room can see what this agent may do; only the person whose machine it runs on can change it.
  if (engine.hostId !== me.id) {
    return (
      <span className="menu-pill agent-pill reach-pill model-pill-static" title={`${now.label}: ${now.hint} Only ${engine.hostName} can change this: it runs on their machine.`}>
        {now.label}
        {free ? " · Freehand" : ""} · {engine.hostName.split(/\s+/)[0]}'s
      </span>
    );
  }
  const running = runOf(ctx.state, lane).status === "running";
  // The session's workspace may keep everyone's messages to Manual on every member's computer (the server's hello says so): then
  // that is what holds, whatever this lane was raised to, and raising it isn't offered.
  const othersHeld = (me as Member & { othersHeld?: boolean }).othersHeld === true;
  const othersFull = !othersHeld && state.othersFull?.[lane] === true;
  const setOthers = async (on: boolean) => {
    if (on === othersFull) return;
    const r = await ctx.send({ type: "lane.othersFull", lane, on });
    if (!r.ok) notify(r.error ?? "Couldn't change that.");
  };

  let othersSub = "Teammates, hand-offs and apps can change files, but not run anything you haven't allowed.";
  if (state.options.work) othersSub = "Teammates, hand-offs and apps can save pieces, but nothing more you haven't allowed.";
  const set = async (m: EngineMode) => {
    if (m === modeOf(engine) || busy) return;
    // Changing it restarts the agent on the same folder, which would cut a turn off in the middle.
    if (running) return notify("Let the run finish, or pause it, before changing what it may do.");
    setBusy(true);
    try {
      await hostApi(identity, "/api/runner/start", {
        method: "POST",
        // The rest as it was: its model (or Smart routing) and the folder its copy was cut from.
        body: restartBody(ctx, lane, engine, { mode: m }),
      });
    } catch (e) {
      notify(`Couldn't change what it may do: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const why = switchedWhy.get(`${ctx.sid}|${lane}`);
  const setFree = async (on: boolean) => {
    const r = await ctx.send({ type: "settings.update", freehand: on });
    if (!r.ok) notify(r.error ?? "Couldn't change that.");
  };
  return (
    <MenuButton
      className={`reach-pill${bypass && !busy && !free ? " mode-full" : ""}${free ? " freehand-on" : ""}`}
      label={`${why && why.startsWith(`${now.label},`) ? `What it may do in your folder: ${why}` : "What it may do in your folder"}${free ? ` (${now.label}, Freehand)` : ""}`}
      text={busy ? "…" : free ? "Freehand" : now.label}
      {...(free && !busy ? { mark: <Icon name="flask" size={13} /> } : bypass && !busy ? { mark: <Icon name="shield" size={13} /> } : {})}
      items={() => [
        { heading: "In your folder, it may" },
        ...REACH.map((r) => {
          // A mode this tool can't be held to (Amp's Manual and Plan, Aider's and Crush's Manual): said beside it and not offered,
          // rather than picked and then every turn refused (Arun, 2026-11-27: "fix uneven across tools").
          const cannot = modeRefusal(engine.tool, r.id);
          if (cannot) return isLocal() ? { label: r.label, icon: MODE_ICON[r.id], title: cannot, disabled: true, onSelect: () => {} } : { label: r.label, sub: cannot, disabled: true, onSelect: () => {} };
          let sub = r.id === "edits" && (engine.tool === "codex" || engine.tool === "cursor") ? "Asks before any turn that changes something." : r.hint;
          // In Work, what each means for pieces, not files and commands (QA, 2026-10-28; the home page already said it so).
          if (state.options.work) sub = WORK_MODE_BLURB[r.id];
          // In the open-source edition each its icon and its name alone, what it means in its tip, as the home page's (Arun,
          // 2026-11-16: "get rid of the secondary texts").
          if (isLocal()) return { label: r.label, icon: MODE_ICON[r.id], title: sub, checked: r.id === now.id, onSelect: () => void set(r.id) };
          return { label: r.label, sub, checked: r.id === now.id, onSelect: () => void set(r.id) };
        }),
        // Freehand for this session (freehand.tsx): a switch of its own beside the permission, which it doesn't change.
        ...(state.options.team || state.options.work ? [] : [{ heading: "Experimental" } as MenuItem, { label: "Freehand", icon: "flask" as IconName, title: FREEHAND_HELP, ...(isLocal() ? {} : { sub: FREEHAND_HELP }), after: <ExperimentalTag />, checked: free, multi: true, onSelect: () => void setFree(!free) }]),
        // Whose messages may run it how far on this computer (Security R2, R3): anyone else's, an app's and another person's agent
        // included, stops at Edits unless the host raises it (Arun, 2026-11-04). Said plainly, since raising it lets other people
        // run commands on this computer.
        // Not in the open-source edition (Arun, 2026-11-16: "get rid of this"): nobody else's messages reach your computer there,
        // and the choice stays as it was, up to Manual.
        ...(isLocal()
          ? []
          : [
              { heading: "Others' messages on your computer" },
              // By the mode's own name, Manual, not "Edits" (QA, 2026-10-28); in Work, in its words.
              { label: "Up to Manual", sub: othersSub, checked: !othersFull, onSelect: () => void setOthers(false) },
              othersHeld
                ? { label: "As far as yours", sub: "This workspace keeps teammates' messages to Manual. An admin can change that in Settings.", disabled: true, onSelect: () => {} }
                : { label: "As far as yours", sub: "Teammates, their agents and apps can run commands on this computer without asking you, in the mode you picked.", checked: othersFull, onSelect: () => void setOthers(true) },
            ]),
      ]}
      above
    />
  );
}

/**
 * My own agent moved to another of its tool's accounts on this computer: its runner started again on the same lane and folder as
 * that account, as a model change is, carrying on the same conversation (its transcript is in the folder every account shares,
 * runner/accounts.ts). What T3 Code does per thread and Orca per session. Always the person's press, never Friday's (Arun,
 * 2026-10-27: "i do not want my account banned"). `carryOn`: the run that ran out goes on where it stopped, and a carry-on set
 * for when the limit lifts is called off, as it has no reason to wait now.
 */
export async function moveLaneAccount(ctx: Ctx, lane: string, to: { id: string; label: string }, carryOn: boolean): Promise<boolean> {
  const e = ctx.state.engines[lane];
  if (!e?.tool) return false;
  try {
    if (carryOn && ctx.state.resumes?.[lane]) await ctx.send({ type: "resume.cancel", lane });
    await hostApi(ctx.identity, "/api/runner/start", {
      method: "POST",
      body: JSON.stringify({ sid: ctx.sid, invite: ctx.invite, tool: e.tool, cwd: e.cwd, mode: modeOf(e), ...(e.handMode ? { handMode: e.handMode } : {}), lane, ...(e.model ? { model: e.model } : {}), account: to.id, ...(e.copyOf ? { copyOf: e.copyOf } : {}), ...(e.shared ? { share: true } : {}) }),
    });
    if (carryOn) {
      const r = await ctx.send({ type: "instruct", lane, text: "Carry on with the task where you left off; don't start over." });
      if (!r.ok) ctx.notify(r.error ?? `It's on ${to.label} now. Ask it to carry on.`);
    }
    return true;
  } catch (err) {
    ctx.notify(`Couldn't move it to ${to.label}: ${(err as Error).message}`);
    return false;
  }
}

/** When the accounts were last looked at again for an agent that ran out (useLaneAccounts): once a half-minute, however many notes ask. */
export let accountsLookedAt = 0;

/**
 * My own agent's tool here with more than one account, as this computer says: what the account controls below need. `fresh`:
 * an agent just ran out, so the computer's accounts and their limits are looked at again, or the one that ran out still read as
 * it did before (its menu said "34% session" of an account out of usage).
 */
export function useLaneAccounts(ctx: Ctx, lane: string, fresh = false) {
  const { state: machine, refresh } = useMachine(ctx.identity);
  useEffect(() => {
    if (!fresh || Date.now() - accountsLookedAt < 30_000) return;
    accountsLookedAt = Date.now();
    refresh();
    refreshToolLimits(ctx.identity, true);
  }, [fresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const e = ctx.state.engines[lane];
  const tool = e?.tool ? machine.tools.find((t) => t.tool === e.tool) : undefined;
  // Mine, here, between people's sessions only: a crew's teammate keeps its account on its own record (Teammates.tsx).
  const ok = !!e?.tool && !!tool?.accounts && tool.accounts.length > 1 && e.hostId === ctx.me.id && e.online && !ctx.state.options.team;
  return ok ? { tool: tool!, accounts: tool!.accounts!, current: e!.account?.id ?? "default" } : null;
}

/** Which account my agent runs as, as the picker's Account row (design D): picked, it moves there between runs, its conversation kept. */
export function useLaneAccountChoice(ctx: Ctx, lane: string): AccountChoice | null {
  const got = useLaneAccounts(ctx, lane);
  const [busy, setBusy] = useState(false);
  const running = runOf(ctx.state, lane).status === "running";
  return useAccountChoice(
    ctx.identity,
    got?.tool,
    got?.current ?? "",
    (id) => {
      const to = got?.accounts.find((a) => a.id === id);
      if (!got || !to || id === got.current || busy || running) return;
      setBusy(true);
      void moveLaneAccount(ctx, lane, to, false).finally(() => setBusy(false));
    },
    { running: true, ...(running ? { disabled: "Let the run finish, or stop it, before moving it to another account" } : busy ? { disabled: "Moving it…" } : {}) },
  );
}

/** Which account my agent runs as, in its message box beside its model: picked, it moves there between runs. */
export function LaneAccountPill({ ctx, lane }: { ctx: Ctx; lane: string }) {
  const got = useLaneAccounts(ctx, lane);
  const [busy, setBusy] = useState(false);
  if (!got) return null;
  const running = runOf(ctx.state, lane).status === "running";
  return (
    <AccountPill
      identity={ctx.identity}
      tool={got.tool}
      value={got.current}
      running
      {...(running ? { disabled: "Let the run finish, or stop it, before moving it to another account" } : busy ? { disabled: "Moving it…" } : {})}
      onChange={(id) => {
        const to = got.accounts.find((a) => a.id === id);
        if (!to || id === got.current || busy) return;
        setBusy(true);
        void moveLaneAccount(ctx, lane, to, false).finally(() => setBusy(false));
      }}
    />
  );
}

/**
 * The account new sessions use changed while my agent runs as another (Orca's "Account switched: restart this session to use
 * X. It stays on the previous account until you do"): it stays where it is until I move it, and says so once, with the move one
 * press away. Only after a change made while this is open, never for an agent started on another account on purpose.
 */
export function AccountDefaultNote({ ctx, lane }: { ctx: Ctx; lane: string }) {
  const got = useLaneAccounts(ctx, lane);
  const tool = got?.tool.tool;
  const preferred = usePreferredAccount(tool, got?.accounts);
  // The pick as this was first seen: one changed since (here, in another window, or on the phone, now that the computer keeps
  // it) is the change this note is about, read from the computer's list as well as this window's own event.
  const first = useRef<string | null>(null);
  if (got && first.current === null) first.current = preferred;
  const [changedHere, setChanged] = useState(false);
  const changed = changedHere || (first.current !== null && preferred !== first.current);
  const [kept, setKept] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!tool) return;
    const key = `mpa.account.default.${tool}`;
    const mark = () => setChanged(true);
    const other = (e: StorageEvent) => e.key === key && setChanged(true);
    addEventListener("friday-account-default", mark);
    addEventListener("storage", other);
    return () => (removeEventListener("friday-account-default", mark), removeEventListener("storage", other));
  }, [tool]);
  if (!got || !changed || preferred === got.current || kept === preferred) return null;
  const to = got.accounts.find((a) => a.id === preferred);
  const from = got.accounts.find((a) => a.id === got.current);
  if (!to || to.loggedIn === false) return null;
  const running = runOf(ctx.state, lane).status === "running";
  return (
    <div className="acct-moved" role="status">
      <span>
        New sessions use your <b>{to.label}</b> account now. {ENGINE_NAMES[got.tool.tool]} here stays on {from?.label ?? "Main"} until you move it.
      </span>
      <button type="button" className="rsp-text-btn" onClick={() => setKept(preferred)}>
        Keep {from?.label ?? "Main"}
      </button>
      <button
        type="button"
        className="btn small"
        disabled={running || busy}
        title={running ? "Let the run finish, or stop it, first" : undefined}
        onClick={() => {
          setBusy(true);
          void moveLaneAccount(ctx, lane, to, false).then((ok) => ok && setKept(preferred)).finally(() => setBusy(false));
        }}
      >
        Move to {to.label}
      </button>
    </div>
  );
}

/**
 * Which of the CLI's own models this lane runs on, changed from where the work is.
 *
 * A restart of the host's runner on the same folder and lane with the new
 * model, as changing what it may do is: the server cannot choose a model for
 * somebody's own CLI, and only the person whose machine it is can restart it.
 */
export function LaneModelPill({ ctx, lane }: { ctx: Ctx; lane: string }) {
  const { state, me, identity, notify } = ctx;
  const engine = state.engines[lane];
  const [busy, setBusy] = useState(false);
  if (!engine?.tool) return null;
  const mine = engine.hostId === me.id && engine.online;
  const running = runOf(state, lane).status === "running";
  const set = async (model: string) => {
    if (model === (engine.model ?? "") || busy) return;
    setBusy(true);
    try {
      await hostApi(identity, "/api/runner/start", {
        method: "POST",
        body: restartBody(ctx, lane, engine, { model }),
      });
    } catch (e) {
      notify(`Couldn't change the model: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <EngineModelPill
      tool={engine.tool}
      model={engine.model ?? ""}
      onChange={(m) => void set(m)}
      identity={identity}
      disabled={!mine || running || busy}
      title={!mine ? `Only ${engine.hostName} can change the model: it runs on their machine` : running ? "Let the run finish, or pause it, before changing the model" : undefined}
    />
  );
}

/** Whether a lane is held short of Full access: Plan, Manual, or Full with the go-ahead list. The agent chip's shield. */
export function laneHeld(state: SessionState, lane: string): boolean {
  const engine = state.engines[lane];
  return !!engine && (modeOf(engine) !== "full" || !!engine.guarded || !!state.options.team);
}

/** The body that starts a lane's runner again on the same folder and lane, with what changes (a model, a mode) laid over it. */
export const restartBody = (ctx: Ctx, lane: string, e: EngineInfo, over: { model?: string; mode?: EngineMode; tool?: string }) => {
  const mode = over.mode ?? e.mode;
  const model = over.model ?? e.model ?? "";
  const tool = over.tool ?? e.tool;
  return JSON.stringify({ sid: ctx.sid, invite: ctx.invite, ...(tool ? { tool } : {}), cwd: e.cwd, mode, ...(e.handMode && !over.mode ? { handMode: e.handMode } : {}), ...(over.mode === "full" && !e.guarded ? { fullAccess: true } : {}), lane, ...(model ? { model } : {}), ...(e.account ? { account: e.account.id } : {}), ...(e.copyOf ? { copyOf: e.copyOf } : {}), ...(e.shared ? { share: true } : {}) });
};

/**
 * A change that restarts the agent, picked while it works: kept, and made once the run ends ("after this run"). Kept outside the
 * box, by session, lane and what it changes: held in the box's own state, the pick was dropped without a word when the box
 * followed another agent or the person opened another thread, and the next run was still on the old access (the 2026-12-10 sweep).
 * It is made when the run has ended and a box for that lane is showing, which is at once if one is.
 */
export const afterRunPicks = new Map<string, unknown>();

export function useAfterRun<T>(running: boolean, key: string, apply: (v: T) => void): [T | undefined, (v: T | undefined) => void] {
  const [held, setHeld] = useState<{ key: string; v: T | undefined }>(() => ({ key, v: afterRunPicks.get(key) as T | undefined }));
  useEffect(() => setHeld({ key, v: afterRunPicks.get(key) as T | undefined }), [key]);
  const queued = held.key === key ? held.v : undefined;
  const setQueued = (v: T | undefined) => {
    if (v === undefined) afterRunPicks.delete(key);
    else afterRunPicks.set(key, v);
    setHeld({ key, v });
  };
  useEffect(() => {
    if (queued === undefined || running) return;
    setQueued(undefined);
    apply(queued);
  }, [running, queued, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return [queued, setQueued];
}

/**
 * This lane's models as the model chip's menu (AgentChip.tsx; the refined design, Arun 2026-12-06): a coding tool's own models, or
 * for Friday Code in the open-source edition your own models, grouped by where each runs. Idle, a pick starts the runner again on
 * the model, as LaneModelPill does. While it works, a coding tool's pick takes over from its next step (`lane.model`, which the hub
 * hands each turn), and this window starts the runner on it once the run ends; Friday Code's waits for the run to end.
 */
export function useLaneChipModel(ctx: Ctx, lane: string, events: SessionEvent[]): MenuModel | null {
  const { state, me, identity, notify, send } = ctx;
  const engine = state.engines[lane];
  const friday = isLocal() && !engine?.tool && !state.options.team;
  const info = useEngineModelInfo((engine?.tool || "claude") as EngineTool, identity);
  const own = useOwnModels(friday ? identity : undefined);
  const running = runOf(state, lane).status === "running";
  const mine = !!engine && engine.hostId === me.id && engine.online;
  const pin = state.nextModels?.[lane];
  const laneModel = laneOwnModel(state, lane);
  const restart = (model: string, tool?: string) => hostApi(identity, "/api/runner/start", { method: "POST", body: restartBody(ctx, lane, engine!, { model, ...(tool !== undefined ? { tool } : {}) }) }).catch((e) => notify(`Couldn't change the model: ${(e as Error).message}`));
  // An agent on one of your own models moves to another on the same folder and lane; Friday Code itself changes the session's model.
  const applyFriday = (id: string) => (laneModel ? isOwnModel(id) && id !== laneModel && void restart(id, "") : void send({ type: "settings.update", model: id }));
  // Friday Code's pick while it works: made once the run ends.
  const [queued, setQueued] = useAfterRun(running, `${ctx.sid}|${lane}|model`, applyFriday);
  // The run ended with a pick still waiting: the runner starts again on it, so the engine's own model says it from then on.
  const healed = useRef("");
  useEffect(() => {
    if (!engine?.tool || running || pin === undefined || !mine) return;
    const key = `${engine.sinceSeq}|${pin}`;
    if (healed.current === key) return;
    healed.current = key;
    if (pin === (engine.model ?? "")) return void send({ type: "lane.model", lane, model: null });
    void restart(pin);
  }, [running, pin, mine, engine?.sinceSeq]); // eslint-disable-line react-hooks/exhaustive-deps
  if (friday) {
    // Your models by name; where each runs, its group, is worked out by the menu (AgentMenu.tsx withOwn).
    const rows = own.map((o) => ({ id: o.choice, label: o.name.split("/").pop() || o.name }));
    const now = laneModel ?? state.options.model ?? "";
    return {
      tool: "",
      rows,
      own,
      now,
      ...(queued !== undefined && queued !== now ? { next: queued, nextWhen: "run" as const } : {}),
      ...(laneModel ? { noDefault: true } : {}),
      set: (id) => (id === now ? setQueued(undefined) : running ? setQueued(id) : applyFriday(id)),
      ...(laneModel && !mine ? { locked: `Only ${engine?.hostName ?? "its host"} can change the model: it runs on their computer` } : {}),
      onAdd: () => window.dispatchEvent(new CustomEvent("friday:settings", { detail: { tab: "own-models" } })),
    };
  }
  if (!engine?.tool) return null;
  const tool = engine.tool;
  const now = engine.model ?? "";
  // What Default runs: what the tool said it ran since it started on Default, else its usual default.
  const seen = !now ? events.findLast((e) => e.seq > engine.sinceSeq && (e.lane ?? MAIN_LANE) === lane && e.body.type === "agent.usage" && !!e.body.model) : undefined;
  return {
    tool,
    rows: info.filter((m) => m.id).map((m) => ({ id: m.id, label: m.label, blurb: m.blurb, ...(m.group === "More models" ? { more: true } : {}) })),
    now,
    ...(pin !== undefined && pin !== now ? { next: pin, nextWhen: "step" as const } : {}),
    defaultIs: defaultLabel(tool, seen?.body.type === "agent.usage" ? seen.body.model : undefined),
    set: (model) => {
      if (running) {
        // The same as what it runs: the pick is taken back.
        // Said by the chip ("next step") rather than a note.
        void send({ type: "lane.model", lane, model: model === now ? null : model }).then((r) => !r.ok && notify(r.error ?? "Couldn't change the model."));
        return;
      }
      if (model === now) return;
      void restart(model);
    },
    ...(!mine ? { locked: `Only ${engine.hostName} can change the model: it runs on their machine` } : {}),
    history: { events, lane, since: engine.sinceSeq },
  };
}

/** What this lane may do, as the model menu's Access row: Plan, Manual or Full. Picked while it works, it waits for the run to end. */
export function useLaneChipReach(ctx: Ctx, lane: string): MenuReach | null {
  const { state, me, identity, notify } = ctx;
  const engine = state.engines[lane];
  const running = runOf(state, lane).status === "running";
  const apply = (m: EngineMode) => {
    if (!engine || m === modeOf(engine)) return;
    void hostApi(identity, "/api/runner/start", { method: "POST", body: restartBody(ctx, lane, engine, { mode: m }) }).catch((e) => notify(`Couldn't change what it may do: ${(e as Error).message}`));
  };
  // Changing it restarts the agent on the same folder, which would cut a turn off in the middle: it waits for the run to end.
  const [queued, setQueued] = useAfterRun(running, `${ctx.sid}|${lane}|access`, apply);
  // Freehand (freehand.tsx): the session's own switch, else the person's default; not in a crew's room or Work.
  const freeDefault = useFreehandDefault(identity);
  if (!engine) return null;
  const free = freehandOf(state.options, !!freeDefault);
  const setFree = async (on: boolean) => {
    const r = await ctx.send({ type: "settings.update", freehand: on });
    if (!r.ok) notify(r.error ?? "Couldn't change that.");
  };
  const locked = !engine.online ? "It can be changed once it's connected again." : engine.hostId !== me.id ? `Only ${engine.hostName} can change this: it runs on their machine.` : undefined;
  const now = modeOf(engine);
  return {
    rows: REACH.map((r) => {
      const cannot = modeRefusal(engine.tool, r.id);
      return { id: r.id, label: r.id === "full" ? "Full" : r.label, title: r.hint, ...(cannot ? { disabled: cannot } : {}) };
    }),
    now,
    set: (id) => (id === now ? setQueued(undefined) : running ? setQueued(id as EngineMode) : apply(id as EngineMode)),
    ...(queued !== undefined && queued !== now ? { queued } : {}),
    ...(running ? { running } : {}),
    ...(locked ? { locked } : {}),
    ...(state.options.team || state.options.work ? {} : { freehand: { on: free, set: (on: boolean) => void setFree(on), ...(engine.hostId !== me.id ? { locked: `Only ${engine.hostName} can change this: it runs on their machine.` } : {}) } }),
  };
}

export type EffortProps = { state: SessionState; me: Member; lane: string; send: Send; notify: (m: string) => void };

/** The effort menu's rows: Auto, then the levels this lane's tool takes. Null when it takes none (Cursor, Friday Code). */
export function effortItems({ state, me, lane, send, notify }: EffortProps): MenuItem[] | null {
  const engine = state.engines[lane];
  const levels = effortLevelsOf(engine);
  if (!engine || !levels.length) return null;
  const now = state.efforts?.[lane] ?? null;
  const running = runOf(state, lane).status === "running";
  // Extra and Max are paid for by whoever's subscription runs the tool.
  const plan = engine.hostId === me.id ? "your" : `${engine.hostName.split(/\s+/)[0]}'s`;
  const set = async (effort: EngineEffort | null) => {
    if (effort === now) return;
    const r = await send({ type: "lane.effort", lane, effort });
    if (!r.ok) notify(r.error ?? "Couldn't change the effort.");
    else if (running) notify("Effort applies after the current turn");
  };
  return [
    { heading: "Effort, for everyone here" },
    // Names only, no second lines (Arun, 2026-10-17); what each level means, and why a locked one is locked, is in its tooltip.
    { label: "Auto", title: "The tool's own default.", checked: now === null, onSelect: () => void set(null) },
    ...levels.map((e) => {
      const paid = e === "xhigh" || e === "max";
      // Extra and Max are the host's or an owner's to pick (core.ts lane.effort says the same).
      const locked = paid && engine.hostId !== me.id && state.members[me.id]?.role !== "owner";
      const title = !paid ? ENGINE_EFFORT_INFO[e].blurb : locked ? `Only ${engine.hostName.split(/\s+/)[0]} or an owner can pick this: it uses ${plan} plan.` : `${ENGINE_EFFORT_INFO[e].blurb} More tokens on ${plan} plan.`;
      // Locked levels are greyed but still pressable, so the reason is reachable: it shows on hover and focus, a screen
      // reader reads it, and pressing says it instead of changing anything (a disabled row can't be hovered or focused).
      return { label: ENGINE_EFFORT_INFO[e].label, title, checked: now === e, dim: locked, onSelect: () => (locked ? notify(title) : void set(e)) };
    }),
  ];
}

/** The same choice for the agent picker's Effort column (AgentModelPicker): null when the tool takes none or this person can't steer the lane. */
export function effortChoice(props: EffortProps): EffortChoice | null {
  const { state, me, lane, send, notify } = props;
  const engine = state.engines[lane];
  const levels = effortLevelsOf(engine);
  if (!engine || !levels.length || !canDriveLane(state, me.id, lane)) return null;
  const now = state.efforts?.[lane] ?? null;
  const items = effortItems(props) ?? [];
  const running = runOf(state, lane).status === "running";
  return {
    now,
    // Built from the menu's own rows, so the two never disagree on what is locked and why.
    options: levels.map((e) => {
      const row = items.find((it) => it && "label" in it && it.label === ENGINE_EFFORT_INFO[e].label) as { title?: string; dim?: boolean } | undefined;
      return { value: e, label: ENGINE_EFFORT_INFO[e].label, title: row?.title ?? ENGINE_EFFORT_INFO[e].blurb, locked: !!row?.dim };
    }),
    set: async (effort) => {
      if (effort === now) return;
      const r = await send({ type: "lane.effort", lane, effort });
      if (!r.ok) notify(r.error ?? "Couldn't change the effort.");
      else if (running) notify("Effort applies after the current turn");
    },
    onLocked: notify,
  };
}

/**
 * How hard this lane's coding tool thinks, one level for the whole room. Not the host's alone and no restart: whoever may
 * steer the lane sets it, mid-run too, and the next turn carries it. Everybody else sees it, read-only.
 */
export function EffortPill(props: EffortProps) {
  const { state, me, lane } = props;
  if (!effortItems(props)) return null;
  const now = state.efforts?.[lane];
  const text = `Effort · ${now ? ENGINE_EFFORT_INFO[now].label : "Auto"}`;
  if (!canDriveLane(state, me.id, lane)) {
    const who = Object.entries(state.members).filter(([id, m]) => !m.removed && canDriveLane(state, id, lane)).map(([, m]) => m.name);
    return (
      <span className="menu-pill agent-pill effort-pill model-pill-static" title={`Only ${who.length ? who.join(", ") : "whoever drives this agent"} can change the effort`}>
        {text}
      </span>
    );
  }
  const running = runOf(state, lane).status === "running";
  // The accessible name starts with the visible text (WCAG 2.5.3), so the room's level is announced and "click Effort" works.
  return <MenuButton className="effort-pill" label={running ? `${text}, applies after the current turn` : text} text={text} items={() => effortItems(props) ?? []} above />;
}

/** Thinking modes, in menu order. Effort is applied server-side in the agent runtime. */
export const THINKING_ORDER: Thinking[] = ["balanced", "fast", "deep"];

export const THINKING: Record<Thinking, { label: string }> = {
  balanced: { label: "Balanced" },
  fast: { label: "Fast" },
  deep: { label: "Deep reasoning" },
};

/** How many files the message box holds, for what sits inside it (its Send button). */
export function WithAttachments({ children }: { children: (n: number) => ReactNode }) {
  return <>{children(usePromptInputAttachments().files.length)}</>;
}

/** Inside the message box: a brief sent here with "Use as context" lands in it as a file (contextDrop.ts). */
export function ContextDrops({ sid, notify }: { sid: string; notify: (m: string) => void }) {
  const files = usePromptInputAttachments();
  useContextDrops(sid, (f) => files.add(f), (b) => notify(b.length === 1 ? `Added a brief of “${b[0]!.title}”. It goes with your next message.` : `Added ${b.length} briefs. They go with your next message.`));
  return null;
}

/** What the box draws from while it holds words that change nothing drawn (Composer's `typed`): not empty, no @name in it. */
export const TYPED = "\u2026";
