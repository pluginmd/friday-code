import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDownIcon } from "lucide-react";
import { Badge } from "@/components/affect/badge";
import { Button } from "@/components/affect/button";
import { Card } from "@/components/affect/card";
import { Checkbox } from "@/components/affect/checkbox";
import { DropdownMenu, type DropdownMenuItem } from "@/components/affect/dropdown-menu";
import { IconButton } from "@/components/affect/icon-button";
import { TextArea } from "@/components/affect/text-area";
import type { PrDetail } from "../pr-detail.js";
import type { PrFile } from "../runner/pr-actions.js";
import { GH_ERROR_WORDS, GITLAB_ERROR_WORDS, ghErrorKind, markOf, readViewed, viewedKey, viewedState, type GhError, type Kind, type PrExtra, type PrThread, type Primary, type ViewedMap } from "../pr-panel-state.js";
import { DiffView } from "./DiffView.js";
import { machineError } from "./GitHubConnect.js";
import { numberMark, parseChangeUrl, wordsOfUrl } from "../forge/detect.js";
import { Avatar, Icon, type IconName } from "./icons.js";
import { hostApi } from "./local.js";
import { openOutside } from "./openOutside.js";
import { patchLines } from "./patchLines.js";
import type { Confirmation } from "./ui.js";
import { relTime } from "./ui.js";
import type { Member } from "../types.js";
import "./pr-flow.css";

/**
 * The Pull request panel's flow (Arun, 2026-12-13: "Yes build it", the mock that keeps today's panel and adds the flow and controls
 * of Orca, Paradev and T3 Code): the action bar with its one button for where the pull request stands, the banners, the pressable
 * steps, a check's log in place, review threads as cards, and files with their diff under the row and a Viewed mark. Everything
 * here reads and does what GitHub really answers (runner/pr-panel.ts); what it can't know it leaves out, and says so.
 */

const ago = (ts: number) => ((t) => (t === "now" ? "just now" : /\d$/.test(t) ? t : `${t} ago`))(relTime(ts));

// ── what the runner says, and what is done ────────────────────────────────────────────────────────────────────────────

export interface Note {
  text: string;
  bad?: boolean;
  /** A page that was opened by it (a revert's pull request). */
  url?: string;
  /** Press again: what failed for a reason that may pass. */
  retry?: () => void;
}

export type Flow = ReturnType<typeof usePrFlow>;

/**
 * The runner's read of this pull request beyond the route (pr.panel), asked while the panel shows (faster while something runs), and
 * the one place an action goes through: pr.act, then the read again, so the panel is never a minute behind a press.
 */
export function usePrFlow(o: { me: Pick<Member, "id" | "name">; prUrl: string; base: string; shown: boolean; fast: boolean; changed: () => void }) {
  const { me, prUrl, base, shown, fast, changed } = o;
  const identity = useMemo(() => ({ id: me.id, name: me.name }), [me.id, me.name]);
  const [extra, setExtra] = useState<PrExtra | null>(null);
  const [err, setErr] = useState<{ kind: GhError; text: string } | null>(null);
  /** The commit the person is looking at: what a merge is guarded with. New commits since are a banner, not a surprise. */
  const [loaded, setLoaded] = useState("");
  const [moved, setMoved] = useState(false);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState<Note | null>(null);
  const url = useRef(prUrl);
  url.current = prUrl;
  useEffect(() => {
    setExtra(null);
    setErr(null);
    setLoaded("");
    setMoved(false);
    setNote(null);
  }, [prUrl]);

  const read = useCallback(async () => {
    if (!prUrl) return;
    try {
      const x = await hostApi<PrExtra>(identity, "/api/runner/pr.panel", { method: "POST", body: JSON.stringify({ url: prUrl, ...(base ? { base } : {}) }) });
      if (url.current !== prUrl) return;
      setExtra(x);
      setErr(null);
      setLoaded((l) => l || x.head);
    } catch (e) {
      if (url.current !== prUrl) return;
      const text = machineError(e);
      setErr({ kind: ghErrorKind(text), text });
    }
  }, [identity, prUrl, base]);

  useEffect(() => {
    if (!shown || !prUrl) return;
    void read();
    const t = setInterval(() => void read(), fast ? 8_000 : 30_000);
    const back = () => document.visibilityState === "visible" && void read();
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", back);
    };
  }, [shown, prUrl, fast, read]);

  const run = useCallback(
    async (action: string, params: Record<string, unknown> = {}, ok?: string): Promise<boolean> => {
      setBusy(action);
      setNote(null);
      try {
        const r = await hostApi<{ note?: string; url?: string }>(identity, "/api/runner/pr.act", { method: "POST", body: JSON.stringify({ url: prUrl, action, ...(extra?.head ? { head: extra.head } : {}), ...params }) });
        setNote({ text: r.note ?? ok ?? "Done.", ...(r.url ? { url: r.url } : {}) });
        await read();
        changed();
        // GitHub settles a moment after: a merge, an auto-merge, the checks starting again.
        for (const ms of [3_000, 10_000]) setTimeout(() => url.current === prUrl && (void read(), changed()), ms);
        return true;
      } catch (e) {
        const text = machineError(e);
        const kind = ghErrorKind(text);
        if (kind === "head") {
          setMoved(true);
          void read();
          setNote({ text: "The branch changed while you looked. Review it again before merging.", bad: true });
        } else if (kind !== "other") setNote({ text: `${GH_ERROR_WORDS[kind].title}. ${GH_ERROR_WORDS[kind].body}`, bad: true, retry: () => void run(action, params, ok) });
        else setNote({ text, bad: true });
        return false;
      } finally {
        setBusy("");
      }
    },
    [identity, prUrl, extra?.head, read, changed],
  );

  const words = wordsOfUrl(prUrl);
  return { extra, err, loaded, setLoaded, moved, setMoved, busy, note, setNote, run, read, words };
}

