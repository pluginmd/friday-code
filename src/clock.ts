/**
 * The loops that start agent work on their own (resumes, wakes, boards, automations, Run later, the PR autopilot, GitHub's
 * look), kept in one place (overview audit, 2026-12-12): each runs at its own pace, never twice at once (a tick slower than its
 * period is let finish rather than started again over it), its failures logged under its name, and all stopped together when
 * the app closes (two of them weren't).
 */
export class Clock {
  private jobs = new Map<string, ReturnType<typeof setInterval>>();
  private busy = new Set<string>();

  constructor(private log: (name: string, e: unknown) => void = (name, e) => console.error(`[${name}]`, e)) {}

  /** Runs `fn` every `ms`, as `name`. A name given again replaces the job it named. */
  every(name: string, ms: number, fn: () => Promise<unknown> | unknown): void {
    this.cancel(name);
    const timer = setInterval(() => void this.run(name, fn), ms);
    timer.unref?.();
    this.jobs.set(name, timer);
  }

  /** Runs a job now, unless it is already running: false then. */
  async run(name: string, fn: () => Promise<unknown> | unknown): Promise<boolean> {
    if (this.busy.has(name)) return false;
    this.busy.add(name);
    try {
      await fn();
    } catch (e) {
      this.log(name, e);
    } finally {
      this.busy.delete(name);
    }
    return true;
  }

  cancel(name: string): void {
    const t = this.jobs.get(name);
    if (t) clearInterval(t);
    this.jobs.delete(name);
  }

  /** Every job stopped: the app closing. */
  stop(): void {
    for (const t of this.jobs.values()) clearInterval(t);
    this.jobs.clear();
  }

  /** What runs, for the tests and the log. */
  names(): string[] {
    return [...this.jobs.keys()];
  }
}
