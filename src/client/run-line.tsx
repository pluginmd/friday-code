import { lazy, Suspense, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { headlineOf } from "./thought-headline.js";
import type { ToolCallStatus } from "@/components/affect/tool-call-card";
import { stepKind } from "../run-strip.js";
import { editCounts, testCounts } from "../rich-steps.js";
import { tickEvery } from "./presence.js";
import { doingVerb, stepsSummary } from "../step-summary.js";
import { Shine } from "./shine.js";
import { BrainIcon, CircleDotIcon, EyeIcon, GlobeIcon, MessageCircleQuestionIcon, PencilLineIcon, SearchIcon, SquareTerminalIcon, SquareArrowOutUpRightIcon, UsersIcon } from "lucide-react";
import "./run-line.css";
import { useHeldWords } from "./work-line.js";
import { Orb } from "@/components/aicss/Orb";
import { StepList, tookFor, type Step } from "./Response.js";
import { IdeChatContext } from "./ide/mode.js";
import { goingOver, LIVE_WORDS, runWords } from "../step-words.js";
import { foldReads } from "../ade-fold.js";

// The kit's Tool Call Group and Thinking Loader (components/affect), fetched as this file loads, so they are in hand by the first turn
// drawn, and kept out of the session screen's first download (test/client-bundle.test.ts).
const toolsKit = import("@/components/affect/tool-call-card");
const thinkKit = import("@/components/affect/thinking-loader");
const ToolCallGroup = lazy(() => toolsKit.then((m) => ({ default: m.ToolCallGroup })));
const ToolCallCard = lazy(() => toolsKit.then((m) => ({ default: m.ToolCallCard })));
// Each call drawn as what it is in its card (RichSteps.tsx StepBody; spec 18 phase 2), loaded with the first card opened.
const StepBody = lazy(() => import("./RichSteps.js").then((m) => ({ default: m.StepBody })));
/** The kinds a card draws as themselves: a command, a test run, an edit, a search. */
const RICH = new Set(["run", "test", "edit", "search"]);
/** What a call's card says beside its summary: an edit's lines in and out, a test run's counts. */
function stepSays(s: Step): string {
  if (!s.call || s.state === "running" || s.state === "waiting") return "";
  const kind = stepKind(s);
  if (kind === "edit") {
    const c = editCounts(s.call.args);
    return c && (c.added || c.removed) ? [c.added ? `+${c.added}` : "", c.removed ? `−${c.removed}` : ""].filter(Boolean).join(" ") : "";
  }
  if (kind === "test") {
    const t = testCounts(s.call.output);
    return t ? (t.failed ? `${t.failed} failed · ${t.passed} passed` : `${t.passed} passed`) : "";
  }
  return "";
}
const PLAN_STEP = /^(todo|todowrite|todo_write|update_plan)$/i;
/**
 * The least time a call's card says (and its group adds up): under a second it says nothing true. A read or a write answers at once
 * and four writes read "4ms" (ADE audit); and a call's time is from when its step was logged to its result, so a step logged as its
 * result came in reads "1ms" (real logs, 2026-12-16: `sleep 60; du -sh …` at 1ms, about 1 in 5 sleeps), and the group's clock fell
 * from its running count to that between steps.
 */
const SURE_MS = 1000;
/** A call's time as its card says it: none under SURE_MS. */
export const cardTime = (ms: number | undefined): number | undefined => (ms !== undefined && ms >= SURE_MS ? ms : undefined);
const ThinkingLoader = lazy(() => thinkKit.then((m) => ({ default: m.ThinkingLoader })));
// The kit's Thinking State (affectUI Pro, rebuilt; components/affect-pro): the working line's head, its pixel mark, the step under
// way shining and its clock (kit experiment, 2026-11-28).
const ThinkingState = lazy(() => import("@/components/affect-pro/thinking-state").then((m) => ({ default: m.ThinkingState })));

/** One kind of step in the tool group: the group reads its status and icon for its own line (Tool Call Group), the row is ours. */
function KindRow({ children }: { status: ToolCallStatus; icon: ReactNode; startedAt?: number | undefined; children: ReactNode }) {
  return <div className="rl-group">{children}</div>;
}
/** What a failed call said, for its card's error line: its last line that names an error or a failure, else its last line. */
const lastLine = (out: string) => {
  const lines = out.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return (lines.findLast((l) => /error|fail|✖|not ok|exception|denied|not found/i.test(l) && !/^ℹ|^#\s*fail\s+\d/i.test(l)) ?? lines.at(-1) ?? "It failed.").slice(0, 240);
};
const statusOf = (ss: readonly Step[]): ToolCallStatus => (ss.some((x) => x.state === "running") ? "running" : ss.some((x) => x.state === "failed") ? "error" : "success");

/**
 * A reply's work as one line (Arun, 2026-11-14, direction A of the working-state mockups: "instead of having so many of these",
 * the column of "Thought for 5s · Ran a command" rows). While the agent works the line says the step under way and changes in
 * place, the words shining across ("add that shimmer animation tho like how it goes across the text"), with a tick per step and
 * the clock. Done, it is one summary, "Worked 2m 40s · read 4 files, ran 5 commands", which opens to the steps grouped by kind
 * and what it said along the way. Ported to the open-source edition from Friday Teams 566e73d9.
 */

type Block = { kind: "work"; id: string; steps: Step[] } | { kind: "think"; key: string; thought: string; secs: number } | { kind: string };

/** What a step is doing, said while it runs: "Running npm test", "Reading cart.ts". */
const doingOf = (s: Step) => `${doingVerb(s.verb)}${s.target ? ` ${clip(s.target, 72)}` : ""}`;
const clip = (s: string, n: number) => ((t) => (t.length > n ? `${t.slice(0, n - 1)}…` : t))(s.replace(/\s+/g, " "));
const baseOf = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/**
 * A crew mate's step said in plain words for its working line (work-line.tsx): "Reading checkout.ts", "Searching the code",
 * "Running the tests", never the raw command; `full` is the whole of it, for the hover. `kind` is the face's motion.
 */
export function plainStep(blocks: readonly Block[], waiting = false): { words: string; full: string; kind: string } {
  if (waiting) return { words: "Waiting for an answer", full: "Waiting for an answer", kind: "" };
  const steps = blocks.flatMap((b) => (b.kind === "work" && "steps" in b ? b.steps : []));
  const s = steps.findLast((x) => x.state === "running") ?? (blocks.at(-1)?.kind === "think" ? undefined : steps.at(-1));
  if (!s) return { words: "Thinking", full: "Thinking", kind: "think" };
  const full = doingOf(s);
  const k = stepKind(s);
  const file = s.target ? clip(baseOf(s.target), 40) : "";
  if (s.verb === "Searched the web") return { words: "Searching the web", full, kind: "search" };
  if (k === "read") return { words: file ? `Reading ${file}` : "Reading files", full, kind: "read" };
  if (k === "search") return { words: "Searching the code", full, kind: "search" };
  if (k === "edit") return { words: file ? `Editing ${file}` : "Editing files", full, kind: "edit" };
  if (k === "test") return { words: "Running the tests", full, kind: "run" };
  if (k === "run") return { words: /\b(build|tsc|compile)\b/i.test(s.target ?? "") ? "Building" : "Running a command", full, kind: "run" };
  return { words: doingVerb(s.verb).replace(/…$/, ""), full, kind: "work" };
}

/**
 * A coding session's step under way, said as exactly what it is (Arun, 2026-12-15: "show what is being ran or done… rather than just
 * getting started... running a command"): "Running npm test", "Reading cart.ts", "Searching for “roundHalf”", where the crew's line
 * keeps its plain words (plainStep). The whole step stays on hover.
 */
export function exactStep(s: Step): string {
  const t = (s.target ?? "").replace(/\s+/g, " ").trim();
  if (!t) return plainStep([{ kind: "work", id: "", steps: [s] }]).words;
  if (s.verb === "Searched the web") return `Searching the web for “${clip(t, 48)}”`;
  const k = stepKind(s);
  if (k === "run" || k === "test") return runWords(s.call && typeof s.call.args.command === "string" ? s.call.args.command : t, typeof s.call?.args.description === "string" ? s.call.args.description : undefined, 60);
  if (k === "read") return `Reading ${clip(baseOf(t), 48)}`;
  if (k === "edit") return `${s.verb === "Wrote" ? "Writing" : "Editing"} ${clip(baseOf(t), 48)}`;
  if (k === "search") return `Searching for “${clip(t, 44)}”`;
  return clip(doingOf(s), 72);
}

/** Each kind of step's mark in the opened line (Arun, 2026-11-17: "add svg icons next to the steps like looked at, searched, changed, ran"). */
function GroupIcon({ k, tip }: { k: string; tip?: string }) {
  const I = k === "think" ? BrainIcon : k === "read" ? EyeIcon : k === "search" ? SearchIcon : k === "edit" ? PencilLineIcon : k === "run" ? SquareTerminalIcon : k === "web" ? GlobeIcon : k === "open" ? SquareArrowOutUpRightIcon : k === "ask" ? MessageCircleQuestionIcon : k === "crew" ? UsersIcon : CircleDotIcon;
  const mark = <I className="rl-icon" data-k={k.split(":")[0]} aria-hidden="true" />;
  // Code's column drops the kind's word beside its mark; the mark carries it as a tip (a span of its own: a tip is not given to an svg).
  return tip ? <span className="rl-mk" title={tip}>{mark}</span> : mark;
}

/** The kinds whose mark is their own (the rest share the dot, so keep their word). */
const OWN_MARK = new Set(["read", "search", "edit", "run", "web", "open", "think"]);

/** The kind a step's group is: what it looked at, searched, changed, ran, or anything else by its own verb. */
function groupOf(s: Step): { key: string; label: string } {
  if (s.mark === "@") return { key: "crew", label: "With the crew" };
  if (s.verb === "Searched the web") return { key: "web", label: "Searched the web" };
  if (s.verb === "Opened") return { key: "open", label: "Opened" };
  const k = stepKind(s);
  if (k === "read") return { key: "read", label: "Looked at" };
  if (k === "search") return { key: "search", label: "Searched" };
  if (k === "edit") return { key: "edit", label: "Changed" };
  if (k === "run" || k === "test") return { key: "run", label: "Ran" };
  if (k === "ask") return { key: "ask", label: "Asked" };
  return { key: `other:${s.verb}`, label: s.verb };
}

/** What kind of step is under way, for the mascot's motion beside the reply (style.css .rsp-avatar[data-doing]). */
export function doingKind(blocks: readonly Block[], live: boolean): string {
  if (!live) return "";
  const steps = blocks.flatMap((b) => (b.kind === "work" && "steps" in b ? b.steps : []));
  const now = steps.findLast((s) => s.state === "running");
  if (!now) return blocks.at(-1)?.kind === "think" || !steps.length ? "think" : "work";
  const k = stepKind(now);
  return k === "test" ? "run" : k;
}

/** "0:42"-style: how long it has worked, ticking with the page's one clock. */
export function Clock({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // The page's one 1-second ticker, shared with every other clock and still while the window is hidden (presence.tsx).
    return tickEvery(1000, setNow);
  }, []);
  return <span className="rl-clock">{now - since >= 1000 ? tookFor(now - since) : ""}</span>;
}

/** The runs whose steps were opened, by RunLine's openKey: still open when the feed draws them again. */
const OPENED = new Set<string>();
/** Opens a run's steps before its line is drawn (a find that reached them in a row not drawn in full yet: RunSketch). */
export const keepOpen = (key: string): void => void OPENED.add(key);

/**
 * A turn's steps in words where the turn isn't drawn in full yet (run-block.tsx RunSketch): hidden until a search finds them
 * (hidden="until-found"), the browser's own find and the chat's (ChatFind.tsx), and found, the turn's steps open once it is drawn
 * (Arun, 2026-12-12: "It is hard to search for things in the past turns").
 */
export function FoundSteps({ groups, onFound }: { groups: { key: string; steps: Pick<Step, "verb" | "target">[] }[]; onFound: (group: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const found = useRef(onFound);
  found.current = onFound;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // childNodes, not children: React draws no text between the groups, and the tests' DOM (test/fake-dom.ts) has no `children`,
    // where iterating it threw and the feed drew nothing (test/client-perf-feed.test.ts).
    for (const g of Array.from(el.childNodes)) (g as Element).setAttribute?.("hidden", "until-found");
    const on = (e: Event) => found.current((e.target as HTMLElement).dataset.g ?? "");
    el.addEventListener("beforematch", on);
    return () => el.removeEventListener("beforematch", on);
  }, [groups.length]);
  return (
    <div ref={box} className="rl-found">
      {groups.map((g) => (
        <div key={g.key} data-g={g.key}>
          {g.steps.map((x) => [x.verb, x.target].filter(Boolean).join(" ")).join("\n")}
        </div>
      ))}
    </div>
  );
}

/** How long before the first word a coding session's line goes from "Reading your message" to who it is waiting on. */
const SLOW_START_MS = 10_000;

export function RunLine({ blocks, live, since, took, waiting = false, writing = false, drafting = "", thought = "", waitingOn = "", forecast, notes, asides = [], plain = false, startOpen = false, bare = false, openKey }: { /** Friday's notes to the agent in this settled turn (and its tool compacting): a row each after its steps, counted on its line. */ asides?: { key: number; name: string; what: string; text: string }[]; /** What it is thinking about now, in a line (useLaneThought), while it thinks aloud. */ thought?: string; /** The model its first word is coming from ("Opus 5.5"), said once it has been a while; "the model" when it isn't known. */ waitingOn?: string; /** The run this line is for (session, lane and run): opened once, it opens again wherever it is drawn again. */ openKey?: string; blocks: readonly Block[]; live: boolean; since?: number; took: number; waiting?: boolean; writing?: boolean; /** The step it is writing out now, in words ("Writing instructions for 9 subagents"). */ drafting?: string; forecast?: string; /** What it said along the way, shown when the line is opened. */ notes?: ReactNode; /** A crew mate's: the step under way and the clock, without a tick per step. */ plain?: boolean; /** Shown opened (a crew mate's work, asked for from its message). */ startOpen?: boolean; /** Its steps alone, under a line that already says the one under way (work-line.tsx WorkLine): no head, each kind closed until pressed. */ bare?: boolean }) {
  const inColumn = useContext(IdeChatContext) !== null;
  const [open, setOpenNow] = useState(startOpen || bare || (!!openKey && OPENED.has(openKey)));
  const setOpen = (v: boolean) => {
    setOpenNow(v);
    if (openKey) void (v ? OPENED.add(openKey) : OPENED.delete(openKey));
  };
  // The group opened: undefined follows the step under way while it works (its group opens as the line does), null is none.
  const [group, setGroup] = useState<string | null | undefined>(undefined);
  // The step opened in a kind: undefined follows the first failure, so its output shows without a press.
  const [shownStep, setShownStep] = useState<string | null | undefined>(undefined);
  const body = useId();
  // A plan tool's calls are the turn's plan card (ade/AdeCards.tsx PlanCard), not steps in its tool group as well.
  const steps = blocks.flatMap((b) => (b.kind === "work" && "steps" in b ? b.steps : [])).filter((s) => !PLAN_STEP.test(s.call?.name ?? ""));
  const thinks = blocks.filter((b): b is Extract<Block, { kind: "think" }> => b.kind === "think" && "thought" in b);
  const thoughtOwn = thinks.some((t) => t.thought.trim());
  const thoughtSecs = thinks.reduce((n, t) => n + t.secs, 0);
  const running = steps.findLast((s) => s.state === "running");
  const failed = steps.filter((s) => s.state === "failed").length;

  // The line: while it works, the step under way; done, the whole run in a sentence.
  // Said as the crew's working line says it (work-line.tsx): the step in plain words ("Running the tests"), the whole command on
  // hover, each step held a moment and risen in, a long think said its other ways (Arun, 2026-11-17: "bring this work line stuff
  // design into the coding sessions... more advanced for the coding session and interactive as well").
  const plainNow = plainStep(blocks, waiting);
  // Between steps, the words the sidebar's row, the side panel and the board say (step-words.ts LIVE_WORDS, spec 13 polish): writing its
  // answer, thinking (aloud, or its last step back), or not heard from yet.
  // Its words streaming beat a step that still looks under way: a model writing has had its steps back, and a step whose result is
  // never logged (a plan) read "Planning" over its streaming answer until a reload, then "Writing its answer" (2026-11-24 walk).
  // A step it is still writing out says what it is (Arun, 2026-11-29: "we need better working states instead of just thinking about
  // what to do next"): nine subagents' instructions took minutes to write and the line said "Thinking about what to do next" all along.
  // Like its words, it beats a step that still looks under way: a model writing has had its steps back.
  // Between steps it says what it is going over, as the sidebar and side panel do (step-words.ts goingOver): "Going over README.md".
  // Its subagents out: said as that, where the line said "Getting started" for as long as they worked (subagents aren't steps, so a
  // reply with only them had none; Arun's own Friday, 2026-11-30, two subagents). Anything in the reply at all is past starting.
  const subsOut = blocks.reduce((n, b) => n + (b.kind === "subs" && "rows" in b ? (b.rows as { state: string }[]).filter((r) => r.state === "working").length : 0), 0);
  // A coding session's line says each step exactly (exactStep: "Running npm test", not "Running the tests"), what it is thinking about
  // while it thinks aloud (`thought`, its last finished sentence), and before its first word, that it has the message, then after a
  // while who it is waiting on (Arun, 2026-12-15: "give the working states more info and stuff rather than just getting started").
  const exact = !plain && !bare;
  const lastDone = steps.findLast((s) => s.state !== "running" && s.state !== "waiting");
  const starting = live && !waiting && !writing && !drafting && !thought && !running && !subsOut && !blocks.length && !steps.length;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!starting || !exact || since === undefined) return;
    const t = setTimeout(() => setSlow(true), Math.max(0, since + SLOW_START_MS - Date.now()));
    return () => clearTimeout(t);
  }, [starting, exact, since]);
  const startWords = !exact ? LIVE_WORDS.starting : slow ? `Waiting on ${waitingOn || "the model"}` : "Reading your message";
  const between = (exact && lastDone ? goingOver(exactStep(lastDone)) : goingOver(plainNow.words)) || LIVE_WORDS.thinking;
  const word = waiting ? "Waiting for an answer" : writing ? LIVE_WORDS.writing : drafting ? drafting : running ? (exact ? exactStep(running) : plainNow.words) : subsOut ? `Waiting on ${subsOut === 1 ? "a subagent" : `${subsOut} subagents`}` : exact && thought ? headlineOf(thought) : blocks.length || steps.length ? (steps.length && blocks.at(-1)?.kind !== "think" ? between : LIVE_WORDS.thinking) : startWords;
  // Nothing to open yet (a reply only writing): the line is its words and clock alone.
  const empty = !steps.length && !thinks.length && !asides.length;
  // The whole thought on hover when the line shows its headline (thought-headline.ts).
  const full = running && !drafting ? doingOf(running) : exact && thought && word === headlineOf(thought) ? thought.trim() : word;
  const words = useHeldWords(word, live);
  // A failed step is the one worth reading: done, its kind opens first and the step shows what it printed (its error), where a
  // working run opens on the step under way.
  const firstFail = steps.find((x) => x.state === "failed");
  const opened = group === undefined ? (live && running && !bare ? groupOf(running).key : !live && firstFail && !bare ? groupOf(firstFail).key : null) : group;
  const pick = (key: string) => setGroup(opened === key ? null : key);
  const summary = stepsSummary(steps, thoughtSecs);
  const doneLine = [took >= 1000 ? `Worked ${tookFor(took)}` : "", took >= 1000 ? summary.charAt(0).toLowerCase() + summary.slice(1) : summary].filter(Boolean).join(" · ");

  // Opened: the steps by kind, in the order each kind first came up, and the thinking first when there was some.
  const groups: { key: string; label: string; steps: Step[] }[] = [];
  for (const s of steps) {
    const g = groupOf(s);
    const at = groups.find((x) => x.key === g.key);
    if (at) at.steps.push(s);
    else groups.push({ ...g, steps: [s] });
  }
  // Who it talked with, for the crew's line ("Messaged Ivy, posted an update"); what it touched, for the rest.
  const what = (g: { key?: string; steps: Step[] }) =>
    g.key === "crew" ? clip([...new Set(g.steps.map((s) => s.verb))].map((v, i) => (i ? v.charAt(0).toLowerCase() + v.slice(1) : v)).join(", "), 90) : clip([...new Set(g.steps.map((s) => s.target).filter((t): t is string => !!t))].join(", "), 90);
  const side = (g: { key: string; steps: Step[] }) => {
    const bad = g.steps.filter((s) => s.state === "failed").length;
    const n = g.steps.length;
    if (bad) return { text: `${bad} failed`, tone: "bad" };
    if (g.steps.some((s) => s.state === "running")) return { text: "now", tone: "live" };
    return { text: g.key === "read" || g.key === "edit" ? `${new Set(g.steps.map((s) => s.target)).size} file${new Set(g.steps.map((s) => s.target)).size === 1 ? "" : "s"}` : `${n}×`, tone: "" };
  };

  const toolsLine = `Used ${steps.length} tool${steps.length === 1 ? "" : "s"}`;
  // A coding session's turn (the redesign of 2026-11-27): while it works, what it is doing rolls through in a small box of its own
  // (the words shining, its clock beside them); its tool calls are one card under it, "Used 4 tools · 1 failed", opening to them by
  // kind and each to its result. Done, the card's line is the run's summary. A crew mate's steps (bare) keep their thin rule.
  // A kind's row and the thinking's, one each for the opened line and Code's column.
  const thinkRow = thinks.length > 0 && (
    <>
      <button type="button" className="rl-row" aria-expanded={opened === "think"} onClick={() => pick("think")}>
        <span className="rl-label"><GroupIcon k="think" {...(inColumn && thoughtOwn ? { tip: "Thought" } : {})} /><span className="rl-lt" {...(thoughtOwn ? { "data-own": "" } : {})}>Thought</span></span>
        <span className="rl-what">{clip(thinks.map((t) => t.thought).join(" "), 90)}</span>
        <span className="rl-side">{thoughtSecs ? tookFor(thoughtSecs * 1000) : ""}</span>
      </button>
      {opened === "think" && <p className="rsp-tl-thought rl-thought">{thinks.map((t) => t.thought).join("\n\n")}</p>}
    </>
  );
  const groupHead = (g: { key: string; label: string; steps: Step[] }) => {
    const st = side(g);
    // Code's column says the kind with its mark alone (data-own), where the mark is its own and the row has words to go with it.
    const own = OWN_MARK.has(g.key) && !!what(g);
    return (
      <button type="button" className="rl-row" aria-expanded={opened === g.key} onClick={() => pick(g.key)}>
        <span className="rl-label"><GroupIcon k={g.key} {...(inColumn && own ? { tip: g.label } : {})} /><span className="rl-lt" {...(own ? { "data-own": "" } : {})}>{g.label}</span></span>
        <span className="rl-what">{what(g)}</span>
        <span className={`rl-side${st.tone ? ` ${st.tone}` : ""}`}>{st.text}</span>
      </button>
    );
  };
  const bodyEl = open && !empty && (
    <div id={body} className="rl-body">
      {thinks.length > 0 && (
        <div className="rl-group">
          {thinkRow}
        </div>
      )}
      {groups.map((g) => {
        return (
          <div key={g.key} className="rl-group">
            {groupHead(g)}
            {opened === g.key && <StepList steps={g.steps} />}
          </div>
        );
      })}
      {notes}
    </div>
  );
  // The turn's tools as the kit's Tool Call Group (Arun, 2026-11-27: one row per call): one line, "Used 4 tools · 1 failed" with
  // their time and the marks of the kinds it used last, opening to a Tool Call Card per call (its icon, name, what it was for, time
  // and status, opening to its arguments and what it printed; a failure opens by itself to its error). Code's column keeps its
  // rows by kind (Arun, 2026-11-17: "add svg icons next to the steps like looked at, searched, changed, ran"). Done, its line is
  // the run's summary.
  // The group says how many failed itself ("· 1 failed"), so the summary leaves its own count out.
  // Friday's notes said after the steps, "Read 4 files, ran 5 commands · 3 Friday notes" (Arun, 2026-12-16), or alone.
  const fn = asides.filter((a) => a.name === "friday").length;
  const doneLabel = [steps.length || thinks.length ? ((t) => t.charAt(0).toUpperCase() + t.slice(1))(summary.replace(/\s*[·,]\s*\d+ failed\b/g, "")) : "", fn ? `${fn} Friday note${fn === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ") || "Compacted its context";
  const asideCards = asides.map((a) => <ToolCallCard key={`n${a.key}`} name={a.name} summary={a.what} icon={<GroupIcon k={a.name} />} status="success" result={a.text} />);
  // While it works, the card says what it has done so far ("Read README.md, edited README.md, ran 1 command") rather than "Used 6 tools",
  // the step under way being the line above it; a failure is counted in it while a step runs, as the card says it beside its own line after.
  const doneSoFar = steps.filter((s) => s.state !== "running" && s.state !== "waiting");
  const liveRunning = exact && doneSoFar.length ? stepsSummary(doneSoFar, 0) : toolsLine;
  const liveLabel = exact && doneSoFar.length ? liveRunning.replace(/\s*[·,]\s*\d+ failed\b/g, "") : toolsLine;
  const card = !empty && (
    <Suspense fallback={<div className="rl-card rl-wait"><span className="rl-done">{live ? liveLabel : doneLabel}</span></div>}>
      <ToolCallGroup open={open} onOpenChange={setOpen} label={live ? (steps.length ? liveLabel : summary) : doneLabel} runningLabel={liveRunning} className={!live && took > 0 && took < 1000 ? "rl-tools rl-quick" : "rl-tools"} {...(!live && took >= 1000 ? { duration: took } : {})}>
        {inColumn ? (
          [
            thinks.length > 0 && (
            <KindRow key="think" status="success" icon={<GroupIcon k="think" />}>
              {thinkRow}
            </KindRow>
            ),
            ...groups.map((g) => {
            const status = statusOf(g.steps);
            return (
              <KindRow key={g.key} status={status} icon={<GroupIcon k={g.key} />} {...(status === "running" && since !== undefined ? { startedAt: since } : {})}>
                {groupHead(g)}
                {opened === g.key && <StepList steps={g.steps} shown={shownStep === undefined ? (g.steps.find((x) => x.state === "failed" && x.detail)?.id ?? null) : shownStep} onShown={setShownStep} />}
              </KindRow>
            );
          }),
          ...asideCards,
          ]
        ) : (
          [
            ...(thinks.length ? [<ToolCallCard key="think" memoKey={`think|${thinks.length}|${thinks.reduce((n, t) => n + t.thought.length, 0)}`} name="thinking" summary={clip(thinks.map((t) => t.thought).join(" "), 90)} icon={<GroupIcon k="think" />} status="success" result={thinks.map((t) => t.thought).join("\n\n")} {...(thoughtSecs ? { duration: thoughtSecs * 1000 } : {})} />] : []),
            // Reads and searches in a row are one line (ADE frame 1): "Looked at how the cart is totalled · cart.ts · tax.ts · 4 more".
            ...foldReads(steps, (x) => (x.state !== "failed" && x.state !== "running" && (stepKind(x) === "read" || stepKind(x) === "search") ? (stepKind(x) as "read" | "search") : null), (x) => x.file ?? (stepKind(x) === "read" ? (x.target ?? "") : ""), (x) => x.thought ?? "").map((f) => {
              if (f.kind === "reads") {
                const ss = f.steps!;
                return (
                  <ToolCallCard
                    key={`reads-${ss[0]!.id}`}
                    memoKey={`reads|${ss.map((x) => `${x.id}:${x.state}:${x.call?.output.length ?? 0}`).join(",")}`}
                    name="read"
                    className="rl-reads"
                    summary={[f.title, ...f.files!, ...(f.more ? [`${f.more} more`] : [])].join(" · ")}
                    icon={<GroupIcon k={ss.every((x) => stepKind(x) === "search") ? "search" : "read"} />}
                    status="success"
                    body={<StepList steps={ss} />}
                  />
                );
              }
              const x = f.step!;
              const status: ToolCallStatus = x.state === "running" ? "running" : x.state === "failed" ? "error" : "success";
              return (
                <ToolCallCard
                  key={x.id}
                  memoKey={`${x.id}|${x.state}|${x.call?.ms ?? ""}|${x.call?.output.length ?? 0}`}
                  name={(x.call?.name ?? x.verb).toLowerCase()}
                  summary={`${x.target ? `${x.verb} ${clip(x.target, 80)}` : x.verb}${x.state === "waiting" ? " · didn't run" : ""}${((t) => (t ? ` · ${t}` : ""))(stepSays(x))}`}
                  icon={<GroupIcon k={groupOf(x).key} />}
                  status={status}
                  {...(x.call ? { args: x.call.args, startedAt: x.call.startedAt } : {})}
                  {...(x.call?.output ? { result: x.call.output.length > 6000 ? `${x.call.output.slice(0, 6000)}\n…` : x.call.output } : {})}
                  {...((d) => (d !== undefined ? { duration: d } : {}))(cardTime(x.call?.ms))}
                  {...(status === "error" ? { error: lastLine(x.call?.output ?? ""), defaultOpen: true } : {})}
                  {...(x.call && status !== "running" && RICH.has(stepKind(x)) && (stepKind(x) !== "edit" || editCounts(x.call.args))
                    ? {
                        body: (
                          <Suspense fallback={null}>
                            <StepBody s={x} />
                          </Suspense>
                        ),
                      }
                    : {})}
                />
              );
            }),
            ...asideCards,
          ]
        )}
      </ToolCallGroup>
    </Suspense>
  );
  if (!bare)
    return (
      <div className={`rl${live ? " live" : ""}${failed && !live ? " has-fail" : ""}`}>
        {/* What it is doing as the kit's Thinking Loader: each new step rolls in over the last and the box glides to its width. Its
            clock counts beside it; waiting on you, the head's "Waiting on you" says so and this line steps aside. */}
        {live && !waiting && (
          <div className="rl-think">
            <span className="rl-now" {...(full !== words ? { title: full } : {})}>
              <Suspense fallback={<Shine on className="rl-now">{words}</Shine>}>
                <ThinkingState steps={[]} live headOnly title={words} {...(since !== undefined ? { since } : {})} />
              </Suspense>
            </span>
            {/* No "usually ~1 min · 5h limit around 2:22 PM" beside it (Arun, 2026-12-02: "get rid of this too"). */}
          </div>
        )}
        {card}
        {/* Done with nothing to open (a reply that only wrote): its line alone. */}
        {!live && empty && doneLine && <div className="rl-quiet">{doneLine}</div>}
      </div>
    );
  return (
    <div className={`rl${live ? " live" : ""}${failed && !live ? " has-fail" : ""} bare`}>
      {bodyEl}
    </div>
  );
}
