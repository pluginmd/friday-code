/**
 * The agents' talk among themselves, folded into one affectUI card (Arun, 2026-12-15, mock A: result first). Its own module, loaded
 * with the chat's feed, so affectUI's Card and Badge stay off the first screen (client-bundle.test.ts).
 */
import { createContext, useState, type ReactNode } from "react";
import { CornerDownRightIcon, MessageSquareIcon } from "lucide-react";
import { Badge } from "@/components/affect/badge";
import { Card } from "@/components/affect/card";
import { ENGINE_NAMES, type EngineTool } from "../types.js";
import { EngineMark } from "./BrandMarks.js";
import { plainLine } from "./team-room.js";
import { talkHead } from "./talk-head.js";
import { ChevronIcon, listNames, mateOn, teammateMark, type TalkPiece } from "./Teammates.js";

/** Inside an opened talk card: a message there starts open, so one press shows its words, not a second folded line. */
export const InTalkCard = createContext(false);

/** A stretch of the agents' talk (and Friday's notes, in a teammate's own chat), as one line: who, how many, the last of it; opened, each as it was. */
export function TalkGroup({ pieces, children }: { pieces: TalkPiece[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const who = new Map<string, string>();
  // Each by the name they have now: a teammate renamed kept its old name here (QA, 2026-10-28: "Nova, Kit and Juno" after a rename).
  for (const p of pieces) for (const t of p.who) if (t.name && t.name !== "everyone" && t.name !== "The board") who.set((t.lane && mateOn(t.lane)?.name) || t.name, t.lane);
  const notes = pieces.filter((p) => p.note).length;
  const turns = pieces.filter((p) => p.turn).length;
  const talk = pieces.length - notes - turns;
  const names = [...who.keys()];
  // Its words, not its markdown: "**Notes**" and backticks showed as typed (QA, 2026-10-28).
  const preview = plainLine([...pieces].reverse().find((p) => p.text.trim())?.text ?? "");
  const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
  const what = [
    names.length ? `${listNames(names.slice(0, 3))}${names.length > 3 ? ` and ${names.length - 3} more` : ""}` : "",
    [talk ? many(talk, "message") : "", turns ? many(turns, "result") : "", notes ? many(notes, "note from Friday", "notes from Friday") : ""].filter(Boolean).join(", "),
  ]
    .filter(Boolean)
    .join(" · ");
  // Result first (Arun, 2026-12-15, mock A): what kind of message it is, the thread it is about and how it came out, read from its
  // words; who and how many move to the quiet end. Plain talk keeps who and its words.
  const head = talkHead(preview);
  const count = what.split(" · ").slice(names.length ? 1 : 0).join(" · ");
  // Its sign: a teammate's face, or the coding tool that said it (its own mark, as in the message itself), never an empty tile.
  const marks = [...who.values()].filter(Boolean).slice(0, 4).map((l) => teammateMark(l, 10)?.mark).filter(Boolean);
  const tool = marks.length ? undefined : (pieces.flatMap((p) => p.who.map((t) => t.tool)).find(Boolean) ?? names.map((n) => Object.entries(ENGINE_NAMES).find(([, e]) => n.replace(/^[^']+'s /, "").startsWith(e))?.[0] as EngineTool | undefined).find(Boolean));
  // "1 message" says nothing the card doesn't; a count only when there is more than one, who and how many always on hover.
  const several = pieces.length > 1;
  return (
    <Card className="talk-group" data-open={open ? "true" : undefined} data-kind={head.kind ? "known" : undefined}>
      <button type="button" className="talk-group-head" aria-expanded={open} title={what} onClick={() => setOpen((o) => !o)}>
        <span className="talk-group-faces" aria-hidden="true">
          {marks.length ? (
            // By place: two names can share a lane (a hand-off's from and to), and the key said it twice.
            marks.map((m, i) => <span key={i}>{m}</span>)
          ) : tool ? (
            <EngineMark tool={tool} size={13} />
          ) : (
            <MessageSquareIcon size={12} strokeWidth={2} />
          )}
        </span>
        {head.kind ? (
          <>
            <span className="talk-group-kind">{head.kind}</span>
            {head.about && (
              <span className="talk-group-about" title={`About ${head.about}`}>
                <CornerDownRightIcon size={11} strokeWidth={2} aria-hidden="true" />
                <span>{head.about}</span>
              </span>
            )}
            {!head.result && <span className="talk-group-last">{head.rest}</span>}
            {head.result && (
              <Badge tone={head.result.tone} dot>
                {head.result.text}
              </Badge>
            )}
            {several && <span className="talk-group-meta">{count}</span>}
          </>
        ) : (
          <>
            <span className="talk-group-kind">{names.length ? `${listNames(names.slice(0, 3))}${names.length > 3 ? ` and ${names.length - 3} more` : ""}` : count}</span>
            {!open && preview && <span className="talk-group-last">{preview}</span>}
            {open && <span className="talk-group-last" />}
            {names.length > 0 && several && count && <span className="talk-group-meta">{count}</span>}
          </>
        )}
        <ChevronIcon open={open} />
      </button>
      {open && (
        <div className="talk-group-body">
          <InTalkCard.Provider value={true}>{children}</InTalkCard.Provider>
        </div>
      )}
    </Card>
  );
}
