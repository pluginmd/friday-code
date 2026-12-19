import { useEffect, useRef, useState, type ReactNode } from "react";
import { MenuButton, Picker, relTime } from "./ui.js";
import { CopyMark } from "./SettingsOutside.js";
import { SettingsRow } from "@/components/dass";
import { Icon } from "./icons.js";
import { SetDialog, SetMore, SetRow, Status } from "./settings/kit.js";
import { Button, Choice } from "./settings-kit.js";
import { call, versions, type LinkedComputer, type State } from "./Computers.js";
import { MachinesMap } from "./MachinesMap.js";
import { NearbyLink } from "./NearbyAdd.js";
import "./computer-setup.css";
import "./add-computer.css";
import { useHosts, type HostView } from "./hosts.js";
import { sshTarget } from "./computer-setup.js";
import { JoinProgress, useJoinSetup, HostAdd, HostRow, useHostSetup } from "./HostsSettings.js";

// Settings › Computer › Your computers, apart from Computers.tsx: the new session's Runs on line and the Crew draw RunsOn and
// useComputers with the first screen, and this page (about 15 KB) only loads with Settings, or when Runs on › Add a computer… opens.

/** Settings › Computer › Your computers. */
/** How a computer is added (add-computer.ts): over SSH, with one command pasted there, or in its own Friday app. */
type AddHow = "nearby" | "ssh" | "command" | "app";
/** The four ways, as the Add a computer dialog offers them: what each is for, not only its name (2026-12-17 redesign). */
const ADD_WAYS: { value: AddHow; label: string; hint: string; icon: "monitor" | "server" | "terminal" | "link" }[] = [
  { value: "nearby", label: "Nearby", hint: "On this Wi-Fi", icon: "monitor" },
  { value: "ssh", label: "SSH", hint: "A VM or server", icon: "server" },
  { value: "command", label: "Command", hint: "In a terminal", icon: "terminal" },
  { value: "app", label: "Link", hint: "Into Friday there", icon: "link" },
];

/** The ways to link, as cards with what each is for. Arrow keys move between them (a radio group). */
function AddWays({ value, onChange, disabled }: { value: AddHow; onChange: (w: AddHow) => void; disabled?: boolean }) {
  const keys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = ADD_WAYS.findIndex((w) => w.value === value);
    const next = ADD_WAYS[(at + step + ADD_WAYS.length) % ADD_WAYS.length]!;
    onChange(next.value);
    requestAnimationFrame(() => (e.currentTarget?.querySelector<HTMLButtonElement>(`[data-way="${next.value}"]`) ?? document.querySelector<HTMLButtonElement>(`.add-ways [data-way="${next.value}"]`))?.focus());
  };
  return (
    <div className="add-ways" role="radiogroup" aria-label="How it links" onKeyDown={keys}>
      {ADD_WAYS.map((w) => (
        <button key={w.value} type="button" role="radio" data-way={w.value} aria-checked={w.value === value} tabIndex={w.value === value ? 0 : -1} disabled={disabled} className="add-way" onClick={() => onChange(w.value)}>
          <Icon name={w.icon} size={16} />
          <span className="add-way-label">{w.label}</span>
          <span className="add-way-hint">{w.hint}</span>
        </button>
      ))}
    </div>
  );
}

/** Numbered steps, the same in every way. */
const Steps = ({ children }: { children: ReactNode[] }) => (
  <ol className="add-steps">
    {children.map((c, i) => (
      <li key={i}>
        <span className="add-step-n" aria-hidden="true">{i + 1}</span>
        <span>{c}</span>
      </li>
    ))}
  </ol>
);

const ADD_HOW: [AddHow, string][] = [
  ["nearby", "Nearby"],
  ["ssh", "SSH"],
  ["command", "Command"],
  ["app", "Link"],
];

/** This computer, in a sentence: "this Mac", "this PC". */
const thisOne = (): string => (/Mac/i.test(navigator.platform) ? "this Mac" : /Win/i.test(navigator.platform) ? "this PC" : "this computer");

