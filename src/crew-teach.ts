/**
 * Teach by showing, the server's part (spec 28, behaviour 5; teach.ts has the rest): start (the mate's own browser opens the page and
 * is handed to the person), stop (handed back), draft (the cheapest model writes the steps in plain words, or the steps as they were
 * seen when none is available), test (the steps done once in the mate's browser, with their go-aheads asked) and save (a normal crew
 * skill and a routine that calls it). Nothing is kept of a recording until save, and what is saved holds no typed value.
 */
import { randomBytes } from "node:crypto";
import { browserCall, browserDriver, webPage } from "./browser-driver.js";
import { handBack, personAway, takeScreen } from "./browser-screen.js";
import type { GoAhead } from "./guardrails.js";
import { cleanCheckIn, MAX_CHECKINS, type CheckIn, type RoutineRun } from "./teammate-checkins.js";
import { blanksOf, cleanSteps, DRAFT_SYSTEM, draftPrompt, readDraft, replay, skillInputs, skillSteps, trouble, type TeachStep } from "./teach.js";
import type { Teammate } from "./teammates.js";


export interface TeachDeps {
  /** The Crew room's session, where each mate's own browser page lives. */
  team(): Promise<string | null>;
  get(id: string): Promise<Teammate | null>;
  update(id: string, fn: (cur: Teammate) => Teammate | null): Promise<Teammate | null>;
  /** One short call to the mate's cheapest model; null when there is none. */
  ask(t: Teammate, system: string, prompt: string): Promise<string | null>;
  /** A normal crew skill; throws with what is wrong. */
  addSkill(c: { name: string; when: string; steps: string; inputs?: string; check?: string; for: string[] }): Promise<{ id: string; name: string }>;
  removeSkill(id: string): Promise<void>;
}

/** The only sentence a phone or a browser tab is told: recording is the desktop app's. */
export const TEACH_ON_COMPUTER = "Open Friday on your computer to teach a task.";

/** A test run of the steps, in memory only. */
interface Job {
  id: string;
  mate: string;
  total: number;
  states: ("wait" | "now" | "done" | "failed" | "waiting")[];
  state: "running" | "succeeded" | "failed" | "needs";
  reason?: string;
  start: number;
  end?: number;
  /** A step asking for the person's go-ahead. */
  asking?: { index: number; kind: GoAhead; words: string };
  answer?: (yes: boolean) => void;
  ac: AbortController;
}

const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");

