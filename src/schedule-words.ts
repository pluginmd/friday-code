/**
 * A schedule said in plain words (spec 28, behaviour 6; mock 05's "every weekday at 8"): read into a routine's `every`, `at`, `days`,
 * `hours` and `dom` (teammate-checkins.ts CheckIn), shown back to the person with its next run before it is saved. What isn't
 * understood is not guessed at: it comes back as a question to say it another way. No Node in it: the page reads it too.
 */
import { EVERY_HOURS, type CheckIn } from "./teammate-checkins.js";

export type Parsed = Pick<CheckIn, "every" | "at" | "days"> & { hours?: number; dom?: number };
export type ScheduleResult = ({ ok: true } & Parsed) | { ok: false; ask: string };

/** What to say when nothing here fits. */
export const SCHEDULE_ASK = "I'm not sure when that is. Try “every weekday at 8”, “every Monday and Friday at 4pm”, “every 4 hours” or “first of the month at 9”.";

const DAY_WORDS: [RegExp, number][] = [
  [/^sun(day)?s?$/, 0],
  [/^mon(day)?s?$/, 1],
  [/^tue(s|sday)?s?$/, 2],
  [/^wed(nesday)?s?$/, 3],
  [/^thu(r|rs|rsday)?s?$/, 4],
  [/^fri(day)?s?$/, 5],
  [/^sat(urday)?s?$/, 6],
];
const dayOf = (w: string): number | null => DAY_WORDS.find(([re]) => re.test(w))?.[1] ?? null;

/** "8", "8am", "8:30 pm", "20:00", "noon", "midnight": a time of day as HH:MM, or null. A bare hour is read on the 24-hour clock. */
export function timeOf(raw: string): string | null {
  const t = raw.trim().toLowerCase().replace(/\./g, "");
  if (t === "noon") return "12:00";
  if (t === "midnight") return "00:00";
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  if (min > 59) return null;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3] === "pm" ? 12 : 0);
  } else if (h > 23) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** The ordinal a day of the month is said as: "1st", "first", "15th", "last". null: none; 31: the last day. */
function monthDay(s: string): number | null | undefined {
  const w: Record<string, number> = { first: 1, second: 2, third: 3, fifth: 5, tenth: 10, fifteenth: 15, twentieth: 20 };
  const t = s.toLowerCase();
  if (t === "last") return 31;
  if (t in w) return w[t]!;
  const m = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(t);
  if (!m) return undefined;
  const n = Number(m[1]);
  // The 29th to the 31st are not every month's: not offered, and the last day is said as the last.
  return n >= 1 && n <= 28 ? n : null;
}

