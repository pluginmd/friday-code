/**
 * A crew mate set up from one sentence (Arun, 2026-12-16: "so easy to use and setup"): what "Triage my email every morning" or
 * "Watch CI on our repo and fix what breaks" needs, read from its words. The New agent page gives the apps it finds at Read
 * when they're connected and puts a code job in the latest project; the mate's chat says what is still missing (TeammatePage.tsx).
 *
 * Shared by the server and the page: no Node here.
 */

/** Directory entries (client/mcp-catalog.ts ids) a job's words point to, with the words that do. */
const APP_WORDS: { id: string; words: RegExp }[] = [
  { id: "gmail", words: /\b(e-?mails?|inbox|gmail|mail(box)?)\b/i },
  { id: "google-calendar", words: /\b(calendars?|meetings?|schedule (a|my|the) (call|meeting)|invites?|agenda)\b/i },
  { id: "github", words: /\b(github|pull requests?|prs?|ci|issues?|repos?|repository|commits?|code ?review)\b/i },
  { id: "slack", words: /\b(slack|channels?)\b/i },
  { id: "linear", words: /\b(linear|tickets?)\b/i },
];

/** Work on code: it wants a project to work in, not a folder of its own. */
const CODE_WORDS = /\b(code|coding|codebase|bugs?|tests?|ci|pull requests?|prs?|repos?|repository|deploys?|refactor|commits?|lint|typecheck|migrations?)\b/i;

/** Work done again and again: it wants a routine. */
const REPEAT_WORDS = /\b(every|daily|nightly|weekly|monthly|hourly|mornings?|evenings?|weekdays?|weekends?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|routinely|regularly|keep an eye|watch|monitor|on schedule|a day|a week)\b/i;

export interface JobNeeds {
  /** Directory entry ids, in the order above. */
  apps: string[];
  /** A code job: works in a project. */
  code: boolean;
  /** Done on a schedule: wants a routine. */
  repeats: boolean;
}

/** What a job asks for, from its words. */
export function needsOf(job: string): JobNeeds {
  const s = job.trim();
  if (!s) return { apps: [], code: false, repeats: false };
  return { apps: APP_WORDS.filter((a) => a.words.test(s)).map((a) => a.id), code: CODE_WORDS.test(s), repeats: REPEAT_WORDS.test(s) };
}

/** A connection as the page lists it: enough to match one to a directory entry. */
export type Conn = { id: string; catalog?: string; enabled?: boolean };

/** The apps to give a new mate for its job: each one it needs that's connected and on here, at Read. */
export function appsForJob(job: string, connected: readonly Conn[], at = Date.now()): Record<string, { level: "read"; at: number }> {
  const out: Record<string, { level: "read"; at: number }> = {};
  for (const id of needsOf(job).apps) {
    const c = connected.find((x) => x.catalog === id && x.enabled !== false);
    if (c) out[c.id] = { level: "read", at };
  }
  return out;
}

/** One thing a mate still lacks for its job, for its chat's readiness line. */
export type Missing = { kind: "app"; catalog: string; connection?: string } | { kind: "repo" } | { kind: "schedule" };

/**
 * What a mate lacks for its job: each app its job names that it wasn't given (with the connection to give, when there is one),
 * a project for a code job when it has none, and a routine for repeated work when it has none. A mate with every app (no `apps`)
 * lacks no app.
 */
export function missingFor(job: string, m: { apps?: Record<string, unknown>; projects?: number; routines?: number }, connected: readonly Conn[]): Missing[] {
  const n = needsOf(job);
  const out: Missing[] = [];
  if (m.apps)
    for (const id of n.apps) {
      const on = connected.filter((x) => x.catalog === id && x.enabled !== false);
      if (on.some((x) => m.apps![x.id])) continue;
      out.push(on[0] ? { kind: "app", catalog: id, connection: on[0].id } : { kind: "app", catalog: id });
    }
  if (n.code && !m.projects) out.push({ kind: "repo" });
  if (n.repeats && !m.routines) out.push({ kind: "schedule" });
  return out;
}

/** The directory entry a mate's request_app names: by its name or id ("GitHub", "google-calendar"), else by its words ("email"). */
export function entryFor<T extends { id: string; name: string }>(catalog: readonly T[], asked: string): T | undefined {
  const k = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const want = k(asked);
  if (!want) return undefined;
  return catalog.find((e) => k(e.id) === want || k(e.name) === want) ?? catalog.find((e) => needsOf(asked).apps[0] === e.id) ?? catalog.find((e) => k(e.name).startsWith(want) || k(e.id).startsWith(want));
}
