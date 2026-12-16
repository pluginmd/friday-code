import { useRef, type CSSProperties } from "react";
import "./status-mark.css";

/**
 * The one set of status marks (Arun, 2026-12-10: "make sure all of rings and stuff like the little details are consistent through
 * out the app ... we need to stick to one design"; the approved sheet is Friday Work HQ/design/status-marks.html). Every state a
 * task, step, session, run, check or agent can be in is drawn here and nowhere else. The rule: an open ring means it isn't finished,
 * a filled disc means it is.
 *
 * - working: a --live comet turning once a second round a faint --live track; every working mark turns on one clock.
 * - checking: a --live ring with a slowly breathing tick inside: its work is being checked (its tests run), not yet done.
 * - needs: a plain ring in --amber-mark, empty inside. Amber only ever means "you".
 * - done: a --green disc with a white tick; quiet (seen already) mutes the disc.
 * - failed: a --red disc with a white ×.
 * - queued: a dashed --text-muted ring (waiting its turn: grey, never amber).
 * - skipped: a --text-muted ring with a dash across it.
 *
 * Two sizes only: md, 14px (rows, headers, cards), and sm, 10px (dense lists, inline in a line of text). A mark that was 12px or
 * more is md; smaller is sm. Spinners are the same comet (the kit's Spinner, components/affect/spinner.tsx); a count is the kit's
 * Badge count; a chip with words is the kit's Badge.
 */
export type Mark = "working" | "checking" | "needs" | "done" | "failed" | "queued" | "skipped";

const WORD: Record<Mark, string> = { working: "Working", checking: "Checking", needs: "Needs you", done: "Done", failed: "Failed", queued: "Waiting", skipped: "Skipped" };

/** Where the shared one-second turn is now, as an animation delay: a mark that comes back starts where the others are. */
export const spinPhase = (): string => `${-Math.round((typeof performance !== "undefined" ? performance.now() : 0) % 1000)}ms`;

export function StatusMark({ state, size = "md", label, title, quiet = false, className }: {
  state: Mark;
  size?: "md" | "sm";
  /** Said to a screen reader; "" when the words beside it already say it. Defaults to the state's word. */
  label?: string | undefined;
  title?: string | undefined;
  /** Done and already seen: the tick stays, the disc goes quieter. */
  quiet?: boolean;
  className?: string | undefined;
}) {
  // Taken once per mount, so a re-render never restarts the turn.
  const phase = useRef("");
  if (state === "working" && !phase.current) phase.current = spinPhase();
  const name = label ?? WORD[state];
  const cls = `stm stm-${state}${size === "sm" ? " stm-sm" : ""}${quiet ? " stm-quiet" : ""}${className ? ` ${className}` : ""}`;
  return (
    <span
      className={cls}
      title={title}
      {...(state === "working" ? { style: { "--sr-phase": phase.current } as CSSProperties } : {})}
      {...(name ? { role: "img", "aria-label": name } : { "aria-hidden": true })}
    >
      {(state === "done" || state === "checking") && (
        <svg viewBox="0 0 14 14" aria-hidden="true">
          <path d="M4.3 7.3l1.8 1.8 3.7-4" />
        </svg>
      )}
      {state === "failed" && (
        <svg viewBox="0 0 14 14" aria-hidden="true">
          <path d="M5.2 5.2l3.6 3.6m0-3.6l-3.6 3.6" />
        </svg>
      )}
    </span>
  );
}

/** Online now: a 6px green dot with a soft halo; "rec" is the one red dot, for recording. */
export function StatusDot({ tone = "online", label }: { tone?: "online" | "rec"; label?: string }) {
  return <span className={`stm-dot${tone === "rec" ? " stm-rec" : ""}`} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })} />;
}
