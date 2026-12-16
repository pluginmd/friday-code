/**
 * Teach by showing (spec 28, behaviour 5; Arun, 2026-12-12: "Teach Ivy a task"): from the mate's Routines page the person does a task
 * once in the mate's own browser. A recording pill with a timer shows while they do (up to ten minutes), the steps seen so far under
 * it; Stop writes them down in plain words, and the review lists each one, editable or removable, with what changes each time. Try
 * it once runs it in the mate's browser; Make it a routine opens the routine form and saves a normal skill and a routine that calls it.
 *
 * Only Friday's own browser is watched, through the page's own events: never the screen, never the microphone, never a typed value
 * (teach.ts). Drawn at the window's root (screen-store.tsx ScreenHostGate) so it lasts while the person is on the mate's screen.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { Identity } from "./storage.js";
import { PencilIcon, PlayIcon, PlusIcon, RepeatIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { blankFor, blanksOf, collector, collectorSource, COLLECT_MARK, Recorder, readRaw, reword, skillInputs, wordsFor, type RawEvent, type TeachStep } from "../teach.js";
import type { CheckIn } from "../teammate-checkins.js";
import { api } from "./api.js";
import { RoutineEditor, RunChip } from "./MateRoutines.js";
import { screenHeld, screenKey, screenViews, showScreen } from "./screen-store.js";
import { refreshTeam } from "./Teammates.js";
import { useConfirm } from "./ui.js";
import { colourOf } from "./work-kit.js";
import "./mate-teach.css";

type Phase = "ask" | "starting" | "recording" | "drafting" | "review" | "routine";
interface TestView {
  id: string;
  state: "running" | "succeeded" | "failed" | "needs";
  steps: ("wait" | "now" | "done" | "failed" | "waiting")[];
  reason?: string;
  asking?: { index: number; kind: string; words: string };
}
type View = HTMLElement & { executeJavaScript?(code: string): Promise<unknown> };

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const KIND_WORD: Record<string, string> = { money: "money", delete: "deleting", outside: "sending outside", ship: "shipping", keys: "keys" };

/** Waits for the mate's page to be drawn (the webview of its screen), up to `ms`. */
async function pageOf(key: string, ms = 20_000): Promise<View | null> {
  for (let t = 0; t < ms; t += 200) {
    const v = screenViews.get(key) as View | undefined;
    if (v) return v;
    await new Promise((r) => setTimeout(r, 200));
  }
  return null;
}

/** A mate being taught a task, as its Routines page asks for it. */
export interface TeachSeed {
  identity: Identity;
  mate: { id: string; name: string; lane: string };
}

/**
 * Opens the teaching drawer, or closes it (null). It draws itself into a root of its own at the window's edge, so none of it is in
 * the app's first load: the Routines page loads this file only when Teach is pressed.
 */
let host: { el: HTMLElement; root: Root } | null = null;
export function openTeach(seed: TeachSeed | null): void {
  if (host) {
    host.root.unmount();
    host.el.remove();
    host = null;
  }
  if (!seed) return;
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  host = { el, root };
  root.render(<TeachHost seed={seed} />);
}