export function crewTeach(d: TeachDeps) {
  const jobs = new Map<string, Job>();
  const view = (j: Job) => ({ id: j.id, state: j.state, steps: j.states, ...(j.reason ? { reason: j.reason } : {}), ...(j.asking ? { asking: j.asking } : {}), start: j.start, ...(j.end ? { end: j.end } : {}) });

  async function http(t: Teammate, method: string, sub: string, body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
    const bad = (error: string, status = 400) => ({ status, body: { error } });
    const team = await d.team();
    if (!team) return bad("There is no crew yet.");
    if (sub === "start" && method === "POST") {
      if (!browserDriver()) return bad(TEACH_ON_COMPUTER, 409);
      if (await personAway()) return bad("You're set to Away. Come back first, then show it.", 409);
      const url = str(body.url, 400);
      const full = /^[a-z][\w+.-]*:\/\//i.test(url) ? url : `https://${url}`;
      if (!url || !webPage(full)) return bad("Say the web address it starts on, like zendesk.com.");
      const a = await browserCall(team, { action: "open", url: full }, undefined, t.lane);
      const trouble_ = trouble(a);
      if (trouble_ && !trouble_.needs) return bad(`${t.name}'s browser couldn't open that: ${trouble_.why}.`);
      // The page and the mouse are the person's now: the mate waits, as it does at Take over.
      takeScreen(team, t.lane);
      return { status: 200, body: { sid: team, lane: t.lane, url: full } };
    }
    if (sub === "stop" && method === "POST") {
      handBack(team, t.lane, browserDriver()?.where?.(team, t.lane) ?? null);
      return { status: 200, body: { ok: true } };
    }
    if (sub === "draft" && method === "POST") {
      const steps = cleanSteps(body.steps);
      if (!steps.length) return bad("Nothing was recorded to write down.");
      const said = await d.ask(t, DRAFT_SYSTEM, draftPrompt(steps)).catch(() => null);
      const draft = readDraft(said, steps);
      return { status: 200, body: { draft, model: !!said } };
    }
    if (sub === "test" && method === "POST") {
      const steps = cleanSteps(body.steps);
      if (!steps.length) return bad("There are no steps to try.");
      if (!browserDriver()) return bad(TEACH_ON_COMPUTER, 409);
      if ([...jobs.values()].some((j) => j.mate === t.id && j.state === "running")) return bad("A test is running already.", 409);
      const values: Record<string, string> = {};
      const given = body.values && typeof body.values === "object" ? (body.values as Record<string, unknown>) : {};
      for (const b of blanksOf(steps)) values[b] = str(given[b], 400);
      const job: Job = { id: randomBytes(4).toString("hex"), mate: t.id, total: steps.length, states: steps.map(() => "wait"), state: "running", start: Date.now(), ac: new AbortController() };
      jobs.set(job.id, job);
      while (jobs.size > 20) jobs.delete(jobs.keys().next().value as string);
      void replay(steps, {
        act: (ask) => browserCall(team, { ...ask }, job.ac.signal, t.lane),
        mate: t,
        values,
        signal: job.ac.signal,
        onStep: (i, s) => void (job.states[i] = s === "now" ? "now" : s),
        approve: (step: TeachStep, kind, index) =>
          new Promise<boolean>((resolve) => {
            job.asking = { index, kind, words: step.words };
            job.answer = (yes) => {
              delete job.asking;
              delete job.answer;
              resolve(yes);
            };
          }),
      })
        .then((r) => ((job.state = r.state), r.reason && (job.reason = r.reason)))
        .catch((e: Error) => ((job.state = "failed"), (job.reason = `It stopped: ${e.message}`)))
        .finally(() => (job.end = Date.now()));
      return { status: 200, body: { job: view(job) } };
    }
    const one = /^test\/([\w-]{4,16})(\/answer|\/stop)?$/.exec(sub);
    if (one) {
      const job = jobs.get(one[1]!);
      if (!job || job.mate !== t.id) return bad("That test isn't running any more.", 404);
      if (one[2] === "/answer" && method === "POST") job.answer?.(body.allow === true);
      else if (one[2] === "/stop" && method === "POST") (job.answer?.(false), job.ac.abort("Stopped."));
      else if (method !== "GET") return bad("Not that way.", 405);
      return { status: 200, body: { job: view(job) } };
    }
    if (sub === "save" && method === "POST") {
      const steps = cleanSteps(body.steps);
      if (!steps.length) return bad("There are no steps to save.");
      const name = str(body.name, 60).replace(/\s+/g, " ");
      const when = str(body.when, 240) || `When the task “${name}” needs doing, the way it was shown.`;
      const inputs = skillInputs(steps);
      let skill: { id: string; name: string };
      try {
        skill = await d.addSkill({ name, when, steps: skillSteps(steps), ...(inputs ? { inputs } : {}), check: "Every step was done and none failed.", for: [t.id] });
      } catch (e) {
        return bad((e as Error).message);
      }
      const raw = (body.routine && typeof body.routine === "object" ? body.routine : {}) as Record<string, unknown>;
      const text = str(raw.text, 2000) || `Do “${skill.name}” the way you were taught: follow its saved steps in your browser.${inputs ? ` Ask the person for ${inputs} first.` : ""} Stop at the first step that fails and say which step and why.`;
      const c = cleanCheckIn({ ...raw, name: str(raw.name, 60) || skill.name, text }, `r${Date.now().toString(36)}${randomBytes(2).toString("hex")}`);
      if (!c) {
        await d.removeSkill(skill.id).catch(() => {});
        return bad("That isn't a routine: say when it runs.");
      }
      // A test the person ran before saving is the first line of the routine's run history.
      const job = typeof body.test === "string" ? jobs.get(body.test) : undefined;
      if (job && job.mate === t.id && job.state !== "running") {
        const run: RoutineRun = { id: `u${job.start.toString(36)}${job.id}`, start: job.start, ...(job.end ? { end: job.end } : {}), state: job.state === "succeeded" ? "succeeded" : "failed", test: true, ...(job.reason ? { reason: job.reason } : job.state === "succeeded" ? { reason: "Done" } : {}) };
        c.runs = [run];
      }
      let said = "";
      const next = await d.update(t.id, (cur) => {
        const have = cur.checkins ?? [];
        if (have.length >= MAX_CHECKINS) return ((said = `${t.name} has ${MAX_CHECKINS} routines, as many as a crew mate keeps. Delete one first.`), null);
        if (have.some((x) => (x.name ?? "").toLowerCase() === (c.name ?? "").toLowerCase())) return ((said = `${t.name} already has a routine called "${c.name}".`), null);
        return { ...cur, checkins: [...have, c as CheckIn] };
      });
      if (!next) {
        await d.removeSkill(skill.id).catch(() => {});
        return bad(said || `${t.name} isn't in the crew any more.`);
      }
      return { status: 200, body: { skill: skill.id, routine: c.id } };
    }
    return bad("Not that way.", 405);
  }
  return { http };
}

export type CrewTeach = ReturnType<typeof crewTeach>;