/** Plain words to a schedule. */
export function parseSchedule(input: string): ScheduleResult {
  const said = input.replace(/\s+/g, " ").trim().toLowerCase().replace(/[.,!?]+$/g, "");
  if (!said) return { ok: false, ask: SCHEDULE_ASK };
  const no = (ask = SCHEDULE_ASK): ScheduleResult => ({ ok: false, ask });
  // The time: after "at", or "@", or a bare clock at the end ("daily 9am").
  let rest = said;
  let at: string | null = null;
  const atM = /\s(?:at|@)\s+((?:\d{1,2})(?::\d{2})?\s*(?:am|pm)?|noon|midnight)$/.exec(` ${rest}`);
  if (atM) {
    at = timeOf(atM[1]!);
    if (!at) return no(`“${atM[1]}” isn't a time I can read. Try “8”, “8:30pm” or “20:00”.`);
    rest = ` ${rest}`.slice(0, atM.index).trim();
  } else {
    const tail = /\s((?:\d{1,2}):\d{2}\s*(?:am|pm)?|\d{1,2}\s*(?:am|pm)|noon|midnight)$/.exec(` ${rest}`);
    if (tail) {
      at = timeOf(tail[1]!);
      if (at) rest = ` ${rest}`.slice(0, tail.index).trim();
    }
  }
  rest = rest.replace(/^(?:run|do it|go|it|repeat)\s+/, "").replace(/^(?:on\s+)?(?:the\s+)?/, "").trim();

  // Every hour, every N hours: no time of day.
  if (/^(?:every\s+hour|hourly|every\s+1\s+hours?|each\s+hour)(?:\s+on the hour)?$/.test(rest) && !at) return { ok: true, every: "hourly", at: "09:00", days: [] };
  const hrs = /^every\s+(\d{1,2})\s+hours?$/.exec(rest);
  if (hrs && !at) {
    const n = Number(hrs[1]);
    if (n === 1) return { ok: true, every: "hourly", at: "09:00", days: [] };
    if (!(EVERY_HOURS as readonly number[]).includes(n)) return no(`Every few hours takes ${EVERY_HOURS.slice(0, -1).join(", ")} or ${EVERY_HOURS.at(-1)}. Say one of those, or a time of day.`);
    return { ok: true, every: "every", hours: n, at: "09:00", days: [] };
  }
  if (/^every\s+\d+\s+min/.test(rest)) return no("The shortest is every hour: a routine waits at least 5 minutes between runs, and runs on the hour at the soonest.");
  if (/^(?:hourly|every hour|every \d+ hours?)/.test(rest) && at) return no("An every-few-hours routine has no time of day. Say “every 4 hours”, or “every day at 8”.");

  // The first of the month, the 15th, the last day.
  const dom = /^(?:every\s+month\s+on\s+(?:the\s+)?(\S+)|(?:the\s+)?(\S+?)\s+(?:day\s+)?of\s+(?:the|each|every)\s+month|monthly\s+on\s+(?:the\s+)?(\S+)|monthly)$/.exec(rest);
  if (dom) {
    const word = dom[1] ?? dom[2] ?? dom[3];
    if (!word) return no("Which day of the month? Try “first of the month at 9”.");
    const d = monthDay(word.replace(/,$/, ""));
    if (d === undefined) return no(SCHEDULE_ASK);
    if (d === null) return no("A day from the 1st to the 28th, or “last day of the month”, so it runs every month.");
    if (!at) return no("At what time? Try “first of the month at 9”.");
    return { ok: true, every: "monthly", dom: d, at, days: [] };
  }
  if (/^(?:the\s+)?last day of (?:the|each|every) month$/.test(rest)) return at ? { ok: true, every: "monthly", dom: 31, at, days: [] } : no("At what time? Try “last day of the month at 5pm”.");

  // Weekdays, weekends, every day.
  const needTime = () => no("At what time? Add one, like “at 8” or “at 4:30pm”.");
  if (/^(?:every\s+)?(?:weekdays?|work\s?days?|business days?|monday to friday|mon-fri|mon to fri|monday through friday)$/.test(rest)) return at ? { ok: true, every: "weekdays", at, days: [] } : needTime();
  if (/^(?:every\s+)?(?:weekends?|saturdays? and sundays?|sat(?:urday)? and sun(?:day)?)$/.test(rest)) return at ? { ok: true, every: "weekly", at, days: [0, 6] } : needTime();
  if (/^(?:every\s?day|daily|each day|every morning|every evening|every night|every afternoon)$/.test(rest)) {
    if (at) return { ok: true, every: "daily", at, days: [] };
    return no("At what time? Add one, like “every day at 8”.");
  }

  // Named days: "every monday and friday", "mondays", "mon, wed, fri", "monday to thursday".
  const list = rest.replace(/^every\s+/, "").replace(/^other\s+/, "");
  if (/^other\b/.test(rest.replace(/^every\s+/, ""))) return no("“Every other” isn't something I can set yet. Pick the days, like “every Monday and Thursday at 9”.");
  const range = /^(\w+)\s+(?:to|through|-)\s+(\w+)$/.exec(list);
  let days: number[] | null = null;
  if (range) {
    const a = dayOf(range[1]!);
    const b = dayOf(range[2]!);
    if (a !== null && b !== null) {
      days = [];
      for (let d = a; ; d = (d + 1) % 7) {
        days.push(d);
        if (d === b || days.length > 7) break;
      }
    }
  }
  if (!days) {
    const parts = list.split(/\s*(?:,|&|\band\b|\bor\b)\s*/).filter(Boolean);
    const ds = parts.map(dayOf);
    if (parts.length && ds.every((d): d is number => d !== null)) days = [...new Set(ds)].sort();
  }
  if (days?.length) return at ? { ok: true, every: "weekly", at, days: [...new Set(days)].sort() } : needTime();
  return no();
}

/** A routine's own fields back as the words a person might say (for the box when a routine is opened). */
export function sayItBack(c: Pick<CheckIn, "every" | "at" | "days" | "hours"> & { dom?: number }): string {
  const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  if (c.every === "hourly") return "every hour";
  if (c.every === "every") return `every ${c.hours ?? 4} hours`;
  if (c.every === "daily") return `every day at ${c.at}`;
  if (c.every === "weekdays") return `every weekday at ${c.at}`;
  if (c.every === "monthly") return c.dom === 31 ? `last day of the month at ${c.at}` : `the ${c.dom ?? 1}${suffix(c.dom ?? 1)} of the month at ${c.at}`;
  return `every ${c.days.map((d) => DAYS[d]).join(" and ")} at ${c.at}`;
}
const suffix = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
