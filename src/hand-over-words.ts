/**
 * The words for a hand-over to the person (spec 28, behaviour 4), one set for the chat's card, the mate's screen, the phone and
 * the morning brief. Apart from browser-screen.ts so the client can read them without the server's page-holding code.
 */

import { SIGN_IN_MARK } from "./browser-mark.js";

/** What only the person can do on a page: sign in, or pass a robot check, a code, a passkey or the bank's own check. */
export type HandOverKind = "signin" | "captcha" | "code" | "passkey" | "bank";

/** The card's head: "Sign in to zendesk.com to continue", or "zendesk.com needs you" for the rest. */
export const HAND_OVER_HEAD = (host: string, kind: HandOverKind = "signin"): string => (kind === "signin" ? `Sign in to ${host} to continue` : `${host} needs you`);

const WHAT: Record<HandOverKind, string> = { signin: "sign in", captcha: "pass a robot check", code: "enter a code", passkey: "use a passkey", bank: "finish the bank's own check" };
/** What they are to do, as a verb phrase. */
export const handOverWhat = (kind: HandOverKind = "signin"): string => WHAT[kind];

/** The card's one line under its head, by what is asked and the mate's name. */
export function handOverBody(kind: HandOverKind, name: string, parked: boolean): string {
  if (parked) return `${name} left this step while you were away and did the rest. Take over to ${handOverWhat(kind)}, then press I'm done.`;
  const why = kind === "signin" ? "needs you signed in" : kind === "captcha" ? "hit a robot check" : kind === "code" ? "needs a code only you have" : kind === "passkey" ? "needs your passkey" : "hit the bank's own check";
  return `${name} ${why} to go on. ${name} waits here and never types a password or a code for you.`;
}

/** What shows on a phone, where the page itself can't be taken over. */
export const HAND_OVER_PHONE = "Open Friday on your computer to finish this";

/** The host and kind a mate's browser answer asks the person for (askSignIn's output), or null for any other answer. */
export function handOverOf(output: string): { host: string; kind: HandOverKind } | null {
  if (!output.startsWith(SIGN_IN_MARK)) return null;
  const m = /^(\S+?)\.?(?:\s+\[(captcha|code|passkey|bank)\])?(?:\s|$)/.exec(output.slice(SIGN_IN_MARK.length).trim());
  return m ? { host: m[1]!, kind: (m[2] as HandOverKind | undefined) ?? "signin" } : null;
}

/** The step's words in the screen's list, by what is asked. */
export const HAND_OVER_STEP: Record<HandOverKind, string> = { signin: "Needs you to sign in", captcha: "Hit a robot check", code: "Needs a code from you", passkey: "Needs your passkey", bank: "Hit the bank's own check" };
