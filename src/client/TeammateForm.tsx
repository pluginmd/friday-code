import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, EyeIcon, HandIcon, ZapIcon, FolderGit2Icon, PlusIcon, ShuffleIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EFFORT_LEVELS, ENGINE_MODEL_INFO, ENGINE_TOOLS, type EngineEffort, type EngineMode, type EngineTool } from "../types.js";
import { canRoute } from "./RouteWhy.js";
import { isLocal } from "./edition.js";
import type { MateTool, TeammateView } from "../teammates.js";
import { type CheckIn } from "../teammate-checkins.js";
import { api } from "./api.js";
import { hostApi, installedOn } from "./local.js";
import { MCP_CATALOG } from "./mcp-catalog.js";
import { NOT_HERE_YET, ServiceMark } from "./mcp-directory.js";
import { appsForJob, needsOf, type Conn } from "../mate-setup.js";
import { MenuButton, Picker, type MenuItem } from "./ui.js";
import { homeFolderCandidates } from "./home-folder.js";
import { recentProjects } from "./projects-api.js";
import { useComputers } from "./Computers.js";
import type { Identity } from "./storage.js";
import { ALL_COLOURS, distinctLook, pinnedColour, shapeSeed, teamColour as mascotColour, withColour } from "./teammate-block.js";
import { ACCESS } from "./team-status.js";
import { BudgetFields } from "./TeammateBudget.js";
import type { MateBudget } from "../team-budget.js";
import { listNames, modelLabel, team, LocalAccount, ROLES, Robot, TeammatePicker, editTeammate, folderLeaf, foldersOf, freeName, markOf, openTeammate, refreshTeam, setTeamTab, short, toolName, type MateCat } from "./Teammates.js";

/** The New agent page's form and a crew mate's Settings: split out of Teammates.tsx so it loads when one is opened, not with the app (audit 2026-12-13, P2-6). */
/**
 * An agent of the crew: made on the New agent page (App.tsx ?view=new-teammate) in four things, its face, name, coding tool and
 * instructions (Arun, 2026-11-13), or changed one category at a time in its Settings, a tab of its chat's side panel
 * (TeammatePage.tsx MateSettingsBody, `inline` and `only`). No dialog any more: Edit… opens its Settings (editTeammate).
 */
