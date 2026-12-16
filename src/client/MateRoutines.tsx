import { useState } from "react";
import { CheckIcon, ClockIcon, HistoryIcon, PlayIcon, PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EVERY_HOURS, MAX_CHECKINS, nextRun, type CheckIn, type RoutineRun } from "../teammate-checkins.js";
import { parseSchedule } from "../schedule-words.js";
import { api } from "./api.js";
import type { Identity } from "./storage.js";
import { mateOn, refreshTeam } from "./Teammates.js";
import { screensOn } from "./screen-store.js";
import { Switch, useConfirm } from "./ui.js";
import { TimeField } from "./time-field.js";

/**
 * A crew mate's routines (Arun, 2026-11-15: "add routines too, make it very advanced also not native controls or anything too and
 * make it nicely designed... combine the check ins with the routines"): what it does on its own, on a schedule. Each is a card that
 * turns on and off where it stands and says when it runs next; opened, it is edited with Friday's own controls (a schedule's kinds
 * as one segmented row, the time on steppers, the days as chips), where it runs (its main chat, or a new thread each time), and
 * whether a run with nothing new stays quiet. Run now runs one at once. Kept as the crew mate's check-ins, which they always were.
 */
type Every = CheckIn["every"];
const KINDS: { id: Every; label: string }[] = [
  { id: "hourly", label: "Hourly" },
  { id: "every", label: "Every few hours" },
  { id: "daily", label: "Daily" },
  { id: "weekdays", label: "Weekdays" },
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
];
const DAY_SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/** Starters for a first routine, each a whole one to keep or change. */
const STARTERS: { name: string; text: string; every: Every; at: string; days: number[]; hours?: number; where?: "thread" }[] = [
  { name: "Morning stand-up", text: "What you did since the last stand-up, what you're on next, and anything blocking you.", every: "weekdays", at: "09:00", days: [] },
  { name: "Weekly review", text: "Sum up this week's work: what shipped, what's still open, and what you'd do first next week.", every: "weekly", at: "16:00", days: [5], where: "thread" },
  { name: "Keep an eye out", text: "Look over what changed in the projects you work in since you last checked, and flag anything that needs me.", every: "every", hours: 4, at: "09:00", days: [] },
];

/** "9:00 AM" from "09:00", in this computer's way of saying times. */
const clock = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  const d = new Date();
  d.setHours(h!, m!, 0, 0);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
};
/** A routine's schedule in words: "Weekdays at 9:00 AM", "Every 4 hours", "Mondays and Fridays at 4:00 PM". */
export function scheduleWords(c: Pick<CheckIn, "every" | "at" | "days" | "hours" | "dom">): string {
  if (c.every === "hourly") return "Every hour, on the hour";
  if (c.every === "every") return `Every ${c.hours ?? 4} hours`;
  if (c.every === "daily") return `Every day at ${clock(c.at)}`;
  if (c.every === "weekdays") return `Weekdays at ${clock(c.at)}`;
  if (c.every === "monthly") return `${c.dom === 31 ? "Last day" : `${c.dom ?? 1}${ordinal(c.dom ?? 1)}`} of each month at ${clock(c.at)}`;
  const names = c.days.map((d) => `${DAY_NAMES[d]}s`);
  return `${names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`} at ${clock(c.at)}`;
}
const ordinal = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th"));
/** "Today, 8:00 AM", "Yesterday, 8:00 PM", "Dec 11, 4:00 PM": when a run began, as a row says it. */
const ranAt = (ms: number) => {
  const d = new Date(ms);
  const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const day = new Date();
  if (d.toDateString() === day.toDateString()) return `Today, ${t}`;
  if (d.toDateString() === new Date(day.getTime() - 86_400_000).toDateString()) return `Yesterday, ${t}`;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${t}`;
};
const ago = (ms: number) => {
  const sec = Math.max(1, Math.round((Date.now() - ms) / 1000));
  return sec < 90 ? `${sec}s ago` : sec < 5400 ? `${Math.round(sec / 60)}m ago` : `${Math.round(sec / 3600)}h ago`;
};
const STATE_WORD: Record<RoutineRun["state"], string> = { running: "Running", succeeded: "Succeeded", failed: "Failed" };
/** A run's state as a chip: Running, Succeeded, Failed (mock 05). */
export const RunChip = ({ state }: { state: RoutineRun["state"] }) => <span className={`rt-st is-${state}`}>{STATE_WORD[state]}</span>;

