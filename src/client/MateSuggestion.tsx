import { useState } from "react";
import { BookOpenIcon, CheckIcon, HandIcon, LightbulbIcon, RepeatIcon, ShieldCheckIcon, SparklesIcon, WandSparklesIcon } from "lucide-react";
import { SUGGESTION_ACT, EXPIRE_MS, type SuggestionKind } from "../mate-suggestion-words.js";
import { MAIN_LANE, type SessionEvent } from "../types.js";
import { api } from "./api.js";
import type { Identity } from "./storage.js";
import "./mate-suggest.css";

/**
 * A crew mate's suggestion (types.ts mate.suggestion; spec 28, behaviour 2), one row under its reply: an icon tile, what it is in a
 * word, what would be added in one quiet line, and "Not now" beside Add, Save, Keep or Update. Answered, it says what happened;
 * a stale one says Expired. The answer goes to the mate (POST /api/teammates/:id/suggestions/:id/add or dismiss).
 */
const ICON: Record<SuggestionKind, typeof RepeatIcon> = { routine: RepeatIcon, wake: RepeatIcon, fact: BookOpenIcon, lesson: LightbulbIcon, skill: WandSparklesIcon, rule: ShieldCheckIcon, change: SparklesIcon, offer: HandIcon };
const DONE: Record<SuggestionKind, string> = { routine: "Added", wake: "Added", fact: "Saved", lesson: "Kept", skill: "Kept", rule: "Added", change: "Updated", offer: "Started" };

type Sug = Extract<SessionEvent["body"], { type: "mate.suggestion" }>;

export function SuggestionCard({ identity, ev, events, sid, replaying }: { identity: Identity; ev: SessionEvent; events: readonly SessionEvent[]; sid: string; replaying?: boolean }) {
  const b = ev.body as Sug;
  const lane = ev.lane ?? MAIN_LANE;
  const said = events.findLast((e) => e.body.type === "mate.suggestion.answered" && e.body.id === b.id)?.body;
  const [local, setLocal] = useState<"added" | "dismissed" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const state = (said?.type === "mate.suggestion.answered" ? said.state : null) ?? local ?? (Date.now() - ev.ts > EXPIRE_MS ? "expired" : "open");
  const answer = async (act: "add" | "dismiss") => {
    setBusy(true);
    setError("");
    try {
      await api(identity, `/api/teammates/${encodeURIComponent(b.mate)}/suggestions/${encodeURIComponent(b.id)}/${act}`, { method: "POST", body: JSON.stringify({ sid, lane }), headers: { "Content-Type": "application/json" } });
      setLocal(act === "add" ? "added" : "dismissed");
    } catch (e) {
      setError((e as Error).message || "That didn't work.");
    } finally {
      setBusy(false);
    }
  };
  const Icon = ICON[b.kind];
  // An offer of work (mate-initiative.ts) is the go-ahead card: what the mate would do, Go ahead and Not now.
  if (b.kind === "offer")
    return (
      <div className={`mp mp-offer${state === "open" && !replaying ? "" : " done"}`} role="group" aria-label={`${b.title}: ${b.line}`}>
        <div className="mp-head">
          <HandIcon className="mp-icon" aria-hidden="true" />
          <b>{b.title}</b>
        </div>
        <p className="mp-risk">{error || b.line}</p>
        {state === "open" && !replaying ? (
          <div className="mp-acts">
            <button type="button" className="mp-btn primary" disabled={busy} onClick={() => void answer("add")}>
              Go ahead
            </button>
            <button type="button" className="mp-btn" disabled={busy} onClick={() => void answer("dismiss")}>
              Not now
            </button>
          </div>
        ) : (
          <p className="mp-wait solo">{state === "added" ? "Started. It will say when it is done." : state === "dismissed" ? "Not now. It won't offer this again for a while." : state === "expired" ? "Expired" : ""}</p>
        )}
      </div>
    );
  return (
    <div className={`sg-row is-${state}`} role="group" aria-label={`${b.title}: ${b.line}`}>
      <span className="sg-tile" aria-hidden="true">
        <Icon />
      </span>
      <span className="sg-text">
        <span className="sg-name">{b.title}</span>
        <span className="sg-line">{error || b.line}</span>
      </span>
      <span className="sg-acts">
        {state === "open" && !replaying ? (
          <>
            <button type="button" className="btn small ghost" disabled={busy} onClick={() => void answer("dismiss")}>
              Not now
            </button>
            <button type="button" className="btn small primary" disabled={busy} onClick={() => void answer("add")}>
              {b.act ?? SUGGESTION_ACT[b.kind]}
            </button>
          </>
        ) : state === "added" ? (
          <span className="sg-done">
            <CheckIcon aria-hidden="true" />
            {DONE[b.kind]}
          </span>
        ) : (
          <span className="sg-done">{state === "dismissed" ? "Not now" : state === "expired" ? "Expired" : ""}</span>
        )}
      </span>
    </div>
  );
}
