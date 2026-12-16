import { Icon, type IconName } from "./icons.js";
import type { Ctx, Ev } from "./activity/fold.js";
import { STANDING_WORDS, type WorkKind } from "../proof-kinds.js";
import "./work-embeds.css";

/**
 * The proof line of work that isn't code (spec 28 behaviour 7; Arun, 2026-12-12), in the one-row result card the chat already
 * uses (work-embeds.css .emb-head): what was done, then one line of what shows it (the sent message and who got it, the posted
 * link, the booking number, the file), and the standing in the app's own words plus Sent, Posted, Booked. A result with nothing
 * to show it says Not checked, never Done.
 */
const ICON: Record<WorkKind, IconName> = { code: "code", message: "mail", post: "globe", booking: "check", file: "file", report: "chart" };
const TONE = { sent: "green", posted: "green", booked: "green", done: "green", "not-checked": "amber" } as const;

export function ProofLine({ ev }: { ev: Ev<"proof.posted">; ctx: Ctx }) {
  const b = ev.body;
  if (!b.kind || b.kind === "code") return null;
  const standing = b.standing ?? "not-checked";
  const bad = standing === "not-checked";
  const url = b.evidence?.url;
  return (
    <div className="art-embeds" role="list" aria-label="Proof">
      <div className="art-embed" role="listitem" data-standing={standing}>
        <div className="emb-head">
          <span className="emb-ic" aria-hidden>
            <Icon name={ICON[b.kind]} size={15} />
          </span>
          <span className="emb-tt">
            <span className="emb-title is-static">{b.done}</span>
            <span className="emb-line">{bad ? "Not checked: nothing shows it was done" : b.line}</span>
          </span>
          <span className={`art-badge ${TONE[standing]}`}>{STANDING_WORDS[standing]}</span>
          {url && !bad && (
            <a className="emb-open" href={url} target="_blank" rel="noreferrer" aria-label="Open the link">
              <Icon name="arrowUpRight" size={14} />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