// ── 1. the action bar ─────────────────────────────────────────────────────────────────────────────────────────────────

const METHOD_WORD = { squash: "Squash and merge", merge: "Merge commit", rebase: "Rebase and merge" } as const;
type Method = keyof typeof METHOD_WORD;
const PRIMARY_ICON: Record<Primary["act"], IconName> = { merge: "gitMerge", queue: "gitMerge", auto_merge: "gitMerge", auto_merge_off: "gitMerge", fix_checks: "agent", send_comments: "agent", resolve_conflicts: "agent", update_branch: "refresh", ready: "check", reopen: "gitPullRequest", revert: "rewind" };

export interface BarCtx {
  prUrl: string;
  base: string;
  number: string | undefined;
  kind: Kind;
  primary: Primary;
  flow: Flow;
  ask: (c: Confirmation) => void;
  /** Handed to the agent through the session (pr.checks, pr.feedback, a conflict brief): true when it went. */
  hand: (what: "checks" | "feedback" | "conflicts") => void;
  agentBusy: string;
  steer: boolean;
  watching: boolean;
  canWatch: boolean;
  onWatch: () => void;
  /** A session on this pull request's branch (the new-session box, as Code Review's are). */
  onSession: (merged?: boolean) => void;
  open: boolean;
  draft: boolean;
  merged: boolean;
  closed: boolean;
  /** Its branch can be deleted: merged, in this repository, still there. */
  canDelete: boolean;
  method: Method;
  setMethod: (m: Method) => void;
}

/** What pressing the primary button does: a short confirm first for what leaves the computer. */
export function press(c: BarCtx): void {
  const { primary: p, flow, ask } = c;
  const W = wordsOfUrl(c.prUrl);
  const n = c.number ? ` ${numberMark(parseChangeUrl(c.prUrl)?.kind)}${c.number}` : "";
  switch (p.act) {
    case "merge":
      return ask({
        title: `${METHOD_WORD[c.method]}${n}?`,
        body: `It merges into ${c.base} on ${W.name}${c.flow.loaded ? ` at ${c.flow.loaded.slice(0, 7)}, the commit you are looking at` : ""}. If someone pushed since, ${W.name} refuses it.`,
        action: METHOD_WORD[c.method],
        danger: false,
        icon: "gitMerge",
        onConfirm: async () => void (await flow.run("merge", { method: c.method, head: flow.loaded || flow.extra?.head })),
      });
    case "queue":
      return ask({ title: `Add${n} to the merge queue?`, body: `${W.name} merges it into ${c.base} when its turn comes.`, action: "Add to the queue", danger: false, icon: "gitMerge", onConfirm: async () => void (await flow.run("queue", { head: flow.loaded || flow.extra?.head })) });
    case "auto_merge":
      return ask({ title: `Turn on auto-merge${n}?`, body: `It merges by itself, as ${METHOD_WORD[c.method].toLowerCase()}, once the ${W.name === "GitLab" ? "pipeline succeeds" : "checks pass"}${c.flow.extra?.mergeState === "BLOCKED" ? " and it has what the branch asks for" : ""}.`, action: "Turn on auto-merge", danger: false, icon: "gitMerge", onConfirm: async () => void (await flow.run("auto_merge", { method: c.method })) });
    case "auto_merge_off":
      return void flow.run("auto_merge_off");
    case "fix_checks":
      return c.hand("checks");
    case "send_comments":
      return c.hand("feedback");
    case "resolve_conflicts":
      return c.hand("conflicts");
    case "update_branch":
      return void flow.run("update_branch", { head: flow.loaded || flow.extra?.head });
    case "ready":
      return void flow.run("ready");
    case "reopen":
      return void flow.run("reopen");
    case "revert":
      return ask({ title: `Revert${n}?`, body: `${W.name} opens a new ${W.change} that undoes it. Nothing changes on ${c.base} until that one is merged.`, action: "Revert it", danger: false, icon: "rewind", onConfirm: async () => void (await flow.run("revert")) });
  }
}