/**
 * The first thing Add a computer asks (Arun, 2026-11-26: "what is the difference between like the host and other computers??? can
 * we somehow combine them"): what the machine is for, said by what happens when this one sleeps. Help it lends its coding tools
 * to sessions started here (a linked computer); Run on its own is a Friday of its own there (a host, local/hosts.ts).
 */
function AddChoice({ value, onPick }: { value: "help" | "own" | null; onPick: (v: "help" | "own") => void }) {
  const me = thisOne();
  const card = (v: "help" | "own", title: string, hint: string, foot: string) => (
    <button type="button" role="radio" aria-checked={value === v} className={`computers-choice${value === v ? " on" : ""}`} onClick={() => onPick(v)}>
      <span className="computers-choice-mark" aria-hidden />
      <span className="computers-choice-text">
        <span className="computers-choice-title">{title}</span>
        <span className="computers-choice-hint">{hint}</span>
        <span className="computers-choice-foot">{foot}</span>
      </span>
    </button>
  );
  return (
    <div className="computers-choices" role="radiogroup" aria-label="What it's for">
      {card("help", `Help ${me}`, `Use another computer’s tools for threads you start here.`, `Pauses when ${me} sleeps`)}
      {card("own", "Run on its own", "Run Friday on a Mac, Linux server or VM over SSH.", `Runs while the host is awake`)}
    </div>
  );
}