export function TeammateForm({ identity, editing, onClose = () => {}, inline, only, first }: {
  identity: Identity;
  editing: TeammateView | null;
  /** The New agent page's Cancel, and where it goes when the starter crew is made. */
  onClose?: () => void;
  /** Drawn in place, in a crew mate's Settings (TeammatePage.tsx), with Save changes; otherwise the New agent page. */
  inline?: boolean;
  /** Inline, one category of its settings only (the Settings panel's), or its face alone (its pencil). */
  only?: MateCat | "look";
  /** The first agent: nothing to cancel back to. */
  first?: boolean;
}) {
  const installed = installedOn(identity);
  const tools = useMemo(() => {
    const all = ENGINE_TOOLS.filter((x) => !installed || installed(x));
    return all.length ? all : [...ENGINE_TOOLS];
  }, [installed]);
  const [name, setName] = useState(editing?.name ?? "");
  // A new one's name when none is typed: one nobody on the crew has, from the suggestions' names, in a different order each time.
  const autoName = useMemo(() => (editing ? "" : freeName(Object.values(ROLES).flatMap((r) => r.names).sort(() => Math.random() - 0.5))), []); // eslint-disable-line react-hooks/exhaustive-deps
  // The rest of a new one (face, name, model, where it works) under More: the job is all that's asked.
  const [more, setMore] = useState(false);
  // The apps connected on this computer, for what its job's words give it (mate-setup.ts appsForJob).
  const [conns, setConns] = useState<Conn[] | null>(null);
  useEffect(() => {
    if (editing || inline || !isLocal()) return;
    void hostApi<{ servers: Conn[] }>(identity, "/api/runner/connections").then((l) => setConns(l.servers), () => setConns([]));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** The name a role template last filled in: the next template may change it, a typed one it leaves. */
  const templateName = useRef<string | null>(null);
  const [role, setRole] = useState(editing?.role ?? "");
  const [tool, setTool] = useState<MateTool>(editing?.tool ?? (tools.includes("claude") ? "claude" : tools[0]!));
  // Smart routing unless picked otherwise (routing.ts): each message on the model most likely to get it right for the least.
  const [model, setModel] = useState(editing ? (editing.model ?? "") : tool !== "friday" && canRoute(tool) ? "auto" : "");
  const [effort, setEffort] = useState<EngineEffort | null>(editing?.effort ?? null);
  // What it carries on with when its own tool runs out of usage: picked, or the other of Claude Code and Codex.
  const [backup, setBackup] = useState<EngineTool | "">(editing?.backup ?? "");
  // What it does by itself, on a schedule (teammates.ts CheckIn), in this computer's time zone.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [checkins, setCheckins] = useState<CheckIn[]>(editing?.checkins ?? []);
  // Its daily caps and hours (team-budget.ts): none unless set.
  const [budget, setBudget] = useState<MateBudget | null>(editing?.budget ?? null);
  // How far its tool may go (Arun, 2026-10-28: the critique's "Access, visible"): absent on an older record is full.
  const [mode, setMode] = useState<EngineMode>(editing?.mode ?? "full");
  // Which computer it runs on: this one, or another of yours linked now (Computers.tsx; Arun, 2026-10-30: "multi machine for
  // coding and crew").
  const computers = useComputers();
  const [machine, setMachine] = useState(editing?.machine ?? "");
  // Which of its tool's accounts it runs as, on this computer (LocalAccount) or the keeper's (CrewHosted.tsx HostedAccount): picked
  // by the person, never moved by Friday (Arun, 2026-11-02, from discussion #8: "an account per step", Personal and Work).
  const [account, setAccount] = useState(editing?.account ?? "");
  const [saved, setSaved] = useState(false);
  const [later, setLater] = useState("");
  const putCheckIn = (i: number, c: Partial<CheckIn>) => (setCheckErr(""), setCheckins((all) => all.map((x, j) => (j === i ? { ...x, ...c } : x))));
  const pickTool = (x: MateTool) => {
    setTool(x);
    // On its own model there is no level, backup or tool's model to keep: the picker gives the model (TeammatePicker).
    if (x === "friday") return setEffort(null);
    // Its backup can't be the tool it now runs on: back to automatic.
    if (backup === x) setBackup("");
    // A level is its tool's: another tool that doesn't take it starts on Auto.
    if (effort && !(EFFORT_LEVELS[x] ?? []).includes(effort)) setEffort(null);
    // A model is its tool's own: another tool starts on routing, or its own default.
    if (!ENGINE_MODEL_INFO[x].some((m) => m.id === model)) setModel(canRoute(x) ? "auto" : "");
  };
  const [folder, setFolder] = useState(editing?.folder ?? "");
  const [projects, setProjects] = useState<string[]>(editing ? foldersOf(editing) : []);
  // Which project a new one works in, asked as it is made (Arun, 2026-12-09: "I need this product to be so easy to use and navigate";
  // the audit's fix 8: a new agent worked in a folder of its own, and nothing said so). The project worked in last, by default; null
  // is its own folder.
  const recentHere = useMemo(() => (editing || !isLocal() ? [] : homeFolderCandidates(recentProjects(), 6)), [editing]);
  // Its own folder unless the person picks a project (Arun, 2026-12-12: "default this to its own folder"), or its job is code:
  // then the project worked in last (mate-setup.ts needsOf). Undefined until picked.
  const [worksIn, setWorksIn] = useState<string | null | undefined>(undefined);
  const whereNow = worksIn !== undefined ? worksIn : needsOf(role).code ? (recentHere[0] ?? null) : null;
  const [project, setProject] = useState("");
  const addProject = (raw = project) => {
    const add = raw.split(",").map((d) => d.trim()).filter((d) => d && !projects.includes(d));
    if (add.length) setProjects([...projects, ...new Set(add)]);
    setProject("");
  };
  // Its robot follows its name as it is typed, until one is shuffled to; a teammate being edited keeps the one it has.
  const [shuffled, setShuffled] = useState<string | null>(editing ? (editing.look ?? editing.name) : null);
  // In a colour of its own: none of the rest of the team's, while one is free (teammate-block.tsx distinctLook).
  const others = (team?.teammates ?? []).filter((m) => m.id !== editing?.id).map((m) => m.look ?? m.name);
  // A new one's from the second set of faces, with more shapes and colours (teammate-face.tsx "v2:"); one being edited keeps its own.
  const look = shuffled ?? distinctLook(`v2:${name.trim() || autoName || "Friday"}`, others);
  // A few to choose from, as a grid under its name (Arun, 2026-11-03: "add more mascot designs and colors too"); new ones on "More".
  const [picking, setPicking] = useState(false);
  const [deal, setDeal] = useState(0);
  const choices = useMemo(() => Array.from({ length: 12 }, (_, i) => `v2:${name.trim() || autoName || "Friday"}-${(deal * 12 + i).toString(36)}${Math.random().toString(36).slice(2, 4)}`), [deal, picking]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // What is wrong with the name, said on its field and the field focused, not at the dialog's foot below the fold (2026-10-27
  // audit: a name already taken was said at the bottom, far from Name). The same for a check-in left with nothing to ask.
  const [nameErr, setNameErr] = useState("");
  const [checkErr, setCheckErr] = useState("");
  // Its own ids: the Edit dialog over a teammate's Settings tab made a second form, and both had #tm-id-name, so the dialog's Name
  // label focused the field behind it (QA, 2026-10-28).
  const uid = useId();
  // What the form holds, to tell a change from none: Settings' "Save changes" was pressable with nothing changed (QA, 2026-10-28).
  const snap = JSON.stringify([name, role, tool, model, effort, backup, checkins, look, mode, projects, project.trim(), folder, budget, machine, account]);
  const firstSnap = useRef(snap);
  const changed = snap !== firstSnap.current;
  const keptName = (name.trim() || autoName).replace(/[^\p{L}\p{N} ._'-]+/gu, "").replace(/\s+/g, " ").trim();
  // Which check-in it is about: the error sits under that one, and it is focused and brought clear of the dialog's foot (QA,
  // 2026-10-28: the error was under the list, off screen, the field half under the footer, the focus left on "Add teammate").
  const [checkAt, setCheckAt] = useState(-1);
  const checkList = useRef<HTMLFieldSetElement | null>(null);
  const [checkFocus, setCheckFocus] = useState(0);
  const showCheckErr = (at: number, said: string) => {
    setCheckErr(said);
    setCheckAt(at);
    setCheckFocus((n) => n + 1);
  };
  // After the press that found it has finished with the focus (a click leaves it on the button it pressed).
  useEffect(() => {
    if (!checkFocus) return;
    const t = setTimeout(() => {
      const field = checkList.current?.querySelectorAll<HTMLInputElement>('.tm-checkin input[aria-label="What it is asked"]')[checkAt];
      field?.scrollIntoView({ block: "center" });
      field?.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(t);
  }, [checkFocus]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameField = useRef<HTMLInputElement | null>(null);
  // A project taken off, for a moment, to put back (2026-10-27 audit: its × took it away at once with no way back).
  const [tookOff, setTookOff] = useState<{ dir: string; at: number } | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setErr("");
    const asName = editing ? name : name.trim() || autoName;
    const clash = (team?.teammates ?? []).find((m) => m.id !== editing?.id && m.name.trim().toLowerCase() === asName.trim().toLowerCase());
    if (clash) {
      let said = `${clash.name} is already in your crew. Give this one another name.`;
      setNameErr(said);
      setMore(true);
      setTimeout(() => nameField.current?.focus(), 0);
      return;
    }
    const empty = checkins.findIndex((c) => !c.text.trim());
    if (empty >= 0) return showCheckErr(empty, "Say what this check-in asks, or take it away.");
    // The same ask at the same time twice is one ask said twice (QA, 2026-10-28: six identical ones were kept).
    const key = (c: CheckIn) => `${c.text.trim().toLowerCase()}|${c.every}|${c.every === "hourly" ? "" : c.at}|${c.every === "weekly" ? c.days.join(",") : ""}`;
    const twice = checkins.findIndex((c, i) => checkins.findIndex((x) => key(x) === key(c)) < i);
    if (twice >= 0) return showCheckErr(twice, "This check-in is the same as one above it. Change it, or take it away.");
    const noDay = checkins.findIndex((c) => c.every === "weekly" && !c.days.length);
    if (noDay >= 0) return showCheckErr(noDay, "Pick at least one day for this weekly check-in.");
    if (tool === "friday" && !model) {
      setErr("Set up a model of your own first, in Settings › Your models, then pick it under Runs on.");
      return;
    }
    setBusy(true);
    try {
      // What is still in the field counts too: typed, and saved without pressing Enter.
      const typed = project.trim() && !projects.includes(project.trim()) ? [...projects, project.trim()] : projects;
      // A new one's project first: the folder its chats run in (app.ts: its first project, else its own folder).
      const all = !editing && whereNow ? [whereNow, ...typed.filter((p) => p !== whereNow)] : typed;
      // A new one from its job: given the apps its words name at Read, those connected here, and the job as its first message.
      const fromJob = editing ? {} : { first: role.trim(), ...(conns && Object.keys(appsForJob(role, conns)).length ? { apps: appsForJob(role, conns) } : {}) };
      let body: Record<string, unknown> = { ...fromJob, name: asName, role, tool, model, effort: effort ?? "", backup, checkins, budget, look, mode, projects: all, machine, account: tool === "friday" || machine ? "" : account, ...(editing ? {} : folder.trim() ? { folder } : {}) };
      // Its folder is made for it on the keeper's computer; the account is the one picked there.
      const r = await api<{ restartLater?: string[]; made?: string; teammates?: TeammateView[] }>(identity, editing ? `/api/teammates/${editing.id}` : "/api/teammates", { method: editing ? "PATCH" : "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
      const now = await refreshTeam(identity);
      if (!editing) {
        // From the page, straight to them: the Crew, on the new teammate's own room. The server names the one it made (hosted) or
        // answers with the crew, the new one last (this computer's).
        const all = now?.teammates ?? r.teammates ?? [];
        const made = all.find((m) => m.id === r.made) ?? all.findLast((m) => m.name === keptName) ?? all.at(-1);
        setTeamTab(true);
        if (now && made) openTeammate(now, made.lane, (room) => dispatchEvent(new CustomEvent("friday:open-session", { detail: { sid: room.sid, invite: room.invite } })));
        else onClose();
        return;
      }
      // Busy somewhere: the change waits for that run's end there, and says so rather than cutting it short.
      const when = r.restartLater?.length ? `It applies in ${listNames(r.restartLater)} once their turn there ends.` : "";
      setLater(when);
      firstSnap.current = snap;
      if (inline) setSaved(true);
      else {
        // The dialog goes as it saves, so what waits for a turn to end is said after it, as the Settings tab says it (QA, 2026-10-28).
        if (editing && when) dispatchEvent(new CustomEvent("friday:notice", { detail: `${name.trim() || editing.name} is saved. ${when}` }));
        onClose();
      }
    } catch (x) {
      const message = (x as Error).message;
      // The server's word on the name (taken, too long) belongs on the name.
      if (/\bname\b/i.test(message)) {
        setNameErr(message);
        setMore(true);
        setTimeout(() => nameField.current?.focus(), 0);
      } else setErr(message);
    } finally {
      setBusy(false);
    }
  };
  const toolChanged = !!editing && editing.tool !== tool;
  // A role to start from, for a first teammate or a fifth: its standing instructions, a check-in and how far it may go (Arun,
  // 2026-10-28: the critique's "role templates in the New teammate dialog").
  const useTemplate = (k: keyof typeof ROLES) => {
    const r = ROLES[k];
    setRole(r.role);
    setMode(r.mode);
    setCheckins(r.checkin ? [{ id: `c${Date.now().toString(36)}`, text: r.checkin, every: r.every ?? "weekdays", at: "09:00", days: r.days ?? [], tz: zone }] : []);
    // A name a template gave follows the next template too; one the person typed stays (2026-10-28 QA: QA then Lead kept "Vera").
    if (!name.trim() || name === templateName.current) setName((templateName.current = freeName(r.names)));
  };
  /** Access as one Tab stop, its choices moved between with the arrow keys, as radios are (2026-10-28 QA). */
  const MODES = ["plan", "edits", "full"] as const;
  const accessKey = (e: ReactKeyboardEvent<HTMLButtonElement>, k: (typeof MODES)[number]) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = MODES[(MODES.indexOf(k) + step + MODES.length) % MODES.length]!;
    setMode(next);
    setSaved(false);
    (e.currentTarget.parentElement?.querySelector(`[data-mode="${next}"]`) as HTMLElement | null)?.focus();
  };
  // The form in parts (Arun, 2026-11-13: "broken up into categories kinda like how the settings page is"): a crew mate's Settings
  // panel shows one category at a time (TeammatePage.tsx MateSettingsBody); New agent is the four things only, below.
  const who = (
    <>
      {/* Who it is, as a tray: its block on a tile of its own, its tool in the tile's corner, and its name beside it with the
          shuffle on the name's line, so nothing sits over the block (Arun, 2026-10-27: "design this better and better space"). */}
      <div className="tm-id">
        <div className="tm-id-face">
          <Robot seed={look} tool={markOf(tool)} size={58} status="idle" />
        </div>
        <div className="tm-field tm-id-name">
          <div className="tm-id-label">
            <label htmlFor={`${uid}-name`}>Name</label>
            <span className="tm-look-acts">
              <button type="button" className="tm-shuffle" aria-expanded={picking} onClick={() => setPicking((p) => !p)} title="Choose its face">
                Pick a look
              </button>
              <button type="button" className="tm-shuffle" onClick={() => setShuffled(distinctLook(`v2:${name.trim() || "Friday"}-${Math.random().toString(36).slice(2, 7)}`, [...others, look]))} title="Another look for it">
                <ShuffleIcon className="size-3.5" />
                Shuffle
              </button>
            </span>
          </div>
          {/* Not focused on a teammate's Settings tab, where it scrolled their header away (QA, 2026-10-28). */}
          <Input ref={nameField} id={`${uid}-name`} autoFocus={!inline} value={name} maxLength={40} placeholder="A name, like Rio" aria-invalid={!!nameErr} aria-describedby={nameErr ? `${uid}-name-err` : keptName !== name.trim() ? `${uid}-name-kept` : undefined} onChange={(e) => (setName(e.target.value), setNameErr(""))} />
          {nameErr ? (
            <p id={`${uid}-name-err`} role="alert" className="tm-err">
              {nameErr}
            </p>
          ) : (
            // What the server keeps of a name, said as it is typed: an emoji went without a word ("Zoë 🚀 测试" saved as "Zoë
            // 测试"; QA, 2026-10-28).
            keptName !== name.trim() && (
              <p id={`${uid}-name-kept`} className="tm-name-kept" role="status">
                A name keeps letters, numbers, spaces and . _ ' - only: it's saved as “{keptName || "Agent"}”.
              </p>
            )
          )}
        </div>
      </div>
      {picking && (
        <div className="tm-looks" role="radiogroup" aria-label="Its face">
          {choices.map((s) => (
            <button key={s} type="button" role="radio" aria-checked={s === look} className="tm-look" onClick={() => (setShuffled(s), setPicking(false))} title="This face">
              <Robot seed={s} size={40} status="idle" />
            </button>
          ))}
          <button type="button" className="tm-look tm-look-more" onClick={() => setDeal((d) => d + 1)} title="Twelve more">
            <ShuffleIcon className="size-4" />
            <span>More</span>
          </button>
        </div>
      )}
      <label className="tm-field">
        {/* Its instructions, as people call them (Arun, 2026-11-13: "the coding tool it will use, and its instructions"). */}
        <span>Instructions</span>
        {/* An example, plainly one, naming nobody on the team (2026-10-27 audit: it read as filled in, and named Kit). */}
        <Textarea value={role} maxLength={4000} rows={4} placeholder="e.g. Writes our release notes and keeps the changelog. Short, clear, no hype." onChange={(e) => setRole(e.target.value)} />
        <small>What it does and how, read with every turn.</small>
      </label>
    </>
  );
  const toolPart = (
    <>
      <div className="tm-field">
        <span>Runs on</span>
        {/* Its own class: "tm-runs" is the activity list's tray, and drew a box around the picker (Arun, 2026-10-28: "look for
            like the little details and designs too like that agent box thing"). */}
        <div className="tm-runs-on">
          <TeammatePicker identity={identity} tool={tool} model={model} effort={effort} onEffort={setEffort} onChange={(t, m) => (pickTool(t), setModel(m))} {...(isLocal() ? {} : { runsOn: machine })} />
        </div>
        {/* On one of the person's own models: Friday Code runs it, with no tool's model, effort or backup to set. */}
        {tool === "friday" ? (
          <small>
            {model ? (
              `Friday Code runs it on ${modelLabel(tool, model)}, on your key or your computer. No usage limits of a coding tool's, so no backup: if the model's server stops answering, it says so.`
            ) : (
              // A press away, not a path to find (2026-10-28 QA).
              <>
                Pick one of your models above, or{" "}
                <button type="button" className="link-btn" onClick={() => dispatchEvent(new CustomEvent("friday:settings", { detail: { tab: "own-models" } }))}>
                  add one in Settings
                </button>
                .
              </>
            )}
          </small>
        ) : inline ? null : (
        // Out of usage, it carries on with its fallbacks, in their order: set under its Model, in its profile (TeammatePage.tsx), where they are listed right under this.
        <small>Out of usage, {name.trim() || "it"} carries on with its fallbacks: its Model, in its profile, sets their order and whether it asks you first.</small>
        )}
        {toolChanged && (
          <p className="tm-note" role="status">
            <TriangleAlertIcon className="size-3.5" />A new {tool === "friday" || editing!.tool === "friday" ? "model" : "tool"} starts a new conversation: it won't remember what it said on {toolName(editing!.tool)}.
          </p>
        )}
      </div>
    </>
  );
  const machinePart = (
    <>
      {isLocal() && !machine && tool !== "friday" && <LocalAccount identity={identity} tool={tool} value={account} onChange={setAccount} />}
      {isLocal() && (computers.length > 0 || !!machine) && (
        <label className="tm-row-field">
          <span className="tm-row-label">Runs on</span>
          <span className="tm-row-input">
            <Picker className="tm-select" value={machine} label="Runs on" onChange={setMachine} options={[{ value: "", label: "This computer" }, ...computers.map((c) => ({ value: c.id, label: c.label, ...(c.detail ? { hint: c.detail } : {}) })), ...(machine && !computers.some((c) => c.id === machine) ? [{ value: machine, label: "Your other computer", hint: "not connected now" }] : [])]} />
            <small>{machine ? `Its coding tool, its own folder (~/Friday/teammates/${name.trim() || "Name"}) and the folders it works in are on that computer.` : "Its coding tool and its folders are on this computer."}</small>
          </span>
        </label>
      )}
    </>
  );
  const accessPart = (
    <>
      <fieldset className="tm-where tm-access">
        <legend>Access</legend>
        <div className="tm-access-opts" role="radiogroup" aria-label="Access">
          {MODES.map((k) => (
            <button key={k} type="button" role="radio" aria-checked={mode === k} tabIndex={mode === k ? 0 : -1} className="tm-access-opt" data-mode={k} onClick={() => (setMode(k), setSaved(false))} onKeyDown={(e) => accessKey(e, k)}>
              <span className="tm-access-icon" aria-hidden="true">{k === "plan" ? <EyeIcon /> : k === "edits" ? <HandIcon /> : <ZapIcon />}</span>
              <span className="tm-access-text">
                <span className="tm-access-name">{ACCESS[k].label}</span>
                <span className="tm-access-blurb">{ACCESS[k].blurb}</span>
              </span>
              <span className="tm-access-radio" aria-hidden="true" />
            </button>
          ))}
        </div>
        <small className="tm-checkin-note">Applies in {[editing?.folder ? short(editing.folder) : "their own folder", ...projects.map(short)].join(", ")}.</small>
      </fieldset>
    </>
  );
  const how = (
    <>
      {toolPart}
      {machinePart}
      {accessPart}
    </>
  );
  const checkNote = "Asked in the Crew room on schedule. With nothing new, they stay quiet.";
  const checkRows = (
    <>
      {checkins.map((c, i) => (
        <div key={c.id} className="tm-checkin">
          <Input value={c.text} maxLength={2000} placeholder="What to ask it" aria-invalid={!!checkErr && checkAt === i} aria-describedby={checkErr && checkAt === i ? `${uid}-checkin-err` : undefined} onChange={(e) => (putCheckIn(i, { text: e.target.value }), setCheckErr(""))} aria-label="What it is asked" />
          <div className="tm-checkin-when">
            <Picker<CheckIn["every"]> className="tm-select" value={c.every} label="How often" onChange={(every) => putCheckIn(i, { every })} options={[{ value: "hourly", label: "Every hour" }, { value: "daily", label: "Every day" }, { value: "weekdays", label: "Every weekday" }, { value: "weekly", label: "Every week" }]} />
            {c.every === "weekly" && (
              <span className="tm-days" role="group" aria-label="Days">
                {["S", "M", "T", "W", "T", "F", "S"].map((d, n) => (
                  <button key={n} type="button" aria-pressed={c.days.includes(n)} onClick={() => putCheckIn(i, { days: c.days.includes(n) ? c.days.filter((x) => x !== n) : [...c.days, n].sort() })}>
                    {d}
                  </button>
                ))}
              </span>
            )}
            {c.every !== "hourly" && <Input type="time" className="tm-time" value={c.at} aria-label="At" onChange={(e) => putCheckIn(i, { at: e.target.value || "09:00" })} />}
            <button type="button" className="tm-checkin-x" aria-label="Remove this check-in" title="Remove" onClick={() => (setCheckins((all) => all.filter((_, j) => j !== i)), setCheckErr(""))}>
              <XIcon className="size-3.5" />
            </button>
          </div>
          {checkErr && checkAt === i && (
            <p role="alert" id={`${uid}-checkin-err`} className="tm-err">
              {checkErr}
            </p>
          )}
        </div>
      ))}
      {checkins.length < 6 && (
        // A real first ask, there to keep or change: the example used to be a placeholder, which looked filled in and was
        // dropped on save as empty (2026-10-27 audit).
        <button type="button" className="tm-chip add tm-checkin-add" onClick={() => setCheckins((all) => [...all, { id: `c${Date.now().toString(36)}`, text: "Stand-up: what you did, what's next, what blocks you", every: "weekdays", at: "09:00", days: [], tz: zone }])}>
          <PlusIcon className="size-3" />
          Add a check-in
        </button>
      )}
    </>
  );
  const budgetFields = <BudgetFields value={budget} onChange={(b) => (setBudget(b), setSaved(false))} tool={tool} model={model} />;
  const whereRows = (
    <>
      {(isLocal() || editing) && (
      <label className="tm-row-field">
        <span className="tm-row-label">Folder</span>
        <span className="tm-row-input">
          {editing ? (
            <span className="tm-path" title={editing.folder}>
              {short(editing.folder)}
            </span>
          ) : (
            <Input value={folder} placeholder={`~/Friday/teammates/${name.trim() || "Name"}`} onChange={(e) => setFolder(e.target.value)} />
          )}
          <small>{editing ? (isLocal() ? "Where they keep their notes and what they make." : "On your computer: where they keep their notes and what they make.") : "Their own, made for them. Leave it for the default."}</small>
        </span>
      </label>
      )}
      <label className="tm-row-field">
        <span className="tm-row-label">Projects</span>
        <span className="tm-row-input">
          {projects.length > 0 && (
            <span className="tm-chips">
              {projects.map((d) => (
                <span key={d} className="tm-chip" title={d}>
                  <FolderGit2Icon className="size-3" />
                  {short(d)}
                  <button type="button" aria-label={`Take ${short(d)} away`} onClick={() => (setProjects(projects.filter((x) => x !== d)), setTookOff({ dir: d, at: projects.indexOf(d) }))}>
                    <XIcon className="size-3" />
                  </button>
                </span>
              ))}
            </span>
          )}
          <Input
            value={project}
            placeholder="~/code/site, then Enter"
            aria-label="Add a folder or repo"
            onChange={(e) => (e.target.value.includes(",") ? addProject(e.target.value) : setProject(e.target.value))}
            onBlur={() => project.trim() && addProject()}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              addProject();
            }}
          />
          {tookOff && !projects.includes(tookOff.dir) && (
            <span className="tm-undo" role="status">
              Took {short(tookOff.dir)} away.{" "}
              <button type="button" className="tm-undo-btn" onClick={() => (setProjects((p) => [...p.slice(0, tookOff.at), tookOff.dir, ...p.slice(tookOff.at)]), setTookOff(null))}>
                Undo
              </button>
            </span>
          )}
          <small>Optional</small>
        </span>
      </label>
    </>
  );
  const errLine = err && (
    <p role="alert" className="tm-err">
      {err}
    </p>
  );
  const colourAt = pinnedColour(look) ?? Math.max(0, ALL_COLOURS.indexOf(mascotColour(look)));
  const pinned = (seed: string) => withColour(seed, colourAt);
  // Its face alone, from the pencil on its settings (Arun, 2026-11-15, the reference's face with a pencil): the colours and the
  // shapes as New agent has them.
  const lookPart = (
    <div className="nag msd-look">
      <div className="nag-face" aria-hidden="true">
        <Robot seed={look} size={64} status="idle" />
      </div>
      <div className="nag-colours" role="radiogroup" aria-label="Colour">
        {ALL_COLOURS.map((c, i) => (
          <button key={c} type="button" role="radio" aria-checked={i === colourAt} aria-label={`Colour ${i + 1}`} className="nag-colour" style={{ background: c }} onClick={() => (setShuffled(withColour(look, i)), setSaved(false))} />
        ))}
      </div>
      <div className="nag-shapes" role="radiogroup" aria-label="Its face">
        {choices.map((sd) => (
          <button key={sd} type="button" role="radio" aria-checked={shapeSeed(look) === sd} className="nag-shape" onClick={() => (setShuffled(pinned(sd)), setSaved(false))} title="This face">
            <Robot seed={pinned(sd)} size={30} status="idle" />
          </button>
        ))}
        <button type="button" className="nag-shape nag-more" onClick={() => setDeal((d) => d + 1)} title="More faces" aria-label="More faces">
          <ShuffleIcon className="size-4" />
        </button>
      </div>
    </div>
  );
  if (inline)
    return (
      <form onSubmit={(e) => void save(e)} className="tm-form tm-form-inline" data-cat={only} onChange={() => setSaved(false)}>
        {only === "look" && lookPart}
        {(!only || only === "profile") && who}
        {only ? (only === "tool" ? toolPart : only === "computer" ? machinePart : only === "access" ? accessPart : null) : how}
        {(!only || only === "checkins") && (
          <fieldset className="tm-where tm-checkins" ref={checkList}>
            {!only && <legend>Check-ins</legend>}
            {checkRows}
            <small className="tm-checkin-note">{checkNote}</small>
          </fieldset>
        )}
        {(!only || only === "budget") && budgetFields}
        {(!only || only === "where") && (
          <fieldset className="tm-where">
            {!only && <legend>Where they work</legend>}
            {whereRows}
          </fieldset>
        )}
        {errLine}
        <div className="tm-inline-foot">
          {saved && (
            <span className="tm-saved" role="status">
              <CheckIcon className="size-3.5" /> Saved. {later || "It applies from their next turn."}
            </span>
          )}
          <Button type="submit" disabled={busy || !name.trim() || !changed}>
            {busy ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </form>
    );
  const plan = needsOf(role);
  const planApps = plan.apps.map((id) => {
    const conn = (conns ?? []).find((c) => c.catalog === id && c.enabled !== false);
    return { id, name: MCP_CATALOG.find((e) => e.id === id)?.name ?? id, on: !!conn, here: !(isLocal() && NOT_HERE_YET.has(id)) };
  });
  return (
    <div className="page nag-page px-6! max-[640px]:px-4!">
      {/* As the Agents page's head (agents-page.css .ap-head): where you are, what this is for, and the way back (Arun, 2026-11-15:
          "also fix this header design too please"). */}
      <header className="nag-head">
        {!first && (
          <button type="button" className="nag-crumb" onClick={onClose}>
            Crew
          </button>
        )}
        {!first && <ChevronRightIcon className="nag-crumb-sep" aria-hidden="true" />}
        <h1>{first ? "Your first agent" : "New agent"}</h1>
        {!first && (
          <button type="button" className="nag-cancel" onClick={onClose}>
            <XIcon aria-hidden="true" />
            Cancel
          </button>
        )}
      </header>
      {/* One box (Arun, 2026-12-16: "so easy to use and setup"): what it's for is the only thing asked. Its name and face are
          picked for it, its model and where it works are today's defaults, all under More; its job's words give it its apps
          and, for code, the project worked in last (mate-setup.ts). The sentence is its first message too (app.ts addTeammate). */}
      <form className="nag" onSubmit={(e) => void save(e)} aria-label="New agent">
        <label className="nag-field nag-job">
          <span>What do you want done?</span>
          <Textarea autoFocus value={role} maxLength={4000} rows={3} placeholder="e.g. Every morning, sum up new GitHub issues" onChange={(e) => setRole(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && (e.preventDefault(), e.currentTarget.form?.requestSubmit())} />
        </label>
        {(planApps.length > 0 || whereNow) && (
          <p className="nag-plan" role="status">
            {planApps.map((a) => (
              <span key={a.id} className="nag-plan-item" data-off={a.on ? undefined : ""} title={a.on ? `${a.name} is given to it to read` : a.here ? `${a.name} isn't connected yet: it'll ask in its chat` : `${a.name} isn't available in this edition yet`}>
                <ServiceIcon id={a.id} />
                {a.name}
                {a.on ? "" : <span className="nag-plan-off">{a.here ? "not connected" : "not in this edition"}</span>}
              </span>
            ))}
            {whereNow && (
              <span className="nag-plan-item" title={whereNow}>
                <FolderGit2Icon className="size-3.5" aria-hidden="true" />
                {folderLeaf(whereNow)}
              </span>
            )}
          </p>
        )}
        <div className="nag-who">
          <Robot seed={look} size={32} status="idle" />
          <span className="nag-who-name">{(keptName || "Agent").slice(0, 40)}</span>
          <button type="button" className="nag-more-btn" aria-expanded={more} onClick={() => setMore((x) => !x)}>
            More
            <ChevronDownIcon className="size-3.5" aria-hidden="true" />
          </button>
        </div>
        {more && (
          <div className="nag-extra">
            <div className="nag-colours" role="radiogroup" aria-label="Colour">
              {ALL_COLOURS.map((c, i) => (
                <button key={c} type="button" role="radio" aria-checked={i === colourAt} aria-label={`Colour ${i + 1}`} className="nag-colour" style={{ background: c }} onClick={() => setShuffled(withColour(look, i))} />
              ))}
            </div>
            <div className="nag-shapes" role="radiogroup" aria-label="Its face">
              {choices.map((sd) => (
                <button key={sd} type="button" role="radio" aria-checked={shapeSeed(look) === sd} className="nag-shape" onClick={() => setShuffled(pinned(sd))} title="This face">
                  <Robot seed={pinned(sd)} size={30} status="idle" />
                </button>
              ))}
              <button type="button" className="nag-shape nag-more" onClick={() => setDeal((d) => d + 1)} title="More faces" aria-label="More faces">
                <ShuffleIcon className="size-4" />
              </button>
            </div>
            <div className="nag-field">
              <label htmlFor={`${uid}-name`}>Name</label>
              <Input ref={nameField} id={`${uid}-name`} value={name} maxLength={40} placeholder={autoName} aria-invalid={!!nameErr} aria-describedby={nameErr ? `${uid}-name-err` : undefined} onChange={(e) => (setName(e.target.value), setNameErr(""))} />
            </div>
            <div className="nag-row">
              <span>Model</span>
              <TeammatePicker identity={identity} tool={tool} model={model} effort={effort} onEffort={setEffort} onChange={(t, m) => (pickTool(t), setModel(m))} {...(isLocal() ? {} : { runsOn: machine })} />
            </div>
            {/* Where it works: a project you worked in lately, or a folder of its own (fix 8). Changed later in its profile's Where it works. */}
            {recentHere.length > 0 && (
              <div className="nag-row">
                <span>Works in</span>
                <MenuButton
                  className="menu-pill agent-pill nag-where"
                  label={`Works in ${whereNow ? folderLeaf(whereNow) : "its own folder"}. Change where it works`}
                  text={whereNow ? folderLeaf(whereNow) : "Its own folder"}
                  mark={<FolderGit2Icon className="size-3.5" />}
                  width={280}
                  items={() => [
                    { heading: "Works in" },
                    ...recentHere.map((p): MenuItem => ({ label: folderLeaf(p), sub: p, icon: "folder", checked: whereNow === p, onSelect: () => setWorksIn(p) })),
                    { label: "Its own folder", sub: `~/Friday/teammates/${keptName || "its name"}`, icon: "folderPlus", checked: !whereNow, onSelect: () => setWorksIn(null) },
                  ]}
                />
              </div>
            )}
          </div>
        )}
        {nameErr ? (
          <p id={`${uid}-name-err`} role="alert" className="tm-err">
            {nameErr}
          </p>
        ) : (
          more &&
          keptName !== (name.trim() || autoName) && (
            <p className="tm-name-kept" role="status">
              Saved as “{keptName || "Agent"}”.
            </p>
          )
        )}
        {errLine}
        <div className="nag-acts">
          <Button type="submit" disabled={busy || !role.trim()}>
            {busy ? "Creating…" : "Create agent"}
          </Button>
        </div>
      </form>
      <section className="nag-sugg" aria-label="Suggestions">
        <h2>Suggestions</h2>
        <div className="nag-cards">
          {(Object.keys(ROLES) as (keyof typeof ROLES)[]).map((k) => (
            <button key={k} type="button" className="nag-card" aria-pressed={role === ROLES[k].role} onClick={() => useTemplate(k)}>
              <Robot seed={`v2:${k}`} size={40} status="idle" />
              <span>
                <b>{k}</b>
                <small>{ROLES[k].blurb}</small>
              </span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

/** A directory entry's mark, small, by its id. */
function ServiceIcon({ id }: { id: string }) {
  const e = MCP_CATALOG.find((x) => x.id === id);
  return e ? <ServiceMark entry={e} size={12} tile={16} /> : null;
}

/** Roles to start a teammate from: standing instructions, a check-in, how far it may go, and names it might take. */
