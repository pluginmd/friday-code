import { SunIcon } from "lucide-react";
import { Checkpoint, CheckpointIcon } from "@/components/ai-elements/checkpoint";
import { MessageResponse } from "@/components/ai-elements/message";
import { MAIN_LANE, type SessionEvent } from "../types.js";
import { Stamp } from "./activity/notices.js";
import { teamReply } from "./Teammates.js";
import "./mate-suggest.css";

/**
 * A crew mate speaking first (types.ts mate.note; spec 28, behaviour 1): the line "Ivy started on its own at 7:52 AM", then one
 * message in the mate's own words, as a reply of its own with its face. An offer's card (MateSuggestion.tsx OfferCard) comes under it.
 * Written away (`held`), it is drawn nowhere but the morning brief.
 */
type Note = Extract<SessionEvent["body"], { type: "mate.note" }>;
const at = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export function MateNote({ ev }: { ev: SessionEvent }) {
  const b = ev.body as Note;
  if (b.held) return null;
  const [face, look] = teamReply(ev.lane ?? MAIN_LANE, false, null);
  return (
    <>
      {!b.why && (
        <Checkpoint className="cp-notice">
          <CheckpointIcon>
            <SunIcon className="size-3.5 shrink-0" />
          </CheckpointIcon>
          <span className="cp-text">{b.name} started on its own at {at.format(ev.ts)}</span>
        </Checkpoint>
      )}
      <div className={`rsp landed rsp-chat${look ? ` ${look.className}` : ""}`} style={look?.style}>
        <span className="rsp-avatar" aria-hidden>
          {face}
        </span>
        <div className="rsp-main">
          <div className="rsp-head">
            <span className="rsp-who">{b.name}</span>
            <span className="rsp-why">{b.why ?? "Spoke first"}</span>
            <span className="rsp-time">
              <Stamp ev={ev} />
            </span>
          </div>
          <div className="rsp-say">
            <MessageResponse>{b.text}</MessageResponse>
          </div>
        </div>
      </div>
    </>
  );
}