/** "Today 9:00 AM", "Tomorrow 9:00 AM", "Fri 4:00 PM". */
const when = (d: Date) => {
  const today = new Date();
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `Today ${t}`;
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow ${t}`;
  return `${d.toLocaleDateString([], { weekday: "short" })} ${t}`;
};

export function MateRoutines({ identity, lane }: { identity: Identity; lane: string }) {
  const m = mateOn(lane);
  const [editing, setEditing] = useState<CheckIn | null>(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  // The routine whose Run history is open under the list.
  const [history, setHistory] = useState<string | null>(null);
  if (!m) return null;
  // Its schedules: the routines with a trigger are its wakes (MateWakes.tsx), kept as they are by every save here.
  const list = (m.checkins ?? []).filter((c) => !c.on);
  const wakes = (m.checkins ?? []).filter((c) => c.on);
  const save = (next: CheckIn[]) =>
    api(identity, `/api/teammates/${m.id}`, { method: "PATCH", body: JSON.stringify({ checkins: [...next, ...wakes] }), headers: { "Content-Type": "application/json" } }).then(() => refreshTeam(identity));
  const flip = (c: CheckIn, on: boolean) => (setErr(""), void save(list.map((x) => (x.id === c.id ? { ...x, ...(on ? { off: undefined } : { off: true as const }) } : x))).catch((e: Error) => setErr(e.message)));
  const runNow = (c: CheckIn) => {
    setErr("");
    void api(identity, `/api/teammates/${m.id}/routine`, { method: "POST", body: JSON.stringify({ id: c.id }), headers: { "Content-Type": "application/json" } })
      .then(() => refreshTeam(identity))
      .then(() => setNote(`${c.name || "That routine"} is running now${c.where === "thread" ? ", in a new thread" : ", in the main chat"}.`))
      .catch((e: Error) => setErr(e.message || "It didn't run. Try again."));
  };
  if (editing)
    return (
      <RoutineEditor
        key={editing.id}
        name={m.name}
        start={editing}
        isNew={!list.some((x) => x.id === editing.id)}
        onCancel={() => setEditing(null)}
        onSave={(c) => save(list.some((x) => x.id === c.id) ? list.map((x) => (x.id === c.id ? { ...c, ...(x.last ? { last: x.last } : {}) } : x)) : [...list, c]).then(() => setEditing(null))}
        onDelete={(c) => save(list.filter((x) => x.id !== c.id)).then(() => setEditing(null))}
        onRun={(c) => (runNow(c), setEditing(null))}
      />
    );
  const blank = (s?: (typeof STARTERS)[number]): CheckIn => ({ id: newId(), tz: zone(), text: "", every: "weekdays", at: "09:00", days: [], ...(s ? { name: s.name, text: s.text, every: s.every, at: s.at, days: s.days, ...(s.hours ? { hours: s.hours } : {}), ...(s.where ? { where: s.where } : {}) } : {}) });
  return (
    <div className="rt">
      <div className="rt-head">
        <p>What {m.name} does on its own, on a schedule, in your time.</p>
        {/* Teach by showing (spec 28, behaviour 5): the person does it once in the mate's own browser. Only Friday on a computer can
            watch that browser, so anywhere else the button says so. */}
        {list.length + wakes.length < MAX_CHECKINS && (
          <Button size="sm" variant="outline" disabled={!screensOn()} title={screensOn() ? `Show ${m.name} a task once in its browser` : undefined} onClick={() => void import("./MateTeach.js").then((t) => t.openTeach({ identity, mate: { id: m.id, name: m.name, lane } }))}>
            <PlayIcon className="size-3.5" aria-hidden="true" />
            {screensOn() ? `Teach ${m.name} a task` : "Open Friday on your computer to teach a task"}
          </Button>
        )}
        {list.length > 0 && list.length + wakes.length < MAX_CHECKINS && (
          <Button size="sm" variant="outline" onClick={() => setEditing(blank())}>
            <PlusIcon className="size-3.5" aria-hidden="true" />
            New routine
          </Button>
        )}
      </div>
      {list.length === 0 ? (
        <div className="rt-empty">
          <p className="rt-empty-title">No routines yet</p>
          <p>Start from one of these, or write your own.</p>
          <ul className="rt-starters">
            {STARTERS.map((s) => (
              <li key={s.name}>
                <button type="button" className="rt-starter" onClick={() => setEditing(blank(s))}>
                  <b>{s.name}</b>
                  <span>{scheduleWords({ ...s, hours: s.hours ?? 4 })}</span>
                </button>
              </li>
            ))}
          </ul>
          <Button size="sm" variant="outline" onClick={() => setEditing(blank())}>
            <PlusIcon className="size-3.5" aria-hidden="true" />
            Write your own
          </Button>
        </div>
      ) : (
        <ul className="rt-list">
          {list.map((c) => {
            const next = nextRun(c);
            const last = c.runs?.at(-1);
            return (
              <li key={c.id} className="rt-card" data-off={c.off ? "" : undefined} data-open={history === c.id ? "" : undefined}>
                <button type="button" className="rt-card-main" onClick={() => setEditing(c)} aria-label={`Edit ${c.name || c.text.split("\n")[0]}`}>
                  <b>{c.name || c.text.split("\n")[0]}</b>
                  <span className="rt-card-sched">
                    {scheduleWords(c)}
                    {c.where === "thread" ? " · new thread each time" : ""}
                  </span>
                  {last ? (
                    <span className="rt-card-next rt-run" data-state={last.state}>
                      <RunChip state={last.state} />
                      <span>{last.state === "running" ? `started ${ago(last.start)}` : `${ranAt(last.end ?? last.start)}${last.reason ? ` · ${last.reason}` : ""}`}</span>
                    </span>
                  ) : (
                    <span className="rt-card-next">{c.off ? "Off" : next ? `Next ${when(next)}` : "Not in the next week"}</span>
                  )}
                </button>
                <span className="rt-card-acts">
                  <button type="button" className="rt-icon" aria-label={`Run history of ${c.name || "this routine"}`} aria-expanded={history === c.id} title="Run history" onClick={() => setHistory(history === c.id ? null : c.id)}>
                    <HistoryIcon aria-hidden="true" />
                  </button>
                  <button type="button" className="rt-icon" aria-label={`Test ${c.name || "it"} now`} title="Test now" disabled={last?.state === "running"} onClick={() => runNow(c)}>
                    <PlayIcon aria-hidden="true" />
                  </button>
                  <Switch label={`${c.name || "Routine"} on`} on={!c.off} onChange={(on) => flip(c, on)} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {history && list.some((x) => x.id === history) && <RunHistory c={list.find((x) => x.id === history)!} onTest={() => runNow(list.find((x) => x.id === history)!)} />}
      {note && (
        <p className="rt-note" role="status">
          {note}
        </p>
      )}
      {err && (
        <p className="msd-err" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

/** A routine's last 20 runs (mock 05): when, how it ended, and in plain words why or what; Test now runs it once. */
function RunHistory({ c, onTest }: { c: CheckIn; onTest: () => void }) {
  const runs = [...(c.runs ?? [])].reverse();
  return (
    <section className="rt-hist" aria-label={`Run history of ${c.name || "this routine"}`}>
      <div className="rt-hist-head">
        <h4>Run history · {c.name || c.text.split("\n")[0]}</h4>
        <Button size="sm" variant="outline" disabled={c.runs?.at(-1)?.state === "running"} onClick={onTest}>
          <PlayIcon className="size-3.5" aria-hidden="true" />
          Test now
        </Button>
      </div>
      {runs.length ? (
        <ul className="rt-hist-list">
          {runs.map((r) => (
            <li key={r.id}>
              <span className="rt-hist-when">{ranAt(r.start)}</span>
              <RunChip state={r.state} />
              <span className="rt-hist-what">{r.state === "running" ? "Running now" : (r.reason ?? (r.state === "succeeded" ? "Done" : ""))}{r.test ? " · test" : r.retryOf ? " · second try" : ""}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rt-hist-none">It hasn't run yet. Test now runs it once.</p>
      )}
    </section>
  );
}

/** The schedule said in words (mock 05): "every weekday at 8", shown back as it was understood with its next run, before it is saved. */
function SayWhen({ c, put }: { c: CheckIn; put: (p: Partial<CheckIn>) => void }) {
  const [said, setSaid] = useState("");
  const r = said.trim() ? parseSchedule(said) : null;
  const understood = r?.ok ? ({ ...c, every: r.every, at: r.at, days: r.days, ...(r.hours ? { hours: r.hours } : {}), ...(r.dom ? { dom: r.dom } : {}), off: undefined, last: undefined } as CheckIn) : null;
  const next = understood ? nextRun(understood) : null;
  const change = (v: string) => {
    setSaid(v);
    const p = v.trim() ? parseSchedule(v) : null;
    if (p?.ok) put({ every: p.every, at: p.at, days: p.days, hours: p.hours, dom: p.dom });
  };
  return (
    <div className="rt-say">
      <label className="rt-say-in">
        <ClockIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <input aria-label="Say when, in words" value={said} placeholder="Say it in words: every weekday at 8" spellCheck={false} onChange={(e) => change(e.target.value)} />
      </label>
      {r && (
        <p className={`rt-say-out${r.ok ? "" : " is-ask"}`} role="status">
          {r.ok ? <CheckIcon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
          <span>{r.ok ? `${scheduleWords(understood!)}.${next ? ` Next run ${next.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })} at ${next.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.` : ""}` : r.ask}</span>
        </p>
      )}
    </div>
  );
}

export function RoutineEditor({ name, start, isNew, onCancel, onSave, onDelete, onRun }: { name: string; start: CheckIn; isNew: boolean; onCancel: () => void; onSave: (c: CheckIn) => Promise<void>; onDelete: (c: CheckIn) => Promise<void>; onRun: (c: CheckIn) => void }) {
  const [c, setC] = useState<CheckIn>(start);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ask, confirmUI] = useConfirm();
  const put = (p: Partial<CheckIn>) => (setErr(""), setC((x) => ({ ...x, ...p })));
  const timed = c.every === "daily" || c.every === "weekdays" || c.every === "weekly" || c.every === "monthly";
  const next = nextRun({ ...c, off: undefined, last: undefined });
  const go = () => {
    if (!c.text.trim()) return setErr(`Say what ${name} does each time.`);
    if (c.every === "weekly" && !c.days.length) return setErr("Pick at least one day.");
    setBusy(true);
    void onSave({ ...c, name: c.name?.trim() || undefined, text: c.text.trim(), tz: c.tz || zone() })
      .catch((e: Error) => setErr(e.message || "That didn't save. Try again."))
      .finally(() => setBusy(false));
  };
  return (
    <div className="rt rt-edit">
      <label className="rt-field">
        <span>Name</span>
        <Input value={c.name ?? ""} maxLength={60} placeholder="Morning stand-up" onChange={(e) => put({ name: e.target.value })} />
      </label>
      <label className="rt-field">
        <span>What {name} does</span>
        <Textarea value={c.text} maxLength={2000} rows={3} placeholder="What you did since the last one, what's next, and anything blocking you." onChange={(e) => put({ text: e.target.value })} />
      </label>
      <div className="rt-field">
        <span>When</span>
        {/* One card: how often across its top, then a labelled row for each thing that kind asks (the days, the hours between,
            the time), and when it runs next along its foot (Arun, 2026-11-15: "please make this design better.... like the when
            section"). */}
        <SayWhen c={c} put={put} />
        <div className="rt-when">
          <div className="rt-seg rt-when-kinds" role="radiogroup" aria-label="How often">
            {KINDS.map((k) => (
              <button key={k.id} type="button" role="radio" aria-checked={c.every === k.id} className="rt-seg-opt" onClick={() => put({ every: k.id, ...(k.id === "weekly" && !c.days.length ? { days: [1] } : {}), ...(k.id === "every" && !c.hours ? { hours: 4 } : {}), ...(k.id === "monthly" && !c.dom ? { dom: 1 } : {}) })}>
                {k.label}
              </button>
            ))}
          </div>
          {(c.every === "every" || c.every === "weekly" || c.every === "monthly" || timed) && (
            <div className="rt-when-rows">
              {c.every === "every" && (
                <div className="rt-when-row">
                  <span className="rt-when-label">Every</span>
                  <div className="rt-chips" role="radiogroup" aria-label="Every how many hours">
                    {EVERY_HOURS.map((h) => (
                      <button key={h} type="button" role="radio" aria-checked={(c.hours ?? 4) === h} className="rt-chip" onClick={() => put({ hours: h })}>
                        {h} hours
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {c.every === "weekly" && (
                <div className="rt-when-row">
                  <span className="rt-when-label">On</span>
                  <div className="rt-chips rt-days" role="group" aria-label="Days">
                    {DAY_SHORT.map((d, i) => (
                      <button key={i} type="button" aria-pressed={c.days.includes(i)} aria-label={DAY_NAMES[i]} title={DAY_NAMES[i]} className="rt-chip rt-day" onClick={() => put({ days: c.days.includes(i) ? c.days.filter((x) => x !== i) : [...c.days, i].sort() })}>
                        {d}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {c.every === "monthly" && (
                <div className="rt-when-row">
                  <span className="rt-when-label">On</span>
                  <div className="rt-chips" role="radiogroup" aria-label="Day of the month">
                    {[1, 15, 31].map((d) => (
                      <button key={d} type="button" role="radio" aria-checked={(c.dom ?? 1) === d} className="rt-chip" onClick={() => put({ dom: d })}>
                        {d === 31 ? "Last day" : `${d}${ordinal(d)}`}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {timed && (
                <div className="rt-when-row">
                  <span className="rt-when-label">At</span>
                  <TimeField value={c.at} onChange={(at) => put({ at })} />
                </div>
              )}
            </div>
          )}
          <div className="rt-when-foot">
            <ClockIcon className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="rt-when-next">{next ? <>Next run <b>{when(next)}</b></> : "It won't run soon"}</span>
            <span className="rt-when-tz" title="Times are in this computer's time zone">{c.tz || zone()}</span>
          </div>
        </div>
      </div>
      <div className="rt-field">
        <span>Where it runs</span>
        <div className="rt-seg rt-seg-two" role="radiogroup" aria-label="Where it runs">
          <button type="button" role="radio" aria-checked={c.where !== "thread"} className="rt-seg-opt" onClick={() => put({ where: undefined })}>
            Its main chat
          </button>
          <button type="button" role="radio" aria-checked={c.where === "thread"} className="rt-seg-opt" onClick={() => put({ where: "thread" })}>
            A new thread each time
          </button>
        </div>
      </div>
      <div className="rt-toggle">
        <span>
          <b>Quiet when there's nothing new</b>
          <small>{c.quiet === false ? `Off: ${name} always says what it found.` : `${name} says nothing at all when nothing changed since the last run.`}</small>
        </span>
        <Switch label="Quiet when there's nothing new" on={c.quiet !== false} onChange={(on) => put({ quiet: on ? undefined : false })} />
      </div>
      {err && (
        <p className="msd-err" role="alert">
          {err}
        </p>
      )}
      <div className="rt-foot">
        {!isNew && (
          <button
            type="button"
            className="msd-remove"
            onClick={() =>
              ask({
                title: `Delete ${start.name || "this routine"}?`,
                body: `${name} stops running it. What it said before stays in its chat.`,
                action: "Delete routine",
                onConfirm: () => onDelete(start),
              })
            }
          >
            Delete routine
          </button>
        )}
        <span className="rt-foot-acts">
          <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          {!isNew && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onRun(start)}>
              <PlayIcon className="size-3.5" aria-hidden="true" />
              Test now
            </Button>
          )}
          <Button size="sm" disabled={busy} onClick={go}>
            {busy ? "Saving…" : isNew ? "Add routine" : "Save"}
          </Button>
        </span>
      </div>
      {confirmUI}
    </div>
  );
}