export function ActionBar(c: BarCtx) {
  const { primary: p, kind, flow, open, merged } = c;
  const x = flow.extra;
  const busy = flow.busy !== "" || !!c.agentBusy;
  const split = p.split && !p.off;
  const label = p.act === "merge" ? METHOD_WORD[c.method] : p.label;
  const W = wordsOfUrl(c.prUrl);
  const methods: DropdownMenuItem[] = (Object.keys(METHOD_WORD) as Method[]).map((m) => ({ label: METHOD_WORD[m], checked: c.method === m, disabled: x ? !x.methods[m] : false, onSelect: () => c.setMethod(m) }));
  const more: DropdownMenuItem[] = [
    { label: "Copy link", onSelect: () => void navigator.clipboard?.writeText(c.prUrl).then(() => flow.setNote({ text: "Link copied." })) },
    { label: `Open on ${W.name}`, onSelect: () => void openOutside(c.prUrl) },
    ...(open && c.canWatch ? [{ label: `Watch this ${W.short}`, type: "checkbox" as const, checked: c.watching, keepOpen: true, onSelect: c.onWatch }] : []),
    ...(open && x?.queue && kind !== "queue" && !x.inQueue && c.steer ? [{ label: "Add to merge queue", onSelect: () => press({ ...c, primary: { act: "queue", label: "" } }) }] : []),
    ...(open && !c.draft && c.steer ? [{ label: "Convert to draft", onSelect: () => void flow.run("convert_draft") }] : []),
    ...(merged && c.canDelete && c.steer
      ? [{ label: "Delete branch", onSelect: () => c.ask({ title: "Delete its branch?", body: `The branch is removed from ${W.name}. The merge is already on the base branch, so no work is lost.`, action: "Delete the branch", icon: "trash", onConfirm: async () => void (await flow.run("delete_branch")) }) }]
      : []),
    ...(merged ? [{ label: "Start a session on the merge commit", onSelect: () => c.onSession(true) }] : []),
    ...(open && c.steer
      ? [{ label: `Close ${W.change}`, danger: true, divider: true, onSelect: () => c.ask({ title: `Close${c.number ? ` ${numberMark(parseChangeUrl(c.prUrl)?.kind)}${c.number}` : ""} without merging?`, body: `It stays on ${W.name} and can be reopened.`, action: "Close it", icon: "x", onConfirm: async () => void (await flow.run("close")) }) }]
      : []),
  ];
  return (
    <div className="pf-bar" role="group" aria-label={`${W.Change} actions`}>
      <div className="pf-main">
        <span className="pf-split" data-solo={merged || undefined}>
          <Button variant={p.quiet || p.off ? "secondary" : "primary"} size="md" icon={<Icon name={PRIMARY_ICON[p.act]} size={14} />} className="pf-go" disabled={!!p.off || busy} loading={flow.busy === p.act} title={p.off} onClick={() => press(c)}>
            {label}
          </Button>
          {split && (
            <DropdownMenu
              align="end"
              items={methods}
              width={220}
              className="pf-caretwrap"
              trigger={({ triggerProps, toggle }) => (
                <Button variant="primary" size="md" className="pf-caret" aria-label="Merge methods" disabled={busy} {...triggerProps} onClick={() => toggle()}>
                  <ChevronDownIcon size={14} />
                </Button>
              )}
            />
          )}
        </span>
        {!merged && (
          <Button variant="secondary" size="md" icon={<Icon name="agent" size={14} />} className="pf-session" onClick={() => c.onSession()}>
            {c.closed ? "Open in session" : "Start a session"}
          </Button>
        )}
        <DropdownMenu align="end" items={more} width={248} className="pf-morewrap" trigger={({ triggerProps, toggle }) => <IconButton label={`More ${W.change} actions`} icon={<Icon name="more" size={16} />} variant="secondary" {...triggerProps} onClick={() => toggle()} />} />
      </div>
      {p.off && <p className="pf-reason">{p.off}</p>}
    </div>
  );
}

/** The default merge method: squash where the repository allows it, as GitHub's own button. */
export function defaultMethod(x: PrExtra | null): Method {
  return !x || x.methods.squash ? "squash" : x.methods.merge ? "merge" : "rebase";
}

// ── 8. banners and errors ─────────────────────────────────────────────────────────────────────────────────────────────

