/**
 * A crew mate signed out of its coding tool carries on as another of the person's own accounts for that tool (Arun, 2026-12-16:
 * "adding account support for crews like multiple accounts", then "Fall over to my accounts"). On 12-03 one expired Claude Code
 * login stopped eleven mates at once, each retried three times.
 *
 * Only for a sign-in that is gone, never for usage that ran out: carrying on as another account of the same tool to get past its
 * limit is what limit-handoff.ts rules out (Arun, 2026-10-27: "i do not want my account banned"), and a spent allowance still
 * goes to the mate's backup tool. Only the person's own accounts on this computer (runner/accounts.ts), each as signed in as the
 * tool says, and never one that is the same login under another name (sameAs). It goes back as soon as its own account is
 * signed in again.
 */
import { ENGINE_NAMES, type EngineTool } from "./types.js";
import type { Teammate } from "./teammates.js";

/** An account as the host lists it (runner/local-api.ts accountRows). */
export interface AccountRow {
  id: string;
  label: string;
  loggedIn: boolean | null;
  out?: boolean;
  sameAs?: string;
}

/** The tool's own sign-in: a mate with no account set runs as it (runner/accounts.ts DEFAULT_ACCOUNT). */
const OWN = "default";

/**
 * The account a mate signed out of `current` carries on as: the next one after it in the person's order that the tool says is
 * signed in, isn't out of usage and isn't the same login. Null when there is none: its backup tool is the answer then.
 */
export function accountToFallTo(rows: readonly AccountRow[], current: string | undefined): AccountRow | null {
  const at = rows.findIndex((r) => r.id === (current || OWN));
  // In order from the one after it, so three accounts take turns rather than two passing it back and forth (nextAccount).
  const order = at < 0 ? [...rows] : [...rows.slice(at + 1), ...rows.slice(0, at)];
  const mine = rows[at];
  // `sameAs` is the label of the account it is the same login as (local-api.ts accountRows), said on the later of the two.
  return order.find((r) => r.loggedIn === true && !r.out && !(mine && (r.label === mine.sameAs || r.sameAs === mine.label))) ?? null;
}

/** The mate on `to`, the same tool, model and effort, keeping what it ran as to go back to. Null when it is already switched. */
export function onOtherAccount<T extends Teammate>(t: T, to: AccountRow, now = Date.now()): T | null {
  if (t.switched || t.tool === "friday") return null;
  return {
    ...t,
    account: to.id === OWN ? undefined : to.id,
    switchAsk: undefined,
    switched: { from: t.tool, ...(t.model ? { fromModel: t.model } : {}), ...(t.account ? { fromAccount: t.account } : {}), ...(t.effort ? { fromEffort: t.effort } : {}), until: null, at: now, signedOut: true },
  };
}

/** How soon after the switch its own account is looked at again; from then on, each minute until it is signed in. */
export const LOOK_BACK_MS = 2 * 60_000;

/** Whether a mate switched off a signed-out account may go back: its own account signed in again. */
export function mayGoBack(rows: readonly AccountRow[], fromAccount: string | undefined): boolean {
  return rows.find((r) => r.id === (fromAccount || OWN))?.loggedIn === true;
}

/** An account's name for the person: its label, or "its own sign-in" for the tool's own. */
export const accountName = (rows: readonly AccountRow[], id: string | undefined): string => rows.find((r) => r.id === (id || OWN))?.label ?? (id && id !== OWN ? id : "its own sign-in");

/** What a mate moved onto another account is told as it carries on: where it was, as the turn the sign-in stopped (handoffBrief). */
export const accountText = (tool: EngineTool, from: string, to: string, brief: string) =>
  `[Friday] ${ENGINE_NAMES[tool]} is signed out on ${from}, so you are on ${to}, another of the person's ${ENGINE_NAMES[tool]} accounts, until it is signed in again. This is a new conversation: carry on where you left off and finish it; don't start over.${brief ? `\n\n${brief}` : ""}`;
