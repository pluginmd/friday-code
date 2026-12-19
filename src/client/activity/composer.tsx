import { ALL, useFocusedAgent } from "../agentFocus.js";
import { linksInstead } from "../group-data.js";
import { switchToFriday } from "../swap-friday.js";
import { AgentChip, type ChipAgent, ModelChip } from "../AgentChip.js";
import { AgentSwitch, EngineMark, switchesAgent, useToolChoice } from "../AgentSwitch.js";
import { ArrowUpIcon, EyeIcon, HandIcon, MessageSquareIcon, PlayIcon, UsersIcon, XIcon } from "lucide-react";
import { CommandsDialog } from "../CommandsDialog.js";
import { ContextMenu, MenuButton, type MenuItem } from "../ui.js";
import { DropOverlay, pickable, uploadAll, useFileDragging } from "../Attach.js";
import { DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { ENGINE_NAMES, MAIN_LANE, type SessionEvent, liveMachine } from "../../types.js";
import { agentsOf } from "../../orchestration.js";
import { Face, MentionBackdrop, RoomFolderCard, TeamRecipients, TeamWorking, TeammateBoxPicker, TeammateFolderCard, crewLeadName, mateOn, matesIn, namesSomeone, refreshTeam, teamKnown, teamNow, teamSid, teamSid as teamSidNow, teammateAgents, teammatesNamed, useTeamVersion } from "../Teammates.js";
import { Icon } from "../icons.js";
import { InTerminalNote } from "../Terminal.js";
import { PromptInput, usePromptInputAttachments, PromptInputActionAddAttachments, PromptInputActionMenu, PromptInputActionMenuContent, PromptInputActionMenuItem, PromptInputActionMenuTrigger, PromptInputAttachment, PromptInputAttachments, PromptInputBody, PromptInputFooter, PromptInputHeader, type PromptInputMessage, PromptInputSubmit, PromptInputTextarea, PromptInputTools } from "@/components/ai-elements/prompt-input";
import { type ReactNode, type RefObject, Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import { StateRing } from "../presence.js";
import { TEAM_COMMANDS } from "../team-commands.js";
import { type Tinted, TintedMentions } from "../mention-tint.js";
import { VoiceBar, VoiceButton, VoiceLive, useVoice } from "../VoiceMic.js";
import { agentLook, laneLabel } from "../handoff-ui.js";
import { agentNameFor } from "../agent-name.js";
import { agentState } from "../../agent-state.js";
import { askWheel, handStraight, mentionCrew, useCrewTargets } from "../crew-at.js";
import { can, canDriveLane, driverOf, handedOn as handedLane, runOf } from "../../session/projection.js";
import { carried, carriedFrom } from "../carried.js";
import { cn } from "@/lib/utils";
import { groupAt, laneAt } from "../lane-at.js";
import { hideSecrets } from "../../secrets.js";
import { hostApi, installedOn } from "../local.js";
import { RepoChip, RepoSearch } from "../repo-chips.js";
import { isLocal, startTeam } from "../edition.js";
import { isOwnModel } from "../../own-model-id.js";
import { laneOwnModel } from "../../model-lane.js";
import { openBring } from "../crew-carry-open.js";
import { ownPlan } from "../../own-plan.js";
import { prefillComposer } from "../RunReview.js";
import { rememberAsk, walkAsks } from "../askHistory.js";
import { runTeamCommand } from "../TeamControls.js";
import { savedCommands, useSavedCommands, useShortcuts } from "../Shortcuts.js";
import { splitTools } from "../engines.js";
import { teamColour } from "../teammate-block.js";
import { api, uploadFile } from "../api.js";
import { useCrewAddRows } from "../crew-add-local.js";
import { useModelLaneRows } from "../model-lane-add.js";
import { visibleComposer } from "../prefill.js";
import { withQuotes } from "../team-room.js";
import { BackLine, Ctx, FOLDER_PICK, group } from "./fold.js";
import { AccountDefaultNote, ContextDrops, DrivePill, EffortPill, LaneAccountPill, LaneModelPill, ReachPill, TYPED, WithAttachments, effortChoice, laneHeld, useLaneAccountChoice, useLaneChipModel, useLaneChipReach } from "./lane-pills.js";
import { BringReady, SessionSandbox, narrowBox } from "./shared.js";
import { ComposerPackTools, PastedChip, isPastedChip, type PackApi } from "../composer-pack.js";
import { actionFor, COMPOSER_ACTIONS, COMPOSER_ACTION_EVENT, type ComposerActionId, runComposerAction } from "../composer-actions.js";
import { GO_NEXT_EVENT } from "../next-needing.js";
import { projectKeyOf, useStash } from "../prompt-stash.js";
import { useKeyAction } from "../keybindings/runtime.js";
import { QuoteBox, SendToFace, sendRing, waitsOnPerson } from "./messages.js";

// The slim box's + and mode menus on the affectUI kit (composer-menus.tsx): fetched as this file loads, beside the session screen
// rather than in its first download, so they are in hand by the time the box draws.
const kit = import("../composer-menus.js");
const KitPlus = lazy(() => kit.then((m) => ({ default: m.PlusMenu })));
const KitMode = lazy(() => kit.then((m) => ({ default: m.ModeMenu })));
type KitItem = import("../composer-menus.js").DropdownMenuItem;

/** When the person last said they are typing to a crew mate (Composer): one ping at most every twenty seconds. */
const typingSent = { at: 0 };
export function Composer({ ctx, lane = MAIN_LANE, locked = false, onLane, onPin, plan, events }: { ctx: Ctx; lane?: string; /** Fixed to this agent: no picker for another. */ locked?: boolean; onLane?: (lane: string) => void; onPin?: () => void; plan?: ReactNode; events: SessionEvent[] }) {
  const { state, me, send, sid, invite, notify } = ctx;
  useTeamVersion(); // The box's @ list, pills and routing read the team (Teammates.tsx).
  // A session opened with the keyboard nowhere (sent from the new-session page, whose box is gone) puts it in this box, so the next
  // message can be typed at once: it fell to the page's body (2026-10-29 verify). Not on a touch screen, where it opens the keyboard.
  useEffect(() => {
    if (matchMedia("(pointer: coarse)").matches) return;
    const t = setTimeout(() => {
      const at = document.activeElement;
      if (!at || at === document.body) document.getElementById("composer-input")?.focus();
    }, 120);
    return () => clearTimeout(t);
  }, [sid]);
  const [interrupt, setInterrupt] = useState(false);
  // Writing to the people here instead of an agent: an aside, which no agent reads (chat events). Offered once anyone else is in.
  const [toPeople, setToPeople] = useState(false);
  // Every agent here at once, picked in the agent chip's menu: sent as the @all the box already understood (lane-at.ts).
  const [toAll, setToAll] = useState(false);
  // The two chips' menus: the agent menu, and the model menu (⌘J opens it, with its keys shown).
  const [whoOpen, setWhoOpen] = useState(false);
  const [chipOpen, setChipOpen] = useState(false);
  const [chipKeys, setChipKeys] = useState(false);
  // The agent chip's "Add an agent": the rest of the old Send to menu, opened where the row was.
  const [addAt, setAddAt] = useState<{ x: number; y: number } | null>(null);
  const others = Object.entries(state.members).filter(([id, m]) => id !== me.id && !m.removed).length;
  // Read by the submit that ⌘↵ starts. State set in the same keypress reached it only on the next render, so the submit
  // read the old false and every ⌘↵ queued instead of cutting the step short.
  const interruptNext = useRef(false);
  /** A send held back (a key in the draft) keeps ⌘↵'s "Send now" for its retry; any other end of a send turns it off (onSubmit). */
  const keepInterrupt = useRef(false);
  // Composer pack: the project this box's stash belongs to, the paste rule (inside the form, which holds the attachments), and
  // "send and go to the next session that needs you", read by the submit it starts.
  const pack = useRef<PackApi | null>(null);
  const goNextAfter = useRef(false);
  const stashProject = projectKeyOf(state.engines[lane]);
  const stashed = useStash(stashProject).length;
  // The slim box (2026-12-14, Arun: "it should just have the model picker and mode plus the voice and send button", then "Still
  // have the plus sign"): one row under the words, the + menu, the tool and model in one picker, the mode, then voice and send.
  // A crew's room keeps its own box.
  const slim = !state.options.team;
  // What is in the box, so an empty message can't be sent — by the button or
  // by Enter, which checks the button's disabled state before submitting.
  //
  // The words themselves are in `text`; what the box draws from (`typed`) is only what changes the drawing: whether anything is
  // typed, unless the words hold an @name (tinted in the box) or this is a crew's box (which reads who is named as it is typed).
  // Each key used to redraw the whole box, its chips, menus and buttons (~65 components a key, measured 2026-12-06,
  // e2e/local-perf-session.spec.ts); a key that changes none of that now redraws nothing.
  const [typed, setShown] = useState("");
  const text = useRef("");
  const wordsMatter = useRef(false);
  wordsMatter.current = !!state.options.team;
  // What was being typed, kept per session on this computer, so switching away and back, or quitting Friday, doesn't lose it
  // (Arun, 2026-11-03, after Orca's drafts: it was this tab's only, gone with the app). Not saved until it has been read back:
  // the empty box on mount used to delete it before the effect below could restore it.
  // A column's box keeps its own: two agents side by side shared one draft, so each box opened with the other's words and sending
  // from one left a copy in the other for Enter to send to the second agent (the 2026-12-10 sweep).
  const draftKey = `mpa.draft.${sid}${locked ? `.${lane}` : ""}`;
  const draftRead = useRef(false);
  // Kept once typing pauses rather than on every key (a synchronous storage write the key waited on), and whatever is still
  // waiting is written when the page is left or the session closes.
  const saveDraft = useRef<(() => void) | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const setTyped = (raw: string) => {
    text.current = raw;
    // Blank stays "" and spaces alone stay blank-looking (" "): the box folds to one line in a small pane only when it is empty.
    setShown(!raw ? "" : wordsMatter.current || raw.includes("@") ? raw : raw.trim() ? TYPED : " ");
    if (!draftRead.current) return;
    const key = draftKey;
    saveDraft.current = () => {
      saveDraft.current = null;
      try {
        if (raw) localStorage.setItem(key, raw);
        else (localStorage.removeItem(key), sessionStorage.removeItem(key));
      } catch {
        /* nothing kept: the box still works */
      }
    };
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => saveDraft.current?.(), 300);
  };
  useEffect(() => {
    const flush = () => saveDraft.current?.();
    addEventListener("pagehide", flush);
    return () => {
      clearTimeout(saveTimer.current);
      removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
  const [busy, setBusy] = useState(false);
  // A key in the draft: held back, and said so under the box, until it's edited or sent without the key.
  const [keyNotice, setKeyNotice] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  // A send whose answer was lost with the connection, its words put back: when the log shows it landed after all and the box is
  // still exactly those words, the box is cleared and it says so. Left, the person compared by hand and an Enter by habit sent
  // it twice (the 2026-12-10 sweep).
  const maybeLanded = useRef<{ text: string; box: string; after: number } | null>(null);
  useEffect(() => {
    const w = maybeLanded.current;
    if (!w || !events?.some((e) => e.seq > w.after && e.body.type === "instruction" && e.actor.id === ctx.me.id && e.body.text.slice(0, 8000) === w.text.slice(0, 8000))) return;
    maybeLanded.current = null;
    const el = textarea.current;
    if (!el || el.value !== w.box) return;
    el.value = "";
    setTyped("");
    ctx.notify("That message went through, so the box is clear.");
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps
  // The box's width, for a placeholder that fits it (a textarea's placeholder can't end in "…"): the column's, not the window's.
  // Not a render per width: the sidebar's slide resizes the box every frame, and a render per frame put every pane's box back in
  // the sidebar toggle's cost (465 components a toggle in the long session, over the 400 local-perf-session allows). The
  // placeholder is fitted on the field itself (fitPlaceholder), and the chips narrow by the box's width in CSS (agent-chip.css).
  const boxAt = useRef({ w: 0, full: "", short: "" });
  const fitPlaceholder = () => {
    const el = textarea.current;
    const { w, full, short } = boxAt.current;
    if (!el || !full) return;
    const want = (w > 0 ? w < full.length * 7.4 : narrowBox()) ? short : full;
    if (el.placeholder !== want) el.placeholder = want;
  };
  useEffect(() => {
    const el = textarea.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e?.contentRect.width ?? 0);
      boxAt.current.w = w;
      fitPlaceholder();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // "Start with" on the morning page opens the session with the next step already in the box, once.
  useEffect(() => {
    let left = "";
    try {
      const k = `mpa.startWith.${sid}`;
      left = sessionStorage.getItem(k) ?? "";
      if (left) sessionStorage.removeItem(k);
      // Otherwise what was left half-typed here (this tab's, from before drafts outlived it).
      else left = localStorage.getItem(draftKey) ?? sessionStorage.getItem(draftKey) ?? "";
    } catch {
      /* nothing kept, nothing to pick up */
    }
    draftRead.current = true;
    if (!left || !textarea.current) return;
    textarea.current.value = left;
    setTyped(left);
    textarea.current.focus();
    textarea.current.setSelectionRange(left.length, left.length);
  }, [sid]);
  const hasFolder = !!state.upload || !!liveMachine(state, lane);
  const saved = useSavedCommands();
  let slashSaved = savedCommands(saved.commands);
  const [managing, setManaging] = useState(false);
  // Picking a session from the team's library to hand this agent as context (TeamLibrary.tsx).
  const [picking, setPicking] = useState(false);
  // A coding tool on this lane answers to its own `/` commands; Friday's built-in ones are for Friday's agents.
  const laneTool = state.engines[lane]?.tool;
  // A crew's box @-names its teammates: the people in a shared room are there to watch and write, not to be sent work.
  const people = state.options.team ? [] : Object.entries(state.members).filter(([id, m]) => id !== me.id && !m.removed).map(([id, m]) => ({ id, name: m.name, online: ctx.presence?.some((p) => p.id === id && p.online) }));
  // The teammate the box writes to is being given a folder or repo (Teammates.tsx TeammateFolderCard).
  const [giving, setGiving] = useState(false);
  let naming = false;
  if (state.options.team) naming = namesSomeone(sid, typed);
  const inView = useFocusedAgent(sid);
  // In a team the box has no To pill at all (Arun, 2026-10-27: "get rid of this button too"): an @name says who, and without
  // one it goes to the lead, as the box's words say; in a teammate's own chat, to that teammate.
  if (state.options.team) naming = true;
  // Picking a name from the @ list points the box at it, except where an @name in the words says who (a team).
  let pickPoints = true;
  if (state.options.team) pickPoints = false;
  let toolPick = true;
  // A teammate's tool is set in its own dialog, so the team's box has no picker for it.
  if (state.options.team) toolPick = false;
  let agents: { id: string; name: string; mark: ReactNode; hint: string; tone?: string }[] = [];
  // In a crew "@" names a teammate, and picking one points the box at it (Teammates.tsx).
  if (state.options.team) agents = teammateAgents(sid);
  // In a coding session with more than one agent, "@" names them too: "@Rex review this diff" goes to Rex (lane-at.ts; Code and
  // Crew, connected, ported from Friday Teams 6e231ada and 79b27a67).
  const atLanes = state.options.team ? [] : agentsOf(state).map((id) => ({ id, name: laneLabel(state, id) }));
  if (atLanes.length > 1) agents = atLanes.map((l) => ({ id: l.id, name: l.name, mark: agentLook(state, l.id, 14).mark, hint: runOf(state, l.id).status === "running" ? "Working" : runOf(state, l.id).status === "waiting_for_human" ? "Needs you" : "" }));
  // And the two groups of them (lane-at.ts groupAt): every agent here, or those not at work now.
  if (atLanes.length > 1) {
    const idle = atLanes.filter((l) => runOf(state, l.id).status !== "running").length;
    agents = [...agents, { id: "*all", name: "all", mark: <UsersIcon className="size-3.5" />, hint: `All ${atLanes.length} agents` }, ...(idle ? [{ id: "*idle", name: "idle", mark: <UsersIcon className="size-3.5" />, hint: idle === atLanes.length ? "All of them: none is working" : `The ${idle} not working now` }] : [])];
  }
  // Picked, its name goes in the box and the words send it there (lane-at.ts); pointing the box at it as well redrew the box and
  // took the name straight back out, so a press seemed to do nothing (Arun, 2026-11-13: "i cannot click on any of these").
  if (atLanes.length > 1) pickPoints = false;
  let teamSlash = {};
  // "/" in a team chat offers the team's own commands (team-commands.ts), not its teammate's coding tool's (Arun, 2026-10-28).
  if (state.options.team) teamSlash = { only: TEAM_COMMANDS, tool: undefined, onManage: undefined };
  // Your crew mates and crew rooms after "@": naming one first hands the work on (Arun, 2026-11-13: "me being able to @ my crew
  // agents in the coding sessions too"). Each wears its own face in the list (its mascot) and its colour in the box.
  const crewAt: { id: string; name: string; hint: string; kind: "mate" | "room"; mark?: ReactNode; colour: string }[] = useCrewTargets(ctx.sid, ctx.invite, isLocal() && !state.options.team && !locked).map((t) => ({ id: t.id, name: t.at, hint: t.hint, kind: t.kind, ...(t.kind === "mate" ? { mark: <Face seed={t.look ?? t.name} size={16} />, colour: teamColour(t.look ?? t.name) } : { colour: "var(--ink-2)" }) }));
  // The @names the box colours: the agents here in their tool's colour, your crew, and the people here.
  const tinted: Tinted[] = state.options.team ? [] : [...atLanes.map((l) => ({ name: l.name, colour: agentLook(state, l.id).tint })), ...crewAt.map((c) => ({ name: c.name, colour: c.colour })), ...people.map((p) => ({ name: p.name, colour: "var(--accent-blue, #4c8dff)" }))];
  const shortcuts = useShortcuts({ textarea, sid, invite, people, agents, crew: crewAt.filter((c) => !agents.some((a) => a.name.toLowerCase() === c.name.toLowerCase())), ...(onLane && pickPoints ? { onAgent: (id: string) => id !== "*" && onLane(id) } : {}), commands: !toPeople, files: hasFolder && !toPeople, connections: state.options.mcp ? ctx.connections : [], saved: slashSaved, onManage: () => setManaging(true), lane, ...(laneTool ? { tool: ENGINE_NAMES[laneTool] } : {}), ...teamSlash });
  // Voice input (VoiceMic.tsx): the mic before Send, ⌥ Space held in the box, the words put in at the caret. The repo and branch
  // this agent works on tell Whisper the words to expect.
  const voice = useVoice({
    box: textarea,
    anywhere: true,
    onText: (v) => {
      if (textarea.current) textarea.current.value = v;
      setTyped(v);
      setKeyNotice(false);
    },
    send: () => textarea.current?.form?.requestSubmit(),
    context: () => {
      const e = state.engines[lane];
      const repo = (e?.repo ?? e?.cwd ?? "").split(/[\\/]/).filter(Boolean).pop();
      return { ...(repo ? { repo } : {}), ...(e?.branch ? { branch: e.branch } : {}) };
    },
  });
  // Set while a Friday lane asked for from this menu is still being created.
  const wantFriday = useRef(false);
  // A saved agent was just added from the Agents menu: point at its lane when it arrives, so the next
  // message goes to it and it runs beside whatever else is working. Expires, so a failed add can't hijack later.
  const wantAgent = useRef<{ id: string; until: number } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<{ agentId?: string }>).detail?.agentId;
      if (id) wantAgent.current = { id, until: Date.now() + 10_000 };
    };
    window.addEventListener("friday:use-agent", on);
    return () => window.removeEventListener("friday:use-agent", on);
  }, []);
  useEffect(() => {
    const want = wantAgent.current;
    if (!want) return;
    if (Date.now() > want.until) return void (wantAgent.current = null);
    const added = state.lanes.find((l) => l.agent?.id === want.id);
    if (!added) return;
    wantAgent.current = null;
    onLane?.(added.id);
  }, [state.lanes]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!wantFriday.current) return;
    const mine = state.lanes.find((l) => !state.engines[l.id]?.tool);
    if (!mine) return;
    wantFriday.current = false;
    onLane?.(mine.id);
  }, [state.lanes]); // eslint-disable-line react-hooks/exhaustive-deps
  // Everything here is scoped to the agent being written to: who drives it,
  // whether it is running, and where an instruction goes.
  const driver = driverOf(state, lane);
  const driving = driver?.id === me.id;
  const running = runOf(state, lane).status === "running";
  const mayDrive = canDriveLane(state, me.id, lane);
  // "claim": nobody is driving and you may, so writing takes the wheel. That
  // used to be a button you had to find first.
  // A coding tool on someone else's own plan takes their work alone (own-plan.ts): yours goes to them as a suggestion.
  const theirPlan = ownPlan(state.engines[lane]) && state.engines[lane]!.hostId !== me.id ? state.engines[lane]! : null;
  const mode: "drive" | "claim" | "suggest" | "view" = theirPlan ? (can(state, me.id, "suggest") ? "suggest" : "view") : driving ? "drive" : !driver && mayDrive ? "claim" : can(state, me.id, "suggest") ? "suggest" : "view";
  /** The same, for another agent here: what "@Kit …" sent from this box is to Kit, an instruction or a suggestion to its driver. */
  const modeFor = (l: string): typeof mode => {
    if (l === lane) return mode;
    const d = driverOf(state, l);
    const plan = ownPlan(state.engines[l]) && state.engines[l]!.hostId !== me.id;
    return plan ? (can(state, me.id, "suggest") ? "suggest" : "view") : d?.id === me.id ? "drive" : !d && canDriveLane(state, me.id, l) ? "claim" : can(state, me.id, "suggest") ? "suggest" : "view";
  };
  const canUpload = mode !== "view" && !toPeople && can(state, me.id, "upload");
  // Files dragged over the window: said over it while they are, and to whom they go (Attach.tsx DropOverlay).
  const dragging = useFileDragging(canUpload);
  // A folder from this computer, sent up as a working copy the agents can read and edit. For a session with no
  // machine of its own: where one is attached, the code is already on it.
  const folderInput = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  const noMachine = !liveMachine(state, lane);
  // Another folder for this agent's coding tool to work in, added from the chat as it runs (Arun, 2026-11-03: "be able to add
  // folders, to the coding sessions while in the chat too"): its own coding tool on this computer, from its next message on.
  const desktopApp = typeof window !== "undefined" ? window.fridayDesktop : undefined;
  // Not in a crew of the open-source edition: a crew mate's folders are in its profile (Give … a folder or repo), and a second kind
  // here, as a chip in the box with its own note, was one too many (Arun, 2026-11-15: "why is the folder thing still there????").
  // A room of the open-source edition, seen whole: a folder from its box is for everyone in it (Room.folders), not its lead's own.
  const roomHere = isLocal() && state.options.team && inView === ALL ? (teamNow()?.rooms?.find((r) => r.sid === sid && !r.thread) ?? null) : null;
  const myTool = !!state.engines[lane]?.tool && state.engines[lane]!.hostId === me.id && !(isLocal() && state.options.team);
  const laneAccounts = useLaneAccountChoice(ctx, lane);
  const chipModel = useLaneChipModel(ctx, lane, events);
  const toolChoice = useToolChoice({ state, me, identity: ctx.identity, sid, invite, lane, events, notify, send, ...(ctx.onConnect ? { onSetup: ctx.onConnect } : {}) });
  const chipReach = useLaneChipReach(ctx, lane);
  // The folders it has been given, shown in the box as chips you can take back (Arun, 2026-11-05: "add something to show that the
  // folder was uploaded"): a toast that went was the only sign.
  const [dirs, setDirs] = useState<string[]>([]);
  const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p;
  const askDirs = async (body: Record<string, string> = {}) => {
    const r = await hostApi<{ dirs?: string[] }>(ctx.identity, "/api/runner/dirs", { method: "POST", body: JSON.stringify({ sid, lane, ...body }) });
    setDirs(r.dirs ?? []);
  };
  useEffect(() => {
    setDirs([]);
    if (myTool) void askDirs().catch(() => setDirs([]));
  }, [sid, lane, myTool]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Add a repo" opens the repo search, the one the first folder is picked with (2026-12-17), not only the system's folder dialog.
  const [repoSearch, setRepoSearch] = useState(false);
  const addFolder = async () => setRepoSearch(true);
  const addRepo = async (p: string) => {
    const name = folderName(p);
    try {
      await askDirs({ add: p });
      notify(`${agentNameFor(state, lane)} can work in ${name} too, from your next message.`);
    } catch (e) {
      notify(`Couldn't add ${name}: ${(e as Error).message}`);
    }
  };
  const dropFolder = async (p: string) => {
    try {
      await askDirs({ remove: p });
      notify(`${agentNameFor(state, lane)} won't work in ${folderName(p)} from your next message.`);
    } catch (e) {
      notify(`Couldn't take ${folderName(p)} away: ${(e as Error).message}`);
    }
  };
  const uploadFolder = async (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (!files.length || sending) return;
    const { keep, skipped, reason, over } = pickable(files);
    if (!keep.length) return notify(skipped ? `Nothing to upload: skipped ${reason}.` : "That folder was empty.");
    setSending(true);
    notify(`Uploading ${keep.length} file${keep.length === 1 ? "" : "s"}…`);
    try {
      const r = await uploadAll(keep, sid, invite, me.id);
      const f = r.folders[0];
      const left = [skipped ? `skipped ${reason}` : "", over ? `${over} didn't fit` : ""].filter(Boolean).join(", ");
      notify(f ? `Uploaded ${f.name}: ${f.files} files${left ? ` (${left})` : ""}. It is the working copy now.` : "The folder didn't upload. Try again, or a smaller one.");
    } finally {
      setSending(false);
    }
  };
  // The send button is the pause button while the agent works and there is nothing to send.
  const mayStop = driving || me.role === "owner";
  // Another agent at work while the box is set to one that isn't: its Stop is still here, rather than only after setting "To"
  // back to it (Arun, 2026-10-28: "iron everything and ensure we are good… any logic errors and fixes"). Not in a box fixed to
  // one agent, and only an agent this person may stop.
  // A teammate waiting on the person mid-turn has nothing to stop: it waits for their answer (audit CREW-2, 2026-11-04).
  const waitsHere = (id: string) => !!state.options.team && waitsOnPerson(state, id);
  let stopLanes = running
    ? mayStop && !waitsHere(lane)
      ? [lane]
      : []
    : locked
      ? []
      : agentsOf(state).filter((id) => id !== lane && runOf(state, id).status === "running" && !waitsHere(id) && (driverOf(state, id)?.id === me.id || me.role === "owner"));
  // In a crew's room, one stop for everyone at work: with several working, it opens a menu of each and all (audit CREW-15).
  const crewStops = state.options.team && !locked && inView === ALL ? agentsOf(state).filter((id) => runOf(state, id).status === "running" && !waitsHere(id) && (driverOf(state, id)?.id === me.id || me.role === "owner")) : [];
  if (crewStops.length > 1) stopLanes = crewStops;
  const [stopAt, setStopAt] = useState<{ x: number; y: number } | null>(null);
  /**
   * The agents asked to stop and not stopped yet: Stop says "Stopping…" the moment it is pressed, not when the server's answer
   * comes (spec 13; Arun, 2026-11-24: "Go all out and fix these problems"), until the run's pause or end arrives. Refused, it is
   * Stop again, and says why.
   */
  const [stopping, setStopping] = useState<ReadonlySet<string>>(() => new Set());
  const working = agentsOf(state).filter((id) => runOf(state, id).status === "running").join(" ");
  useEffect(() => {
    if (!stopping.size) return;
    const still = new Set(working.split(" "));
    const left = [...stopping].filter((l) => still.has(l));
    if (left.length !== stopping.size) setStopping(new Set(left));
  }, [working, stopping]);
  // The crew's faces and rows say it at once, not on their next read (Teammates.tsx refreshTeam).
  const stopOf = (l: string) => {
    setStopping((was) => new Set(was).add(l));
    // Quiet: a refusal is said here, by name, once (not also as the session's own toast).
    void send({ type: "run.pause", ...(l !== MAIN_LANE ? { lane: l } : {}), quiet: true }).then((r) => {
      if (!r.ok) {
        setStopping((was) => new Set([...was].filter((x) => x !== l)));
        notify(r.error ? `Couldn't stop ${agentNameFor(state, l)}: ${r.error}` : `Couldn't stop ${agentNameFor(state, l)}. Try again.`);
        return;
      }
      if (state.options.team && ctx.identity) void refreshTeam(ctx.identity);
    });
  };
  const stopMode = stopLanes.length > 0 && !typed.trim();
  /** Every agent this Stop stops is already stopping: it waits for them, rather than asking again. */
  const allStopping = stopMode && stopLanes.every((l) => stopping.has(l));
  const stopName = stopLanes.length === 1 ? agentNameFor(state, stopLanes[0]!) : "the agents";
  // Paused: Resume is offered where Pause was. There was no way back but writing something or knowing the command menu.
  const paused = runOf(state, lane).status === "paused" && mayStop;
  const name = agentNameFor(state, lane);
  const driverName = driver?.name.split(/\s+/)[0];

  const targets = agentsOf(state);
  /**
   * Friday Code, when every lane is somebody's CLI.
   *
   * A coding session starts on the person's own Claude Code, which is the
   * right default — but their account has a limit, their machine sleeps, and
   * some of the work (a summary, a PR description, a question about a library)
   * never needed a checkout. So Friday is always one pick away, and picking it
   * opens the lane it needs. Nothing appears until somebody wants it.
   */
  const fridayIsHere = targets.some((id) => !state.engines[id]?.tool);
  const addFriday = () => {
    send({ type: "lane.add", name: "Friday", control: { kind: "open" }, trigger: { kind: "manual" } });
    // The lane id is minted on the server; the effect below targets it as soon
    // as it arrives, so this reads as one action rather than two.
    wantFriday.current = true;
  };
  /**
   * An agent as the menu names it: with its lane's name too when another target reads the same, which two lanes running one
   * person's Claude Code do ("Arun's Claude Code" twice, with nothing to tell which is which).
   */
  const targetName = (id: string) => {
    const n = agentNameFor(state, id);
    return targets.some((x) => x !== id && agentNameFor(state, x) === n) ? `${n} · ${id === MAIN_LANE ? "Main" : laneLabel(state, id)}` : n;
  };
  // As wide as the longest agent's name: two-line rows otherwise get the menus' broad default, and these are short.
  const targetWidth = Math.min(312, Math.max(220, Math.max(11, ...targets.map((id) => targetName(id).length)) * 7 + 84));
  /** On Solo, Friday's own agent is Team's: the entry says so and offers a team for this session instead. None in the local edition. */
  let soloFriday: MenuItem[] = [];
  /** Your crew mates, offered where you add an agent here too (crew-add-local.tsx; Code and Crew, connected). */
  const crewRows = useCrewAddRows(state, me, ctx.identity);
  /** Your own models, after the coding tools (model-lane-add.tsx). */
  const modelRows = useModelLaneRows(state, me, ctx.identity, ctx.invite);
  /** Where an agent stands in words, for its row's tooltip in the Send to menu and the agent chip's. */
  const targetSub = (id: string) => {
      const d = driverOf(state, id);
      // One that can't work now says so first: the list read "Yours" beside an agent out of usage or signed out (QA, 2026-10-28).
      const run = runOf(state, id);
      const now = agentState(state, id, me.id);
      const stuck = now.phase === "limited" || now.phase === "failed" ? (now.phase === "failed" ? `Hit an error · ${now.error?.plain ?? ""}` : now.word) : "";
      // Where it stands first, as the header's tabs say it: at work, asking you something, or whose it is.
      const asks = state.openQuestions[id]?.question;
      const said = stuck || (asks ? `Asks: ${asks.length > 26 ? `${asks.slice(0, 25)}…` : asks}` : run.status === "running" ? "Working" : "");
      // Your own says nothing of whose it is (Arun, 2026-11-05: "get rid of the yours secondary text"); somebody else's says who.
      const whose = d?.id === me.id ? "" : d ? `${d.name.split(/\s+/)[0]} is driving` : "Free to take";
      return said ? (run.status === "running" && !stuck && !asks && whose ? `Working · ${whose}` : said) : whose;
  };
  const targetItems = (): MenuItem[] => [
    { heading: "Send to" },
    ...targets.map((id) => {
      const sub = targetSub(id);
      return {
        label: targetName(id),
        mark: <EngineMark tool={state.engines[id]?.tool ?? ""} size={15} />,
        after: <StateRing state={sendRing(state, id, me.id)} />,
        checked: !toPeople && id === lane,
        // The ring says where it stands; the words are its tooltip, not a second line (Arun, 2026-11-28: "get rid of the secondary text").
        ...(sub ? { title: sub } : {}),
        onSelect: () => (setToPeople(false), setToAll(false), onLane?.(id)),
      };
    }),
    // Adding a lane is an owner's call, so only an owner is offered one.
    // On Solo, Friday's own agent is Team's: the entry says so and offers a team for this session instead.
    ...(fridayIsHere || me.role !== "owner"
      ? []
      : ctx.solo
        ? soloFriday
        : linksInstead(state)
          ? // One agent per thread: Friday Code takes the coding tool's place (swap-friday.ts); a lane beside it is refused.
            [{ label: "Switch to Friday Code", mark: <EngineMark tool="" size={15} />, title: "In place of this thread's agent", onSelect: () => void switchToFriday(ctx.identity, state, invite).then((why) => why && notify(why)) }]
          : [{ label: "Friday Code", mark: <EngineMark tool="" size={15} />, title: "Opens beside it", onSelect: addFriday }]),
    // Another agent, from where you pick who it goes to as well as from the header's + (Arun, 2026-11-03: "add the add agent part as well").
    // As the header's + lists them: your crew first, the tools on this computer not here yet, then the rest.
    // One agent per thread: a crew mate or one of your own models would be a lane beside it, which is refused (no linked thread
    // is offered for them); a coding tool still is, and opens as a linked thread (second-writer-offer.tsx).
    ...(ctx.onConnect && me.role !== "viewer" && !linksInstead(state) ? crewRows() : []),
    ...(ctx.onConnect && me.role !== "viewer"
      ? [
          { heading: linksInstead(state) ? "In a linked thread" : "Add an agent" },
          ...splitTools(installedOn(ctx.identity))
            .here.filter((t) => !targets.some((id) => state.engines[id]?.tool === t))
            .map((t) => ({ label: ENGINE_NAMES[t], mark: <EngineMark tool={t} size={15} />, onSelect: () => ctx.onConnect?.("", t) })),
          { label: "Other agents…", mark: <Icon name="plus" size={15} />, onSelect: () => ctx.onConnect?.("") },
          ...(linksInstead(state) ? [] : modelRows()),
        ]
      : []),
    // Talking to the people here without steering anything: @name tells someone.
    ...(others ? [{ heading: "Or" }, { label: "The people here", mark: <Icon name="users" size={15} />, checked: toPeople, title: "No agent reads it", onSelect: () => (setToPeople(true), setToAll(false)) }] : []),
  ];
  /** The Send to menu past its agents and before "Or": Friday Code, your crew, the tools to add. The agent chip's Add an agent. */
  const addItems = (): MenuItem[] => {
    const rest = targetItems().slice(1 + targets.length);
    const or = rest.findIndex((i) => !!i && typeof i === "object" && "heading" in i && i.heading === "Or");
    return or < 0 ? rest : rest.slice(0, or);
  };

  // Sending mid-run either waits for the step to end or cuts it short, and
  // which one it will be is the thing to say while a run is live.
  const canInterrupt = mode === "drive" && running;
  // Who it is and which model are one decision, so for whoever may rewire this lane they are one picker; everyone else keeps the model pill beside theirs.
  const agentAndModelAreOne = switchesAgent({ state, me, lane, ...(ctx.onConnect ? { onSetup: ctx.onConnect } : {}) });
  // The only agent here, a coding tool's: the box says it as the new-session box does, in one pill (audit CODE-14 A).
  const onePill = toolPick && targets.length === 1 && !toPeople && mode !== "view" && !!state.engines[lane]?.tool;
  // Several agents here: one chip for who it goes to and what it runs on, one menu of two columns (design A, Arun 2026-12-06:
  // "build it so i can see on my local build"; mock https://claude.ai/artifact/3tTcczqgUYXK1Na3CiFw2i).
  // Two chips under the box, who and what it runs on, each with its own short menu (the refined design, Arun 2026-12-06: "looks good
  // but try to cap the height...."): with several agents here, and with one coding tool alone, whose Who menu adds a second.
  const chipped = toolPick && !locked && !naming && mode !== "view" && (targets.length > 1 || onePill || (toPeople && targets.length === 1 && !!state.engines[lane]?.tool));
  const chipAll = chipped && toAll && !toPeople;
  // Who it goes to keeps its chip only where there is a choice: a thread with several agents from before, or people here. Otherwise
  // the thread's one agent is the model picker's first half (spec 31).
  const whoChip = !slim || targets.length > 1 || others > 0 || toPeople || chipAll;
  const caption = toPeople
    ? "To the people here · no agent reads this"
    : mode === "drive"
      ? state.openQuestions[lane]?.to === me.id
        ? "Answer the agent"
        : ""
      : mode === "claim"
        ? ""
        : mode === "suggest"
          ? // Said by the pill beside it ("Arokia is driving"): the line under it was one more thing to read (Arun, 2026-10-24).
            ""
          : "View only · you can watch but not steer";
  // What sending does while a run is live, said inside the box beside the button that does it, and quietly: it is a thing to
  // know once, not a heading over every message. The modifier is the platform's own.
  const sendNow = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘↵" : "Ctrl ↵";
  // Only while sending would cut the step short: the standing "Waits for the current step" line was noise (Arun); the send
  // button's tooltip still says how to send now.
  const liveHint = allStopping ? "Stopping…" : mode === "drive" && running && state.openQuestions[lane]?.to !== me.id && interrupt ? "Cuts the current step short" : "";
  // Friday Code on Solo is only Team's when it isn't running on somebody's own model.
  // An agent added on one of the person's own models runs on its lane's (model-lane.ts), whatever the session's is.
  const fridayHere = !state.engines[lane]?.tool && !isOwnModel(laneOwnModel(state, lane) ?? state.options.model);
  // A team's chats have no agent menu below the box: a teammate's tool is set in its details (2026-10-27 audit).
  let noPicker = false;
  noPicker = !!state.options.team;
  // Friday Code with nothing to run on (no coding tool on the lane, no model of the person's own, and on Solo none of Friday's):
  // a message there would wait for ever, "Queued" with the bar on "Ready" (2026-10-27 audit, a fork landing on it). Send is
  // held, and says to pick a tool.
  const cantRun = !toPeople && ctx.solo && fridayHere && !noPicker && (mode === "drive" || mode === "claim");
  // How the box speaks of the agent it steers.
  let they = { picks: "It picks", its: "its", it: "it" };
  // A team's agents are "they" (Arun, 2026-10-28: "really iron out bugs and feature problems and gaps").
  if (state.options.team) they = { picks: "They pick", its: "their", it: "them" };
  const placeholder = toPeople
    ? "Say something to the people here. @name tells them…"
    : chipAll
    ? atLanes.some((l) => runOf(state, l.id).status === "running")
      ? "Message every agent here. Each picks it up at its next step…"
      : "Message every agent here…"
    : ctx.solo && fridayHere && !noPicker && (mode === "drive" || mode === "claim")
      ? "Pick a coding tool below"
      : mode === "claim" && others > 0 && !state.options.team && !running
      ? // Beside "Take control", the same words (audit B-23): writing to a free agent takes it.
        `Nobody is in control of ${name}. Write to it to take control…`
      : mode === "drive" || mode === "claim"
      ? paused
        ? `Paused. Resume ${name}, or tell ${they.it} what to do instead…`
        : running && waitsOnPerson(state, lane)
        ? // Waiting on an answer: the box answers it, not a redirect of work that has stopped to ask (2026-10-27 audit).
          `Answer ${name}, or tell ${they.it} something else…`
        : running
        ? interrupt
          ? `Redirect ${name} now, cutting ${they.its} current step short…`
          : `Redirect ${name}. ${they.picks} this up at ${they.its} next step…`
        : state.options.team
        ? (inView !== ALL ? `Ask ${name} to research, write, plan or build…` : !matesIn(sid).length ? (!teamKnown() ? "Give the crew a goal…" : sid === teamSid() ? "No teammates yet. Add one with New teammate in the sidebar." : "No teammates here now. Add some from the room's settings.") : "Message the crew…")
        : state.options.work
        ? `Ask ${name} to research, write or make something… @ for people`
        : // Just who it goes to (Arun, 2026-12-07: "Reduce secondary text, make everything very easy and simple"): /, # and @ open
          // their own lists as they're typed, so the box no longer lists them. A box too narrow for the whole line names the tool alone
          // ("Claude Code", not "Claude Code on Aruns-Mac-Studio"): a textarea's placeholder can't end in "…", so it was cut mid-word.
          `Tell ${name} what to do`
      : mode === "suggest" && state.options.team
        ? // Someone else's teammate in a shared room: what is written goes to its keeper as an ask (CrewHosted.tsx), or straight to it on a key they share.
          inView !== ALL ? `Ask ${name}${theirPlan ? `: ${theirPlan.hostName} takes it on` : ""}…` : `Give ${sid === teamSid() ? "the crew" : "this room"} a goal (${name} leads${theirPlan ? `, ${theirPlan.hostName} takes it on` : ""}), or @ a teammate…`
      : mode === "suggest"
        ? theirPlan
          ? `${name} runs on ${theirPlan.hostName}'s own plan, so it takes ${theirPlan.hostName}'s work only. Suggest something to ${theirPlan.hostName}…`
          : "Suggest a redirect…"
        : "You're watching this session";

  // The box too narrow for the whole line names the tool alone ("Claude Code", not "Claude Code on Aruns-Mac-Studio"), fitted on the
  // field as it resizes (fitPlaceholder above), not by drawing the box again.
  boxAt.current.full = placeholder === `Tell ${name} what to do` && / on .+$/.test(name) ? placeholder : "";
  boxAt.current.short = `Tell ${name.replace(/ on .+$/, "")} what to do`;
  useLayoutEffect(fitPlaceholder);
  let boxLabel = "Message the agent";
  // Who the box writes to, for a screen reader: the teammate whose chat it is, or the team (Arun, 2026-10-28: the critique).
  if (state.options.team) boxLabel = inView !== ALL ? `Message ${name}` : `Message the crew${sid === teamSidNow() ? "" : ` in ${state.title}`}`;
  /** Where ↑ has got to in your past asks; -1 while the box holds your own text. */
  const askAt = useRef(-1);
  // Words quoted from the chat (QuoteSelection, an answer's Quote), each held as a chip over the box until sent or taken off
  // (audit CREW-21). Several at once: a second quote put the first away without a word. Kept as the draft is, so leaving the
  // session no longer took the quote from under the words typed about it (Arun, 2026-11-04: "fixing the thing … when you click quote").
  const quotesKey = `mpa.quotes.${sid}${locked ? `.${lane}` : ""}`;
  const [quotes, setQuotes] = useState<string[]>(() => {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(quotesKey) ?? "[]");
      return Array.isArray(kept) ? kept.filter((q): q is string => typeof q === "string" && !!q.trim()).slice(0, 8) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      if (quotes.length) localStorage.setItem(quotesKey, JSON.stringify(quotes));
      else localStorage.removeItem(quotesKey);
    } catch {
      // Storage refused: the quotes live as long as the box does.
    }
  }, [quotes, quotesKey]);
  // This column's box is where its quotes go (Activity quote()): the words in, the caret after what is typed, ready for "but…".
  useEffect(() => {
    const box: QuoteBox = {
      add: (text) => {
        const t = text.trim();
        if (!t) return;
        setQuotes((qs) => (qs.includes(t) ? qs : [...qs, t].slice(-8)));
        const el = textarea.current;
        if (el) (el.focus(), el.setSelectionRange(el.value.length, el.value.length));
      },
      set: (qs) => setQuotes(qs.map((q) => q.trim()).filter(Boolean).slice(0, 8)),
    };
    ctx.quoteBox.current = box;
    return () => {
      if (ctx.quoteBox.current === box) ctx.quoteBox.current = null;
    };
  }, [ctx.quoteBox]);
  const submit = async (msg: PromptInputMessage) => {
    const goNext = goNextAfter.current;
    goNextAfter.current = false;
    // The box empties as it sends: what draws its @names under it goes with it (put back with the words if it fails).
    setTyped("");
    let text = msg.text.trim();
    // /compact to Friday's agent on an own model: its older turns compacted now (agent/compact.ts), not sent as a message. A coding
    // tool's lane takes /compact itself.
    if (text === "/compact" && !laneTool) {
      const r = await fetch(`/api/sessions/${encodeURIComponent(sid)}/compact?invite=${encodeURIComponent(invite)}`, { method: "POST", headers: { "content-type": "application/json", "x-friday-local": "1" }, body: JSON.stringify({ lane }) })
        .then((x) => x.json() as Promise<{ ok?: boolean; why?: string; error?: string }>)
        .catch((e: Error): { ok?: boolean; why?: string; error?: string } => ({ error: e.message }));
      if (!r.ok) notify(r.why ?? r.error ?? "It couldn't compact just now.");
      return;
    }
    // A team's own "/" command does what it says here, or becomes the words it stands for (team-commands.ts).
    if (state.options.team && text.startsWith("/")) { const said = await runTeamCommand(text, { identity: ctx.identity, notify, sid }); if (said === null) return; text = said; }
    // The quotes held over the box go first, as Markdown, one blank line after each (team-room.ts withQuotes). They come off the box
    // once it has gone, and back on if it didn't: a message put back in the box went back as raw "> " lines, its chip gone.
    const own = text;
    const held = text ? quotes : [];
    if (held.length) text = withQuotes(held, text);
    const now = interruptNext.current;
    interruptNext.current = false;
    // An aside goes to the people, whoever may steer: watchers can talk too.
    if (toPeople) {
      if (!text) return;
      if (msg.files.length) {
        // Its words back in the box, as the box and as React hold them: the box had been emptied, and they were gone.
        if (textarea.current) textarea.current.value = msg.text;
        setTyped(msg.text);
        notify("An aside can't carry files. Send them to an agent, or share a link.");
        throw new Error("files in an aside");
      }
      const r = await send({ type: "say", text, quiet: true });
      if (!r.ok) {
        if (textarea.current) textarea.current.value = msg.text;
        // And as React holds it: "It's back in the box: try again" with Send off and Enter doing nothing (the 2026-12-10 sweep).
        setTyped(msg.text);
        notify(r.error ?? "That didn't send. It's back in the box: try again.");
        throw new Error("aside not sent");
      }
      if (held.length) setQuotes((qs) => qs.filter((q) => !held.includes(q)));
      setTyped(textarea.current?.value ?? "");
      return;
    }
    if (mode === "view" || (!text && !msg.files.length)) return;
    // Enter in the box too: nothing goes to an agent that has nothing to run on (cantRun).
    if (cantRun) {
      notify("Pick one of your coding tools in the agent menu first: there is nothing to run this on yet.");
      throw new Error("no agent to run it");
    }
    // "@Kit finish this" or "@Checkout take the rest": one of your crew mates or crew rooms named first, not an agent here, hands
    // the work straight on, no sheet (Code and Crew, connected, 2026-11-13: "easier and faster"): the session's line says it at
    // once, with Stop and Take back on it. Typing in a lane a crew mate has now asks first: take it back, or send it a note.
    if (isLocal() && !state.options.team && !msg.files.length && own) {
      const at = await mentionCrew(ctx.sid, ctx.invite, own, agentsOf(state).map((l) => agentNameFor(state, l)));
      if (at) {
        try {
          await handStraight(ctx.sid, ctx.invite, lane, at);
          notify(at.target.kind === "room" ? `Handed to the room ${at.target.name}.` : `Handed to ${at.target.name}.`);
          // Its quotes went with that message, not with the next one.
          if (held.length) setQuotes((qs) => qs.filter((q) => !held.includes(q)));
          return;
        } catch (e) {
          if (textarea.current) (textarea.current.value = msg.text), setTyped(msg.text);
          notify((e as Error).message);
          throw e;
        }
      }
      const h = handedLane(state, lane);
      const a = h ? await askWheel({ sid: ctx.sid, invite: ctx.invite, job: h.job, mateName: h.mateName, text: own }) : "back";
      if (a === "note") {
        if (held.length) setQuotes((qs) => qs.filter((q) => !held.includes(q)));
        return;
      }
      if (a === null) {
        if (textarea.current) (textarea.current.value = msg.text), setTyped(msg.text);
        throw new Error("kept for the lane's crew mate");
      }
    }
    // The shield would hide a typed key from the agent too, so it doesn't go: it stays in the box and the notice says why.
    // Thrown, so the box keeps its attachments. ⌘↵'s "Send now" stays for the retry (Edit, or Send without it): it showed "Send now"
    // and then queued.
    if (hideSecrets(text).hidden > 0) {
      if (textarea.current) textarea.current.value = msg.text;
      // As React sees it too: Send stayed off, and the draft emptied above was lost on switching threads.
      setTyped(msg.text);
      setKeyNotice(true);
      interruptNext.current = now;
      keepInterrupt.current = now;
      throw new Error("key in the draft");
    }
    // Only what goes into ↑'s history (askHistory.ts, every session's): a key held back above came back with ↑ anywhere.
    rememberAsk(own);
    askAt.current = -1;
    // "@Rex " picked from the @ list points the box at Rex and stays in the words: Rex is told what follows, not its own name.
    // Everyone, picked in the agent chip, is @all unless the words name one agent themselves.
    const group = atLanes.length > 1 ? (groupAt(own) ?? (chipAll && !laneAt(own, atLanes) ? { group: "all" as const, text: own } : null)) : null;
    const at = atLanes.length > 1 && !group ? laneAt(own, atLanes) : null;
    if (group) text = held.length ? withQuotes(held, group.text) : group.text;
    // Its name stays in the box now, so the words are sent without it, to whichever agent it names.
    if (at?.text) text = held.length ? withQuotes(held, at.text) : at.text;
    // Yours, on screen, now. Uploading two hundred files takes a while and the
    // round trip is never instant; a message box that empties into nothing is
    // the moment people press send again.
    // An agent with nothing running, here to take it, starts on it: its reply shows at once under the message, thinking.
    const engine = state.engines[lane];
    const starts = (mode === "drive" || mode === "claim") && !running && !state.options.team && !state.terminals?.[lane] && (!engine?.tool || engine.online);
    const unecho = text ? ctx.echo(text, lane, starts) : () => {};
    if (held.length) setQuotes((qs) => qs.filter((q) => !held.includes(q)));
    // A message that didn't go goes back in the box, rather than leaving "Sending…" on screen and the words nowhere. Ahead of
    // anything typed since, never over it. Thrown after, so the box keeps its attachments for the retry.
    const putBack = (why: string): never => {
      unecho();
      const el = textarea.current;
      if (el && own) {
        el.value = el.value.trim() ? `${own}\n${el.value}` : own;
        setTyped(el.value);
        el.focus();
      }
      if (held.length) setQuotes((qs) => [...held, ...qs.filter((q) => !held.includes(q))]);
      // The connection went before the answer: it may have landed. Watched for below, so the box clears itself when it did.
      if (el && own && text && /connection dropped/i.test(why)) maybeLanded.current = { text, box: el.value, after: state.lastSeq };
      notify(why);
      throw new Error(why);
    };
    setBusy(true);
    try {
      let attachments;
      try {
        attachments = await Promise.all(msg.files.map((f) => uploadFile(sid, invite, me.id, f)));
      } catch (e) {
        return putBack((e as Error).message);
      }
      // The first message to a tool brought in by switching goes as a handoff from the one it replaced: it starts with that
      // one's whole record instead of from nothing (carried.ts, handoffBrief).
      const carry = mode === "drive" || mode === "claim" ? carriedFrom(sid, lane) : undefined;
      const toName = agentNameFor(state, lane);
      // Sent in the mode the person picked, never one read from the words (Arun, 2026-11-30: "do not auto switch modes").
      const handoff = carry ? { handoff: { fromLane: carry.fromLane, fromName: carry.fromName, toName, reason: `You switched from ${carry.fromName} to ${toName} here.`, carried: [] } } : {};
      let toLanes = [lane];
      // "@Codex …" in a coding session's box goes to Codex, wherever the box points (lane-at.ts).
      if (!state.options.team && at && at.lane !== lane) toLanes = [at.lane];
      // "@all …" goes to every agent here, "@idle …" to those not working now (lane-at.ts groupAt).
      if (group) toLanes = atLanes.map((l) => l.id).filter((id) => group.group === "all" || runOf(state, id).status !== "running");
      if (group && !toLanes.length) return putBack("Every agent here is working now. It's back in the box: send it with @all, or when one is free.");
      // In a crew "@Kit …" goes to Kit, and "@Kit and @Nova …" to both, wherever the box points (Teammates.tsx).
      if (state.options.team) toLanes = teammatesNamed(sid, own, lane);
      if (!toLanes.length) return putBack("Nobody is in this room yet. Add a teammate to it from its menu at the top.");
      // Someone else's teammates asked here, through their keepers (CrewHosted.tsx), each "Scout (Sam Rivera)".
      const asked: string[] = [];
      // And those on a key their keeper shares, which take anyone's work: sent straight to them.
      const straight: string[] = [];
      // Who has it already: one failing after others took it put the whole message back with no word of that, and sending it again
      // gave them it twice (2026-12-16 polish pass).
      const got: string[] = [];
      const failed = (to: string, why: string | undefined) => {
        const base = why ?? "That didn't send. It's back in the box: try again.";
        if (!got.length) return putBack(base);
        const who = (n: string[]) => (n.length <= 1 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`);
        return putBack(`It didn't reach ${agentNameFor(state, to)}: ${base.replace(/\.$/, "")}. ${who(got)} ${got.length > 1 ? "have" : "has"} it already, so send it to ${agentNameFor(state, to)} alone.`);
      };
      for (const to of toLanes) {
        const how = modeFor(to);
        const r = await send({ ...(how === "drive" || how === "claim" ? { type: "instruct", text, interrupt: now && running && to === lane, attachments, lane: to, ...(to === lane ? handoff : {}) } : { type: "suggest", text, attachments, lane: to }), quiet: true });
        if (!r.ok) return failed(to, r.error);
        got.push(agentNameFor(state, to));
      }
      // Nothing went to the room itself: its "Sending…" goes, the asks being with their keepers now.
      if (asked.length + straight.length === toLanes.length) unecho();
      const list = (xs: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(xs);
      if (asked.length) notify(`Asked ${list(asked)}: their keeper${asked.length === 1 ? "" : "s"} take${asked.length === 1 ? "s" : ""} it on with one tap.${straight.length ? ` Sent to ${list(straight)}.` : ""}`);
      else if (straight.length) notify(`Sent to ${list(straight)}.`);
      else if (toLanes.length > 1 || toLanes[0] !== lane) notify(`Sent to ${new Intl.ListFormat("en", { type: "conjunction" }).format(toLanes.map((l) => agentNameFor(state, l)))}.`);
      if (carry) carried(sid, lane);
      // What has been typed since it went, if anything, is what the box holds now.
      setTyped(textarea.current?.value ?? "");
      // Send and go to next: it went, so on to the next session that waits on you (App.tsx).
      if (goNext) dispatchEvent(new CustomEvent(GO_NEXT_EVENT, { detail: { sid } }));
    } finally {
      setBusy(false);
    }
  };
  // "Send now" ends with the send, however it ends: an aside, nothing to run on, a crew hand-off or a key held back left it on before.
  const onSubmit = async (msg: PromptInputMessage) => {
    keepInterrupt.current = false;
    try {
      await submit(msg);
    } finally {
      if (!keepInterrupt.current) setInterrupt(false);
    }
  };

  /** Sends what is in the box as Enter does, then opens the next session that waits on you. */
  const sendAndNext = () => {
    const el = textarea.current;
    if (!el || busy || mode === "view" || toPeople || cantRun) return;
    goNextAfter.current = true;
    el.form?.requestSubmit();
  };
  const sendAndNextRef = useRef(sendAndNext);
  sendAndNextRef.current = sendAndNext;
  // The pack's actions by id (composer-actions.ts), for a key bound to one.
  useEffect(() => {
    const on = (ev: Event) => {
      const d = (ev as CustomEvent<{ id?: ComposerActionId; sid?: string; box?: HTMLTextAreaElement }>).detail;
      if (!actionFor(d, sid, textarea.current)) return;
      if (d.id === COMPOSER_ACTIONS.sendAndNext) sendAndNextRef.current();
    };
    addEventListener(COMPOSER_ACTION_EVENT, on);
    return () => removeEventListener(COMPOSER_ACTION_EVENT, on);
  }, [sid]);

  // The box's keys (keybindings/model.ts): attach, set the draft aside, bring it back, send and go to next. Only this box's own,
  // where two panes each have one.
  useKeyAction(["composer.attach", "composer.stash", "composer.stash.pop", "composer.sendAndNext", "composer.mode"], (e, cmd) => {
    if (e.target !== textarea.current) return false;
    e.preventDefault();
    if (cmd === COMPOSER_ACTIONS.sendAndNext) return void sendAndNext();
    // The mode's menu, opened from the keyboard: its rows take the arrows and Enter.
    if (cmd === "composer.mode") return void textarea.current?.closest(".composer")?.querySelector<HTMLButtonElement>(".kit-mode")?.click();
    runComposerAction(cmd as ComposerActionId, sid, textarea.current);
  });

  /** The + menu's rows (PlusMenu): attachments, folders, crew work, and the stash. Built when it opens. */
  const plusItems = (attach: () => void): KitItem[] => {
    const add = sendNow.startsWith("⌘") ? "⌘U" : "Ctrl+U";
    const g = (name: Parameters<typeof Icon>[0]["name"]) => <Icon name={name} size={16} />;
    const stash = pack.current?.stash?.() ?? [];
    const head: KitItem[] = [];
    if (canUpload) head.push({ label: "Attach files or photos", icon: g("image"), shortcut: add, onSelect: attach });
    if (canUpload && noMachine) head.push({ label: sending ? "Uploading a folder…" : "Upload a folder", icon: g("folder"), disabled: sending, onSelect: () => folderInput.current?.click() });
    if (canUpload && myTool) head.push({ label: "Add a repo", icon: g("folderPlus"), onSelect: () => void addFolder() });
    if (canUpload && onPin) head.push({ label: "Pin a file or folder", icon: g("pin"), onSelect: () => onPin() });
    if (canUpload && crewAt.length > 0)
      head.push({
        label: "Bring in work from",
        icon: g("users"),
        submenu: [
          { label: "Everything finished", icon: g("users"), onSelect: () => openBring({ sid: ctx.sid, invite: ctx.invite, from: "all", name: "your crew" }) },
          ...crewAt.slice(0, 8).map((c): KitItem => ({ label: c.name, icon: c.mark ?? g(c.kind === "room" ? "users" : "agent"), onSelect: () => openBring({ sid: ctx.sid, invite: ctx.invite, from: `${c.kind}:${c.id}`, name: c.name }) })),
        ],
      });
    // The stash's first row draws the line between them; with nothing above it, no line.
    return [...head, ...(head.length ? stash : stash.map((x, i) => (i === 0 ? { ...x, divider: false } : x)))];
  };
  // What it has to work on besides its own folder: the folders added, and a folder uploaded to the session. Over the box in the slim
  // box, on its row otherwise.
  const dirsEl = ((myTool && dirs.length > 0) || (noMachine && state.upload)) && (
    <span className="box-dirs" role="group" aria-label="Repos it works in">
      {noMachine && state.upload && (
        <span className="box-dir" title={`${state.upload.files} file${state.upload.files === 1 ? "" : "s"} uploaded to this session`}>
          <Icon name="folder" size={12} />
          <span className="box-dir-name">{state.upload.name}</span>
        </span>
      )}
      {myTool &&
        dirs.map((d) => <RepoChip key={d} path={d} onRemove={() => void dropFolder(d)} />)}
    </span>
  );
  // Run in a Docker sandbox (runner/sandbox.ts): said for as long as it lives. Its own, on this computer: a menu with how it runs, a
  // shell inside and Stop (SessionSandbox.tsx).
  const sandboxEl = state.engines[lane]?.sandbox && (
    <Suspense
      fallback={
        <span className="menu-pill agent-pill model-pill-static sandbox-pill">
          <Icon name="box" size={13} />
          Sandbox
        </span>
      }
    >
      <SessionSandbox identity={ctx.identity ?? null} sid={ctx.sid} lane={lane} network={state.engines[lane]!.sandbox!.network} mine={isLocal() && state.engines[lane]!.hostId === me.id} />
    </Suspense>
  );

  return (
    // team-box: the rooms' one-row box (teammates.css), said as a class rather than by `.composer:has(> .team-box-mark)`: a :has() over
    // a selector that matches nearly anything had Chrome restyle every element of the page on each frame an answer streamed.
    // data-blank: nothing in the box (split-layout.css folds it to one line in a small pane), said here rather than by
    // `:has(textarea:placeholder-shown)` for the same reason.
    <div className={cn("composer", `mode-${mode === "claim" ? "drive" : mode}`, toPeople && "to-people", state.options.team && inView === ALL && "team-box")} data-blank={typed ? undefined : ""}>
      {/* Out in a terminal (Terminal.tsx laneTerminal): what is sent waits, and this says so before it is typed, not after. */}
      {state.terminals?.[lane] && <InTerminalNote sid={sid} invite={invite} lane={lane} tool={state.engines[lane]?.tool} mine={state.engines[lane]?.hostId === me.id} />}
      <AccountDefaultNote ctx={ctx} lane={lane} />
      {/* Back from parked (park.ts, spec 26 item 9): one quiet line and Carry on, for an hour after Resume. */}
      {lane === MAIN_LANE && !state.options.team && (
        <Suspense fallback={null}>
          <BackLine sid={sid} send={(text) => ctx.send({ type: "instruct", text, lane })} />
        </Suspense>
      )}
      {/* The one-row box is the rooms' (Arun: "ONLY REDESIGN FOR THE ROOM INPUT CHAT"); a teammate's own chat keeps the session's box (Arun, 2026-10-28). */}
      {state.options.team && inView === ALL && <span className="team-box-mark" hidden />}
      <div className="composer-caption">
        {/* Which agent this goes to, chosen here rather than by taking control
            somewhere else first. */}
        {/* Only when there is a choice to make: one agent and nobody to add is
            a pill that opens onto a list of one. */}
        {/* On Solo with one agent the picker in the box is the only one: this pill was the same agent again, plus an upsell. */}
        {state.options.team && <TeamRecipients sid={sid} text={typed} />}
        {/* In the open-source edition they are typing in the chat instead (CrewTyping). */}
        {state.options.team && inView === ALL && !isLocal() && !namesSomeone(sid, typed) && <TeamWorking sid={sid} />}
        {/* Who it goes to is the first half of the box's own "agent | model" control now (SendPick), not a pill over the box. */}
        {/* Who has the wheel of that agent is the other half of the same question, so it sits beside it: pick who to write to, and
            here is whether you may, and the one press to take or ask for it. */}
        <DrivePill ctx={ctx} lane={lane} />
        {slim && dirsEl}
        {slim && sandboxEl}
        {caption && (toPeople ? <Icon name="users" size={13} /> : mode === "drive" ? <MessageSquareIcon className="size-3.5" /> : mode === "claim" ? <HandIcon className="size-3.5" /> : mode === "suggest" ? <HandIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />)}
        {/* One line, shortened with "…" when the row is narrow: "Answer the agent" wrapped to three lines beside the To pill at 420. */}
        {caption && <span className="composer-caption-text" title={caption}>{caption}</span>}
        {/* On the same line as who you are writing to, at the other end of
            it: both are about this next message, and the plan stops being a
            thing that hovers over the conversation. */}
        {plan}
      </div>
      {managing && <CommandsDialog commands={saved.commands} me={me} onClose={() => setManaging(false)} onChanged={saved.reload} />}
      {/* The box and the list that opens above it, so the list sits on the box's own edge and never over what is typed. */}
      <div className="composer-box">
      {shortcuts.popover}
      {/* No "N files waiting for review" bar over the box (Arun, 2026-11-03: "get rid of this"): each reply's own change card and
          the Changes panel say what changed. */}
      <DropOverlay on={dragging} to={agentNameFor(state, lane)} />
      {/* Finished crew work ready to come in, a tray tucked behind the top of the box (Friday Teams ffdd8820; Arun, 2026-11-14: "make
          it like a curved section above the input box"). Loaded with the hand-off lines (crew-carry.tsx). */}
      {crewAt.length > 0 && me.role !== "viewer" && (
        <Suspense fallback={null}>
          <BringReady sid={sid} invite={invite} />
        </Suspense>
      )}
      <PromptInput
        onSubmit={onSubmit}
        multiple
        maxFiles={10}
        maxFileSize={50 * 1024 * 1024}
        globalDrop={canUpload}
        onError={(e) => notify(e.message)}
        className={cn("prompt", mode === "suggest" && "prompt-suggest")}
      >
        <PromptInputHeader>
          {/* Each quote a line of its own, as wide as its words, its × at its end; the whole of it on hover. A list of them stops at
              three lines' height and scrolls (2026-11-04: the footer's rules stretched a chip across the box, and wrapped a long
              one's × out under it, over the words typed). */}
          {quotes.length > 0 && (
            <div className="composer-quotes" role="list" aria-label={quotes.length === 1 ? "Quoted in your message" : `${quotes.length} quotes in your message`}>
              {quotes.map((q, i) => (
                <span key={q} className="composer-quote" role="listitem" title={q.length > 600 ? `${q.slice(0, 600)}…` : q}>
                  <span className="composer-quote-text">{q.replace(/\s+/g, " ")}</span>
                  <button
                    type="button"
                    className="composer-quote-x"
                    aria-label="Take the quote off"
                    title="Take the quote off"
                    onClick={() => {
                      setQuotes((qs) => qs.filter((_, j) => j !== i));
                      textarea.current?.focus();
                    }}
                  >
                    <XIcon className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <PromptInputAttachments>{(f) => (isPastedChip(f) ? <PastedChip key={f.id} data={f} textarea={textarea} setTyped={setTyped} notify={notify} /> : <PromptInputAttachment data={f} />)}</PromptInputAttachments>
        </PromptInputHeader>
        {canUpload && <ContextDrops sid={sid} notify={notify} />}
        {/* The field is a card of its own, its controls on the tray under it, so what you type keeps one clean line. */}
        <PromptInputBody className="prompt-field relative block">
          {state.options.team ? <MentionBackdrop sid={sid} text={typed} textarea={textarea} /> : <TintedMentions text={typed} textarea={textarea} names={tinted} />}
          <PromptInputTextarea
            id="composer-input"
            aria-label={toPeople ? "Message the people here" : boxLabel}
            ref={textarea}
            disabled={mode === "view" && !toPeople}
            placeholder={placeholder}
            aria-describedby={keyNotice ? "composer-key-notice" : undefined}
            onChange={(e) => {
              setKeyNotice(false);
              // In a coding session's box the name stays, in its colour, and sending takes the words to that agent (send's laneAt):
              // taken out as it was typed or picked, a pick from the @ list seemed to do nothing (Arun, 2026-11-13: "i cannot click on
              // any of these").
              setTyped(e.currentTarget.value);
              shortcuts.sync();
              // Typing to a crew mate: said to it at most every twenty seconds, so nothing it would say first lands over the words
              // (mate-initiative.ts, behaviour 1).
              if (state.options.team && e.currentTarget.value.trim() && ctx.identity && Date.now() - typingSent.at > 20_000) {
                const to = mateOn(lane);
                if (to) (typingSent.at = Date.now()), void api(ctx.identity, `/api/teammates/${encodeURIComponent(to.id)}/typing`, { method: "POST" }).catch(() => undefined);
              }
            }}
            onClick={shortcuts.sync}
            onBlur={shortcuts.close}
            onKeyUp={voice.keyUp}
            onPaste={(e) => void pack.current?.onPaste(e)}
            onKeyDown={(e) => {
              // The paste key with Shift is the plain one: it always pastes into the message, however long (paste-file.ts).
              if (pack.current) pack.current.plain.current = (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "v";
              // ⌥ Space to talk, and Esc while it listens (VoiceMic.tsx).
              if (voice.keyDown(e)) return;
              // ⌘J opens the agent chip's menu (design A).
              if (chipped && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "j") {
                // The box's own: not also the session's ⌘J (jump to what needs you), which said "Nothing is waiting on you" over it.
                e.preventDefault();
                e.stopPropagation();
                // The model menu, with its keys beside the labels; for everyone or the people here, who it goes to.
                if (!toPeople && !chipAll && chipModel) {
                  setChipKeys(true);
                  setChipOpen((o) => !o);
                } else setWhoOpen((o) => !o);
                return;
              }
              // A list of commands or files that is open takes the arrows, Enter and Escape.
              if (shortcuts.onKeyDown(e)) return;
              // ⌫ in an empty box takes the last quote off, as it would an attachment's chip.
              if (e.key === "Backspace" && quotes.length && !e.currentTarget.value && !e.metaKey && !e.ctrlKey && !e.altKey) {
                e.preventDefault();
                setQuotes((qs) => qs.slice(0, -1));
                return;
              }
              // ↑ in an empty box: what you asked before (askHistory.ts).
              if (walkAsks(e, e.currentTarget, askAt, prefillComposer)) return;
              // ⌘↵ sends past a running step instead of queueing behind it.
              // The modifier is the whole interrupt control for anyone who
              // finds it, and the caption says so while a run is live.
              // ⌥⌘↵ is send and go to next (keybindings/model.ts, run by the box's key actions): not a plain send here as well.
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.altKey) return void e.preventDefault();
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.shiftKey && canInterrupt && typed.trim()) {
                e.preventDefault();
                interruptNext.current = true;
                setInterrupt(true);
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <VoiceLive v={voice} />
        </PromptInputBody>
        <PromptInputFooter data-voice={voice.phase.kind !== "idle" ? "" : undefined}>
          {/* While voice has something to say (listening, its download, a line on what happened), it has the footer's left side. */}
          <VoiceBar v={voice} />
          <PromptInputTools data-slot="box.pills">
            {slim && mode !== "view" && (canUpload || stashed > 0 || !!typed.trim()) && <PlusMenu items={plusItems} sid={sid} box={textarea} stashed={stashed} />}
            {!slim && canUpload && (
              <PromptInputActionMenu>
                <PromptInputActionMenuTrigger aria-label="Add files or photos">
                  <Icon name="plus" size={16} />
                </PromptInputActionMenuTrigger>
                {/* Opens upward: the box sits at the bottom of the window, and a menu below it runs off the screen. */}
                <PromptInputActionMenuContent side="top" sideOffset={8}>
                  <PromptInputActionAddAttachments label="Attach files or photos" />
                  {noMachine && (
                    <PromptInputActionMenuItem disabled={sending} onSelect={() => folderInput.current?.click()}>
                      <Icon name="folder" size={14} /> <span className="ml-2">{sending ? "Uploading a folder…" : "Upload a folder"}</span>
                    </PromptInputActionMenuItem>
                  )}
                  {myTool && (
                    <PromptInputActionMenuItem onSelect={() => void addFolder()}>
                      <Icon name="folder" size={14} /> <span className="ml-2">Add a repo</span>
                    </PromptInputActionMenuItem>
                  )}
                  {state.options.team && (
                    <PromptInputActionMenuItem onSelect={() => setGiving(true)}>
                      <Icon name="folder" size={14} /> <span className="ml-2">{roomHere ? "Add a folder for this room" : `Give ${agentNameFor(state, lane)} a folder or repo`}</span>
                    </PromptInputActionMenuItem>
                  )}
                  {onPin && (
                    <PromptInputActionMenuItem onSelect={onPin}>
                      <Icon name="link" size={14} /> <span className="ml-2">Pin a file or folder</span>
                    </PromptInputActionMenuItem>
                  )}
                  {/* A crew mate's or crew room's finished work into this session, a look first, for its agent to bring into the
                      folder and carry on (Arun, 2026-11-13: "how do i send over the work done between like crew to the coding
                      session... agentic but also easy"; "what about from crew rooms too"). */}
                  {crewAt.length > 0 && (
                    <>
                      <DropdownMenuSeparator />
                      <div className="px-2 pt-1 pb-0.5 text-[11px] font-medium text-[var(--text-muted)]">Bring in work from</div>
                      <PromptInputActionMenuItem onSelect={() => openBring({ sid: ctx.sid, invite: ctx.invite, from: "all", name: "your crew" })}>
                        <Icon name="users" size={14} /> <span className="ml-2">Everything finished</span>
                      </PromptInputActionMenuItem>
                      {crewAt.slice(0, 8).map((c) => (
                        <PromptInputActionMenuItem key={`bring:${c.kind}:${c.id}`} onSelect={() => openBring({ sid: ctx.sid, invite: ctx.invite, from: `${c.kind}:${c.id}`, name: c.name })}>
                          {c.mark ?? <Icon name={c.kind === "room" ? "users" : "agent"} size={14} />} <span className="ml-2">{c.name}</span>
                        </PromptInputActionMenuItem>
                      ))}
                    </>
                  )}
                </PromptInputActionMenuContent>
              </PromptInputActionMenu>
            )}
            {/* Set a draft aside, bring it back: a small list for this project (composer-pack.tsx). */}
            <ComposerPackTools api={pack} textarea={textarea} setTyped={setTyped} project={stashProject} sid={sid} notify={notify} canAttach={canUpload} hasDraft={!!typed.trim()} lane={lane} {...(onLane && !locked ? { toLane: (l: string) => (setToPeople(false), setToAll(false), onLane(l)) } : {})} />
            {!slim && dirsEl}
            {repoSearch && <RepoSearch identity={ctx.identity} trigger={textarea.current} prefer="above" onAdd={(p) => addRepo(p)} onClose={() => setRepoSearch(false)} />}
            {giving && (roomHere ? <RoomFolderCard identity={ctx.identity} room={roomHere} trigger={textarea.current} onClose={() => setGiving(false)} notify={notify} /> : <TeammateFolderCard identity={ctx.identity} lane={lane} trigger={textarea.current} onClose={() => setGiving(false)} notify={notify} />)}
            {canUpload && (
              <input
                ref={folderInput}
                type="file"
                hidden
                multiple
                // Pick a folder: webkitdirectory is in @types/react from 19.3.3 and directory in none, so both go as plain attributes, which
                // type-check on any version (a fresh public install took 19.3.3, where the old @ts-expect-error had nothing to expect).
                {...FOLDER_PICK}
                onChange={(e) => {
                  void uploadFolder(e.target.files);
                  e.target.value = "";
                }}
              />
            )}
            {/* Who it goes to and on which model, inside the box under a rule, as on the new-session screen: one box, not a box and a row. */}
            {!toolPick && inView !== ALL && <TeammateBoxPicker identity={ctx.identity} lane={lane} notify={notify} />}
            {toolPick && (
              <span className="send-pick">
                {/* Who it goes to: the agent, its state's ring, and how many others are here; pressed, everyone it can go to
                    (Arun, 2026-11-03: "coding agent | model (reasoning level)", with the Send to menu). */}
                {/* One agent here: one quiet pill, "Claude Code · Smart", opening the one picker of tool and model, as the new-session
                    box has it (audit CODE-14 A, Arun 2026-11-04: a grey two-part pill with a divider and two chevrons). */}
                {chipped ? (
                  <>
                    {/* One agent per thread (spec 31): its tool is the model picker's first half. Who it goes to only where there is a
                        choice still: a thread with several agents from before, or people here. */}
                    {whoChip && (
                    <AgentChip
                      face={
                        toPeople
                          ? { mark: <Icon name="message" size={14} />, name: "The people here" }
                          : chipAll
                            ? { mark: <Icon name="users" size={14} />, name: "Everyone" }
                            : { mark: <EngineMark tool={state.engines[lane]?.tool ?? ""} size={14} />, name: targetName(lane) }
                      }
                      agents={targets.map((id): ChipAgent => {
                        return {
                          id,
                          name: targetName(id),
                          mark: <EngineMark tool={state.engines[id]?.tool ?? ""} size={14} />,
                          ring: <StateRing state={sendRing(state, id, me.id)} />,
                          held: laneHeld(state, id),
                          on: !toPeople && !chipAll && id === lane,
                          now: agentState(state, id, me.id),
                          ...(targetSub(id) ? { title: targetSub(id) } : {}),
                          onSelect: () => (setToPeople(false), setToAll(false), onLane?.(id)),
                        };
                      })}
                      everyone={targets.length > 1 ? { on: chipAll, onSelect: () => (setToAll(true), setToPeople(false)) } : null}
                      people={others ? { on: toPeople, onSelect: () => (setToPeople(true), setToAll(false)) } : null}
                      onAdd={addItems().length ? (r) => setAddAt({ x: r.left, y: r.top }) : null}
                      open={whoOpen}
                      onOpen={setWhoOpen}
                      narrow={narrowBox()}
                    />
                    )}
                    {/* What it runs on: none for everyone or the people here, each agent keeping its own. */}
                    {!toPeople && !chipAll && chipModel && (
                      <>
                        {whoChip && <span className="achip-bar" aria-hidden="true" />}
                        <ModelChip
                          agent={{ name: `${targetName(lane)}`, mark: <EngineMark tool={state.engines[lane]?.tool ?? ""} size={12} /> }}
                          model={chipModel}
                          effort={effortChoice({ state, me, lane, send, notify })}
                          reach={slim ? null : chipReach}
                          {...(slim ? { tools: toolChoice } : {})}
                          {...(slim && !whoChip ? { tool: { mark: <EngineMark tool={state.engines[lane]?.tool ?? ""} size={14} />, name: state.engines[lane]?.tool ? ENGINE_NAMES[state.engines[lane]!.tool!] : "Friday Code" } } : {})}
                          accounts={laneAccounts}
                          open={chipOpen}
                          keys={chipKeys}
                          onOpen={(o) => {
                            setChipOpen(o);
                            // Opened with ⌘J from the box, closed: the box has the keyboard again.
                            if (!o && chipKeys) setTimeout(() => textarea.current?.focus(), 0);
                            if (!o) setChipKeys(false);
                          }}
                        />
                      </>
                    )}
                    {addAt && <ContextMenu at={addAt} items={addItems} onClose={() => setAddAt(null)} width={targetWidth} />}
                  </>
                ) : !locked && !naming && (targets.length > 1 || others > 0 || (!fridayIsHere && me.role === "owner" && !ctx.solo) || (!!ctx.onConnect && me.role !== "viewer")) ? (
                  <MenuButton className="send-to" label="Who it goes to" items={targetItems} width={targetWidth} maxHeight={300} above>
                    <SendToFace state={state} lane={lane} toPeople={toPeople} name={toPeople ? "The people here" : targetName(lane)} more={targets.length - 1} meId={me.id} />
                    <Icon name="chevronDown" size={13} className="menu-pill-caret" />
                  </MenuButton>
                ) : (
                  <span className="send-to still">
                    <SendToFace state={state} lane={lane} toPeople={toPeople} name={toPeople ? "The people here" : targetName(lane)} more={0} meId={me.id} />
                  </span>
                )}
                {mode !== "view" && !toPeople && !chipped && <span className="send-bar" aria-hidden="true" />}
            {/* The tool and model at the box's left, never at the right by the mic (Arun, 2026-11-27: "move the model picker thing
                to the left again"). */}
            {/* With the agent chip, a coding tool's model is in its menu; Friday Code's keeps its own pill beside it. */}
            {mode !== "view" && !toPeople && toolPick && !(chipped && (chipAll || chipModel)) && (
              <AgentSwitch
                modelOnly={!onePill}
                state={state}
                me={me}
                identity={ctx.identity}
                sid={sid}
                invite={invite}
                lane={lane}
                events={events}
                notify={notify}
                plan={ctx.plan}
                onFridayModel={(id) => send({ type: "settings.update", model: id })}
                onThinking={(t) => send({ type: "settings.update", thinking: t })}
                effort={effortChoice({ state, me, lane, send, notify })}
                accounts={laneAccounts}
                send={send}
                {...(ctx.onConnect ? { onSetup: ctx.onConnect } : {})}
              />
            )}
            {mode !== "view" && !toPeople && !chipped && !agentAndModelAreOne && !(state.options.team && mode === "suggest") && <LaneModelPill ctx={ctx} lane={lane} />}
            {/* Which of its accounts it runs as, for my own tool with more than one here (runner/accounts.ts). */}
            {/* In the picker's Account row when the picker is here (design D); its own pill otherwise. */}
            {mode !== "view" && !toPeople && !toolPick && <LaneAccountPill ctx={ctx} lane={lane} />}
            {/* Model and reasoning in one control, the same one the new session screen uses. Friday's models are for Friday Code: driving
                somebody's own Claude Code, Codex or Cursor, the model is theirs, and this pill would show a choice that changed nothing. */}
            {/* What it may do, the slim box's own picker beside the model (Plan, Manual, Full access, Freehand). */}
            {slim && chipReach && mode !== "view" && !toPeople && !chipAll && (
              <Suspense fallback={<span className="kit-mode-wait" aria-hidden="true" />}>
                <KitMode reach={chipReach} />
              </Suspense>
            )}
              </span>
            )}
            {/* Effort is a column of the agent picker for whoever steers the lane. Everybody else still sees the room's level
                here, read-only, so it isn't behind the view check. */}
            {!chipped && !(state.options.team && mode === "suggest") && (mode === "view" || !agentAndModelAreOne || !effortChoice({ state, me, lane, send, notify })) && <EffortPill state={state} me={me} lane={lane} send={send} notify={notify} />}
            {!slim && sandboxEl}
            {/* In the agent chip's menu now; the hosted edition keeps the pill for whose messages may run it how far. */}
            {mode !== "view" && !toPeople && toolPick && !(chipped && isLocal()) && !(slim && !!chipReach) && <ReachPill ctx={ctx} lane={lane} />}
            {/* A crew works toward a goal by running on its own (TeamControls.tsx), as the open-source edition's does. */}
          </PromptInputTools>
          <div className="flex items-center gap-1 composer-send">
            {liveHint && <span className="composer-live-hint">{liveHint}</span>}
            {/* The same send button everywhere — a message, a suggestion, the
                home composer. What it does mid-run is the quiet line beside it. */}
            {paused && !typed.trim() && mode !== "view" && (
              <button type="button" className="btn small composer-resume" onClick={() => void send({ type: "run.resume", ...(lane !== MAIN_LANE ? { lane } : {}) }).then((r) => !r.ok && notify(r.error ?? "Couldn't resume."))}>
                <PlayIcon className="size-3.5" />
                Resume
              </button>
            )}
            {stopAt && crewStops.length > 1 && (
              <ContextMenu
                at={stopAt}
                end
                width={200}
                onClose={() => setStopAt(null)}
                items={() => [
                  ...crewStops.map((l) => ({ label: `Stop ${agentNameFor(state, l)}`, icon: "stop" as const, onSelect: () => stopOf(l) })),
                  { label: `Stop all ${crewStops.length}`, icon: "stop" as const, danger: true, hint: sendNow.startsWith("⌘") ? "⌘." : "Ctrl+.", onSelect: () => crewStops.forEach(stopOf) },
                ]}
              />
            )}
            {(mode !== "view" || toPeople) && <VoiceButton v={voice} kind="prompt" />}
            {/* Stop only while the box holds nothing to send, a file included: with a screenshot dropped in and nothing typed, the
                button was Stop, so a press ended the run and sent nothing (the 2026-12-10 sweep). */}
            <WithAttachments>
              {(n) => stopMode && !n ? (
              <PromptInputSubmit
                type="button"
                status={allStopping ? "submitted" : "streaming"}
                disabled={allStopping}
                aria-label={allStopping ? "Stopping…" : stopLanes.length > 1 ? "Stop the agents' tasks" : stopLanes[0] === lane ? "Stop the agent's task" : `Stop ${stopName}'s task`}
                title={allStopping ? `Stopping ${stopName}…` : stopLanes.length > 1 ? "Stop every agent's task: each stays free for your next message" : `Stop ${stopName}'s task: it stays free for your next message, and anything queued goes next`}
                // The box keeps the keyboard: the Stop button turns into Send under the pointer, and the focus fell to the page's
                // body with it (2026-10-29 verify).
                onClick={(e) => {
                  if (crewStops.length > 1) {
                    const r = e.currentTarget.getBoundingClientRect();
                    return setStopAt({ x: r.right, y: r.top - 6 });
                  }
                  stopLanes.forEach(stopOf);
                  // This pane's own box, found from the button just pressed: the window's first box took the correction typed next.
                  const pressed = document.activeElement;
                  requestAnimationFrame(() => visibleComposer(pressed)?.focus());
                }}
              />
            ) : (
              // Files alone are a message (onSubmit sends them, and the server takes them): Send was off until something was typed
              // beside them (2026-10-28 QA; Arun: "TEST EVERYTHING… EVERY INTERACTION"). Not for an aside, which can't carry files.
              (() => {
                  const empty = !typed.trim() && (toPeople || !n);
                  return (
                    <>
                    <PromptInputSubmit
                      // The keyboard stays in the box: a click on Send moved it to the button, which then went grey or became Stop,
                      // and the next words typed went nowhere (2026-12-16 polish pass).
                      onMouseDown={(e) => e.preventDefault()}
                      status={busy ? "submitted" : undefined}
                      disabled={(mode === "view" && !toPeople) || busy || empty || cantRun}
                      aria-label={mode === "suggest" ? "Suggest" : interrupt ? "Send now" : "Send"}
                      title={cantRun ? "Nothing to run this on yet: pick one of your coding tools in the agent menu" : empty ? "Write something first" : mode === "suggest" ? "Suggest a redirect" : interrupt ? "Send now, cutting the current step short" : canInterrupt ? `Queue for the next step · ${sendNow} to send now` : "Send"}
                    >
                      {busy ? undefined : <ArrowUpIcon className="size-4" />}
                    </PromptInputSubmit>
                    </>
                  );
                })()
            )}
            </WithAttachments>
          </div>
        </PromptInputFooter>
      </PromptInput>
      {/* Never echoes the key. There is no way to send it: the agent would only get the placeholder. */}
      <div id="composer-key-notice" role="status" className="composer-key-notice">
        {keyNotice && (
          <>
            <p>
              This looks like a key. Friday hides keys from everyone in this session, the agent included, so it would get [secret hidden] instead. Put the key in .env on the computer running this agent and tell the agent the variable name, e.g. "use STRIPE_SECRET_KEY from .env".
            </p>
            <div className="composer-key-actions">
              <button
                type="button"
                className="btn small primary"
                autoFocus
                onClick={() => {
                  setKeyNotice(false);
                  textarea.current?.focus();
                }}
              >
                Edit
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  const el = textarea.current;
                  if (!el) return;
                  el.value = hideSecrets(el.value).text;
                  setTyped(el.value);
                  setKeyNotice(false);
                  el.form?.requestSubmit();
                }}
              >
                Send without it
              </button>
            </div>
          </>
        )}
      </div>
      </div>
    </div>
  );
}

/**
 * The + at the start of the box's row: attach files or photos, folders, crew work, and the stash (set a draft aside, bring one
 * back), drawn by the kit's menu (composer-menus.tsx). Here because it needs the box's form, which holds the attachments: ⌘U and
 * Attach open its file picker.
 */
function PlusMenu({ items, sid, box, stashed }: { items: (attach: () => void) => KitItem[]; sid: string; box: RefObject<HTMLTextAreaElement | null>; stashed: number }) {
  const att = usePromptInputAttachments();
  const open = useRef(att.openFileDialog);
  open.current = att.openFileDialog;
  useEffect(() => {
    const on = (ev: Event) => {
      const d = (ev as CustomEvent<{ id?: ComposerActionId; sid?: string; box?: HTMLTextAreaElement }>).detail;
      if (actionFor(d, sid, box.current) && d.id === COMPOSER_ACTIONS.attach) open.current();
    };
    addEventListener(COMPOSER_ACTION_EVENT, on);
    return () => removeEventListener(COMPOSER_ACTION_EVENT, on);
  }, [sid]);
  return (
    <Suspense fallback={<span className="cp-plus-wait" aria-hidden="true" />}>
      <KitPlus items={() => items(() => open.current())} stashed={stashed} />
    </Suspense>
  );
}