export function Banners({ flow, behind, reload }: { flow: Flow; behind: number | null; reload: () => void }) {
  const x = flow.extra;
  const newer = !!x && !!flow.loaded && x.head !== flow.loaded;
  return (
    <>
      {newer && !flow.moved ? (
        <div className="pf-banner info" role="status">
          <Icon name="gitCommit" size={14} />
          <span>{behind && behind > 0 ? `${behind} new ${behind === 1 ? "commit was" : "commits were"} pushed since you looked.` : "New commits were pushed since you looked."}</span>
          <Button variant="secondary" size="sm" onClick={() => (flow.setLoaded(x.head), reload())}>
            Load new commits
          </Button>
        </div>
      ) : null}
      {flow.moved && newer ? (
        <div className="pf-banner warn" role="alert">
          <Icon name="refresh" size={14} />
          <span>The branch changed while you looked. Review again before merging.</span>
          <Button variant="secondary" size="sm" onClick={() => (flow.setLoaded(x.head), flow.setMoved(false), reload())}>
            Review again
          </Button>
        </div>
      ) : null}
    </>
  );
}

export function NoteLine({ flow }: { flow: Flow }) {
  const n = flow.note;
  if (!n) return null;
  return (
    <p className="prx-quiet pf-note" role="status">
      <span>{n.text}</span>
      {n.url && (
        <Button variant="secondary" size="sm" onClick={() => void openOutside(n.url!)}>
          Open it
        </Button>
      )}
      {n.retry && (
        <Button variant="secondary" size="sm" onClick={n.retry}>
          Try again
        </Button>
      )}
    </p>
  );
}

/** Nothing could be read: why, in GitHub's three ways of saying no, with Try again. */
export function Failed({ number, url, kind, retry }: { number: string; url: string; kind: GhError | null; retry: () => void }) {
  const W = wordsOfUrl(url);
  const gl = W.name === "GitLab";
  const words = kind && kind !== "head" && kind !== "other" ? (gl ? GITLAB_ERROR_WORDS[kind] : GH_ERROR_WORDS[kind]) : { title: `Couldn't read the ${W.change}`, body: gl ? "Add a personal access token for this GitLab in Settings, and Friday can read it." : "Signing in to gh on this computer (gh auth login) lets Friday read it." };
  return (
    <div className="prp prx pf-fail">
      <header className="prx-head">
        <div className="prx-row">
          <span className="prx-num">{numberMark(parseChangeUrl(url)?.kind)}{number}</span>
          <span className="prx-grow" />
          <a className="prx-gh" href={url} target="_blank" rel="noreferrer">
            {W.name} <Icon name="arrowUpRight" size={12} />
          </a>
        </div>
      </header>
      <div className="pf-fail-body" role="alert">
        <span className="prp-empty-mark" aria-hidden="true">
          <Icon name="x" size={18} />
        </span>
        <h3>{words.title}</h3>
        <p>{words.body}</p>
        <Button variant="secondary" size="md" onClick={retry}>
          Try again
        </Button>
      </div>
    </div>
  );
}

// ── 3. the steps' detail ──────────────────────────────────────────────────────────────────────────────────────────────

const REVIEW_WORD: Record<PrDetail["reviewers"][number]["state"], string> = { approved: "Approved", changes: "Changes asked", commented: "Commented", pending: "Asked", dismissed: "Dismissed" };

export function StripDetail({ which, reviewers, blocker, fix, onFix, flow, steer }: { which: string; reviewers: PrDetail["reviewers"]; blocker: string; fix: { label: string; off?: string } | null; onFix: () => void; flow: Flow; steer: boolean }) {
  const [asking, setAsking] = useState(false);
  const [who, setWho] = useState("");
  if (which === "review")
    return (
      <div className="pf-strip">
        {reviewers.length > 0 && (
          <ul className="prx-list">
            {reviewers.map((r) => (
              <li key={r.who.login} className="prx-item">
                <Avatar name={r.who.name || r.who.login} id={r.who.login} size={20} />
                <span className="prx-name">{r.who.name || r.who.login}</span>
                <span className={`prx-review ${r.state}`}>{REVIEW_WORD[r.state]}</span>
              </li>
            ))}
          </ul>
        )}
        {asking ? (
          <div className="pf-ask">
            <input className="pf-input" aria-label={`${flow.words.name} username to ask for a review`} placeholder={`${flow.words.name} username`} value={who} onChange={(e) => setWho(e.target.value.replace(/[^\w[\]-]/g, ""))} autoFocus />
            <Button
              variant="primary"
              size="sm"
              disabled={!who || flow.busy !== ""}
              loading={flow.busy === "request_review"}
              onClick={() =>
                void flow.run("request_review", { reviewers: [who] }).then((ok) => {
                  if (ok) (setWho(""), setAsking(false));
                })
              }
            >
              Ask
            </Button>
          </div>
        ) : (
          <Button variant="secondary" size="sm" icon={<Icon name="plus" size={13} />} className="pf-fit" disabled={!steer} title={steer ? undefined : "Only the person steering this session can do that."} onClick={() => setAsking(true)}>
            Request review
          </Button>
        )}
      </div>
    );
  if (which === "merge")
    return (
      <div className="pf-strip">
        <p className="pf-blocker">
          <b>{blocker}</b>
        </p>
        {fix && (
          <Button variant="secondary" size="sm" className="pf-fit" disabled={!!fix.off} title={fix.off} onClick={onFix}>
            {fix.label}
          </Button>
        )}
      </div>
    );
  return null;
}