export function TeachHost({ seed }: { seed: TeachSeed }) {
  const { identity, mate } = seed;
  const [phase, setPhase] = useState<Phase>("ask");
  const [url, setUrl] = useState("");
  const [err, setErr] = useState("");
  const [, tick] = useState(0);
  const rec = useRef<Recorder | null>(null);
  const place = useRef<{ sid: string; lane: string } | null>(null);
  const stops = useRef<(() => void)[]>([]);
  const [steps, setSteps] = useState<TeachStep[]>([]);
  const [name, setName] = useState("");
  const [when, setWhen] = useState("");
  const [capNote, setCapNote] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [test, setTest] = useState<TestView | null>(null);
  const [paused, setPaused] = useState(false);
  const [ask, confirmUI] = useConfirm();
  const alive = useRef(true);
  const post = useCallback(<T,>(sub: string, body: unknown = {}) => api<T>(identity, `/api/teammates/${mate.id}/teach/${sub}`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }), [identity, mate.id]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stops.current.forEach((f) => f());
    };
  }, []);

  /** Gives the page back and forgets the recording. */
  const release = useCallback(async () => {
    stops.current.forEach((f) => f());
    stops.current = [];
    const at = place.current;
    if (at) {
      screenHeld(screenKey(at.sid, at.lane), undefined);
      await post("stop").catch(() => {});
    }
  }, [post]);
  const close = useCallback(() => {
    void release();
    openTeach(null);
  }, [release]);

  // The clock: redrawn while recording, and the limit ends it.
  useEffect(() => {
    if (phase !== "recording") return;
    const t = setInterval(() => {
      const r = rec.current;
      if (!r) return;
      if (r.check()) void finish();
      else tick((n) => n + 1);
    }, 500);
    return () => clearInterval(t);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const begin = async () => {
    setErr("");
    if (!url.trim()) return setErr("Say the web address it starts on, like zendesk.com.");
    setPhase("starting");
    try {
      const r = await post<{ sid: string; lane: string; url: string }>("start", { url: url.trim() });
      place.current = { sid: r.sid, lane: r.lane };
      const key = screenKey(r.sid, r.lane);
      screenHeld(key, "person");
      showScreen(r.sid, r.lane);
      const view = await pageOf(key);
      if (!view) throw new Error(`${mate.name}'s browser didn't open. Try again.`);
      const recorder = new Recorder();
      rec.current = recorder;
      recorder.add({ t: "open", url: r.url });
      const on = (ev: RawEvent) => {
        if (recorder.add(ev)) tick((n) => n + 1);
      };
      const hear = (name: string, fn: (e: Event & { url?: string; isMainFrame?: boolean; title?: string; message?: string }) => void) => {
        view.addEventListener(name, fn as EventListener);
        stops.current.push(() => view.removeEventListener(name, fn as EventListener));
      };
      hear("did-navigate", (e) => e.url && on({ t: "open", url: e.url }));
      hear("did-navigate-in-page", (e) => e.isMainFrame && e.url && on({ t: "open", url: e.url }));
      hear("page-title-updated", (e) => (recorder.title(e.title ?? ""), tick((n) => n + 1)));
      if (typeof view.executeJavaScript === "function") {
        // The mate's page itself (the desktop app's webview): the recorder runs inside it and tells what happened by the page's console.
        const inject = () => void view.executeJavaScript!(collectorSource()).catch(() => {});
        hear("dom-ready", inject);
        hear("console-message", (e) => {
          const m = e.message ?? "";
          if (!m.startsWith(COLLECT_MARK)) return;
          try {
            const ev = readRaw(JSON.parse(m.slice(COLLECT_MARK.length)));
            if (ev) on(ev);
          } catch {
            /* not ours */
          }
        });
        inject();
      } else stops.current.push(collector(view, on));
      setPhase("recording");
    } catch (e) {
      await release();
      setErr((e as Error).message || "It didn't start. Try again.");
      setPhase("ask");
    }
  };

  const finish = async () => {
    const r = rec.current;
    if (!r || !place.current) return;
    r.stop();
    if (r.capped === "time") setCapNote("It stopped at 10 minutes, the longest a recording runs. Here is what was seen.");
    else if (r.capped === "steps") setCapNote("It stopped at 60 steps, the most a recording keeps. Here is what was seen.");
    await release();
    if (!r.steps.length) {
      setErr("Nothing was seen. Do the task in the page, then press Stop.");
      return setPhase("ask");
    }
    setPhase("drafting");
    const d = await post<{ draft: { name: string; when: string; steps: string[] } }>("draft", { steps: r.steps }).catch(() => null);
    if (!alive.current) return;
    const kept = d?.draft && d.draft.steps.length === r.steps.length ? r.steps.map((s, i) => ({ ...s, words: d.draft.steps[i]! })) : r.steps;
    setSteps(kept);
    setName(d?.draft.name ?? "A task I was shown");
    setWhen(d?.draft.when ?? "");
    setPhase("review");
  };

  const blanks = useMemo(() => blanksOf(steps), [steps]);
  const change = (id: string, f: (s: TeachStep) => TeachStep) => (setTest(null), setSteps((all) => all.map((s) => (s.id === id ? f(s) : s))));
  const remove = (id: string) => (setTest(null), setSteps((all) => all.filter((s) => s.id !== id)));
  const toggleBlank = (s: TeachStep) =>
    change(s.id, (x) => {
      const next: TeachStep = { ...x };
      if (x.blank) delete next.blank;
      else next.blank = blankFor(x.label ?? "choice");
      return { ...next, words: wordsFor(next) };
    });
  const add = () => (setTest(null), setSteps((all) => [...all, { id: `n${Date.now().toString(36)}`, kind: "click", words: "Click ", label: "" }]));

  // A test run: started, then asked for until it settles.
  const poll = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(poll.current), []);
  const follow = useCallback(
    (id: string) => {
      const look = async () => {
        const r = await api<{ job: TestView }>(identity, `/api/teammates/${mate.id}/teach/test/${id}`).catch(() => null);
        if (!alive.current || !r) return;
        setTest(r.job);
        if (r.job.state === "running") poll.current = setTimeout(() => void look(), 600);
      };
      void look();
    },
    [identity, mate.id],
  );
  const tryIt = async () => {
    setErr("");
    const live = steps.filter((s) => s.words.trim() && (s.kind !== "click" || s.label));
    if (!live.length) return setErr("Add a step first.");
    const missing = blanks.find((b) => !values[b]?.trim());
    if (missing) return setErr(`Type the ${missing.replace(/^the /, "")} to try it with.`);
    try {
      const r = await post<{ job: TestView }>("test", { steps: live, values });
      setTest(r.job);
      follow(r.job.id);
    } catch (e) {
      setErr((e as Error).message || "It didn't start.");
    }
  };
  const answer = (allow: boolean) => test && void api(identity, `/api/teammates/${mate.id}/teach/test/${test.id}/answer`, { method: "POST", body: JSON.stringify({ allow }), headers: { "Content-Type": "application/json" } }).then(() => follow(test.id));

  const routineStart: CheckIn = useMemo(() => {
    const inputs = skillInputs(steps);
    return { id: newId(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, name, every: "weekdays", at: "09:00", days: [], text: `Do “${name}” the way you were taught: follow its saved steps in your browser.${inputs ? ` Ask the person for ${inputs} first.` : ""} Stop at the first step that fails and say which step and why.` };
  }, [name, steps]);
  const save = async (c: CheckIn) => {
    await post("save", { name, when, steps, routine: c, ...(test && test.state !== "running" ? { test: test.id } : {}) });
    await refreshTeam(identity);
    close();
  };

  const who = { ["--who" as string]: colourOf(mate.lane) } as CSSProperties;
  const r = rec.current;
  const shownSteps = r?.steps ?? [];
  return (
    <>
      {phase === "recording" &&
        r &&
        createPortal(
          <div className="tch-rec" style={who}>
            <div className="tch-pill" role="status" aria-label="Recording">
              <span className={`tch-dot${paused ? " is-paused" : ""}`} aria-hidden="true" />
              <span className="tch-time">
                {paused ? "Paused" : "Recording"} {clock(r.elapsed())}
              </span>
              <Button size="sm" variant="ghost" onClick={() => (paused ? (r.resume(), setPaused(false)) : (r.pause(), setPaused(true)))}>
                {paused ? "Resume" : "Pause"}
              </Button>
              <Button size="sm" onClick={() => void finish()}>
                Stop
              </Button>
            </div>
            <div className="tch-seen" role="list" aria-label="Steps seen so far">
              <div className="tch-seen-head">
                <b>Watching you</b>
                <span className="tch-badge">
                  {shownSteps.length} {shownSteps.length === 1 ? "step" : "steps"}
                </span>
              </div>
              {shownSteps.map((s) => (
                <div key={s.id} className="tch-li is-done" role="listitem">
                  <span className="tch-k" aria-hidden="true">
                    ✓
                  </span>
                  <span>{s.words}</span>
                </div>
              ))}
              <div className="tch-li" role="listitem">
                <span className="tch-k" aria-hidden="true" />
                <span>{paused ? "Paused" : "Waiting for your next click"}</span>
              </div>
            </div>
          </div>,
          document.body,
        )}
      {phase !== "recording" &&
        createPortal(
          <aside className="tch-drawer" style={who} aria-label={`Teach ${mate.name} a task`}>
            <header className="tch-top">
              <span className="tch-tab">{phase === "ask" || phase === "starting" ? `Teach ${mate.name} a task` : `${mate.name}'s draft`}</span>
              <button type="button" className="rt-icon" aria-label="Close" title="Discard" onClick={() => (steps.length ? ask({ title: "Discard this recording?", body: "The steps are thrown away. Nothing was saved.", action: "Discard", onConfirm: close }) : close())}>
                <XIcon aria-hidden="true" />
              </button>
            </header>
            <div className="tch-body">
              {(phase === "ask" || phase === "starting") && (
                <>
                  <label className="rt-field">
                    <span>Where does it start?</span>
                    <Input value={url} autoFocus placeholder="yourteam.zendesk.com" spellCheck={false} disabled={phase === "starting"} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void begin()} />
                  </label>
                  <p className="tch-says">
                    Do the task once in {mate.name}'s browser. Friday writes down each step and never keeps what you type. It watches that browser only.
                  </p>
                  {err && (
                    <p className="msd-err" role="alert">
                      {err}
                    </p>
                  )}
                  <div className="rt-foot">
                    <span className="rt-foot-acts">
                      <Button size="sm" variant="ghost" onClick={close}>
                        Cancel
                      </Button>
                      <Button size="sm" disabled={phase === "starting"} onClick={() => void begin()}>
                        {phase === "starting" ? "Opening…" : "Start recording"}
                      </Button>
                    </span>
                  </div>
                </>
              )}
              {phase === "drafting" && <p className="tch-says">Writing down the steps…</p>}
              {phase === "review" && (
                <>
                  {capNote && <p className="tch-says">{capNote}</p>}
                  <label className="rt-field">
                    <span>Name</span>
                    <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
                  </label>
                  <div className="rt-field">
                    <span>What {mate.name} saw, written as steps. Change anything that is not right.</span>
                    <ol className="tch-steps">
                      {steps.map((s, i) => (
                        <li key={s.id} className={`tch-step${test?.steps[i] === "now" ? " is-now" : ""}${test?.steps[i] === "failed" ? " is-failed" : ""}${test?.steps[i] === "done" ? " is-ok" : ""}`}>
                          <span className="tch-n">{i + 1}</span>
                          <input
                            className="tch-edit"
                            aria-label={`Step ${i + 1}`}
                            value={s.words}
                            spellCheck={false}
                            onChange={(e) => change(s.id, (x) => ({ ...x, words: e.target.value }))}
                            onBlur={(e) => change(s.id, (x) => reword(x, e.target.value))}
                            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                          />
                          {s.kind === "choose" && (
                            <button type="button" className={`rt-icon${s.blank ? " is-on" : ""}`} aria-pressed={!!s.blank} aria-label={`Step ${i + 1} changes each time`} title="Changes each time" onClick={() => toggleBlank(s)}>
                              <RepeatIcon aria-hidden="true" />
                            </button>
                          )}
                          <button type="button" className="rt-icon" aria-label={`Edit step ${i + 1}`} title="Edit" onClick={(e) => ((e.currentTarget.parentElement?.querySelector(".tch-edit") as HTMLInputElement | null)?.focus())}>
                            <PencilIcon aria-hidden="true" />
                          </button>
                          <button type="button" className="rt-icon" aria-label={`Remove step ${i + 1}`} title="Remove" onClick={() => remove(s.id)}>
                            <XIcon aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                      <li className="tch-step tch-add">
                        <button type="button" className="tch-addbtn" onClick={add}>
                          <PlusIcon aria-hidden="true" />
                          Add a step
                        </button>
                      </li>
                    </ol>
                  </div>
                  {blanks.length > 0 && (
                    <div className="rt-field">
                      <span>{mate.name} will ask you for</span>
                      <ul className="tch-blanks">
                        {blanks.map((b) => (
                          <li key={b}>
                            <b>{b.charAt(0).toUpperCase() + b.slice(1)}</b>
                            <Input aria-label={`${b}, for the test`} value={values[b] ?? ""} placeholder="For the test" spellCheck={false} onChange={(e) => setValues((v) => ({ ...v, [b]: e.target.value }))} />
                            <span className="tch-chip">Asked each time</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {test && (
                    <div className="tch-test" role="status" aria-label="Test run">
                      <RunChip state={test.state === "needs" ? "failed" : test.state} />
                      <span>{test.state === "running" ? (test.asking ? "Waiting for your go-ahead" : "Trying it in the browser") : test.state === "succeeded" ? "Every step worked." : (test.reason ?? "It stopped.")}</span>
                    </div>
                  )}
                  {test?.asking && (
                    <div className="tch-ask" role="group" aria-label="Go-ahead">
                      <span>
                        Step {test.asking.index + 1} needs a go-ahead ({KIND_WORD[test.asking.kind] ?? test.asking.kind}): {test.asking.words}
                      </span>
                      <span className="tch-ask-acts">
                        <Button size="sm" variant="ghost" onClick={() => answer(false)}>
                          Stop
                        </Button>
                        <Button size="sm" onClick={() => answer(true)}>
                          Allow once
                        </Button>
                      </span>
                    </div>
                  )}
                  {err && (
                    <p className="msd-err" role="alert">
                      {err}
                    </p>
                  )}
                  <div className="rt-foot">
                    <Button size="sm" variant="ghost" onClick={() => ask({ title: "Discard this recording?", body: "The steps are thrown away. Nothing was saved.", action: "Discard", onConfirm: close })}>
                      Discard
                    </Button>
                    <span className="rt-foot-acts">
                      <Button size="sm" variant="outline" disabled={test?.state === "running"} onClick={() => void tryIt()}>
                        <PlayIcon className="size-3.5" aria-hidden="true" />
                        Try it once
                      </Button>
                      <Button size="sm" disabled={!name.trim() || !steps.length || test?.state === "running"} onClick={() => (setSteps((all) => all.filter((s) => s.words.trim() && (s.kind !== "click" || s.label))), setPhase("routine"))}>
                        Make it a routine
                      </Button>
                    </span>
                  </div>
                </>
              )}
              {phase === "routine" && <RoutineEditor key={routineStart.id} name={mate.name} start={routineStart} isNew onCancel={() => setPhase("review")} onSave={save} onDelete={async () => {}} onRun={() => {}} />}
            </div>
            {confirmUI}
          </aside>,
          document.body,
        )}
    </>
  );
}