export function ComputersSettings({ adding = false, onDone }: { /** Opened from Runs on › Add a computer: only the adding, started at once. */ adding?: boolean; onDone?: () => void } = {}) {
  const [state, setState] = useState<State | null>(null);
  const [link, setLink] = useState<{ link: string; until: number; unix?: string; windows?: string } | null>(null);
  /** Adding one: how, the host typed or picked, the hosts in ~/.ssh/config, and how setting it up went. */
  const [how, setHow] = useState<AddHow | null>(null);
  const [host, setHost] = useState("");
  const [hosts, setHosts] = useState<string[]>([]);
  const setting = useJoinSetup();
  const address = sshTarget(host);
  const [linkState, setLinkState] = useState<"loading" | "expired" | "failed" | null>(null);
  const request = useRef(0);
  const [shell, setShell] = useState<"unix" | "windows">(() => (/Win/.test(navigator.platform) ? "windows" : "unix"));
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [typing, setTyping] = useState(false);
  /** The machines that run on their own (hosts), and the one being set up there. */
  const hostsNow = useHosts(5_000);
  const setup = useHostSetup(hostsNow.reload);
  /** Add a computer in Settings asks what it's for first (AddChoice), when hosts can be added here; the dialog only links. */
  const [choosing, setChoosing] = useState(false);
  const [pick, setPick] = useState<"help" | "own" | null>(null);
  // Desktop's host list only contains running hosts. Fetch aliases when either SSH form opens.
  const needsAliases = how === "ssh" || pick === "own";
  useEffect(() => {
    if (!needsAliases) return;
    let live = true;
    void call<{ hosts: string[] }>("/api/computers/hosts").then((r) => {
      if (live) setHosts(r.hosts);
    }, () => {}); // Typing an address still works.
    return () => { live = false; };
  }, [needsAliases]);
  const [hostSaid, setHostSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [readError, setReadError] = useState("");
  const read = () => void call<State>("/api/computers").then((data) => {
    setState(data);
    setReadError("");
  }, (e: Error) => setReadError(e.message));
  useEffect(() => {
    if (setting.job?.done) read();
  }, [setting.job]);
  useEffect(() => {
    read();
    const t = setInterval(read, 5_000);
    return () => clearInterval(t);
  }, []);
  /** Remove asked of one that has teammates or sessions on it: what runs there, to move or leave (2026-11-04 linking test). */
  const [removing, setRemoving] = useState<{ id: string; name: string; teammates: { id: string; name: string }[]; sessions: number } | null>(null);
  /** One being called something else, and what is typed. */
  const [naming, setNaming] = useState<{ id: string; name: string } | null>(null);
  /** The one that linked while adding was open: the panel says so and offers Done, not Cancel. */
  const [linked, setLinked] = useState("");
  // A computer paired with the link on screen: it has done its work. Linked anew, or one paired again in its old row's place.
  const ids = (state?.computers ?? []).map((c) => c.id).join(" ");
  const [had, setHad] = useState<string | null>(null);
  useEffect(() => {
    if (had !== null && state) {
      const fresh = state.computers.find((c) => !had.split(" ").includes(c.id));
      if (fresh) (setLink(null), how && setLinked(fresh.name));
    }
    setHad(ids);
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!link) return;
    const t = setTimeout(() => { setLink(null); setLinkState("expired"); }, Math.max(0, link.until - Date.now()));
    return () => clearTimeout(t);
  }, [link]);
  // Opened to add one (RunsOn): straight to its first way, as Settings' Add a computer button does, once the list is read.
  const started = useRef(false);
  const addNow = useRef<(way: AddHow) => void>(() => {});
  useEffect(() => {
    if (!adding || !state || started.current) return;
    started.current = true;
    addNow.current("nearby");
  }, [adding, state]);
  if (!state) return readError ? (
    <div role="alert" className="set-plain small">{readError} <Button size="sm" variant="outline" onClick={read}>Retry</Button></div>
  ) : <p className="set-plain muted small" role="status">Loading computers…</p>;

  // A code for the way picked: one command to paste there, or the link its Friday app takes. Over SSH makes its own when it runs.
  const add = async (way: AddHow) => {
    const id = ++request.current;
    setLinkState(null);
    if (setting.job?.windows && way === "command") setShell("windows");
    setHow(way);
    setError("");
    setting.clear();
    setLink(null);
    setLinked("");
    // Nearby (NearbyLink) makes its code when Link is pressed, as Over SSH does when it runs: one made for another way stops now.
    if (way === "nearby") return void call("/api/computers/code", { method: "DELETE" }).catch(() => {});
    // Over SSH makes its own code when it runs: one made for another way stops working now.
    if (way === "ssh") return void call("/api/computers/code", { method: "DELETE" }).catch(() => {});
    try {
      setLinkState("loading");
      const r = await call<{ link?: string; until?: number; unix?: string; windows?: string; error?: string }>(way === "command" ? "/api/computers/add" : "/api/computers/code", { method: "POST", ...(way === "command" ? { body: JSON.stringify({ how: "command" }) } : {}) });
      if (id !== request.current) return;
      if (r.error || !r.link || (way === "command" && !r.unix)) throw new Error(r.error ?? "Couldn’t make a link.");
      setLinkState(null);
      setLink({ link: r.link, until: r.until ?? Date.now() + 600_000, ...(r.unix ? { unix: r.unix, windows: r.windows ?? r.unix } : {}) });
    } catch (e) {
      if (id !== request.current) return;
      setLinkState("failed");
      setError((e as Error).message);
    }
  };
  addNow.current = (way) => void add(way);
  const overSsh = () => {
    if (address && !setting.busy && !setting.job?.ok) void setting.start(address);
  };
  // Cancel, with nothing set up or handed over: the code made for it stops working, and the way in it opened closes again, phone
  // access untouched (audit REST-1). Done, after a command or an SSH set-up, keeps it: the other computer may still be linking.
  const finished = setting.job?.ok || !!linked || (!!link && how !== "app");
  const done = () => {
    request.current++;
    setError("");
    if (how && !finished && !setting.busy) void call("/api/computers/code", { method: "DELETE" }).catch(() => {});
    setHow(null);
    setLink(null);
    setLinked("");
    if (!setting.busy) setting.clear();
    setChoosing(false);
    setPick(null);
    if (!setup.job || setup.job.done) setup.clear();
    onDone?.();
  };
  const startAdding = () => {
    setHostSaid(null);
    if (setting.busy || setting.job || setting.err) {
      setChoosing(hostsNow.canAdd);
      setPick("help");
      setHow("ssh");
      return;
    }
    if (!hostsNow.canAdd) return void add("nearby");
    setChoosing(true);
    setPick(setup.job || setup.starting || setup.err ? "own" : "help");
    if (!setup.job && !setup.starting && !setup.err) setHow("nearby");
  };
  const choose = (v: "help" | "own") => {
    if (setting.busy || setup.starting || (setup.job && !setup.job.done) || v === pick) return;
    request.current++;
    setup.clear();
    setting.clear();
    setError("");
    setPick(v);
    if (v === "help") return void add("nearby");
    // Run on its own sets itself up over SSH: a code made for linking stops working now.
    if (how && how !== "ssh") void call("/api/computers/code", { method: "DELETE" }).catch(() => {});
    setHow(null);
    setLink(null);
  };
  const updateHost = (h: HostView) => {
    setChoosing(true);
    setPick("own");
    setHow(null);
    void setup.start(h);
  };
  // Removed at once when nothing runs there; otherwise what does is said first, with its teammates offered a move to this one.
  const remove = async (c: LinkedComputer, move?: boolean) => {
    if (move === undefined) {
      const uses = await call<{ teammates: { id: string; name: string }[]; sessions: number }>(`/api/computers/${c.id}/uses`).catch(() => ({ teammates: [], sessions: 0 }));
      if (uses.teammates.length || uses.sessions) return setRemoving({ id: c.id, name: c.name, ...uses });
    }
    setRemoving(null);
    setState(await call<State>(`/api/computers/${c.id}${move ? "?move=teammates" : ""}`, { method: "DELETE" }).catch(() => state));
  };
  const rename = async () => {
    if (!naming) return;
    const name = naming.name.trim();
    setNaming(null);
    if (name) setState(await call<State>(`/api/computers/${naming.id}`, { method: "PATCH", body: JSON.stringify({ name }) }).catch((e: Error) => (setError(e.message), state)));
  };
  const join = async (link = paste.trim()) => {
    setBusy(true);
    setError("");
    try {
      const r = await call<State["joined"]>("/api/computers/join", { method: "POST", body: JSON.stringify({ link }) });
      if (r?.error) setError(r.error);
      else (setPaste(""), setTyping(false));
      read();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // One press: the link from the clipboard, where Copy link on the other computer put it. A clipboard that can't be read, or
  // holds something else, opens a field to paste it into (`typing`, with the hooks above).
  const fromClipboard = async () => {
    const text = await navigator.clipboard?.readText().catch(() => "");
    if (text?.trim().startsWith("friday://computer")) return void join(text.trim());
    setTyping(true);
  };
  const leave = async () => {
    await call("/api/computers/join", { method: "DELETE" }).catch(() => {});
    read();
  };
  const hub = state.joined?.hub ?? null;

  const addPanels = (
    <>
      {/* What it's for first, then how: Help this Mac links it (three ways, add-computer.ts), Run on its own sets up a host. */}
      {choosing && (
        <div className="computers-add">
          <div className="computers-add-head">
            <span className="computers-add-title">Add a computer</span>
            <button type="button" className="link-btn small" onClick={done}>
              {finished || setup.job?.done ? "Done" : "Cancel"}
            </button>
          </div>
          {!setting.busy && !setup.starting && !setup.job && <AddChoice value={pick} onPick={choose} />}
          {pick === "own" && <HostAdd setup={setup} ssh={hostsNow.ssh.length ? hostsNow.ssh : hosts} hosts={hostsNow.hosts} onDone={done} />}
        </div>
      )}
      {how && (
        <div className="computers-add">
          <div className="computers-add-head">
            {adding ? <AddWays disabled={setting.busy} value={how} onChange={(w) => void add(w)} /> : <Choice disabled={setting.busy} label="How it links" value={how} options={ADD_HOW} onChange={(w) => void add(w)} className="computers-add-how" />}
            {/* In the dialog its close button is the way out (Computers.tsx AddComputer); in Settings, this, or the choice's above. */}
            {!adding && !choosing && (
              <button type="button" className="link-btn small" onClick={done}>
                {finished ? "Done" : "Cancel"}
              </button>
            )}
          </div>
          {linked && how !== "ssh" && <p role="status" className="small computers-said ok">{linked} is linked. Open a Git project, then choose Work in → Another computer.</p>}
          {!linked && (how === "app" || how === "command") && linkState && (
            <div className="computers-add-body">
              {linkState === "loading" ? <p role="status" className="muted small">Preparing a one-time link…</p> : (
                <div className="computers-add-row">
                  <span role="alert" className="small">{linkState === "expired" ? "This link expired." : error}</span>
                  <Button size="sm" variant="outline" onClick={() => void add(how)}>{linkState === "expired" ? "Create a new link" : "Try again"}</Button>
                </div>
              )}
            </div>
          )}
          {linked && how !== "ssh" && <Button size="sm" onClick={done}>Done</Button>}
          {how === "nearby" && !linked && <NearbyLink />}
          {how === "ssh" && (
            <div className="computers-add-body">
              {adding ? (
                <Steps>{["Pick a saved host, or type user@host. A Tailscale name works too.", "Set it up. Friday installs itself there over SSH. It needs Git."]}</Steps>
              ) : (
                <p className="muted small">Choose a saved host or enter user@host for a Mac or Linux VM. You can use its Tailscale name. Friday installs over SSH and needs Git there.</p>
              )}
              <div className="computers-add-row">
                {hosts.length > 0 && !setting.busy && <Picker className="computers-host-pick" value={hosts.includes(host) ? host : ""} label="A host from your SSH config" placeholder="Saved hosts & VMs" onChange={(h) => { setting.clear(); setHost(h); }} options={hosts.map((h) => ({ value: h, label: h }))} />}
                <input className="input computers-host" disabled={setting.busy} value={host} placeholder="user@host or alias" spellCheck={false} aria-label="The machine, as ssh takes it" onChange={(e) => { setting.clear(); setHost(e.target.value); }} onKeyDown={(e) => e.key === "Enter" && host.trim() && !setting.busy && void overSsh()} />
                <button type="button" className="btn small primary" disabled={!address || setting.busy} onClick={setting.job?.ok ? done : overSsh}>
                  {setting.busy ? "Setting up…" : setting.job?.ok ? "Done" : setting.job || setting.err ? "Try again" : "Set it up"}
                </button>
              </div>
              {host.trim() && !address && <p role="alert" className="small computers-said bad">Use user@host or an SSH alias. Save ports and key paths in your SSH config.</p>}
              <JoinProgress setup={setting} />
              {setting.job?.windows && <Button size="sm" variant="outline" onClick={() => void add("command")}>Get Windows command</Button>}
            </div>
          )}
          {how === "command" && link?.unix && (
            <div className="computers-add-body">
              {adding ? (
                <Steps>{["Copy the command for the other machine's system.", "Run it in a terminal there. It needs Node.js 22, and stays linked while it runs."]}</Steps>
              ) : (
                <p className="muted small">Paste this in a terminal on the other machine. It runs Friday there with nothing to open, and stays linked while it runs. It needs Node.js 22.</p>
              )}
              <div className="computers-link-row">
                <Choice label="The other machine's system" value={shell} options={[["unix", "Mac or Linux"], ["windows", "Windows"]]} onChange={setShell} className="computers-shell" />
              </div>
              <div className="computers-link-row">
                <code className="computers-link-text" title={shell === "unix" ? link.unix : link.windows}>
                  {shell === "unix" ? link.unix : link.windows}
                </code>
                <CopyMark text={(shell === "unix" ? link.unix : link.windows) ?? ""} label="the command" />
              </div>
              <span className="muted small computers-foot"><Icon name="clock" size={12} />Works once, for ten minutes. To keep it after a restart, use SSH.</span>
            </div>
          )}
          {how === "app" && link && (
            <div className="computers-add-body">
              {adding ? (
                <Steps>{["Copy this link.", <>On the other computer, open <b>Settings › Other computers</b> and paste it under “Use this computer from another Friday”.</>]}</Steps>
              ) : (
                <p className="muted small">On the other computer, open Friday › Settings › Other computers, and paste this under “Use this computer from another Friday”.</p>
              )}
              <div className="computers-link-row">
                <code className="computers-link-text" title={link.link}>
                  {link.link}
                </code>
                <CopyMark text={link.link} label="the link" />
              </div>
              <span className="muted small computers-foot"><Icon name="clock" size={12} />Works once, for ten minutes, and only with this computer.</span>
            </div>
          )}
        </div>
      )}
    </>
  );
  const problem = error || (state.joined?.error !== hub?.problem?.said ? state.joined?.error : "") || state.error;

  // Opened from Runs on › Add a computer: only the adding, in that dialog.
  if (adding)
    return (
      <Group adding>
        {addPanels}
        {problem && !linkState && <p className="phone-error small">{problem}</p>}
      </Group>
    );

  // Settings › Devices › Other computers (the Settings redesign, Arun 2026-12-04): a card of rows, one per computer with its state
  // and a menu (Rename, Remove), the map folded under it, Add a computer opening the adding in a dialog, and this computer used
  // from another Friday.
  const total = state.computers.length + (hostsNow.canAdd ? hostsNow.hosts.length : 0);
  return (
    <div className="set-card2 computers-set computers-set2">
      {state.computers.map((c) => (
        <SetRow
          key={c.id}
          icon={<Icon name="server" size={16} />}
          label={
            naming?.id === c.id ? (
              <input className="input computers-rename" autoFocus value={naming.name} maxLength={60} aria-label={`A name for ${c.name}`} onChange={(e) => setNaming({ id: c.id, name: e.target.value })} onBlur={() => void rename()} onKeyDown={(e) => (e.key === "Enter" ? void rename() : e.key === "Escape" ? setNaming(null) : undefined)} />
            ) : (
              c.name
            )
          }
          meta={[c.detail, hostsNow.canAdd ? `helps ${thisOne()}` : "", c.connected ? "" : c.problem ? "" : `last seen ${relTime(c.seen) === "now" ? "just now" : `${relTime(c.seen)} ago`}`].filter(Boolean).join(" · ")}
          sub={c.problem ? <span className="set-row-sub-bad">{c.problem}</span> : c.version && c.version !== state.version ? versions(c.version, state.version) : undefined}
        >
          <Status tone={c.connected ? "ok" : c.problem ? "bad" : "neutral"}>{c.connected ? "Connected" : "Not connected"}</Status>
          <MenuButton
            label={`${c.name}: more`}
            end
            compact
            items={() => [
              { label: "Rename", icon: "pencil", onSelect: () => setNaming({ id: c.id, name: c.name }) },
              { label: "Remove", icon: "trash", danger: true, onSelect: () => void remove(c) },
            ]}
          />
        </SetRow>
      ))}
      {hostsNow.canAdd && hostsNow.hosts.length > 0 && (
        <ul className="computers-list set-plain" aria-label="Computers that run on their own">
          {hostsNow.hosts.map((h) => (
            <HostRow key={h.id} h={h} reload={hostsNow.reload} onUpdate={updateHost} onSaid={(text, bad) => setHostSaid({ text, bad })} />
          ))}
        </ul>
      )}
      {/* What runs there, said before it goes: its teammates moved here, or left offline as its, back if it is added again. */}
      {removing && (
        <div className="computers-remove set-plain">
          <p className="small">
            {[removing.teammates.length ? `${removing.teammates.map((t) => t.name).join(", ")} ${removing.teammates.length === 1 ? "works" : "work"} on ${removing.name}` : "", removing.sessions ? `${removing.sessions} ${removing.sessions === 1 ? "session's agent runs" : "sessions' agents run"} there` : ""].filter(Boolean).join(", and ")}
            . {removing.teammates.length ? `Move ${removing.teammates.length === 1 ? "it" : "them"} to this computer, or leave ${removing.teammates.length === 1 ? "it" : "them"} offline until ${removing.name} is added again.` : `They stay offline until ${removing.name} is added again.`}
          </p>
          <div className="computers-remove-row">
            <button type="button" className="link-btn small" onClick={() => setRemoving(null)}>
              Cancel
            </button>
            <button type="button" className="btn small" onClick={() => void remove({ id: removing.id, name: removing.name } as LinkedComputer, false)}>
              {removing.teammates.length ? `Remove, leave ${removing.teammates.length === 1 ? "it" : "them"}` : "Remove"}
            </button>
            {removing.teammates.length > 0 && (
              <button type="button" className="btn small primary" onClick={() => void remove({ id: removing.id, name: removing.name } as LinkedComputer, true)}>
                Move here and remove
              </button>
            )}
          </div>
        </div>
      )}
      <SetRow label={total ? (total === 1 ? "1 other computer" : `${total} other computers`) : "Just this one so far"} setting="other-computers" help={hostsNow.canAdd ? `Lend ${thisOne()} their coding tools, or keep a Friday running on one that stays on while ${thisOne()} sleeps.` : "Run agents on your other computers over Wi-Fi or Tailscale."} sub={hostSaid ? <span className={hostSaid.bad ? "set-row-sub-bad" : undefined}>{hostSaid.text}</span> : undefined}>
        <Button type="button" variant="outline" size="sm" disabled={!hostsNow.read} onClick={startAdding}>
          <Icon name="plus" size={14} /> Add a computer
        </Button>
      </SetRow>
      {/* The map of them: what each has now and how it links to this one (spec 09 step 1), folded. */}
      {total > 0 && (
        <SetMore label="Map">
          <div className="set-plain computers-map-in">
            <MachinesMap state={state} hosts={hostsNow.canAdd ? hostsNow.hosts : []} />
          </div>
        </SetMore>
      )}
      <div className="computers-join">
        <SettingsRow
          label={hub ? `Used from ${hub.name}` : "Use this computer from another Friday"}
          hint={
              hub ? (
                <span className="computers-status">
                  <span className={`computers-dot ${hub.connected ? "on" : ""}`} aria-hidden />
                  <span>
                    {hub.connected ? `Linked${hub.address === "relay" ? " via Friday relay" : hub.address ? ` at ${hub.address}` : ""}${hub.version ? ` · ${versions(hub.version, state.joined?.version)}` : ""}. Its agents can run here.` : hub.problem ? hub.problem.said : "Reconnecting…"}
                    {/* Why it can't link, and when it last tried: "Reconnecting…" used to say neither, for good (2026-11-04 linking test). */}
                    {!hub.connected && hub.tried ? ` Last tried ${relTime(hub.tried) === "now" ? "just now" : `${relTime(hub.tried)} ago`}.` : ""}
                  </span>
                </span>
              ) : (
                "Paste the link from your main computer."
              )
          }
        >
          {hub ? (
            <Button type="button" variant="outline" size="sm" onClick={() => void (hub.problem?.repair ? leave().then(() => setTyping(true)) : leave())}>
              {hub.problem?.repair ? "Pair again" : "Stop"}
            </Button>
          ) : (
            !typing && (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void fromClipboard()}>
                {busy ? "Connecting…" : "Paste link"}
              </Button>
            )
          )}
        </SettingsRow>
        {!hub && typing && (
          <div className="computers-paste">
            <input className="input" autoFocus placeholder="friday://computer?…" value={paste} onChange={(e) => setPaste(e.target.value)} onKeyDown={(e) => (e.key === "Enter" && paste.trim() ? void join() : e.key === "Escape" ? setTyping(false) : undefined)} aria-label="Link from the other computer" spellCheck={false} />
            <button type="button" className="btn small primary" disabled={!paste.trim() || busy} onClick={() => void join()}>
              {busy ? "Connecting…" : "Connect"}
            </button>
          </div>
        )}
      </div>
      {readError && <p role="alert" className="phone-error small set-plain">{readError} Retrying…</p>}
      {problem && !how && <p className="phone-error small set-plain">{problem}</p>}
      <SetDialog open={choosing || !!how} onOpenChange={(o) => !o && done()} title="Add a computer">
        {addPanels}
      </SetDialog>
    </div>
  );
}

/** Settings' group, or, adding from Runs on, just its contents inside the dialog that has its own title. */
function Group({ children }: { adding: true; children: ReactNode }) {
  return <div className="computers-set computers-adding">{children}</div>;
}