// ── 4. checks ────────────────────────────────────────────────────────────────────────────────────────────────────────

const took = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};
const ORDER: Record<string, number> = { fail: 0, pending: 1, pass: 2, neutral: 3, skip: 4 };
const WORD: Record<string, string> = { pass: "Passed", fail: "Failed", pending: "Running", skip: "Skipped", neutral: "Neutral" };
const JOB = /\/actions\/runs\/\d+\/job\/\d+|\/-\/jobs\/\d+/;

type Log = { lines: string[]; more: boolean; total: number } | { none: string } | { error: string } | null;

function LogBox({ prUrl, link, state }: { prUrl: string; link: string | undefined; state: string }) {
  const [full, setFull] = useState(false);
  const [log, setLog] = useState<Log>(null);
  const me = useMemo(() => ({ id: "", name: "" }), []);
  useEffect(() => {
    let live = true;
    setLog(null);
    if (!link || !JOB.test(link)) return void setLog({ none: "This check keeps its log on its own page." });
    hostApi<Exclude<Log, null>>(me, "/api/runner/pr.log", { method: "POST", body: JSON.stringify({ url: prUrl, link, lines: full ? 200 : 40 }) }).then(
      (r) => live && setLog(r),
      (e) => live && setLog({ error: machineError(e) }),
    );
    return () => {
      live = false;
    };
  }, [prUrl, link, full, state, me]);
  const lines = log && "lines" in log ? log.lines : null;
  // The failure is at the end of it: the box opens there.
  const end = useCallback((el: HTMLPreElement | null) => void (el && (el.scrollTop = el.scrollHeight)), [log]);
  return (
    <div className="pf-logbox">
      <div className="pf-logwrap">
        {log === null ? <pre aria-busy="true">Reading the log…</pre> : lines ? <pre ref={end} aria-label="Log, the last lines">{lines.join("\n")}</pre> : <pre>{"none" in log ? log.none : `The log didn't load: ${"error" in log ? log.error : ""}`}</pre>}
      </div>
      <div className="pf-line">
        {log && "lines" in log && log.more && !full && (
          <Button variant="secondary" size="sm" onClick={() => setFull(true)}>
            Show more
          </Button>
        )}
        {link && (
          <Button variant="secondary" size="sm" onClick={() => void openOutside(link)}>
            Open on {wordsOfUrl(prUrl).name}
          </Button>
        )}
      </div>
    </div>
  );
}

export function FlowChecks({ checks, prUrl, flow, steer, open }: { checks: PrDetail["checks"]; prUrl: string; flow: Flow; steer: boolean; open: boolean }) {
  const required = flow.extra?.required ?? [];
  const sorted = [...checks].sort((a, b) => ORDER[a.state]! - ORDER[b.state]! || a.name.localeCompare(b.name));
  const urgent = sorted.filter((c) => c.state === "fail" || c.state === "pending");
  const rest = sorted.filter((c) => c.state !== "fail" && c.state !== "pending");
  const [all, setAll] = useState(false);
  const [openLog, setOpenLog] = useState<string | null>(null);
  const lead = urgent.length ? urgent : rest.slice(0, 2);
  const shown = all ? sorted : lead;
  const folded = sorted.length - shown.length;
  const failed = urgent.filter((c) => c.state === "fail").length;
  const skipped = rest.filter((c) => c.state !== "pass").length;
  const key = (c: PrDetail["checks"][number]) => `${c.workflow ?? ""}/${c.name}`;
  return (
    <section className="prx-sec" id="prx-checks" aria-label="Checks">
      <header className="prx-sec-head">
        <h3>
          Checks <span className="prx-count">{checks.length}</span>
        </h3>
        {failed > 0 && open && (
          <span className="prx-acts">
            <Button variant="secondary" size="sm" icon={<Icon name="refresh" size={13} />} disabled={!steer || flow.busy !== ""} loading={flow.busy === "rerun"} title={steer ? "Run the failed jobs again" : "Only the person steering this session can do that."} onClick={() => void flow.run("rerun")}>
              Re-run all failed
            </Button>
          </span>
        )}
      </header>
      <ul className="prx-list">
        {shown.map((c, i) => {
          const on = openLog === key(c);
          const job = !!c.link && JOB.test(c.link);
          return (
            <li key={`${key(c)}/${i}`}>
              <div className={`prx-item prx-check ${c.state}`}>
                <span className="prx-mark" role="img" aria-label={WORD[c.state]}>
                  {c.state === "pass" ? <Icon name="check" size={10} /> : c.state === "fail" ? <Icon name="x" size={10} /> : c.state === "pending" ? <span className="prp-spin" /> : <Icon name="minus" size={10} />}
                </span>
                <span className="prx-name" title={c.workflow ? `${c.workflow} · ${c.name}` : c.name}>
                  {c.name}
                </span>
                {required.includes(c.name) && (
                  <Badge size="sm" tone="neutral" className="pf-req">
                    Required
                  </Badge>
                )}
                {job ? (
                  <button type="button" className="prx-log pf-logbtn" aria-expanded={on} title={`${c.name}: its log here`} onClick={() => setOpenLog(on ? null : key(c))}>
                    Log
                  </button>
                ) : (
                  c.link && (
                    <a className="prx-log" href={c.link} target="_blank" rel="noreferrer" title={`${c.name}: open it on its page`}>
                      Log
                    </a>
                  )
                )}
                <span className="prx-took">{c.startedAt && c.completedAt ? took(c.completedAt - c.startedAt) : WORD[c.state]}</span>
                {job && open && c.state !== "pending" && c.state !== "skip" && (
                  <IconButton size="sm" label={`Re-run ${c.name}`} icon={<Icon name="refresh" size={13} />} className="pf-rerun" disabled={!steer || flow.busy !== ""} onClick={() => void flow.run("rerun_check", { link: c.link })} />
                )}
              </div>
              {on && <LogBox prUrl={prUrl} link={c.link} state={c.state} />}
            </li>
          );
        })}
      </ul>
      {folded > 0 || all ? (
        <button type="button" className="prx-more" aria-expanded={all} onClick={() => setAll((a) => !a)}>
          {all ? "Show less" : skipped && skipped < folded ? `${folded} more finished` : skipped ? `${folded} more skipped` : `${folded} more passed`}
        </button>
      ) : null}
    </section>
  );
}

// ── 5. review and activity ───────────────────────────────────────────────────────────────────────────────────────────────

export function Activity({ threads, more, flow, agent, steer, canAgent, prUrl, onDiff, onAgent, composer }: { threads: PrThread[]; more: boolean; flow: Flow; agent: string; steer: boolean; canAgent: boolean; prUrl: string; onDiff: (path: string) => void; onAgent: (threads: PrThread[]) => void; composer: boolean }) {
  const [reply, setReply] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [shut, setShut] = useState(false);
  const [comment, setComment] = useState("");
  const live = threads.filter((t) => !t.resolved && !t.outdated);
  const folded = threads.filter((t) => t.resolved || t.outdated);
  if (!threads.length && !composer) return null;
  const off = steer ? undefined : "Only the person steering this session can do that.";
  return (
    <section className="prx-sec" aria-label="Review and activity">
      <header className="prx-sec-head">
        <h3>
          Activity {live.length > 0 && <span className="prx-count">{live.length}</span>}
        </h3>
        {live.length > 1 && canAgent && (
          <span className="prx-acts">
            <Button variant="secondary" size="sm" icon={<Icon name="agent" size={13} />} onClick={() => onAgent(live)}>
              Send {live.length} unresolved to {agent}
            </Button>
          </span>
        )}
      </header>
      <ul className="pf-threads">
        {live.map((t) => (
          <li key={t.id}>
            <Card className="pf-thread">
              <div className="pf-th-head">
                <Avatar name={t.comments[0]!.author} id={t.comments[0]!.author} size={20} />
                <b>{t.comments[0]!.author}</b>
                {t.comments[0]!.at > 0 && <span className="pf-th-at">{ago(t.comments[0]!.at)}</span>}
                <span className="prx-grow" />
                <IconButton size="sm" label="Resolve" icon={<Icon name="check" size={14} />} disabled={!steer || !t.canResolve || flow.busy !== ""} title={!t.canResolve ? `${wordsOfUrl(prUrl).name} doesn't let you resolve this one.` : off} onClick={() => void flow.run("resolve_thread", { thread: t.id })} />
              </div>
              {t.path && (
                <button type="button" className="pf-ref" title="Open in the diff" onClick={() => onDiff(t.path)}>
                  {t.path}
                  {t.line ? `:${t.line}` : ""}
                </button>
              )}
              <p className="pf-th-text">{t.comments[0]!.body}</p>
              {t.comments.slice(1).map((r, i) => (
                <p key={i} className="pf-th-reply">
                  <b>{r.author}</b> {r.body}
                </p>
              ))}
              {reply === t.id ? (
                <div className="pf-compose">
                  <TextArea minRows={2} maxRows={5} placeholder="Reply" aria-label={`Reply to ${t.comments[0]!.author}`} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
                  <div className="pf-line">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!text.trim() || flow.busy !== ""}
                      loading={flow.busy === "reply_thread"}
                      onClick={() =>
                        void flow.run("reply_thread", { thread: t.id, body: text }).then((ok) => {
                          if (ok) (setText(""), setReply(null));
                        })
                      }
                    >
                      Reply
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => (setReply(null), setText(""))}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="pf-th-acts">
                  <Button variant="ghost" size="sm" disabled={!steer} title={off} onClick={() => (setReply(t.id), setText(""))}>
                    Reply
                  </Button>
                  {t.path && (
                    <Button variant="ghost" size="sm" onClick={() => onDiff(t.path)}>
                      Open in diff
                    </Button>
                  )}
                  {canAgent && (
                    <Button variant="ghost" size="sm" icon={<Icon name="agent" size={13} />} onClick={() => onAgent([t])}>
                      Send to {agent}
                    </Button>
                  )}
                </div>
              )}
            </Card>
          </li>
        ))}
      </ul>
      {more && (
        <a className="prx-more" href={`${prUrl}#discussion`} target="_blank" rel="noreferrer">
          More threads on {wordsOfUrl(prUrl).name}
        </a>
      )}
      {folded.length > 0 && (
        <button type="button" className="prx-more" aria-expanded={shut} onClick={() => setShut((v) => !v)}>
          {shut ? "Hide" : `${folded.length} resolved or outdated`}
        </button>
      )}
      {shut && (
        <ul className="prx-list">
          {folded.map((t) => (
            <li key={t.id} className="prx-item pf-folded">
              <Icon name="check" size={12} />
              <span className="prx-name">
                {t.comments[0]!.author} · {t.path.split("/").pop()}
                {t.line ? `:${t.line}` : ""}
              </span>
              {steer && t.resolved && t.canResolve ? (
                <button type="button" className="prx-review pf-reopen" onClick={() => void flow.run("unresolve_thread", { thread: t.id })}>
                  Reopen
                </button>
              ) : (
                <span className="prx-review">{t.outdated && !t.resolved ? "Outdated" : "Resolved"}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {composer && (
        <div className="pf-compose pf-top">
          <TextArea minRows={1} maxRows={5} placeholder={`Comment on this ${wordsOfUrl(prUrl).change}`} aria-label={`Comment on this ${wordsOfUrl(prUrl).change}`} value={comment} onChange={(e) => setComment(e.target.value)} disabled={!steer} />
          {comment.trim() && (
            <div className="pf-line">
              <Button
                variant="primary"
                size="sm"
                disabled={flow.busy !== ""}
                loading={flow.busy === "comment"}
                onClick={() =>
                  void flow.run("comment", { body: comment }).then((ok) => {
                    if (ok) setComment("");
                  })
                }
              >
                Comment
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ── 6. files with their inline diff ──────────────────────────────────────────────────────────────────────────────────────

/** The patches of a pull request's files, read when the first file is opened and kept for that head. */
const patchCache = new Map<string, Promise<Record<string, PrFile>>>();
function patchesOf(prUrl: string, head: string): Promise<Record<string, PrFile>> {
  const k = `${prUrl}|${head}`;
  let p = patchCache.get(k);
  if (!p) {
    p = hostApi<{ files: PrFile[] }>({ id: "", name: "" }, "/api/runner/pr.files", { method: "POST", body: JSON.stringify({ url: prUrl }) }).then((r) => Object.fromEntries(r.files.map((f) => [f.path, f])));
    p.catch(() => patchCache.delete(k));
    patchCache.set(k, p);
    if (patchCache.size > 6) patchCache.delete(patchCache.keys().next().value!);
  }
  return p;
}

const sigOf = (f: { additions: number; deletions: number }) => `${f.additions}/${f.deletions}`;

export function FlowFiles({ files, total, prUrl, head, focus }: { files: PrDetail["files"]; total: number; prUrl: string; head: string; focus: { path: string; n: number } | null }) {
  const sorted = useMemo(() => [...files].sort((a, b) => a.path.localeCompare(b.path)), [files]);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [map, setMap] = useState<ViewedMap>(() => {
    try {
      return readViewed(localStorage.getItem(viewedKey(prUrl)));
    } catch {
      return {};
    }
  });
  const [patches, setPatches] = useState<Record<string, PrFile> | null | "failed">(null);
  const sigs = useMemo(() => Object.fromEntries(sorted.map((f) => [f.path, sigOf(f)])), [sorted]);
  const { viewed, changed } = useMemo(() => viewedState(map, sigs, head), [map, sigs, head]);
  const shown = all ? sorted : sorted.slice(0, 12);
  const root = useRef<HTMLElement>(null);
  const save = (next: ViewedMap) => {
    setMap(next);
    try {
      localStorage.setItem(viewedKey(prUrl), JSON.stringify(next));
    } catch {
      /* Viewed is only for this visit */
    }
  };
  const mark = (path: string, on: boolean) => {
    const next = { ...map };
    if (on) next[path] = markOf(head, sigs[path] ?? "");
    else delete next[path];
    save(next);
  };
  useEffect(() => {
    if (!open || patches) return;
    let live = true;
    patchesOf(prUrl, head).then(
      (p) => live && setPatches(p),
      () => live && setPatches("failed"),
    );
    return () => {
      live = false;
    };
  }, [open, patches, prUrl, head]);
  // "Open in diff" from a thread: that file's row opens and comes into view.
  useEffect(() => {
    if (!focus) return;
    if (!sorted.some((f) => f.path === focus.path)) return void window.open(`${prUrl}/files`, "_blank", "noopener,noreferrer");
    setAll(true);
    setOpen(focus.path);
    requestAnimationFrame(() => root.current?.querySelector(`[data-path="${CSS.escape(focus.path)}"]`)?.scrollIntoView({ block: "center" }));
  }, [focus?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className="prx-sec" aria-label="Files" ref={root}>
      <header className="prx-sec-head">
        <h3>
          Files <span className="prx-count">{total.toLocaleString()}</span>
        </h3>
        <span className="prx-acts">
          <span className="pf-viewed" title="Files you marked viewed">
            Viewed {viewed.size}/{Math.min(total, sorted.length)}
          </span>
          <a className="prx-link" href={`${prUrl}/files`} target="_blank" rel="noreferrer">
            Open the diff
          </a>
        </span>
      </header>
      <ul className="prx-list">
        {shown.map((f) => {
          const on = open === f.path;
          const seen = viewed.has(f.path);
          const patch = patches && patches !== "failed" ? patches[f.path]?.patch : undefined;
          return (
            <li key={f.path} data-path={f.path}>
              <button type="button" className={`prx-item prx-file ${f.change}${seen ? " pf-seen" : ""}`} aria-expanded={on} onClick={() => setOpen(on ? null : f.path)} title={`${f.path} (${f.change})`}>
                <span className="prx-path">
                  {f.path.includes("/") && <span className="prx-dir">{f.path.slice(0, f.path.lastIndexOf("/") + 1)}</span>}
                  {f.path.slice(f.path.lastIndexOf("/") + 1)}
                </span>
                {changed.has(f.path) && (
                  <Badge size="sm" tone="warning">
                    Changed
                  </Badge>
                )}
                <span className="prx-lines">
                  {f.additions > 0 && <span className="add">+{f.additions}</span>}
                  {f.deletions > 0 && <span className="del">−{f.deletions}</span>}
                </span>
              </button>
              {on && (
                <div className="pf-card">
                  <Checkbox label="Viewed" checked={seen} onChange={(e) => mark(f.path, e.target.checked)} />
                  {patches === null ? (
                    <p className="prx-quiet">Reading the change…</p>
                  ) : patch ? (
                    <DiffView path={f.path} lines={patchLines(patch)} defaultOpen maxHeight={300} />
                  ) : (
                    <p className="prx-quiet">
                      {patches === "failed" ? "The change didn't load." : `${wordsOfUrl(prUrl).name} doesn't show this one's change (a binary file, a very large one, or beyond the first 300 files).`}{" "}
                      <a className="prx-link" href={`${prUrl}/files`} target="_blank" rel="noreferrer">
                        Open the diff
                      </a>
                    </p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {sorted.length > shown.length ? (
        <button type="button" className="prx-more" onClick={() => setAll(true)}>
          Show {sorted.length - shown.length} more{total > sorted.length ? `, ${(total - sorted.length).toLocaleString()} more on ${wordsOfUrl(prUrl).name}` : ""}
        </button>
      ) : total > sorted.length ? (
        <a className="prx-more" href={`${prUrl}/files`} target="_blank" rel="noreferrer">
          {(total - sorted.length).toLocaleString()} more on {wordsOfUrl(prUrl).name}
        </a>
      ) : null}
    </section>
  );
}

