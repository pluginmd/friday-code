import { useEffect, useState } from "react";
import { plainLine } from "./team-room.js";
import { Shine } from "./shine.js";
import type { TeammateView } from "../teammates.js";

/**
 * A crew mate's row in the sidebar says one thing after its name (spec 28, behaviour 10; mock 01): the step under way while it works,
 * "Needs you" in amber while it waits on the person, the failure in red, and otherwise its last words, with a blue dot while the
 * person hasn't read them. Read is kept per mate on this computer: opening its chat reads it.
 */
const seenKey = (id: string) => `friday.mate.seen.${id}`;

export function MateLast({ m, tone, line, active }: { m: Pick<TeammateView, "id" | "said" | "saidAt">; tone: "amber" | "live" | "red" | null; line: string; active: boolean }) {
  const [seen, setSeen] = useState(() => Number(localStorage.getItem(seenKey(m.id))));
  // The chat open is the chat read: what it says now is read as it arrives.
  useEffect(() => {
    if (!active || !m.saidAt || m.saidAt <= seen) return;
    setSeen(m.saidAt);
    localStorage.setItem(seenKey(m.id), String(m.saidAt));
  }, [active, m.id, m.saidAt, seen]);
  if (tone === "amber") return <span className="crew-one-line s-amber" title={line}>Needs you</span>;
  if (tone) return line ? <span className={`crew-one-line s-${tone}`} title={line}>{tone === "live" ? <Shine on>{line}</Shine> : line}</span> : null;
  if (!m.said) return null;
  return (
    <>
      <span className="crew-one-line" title={m.said}>{plainLine(m.said)}</span>
      {!!m.saidAt && m.saidAt > seen && !active && <span className="crew-one-dot" role="img" aria-label="Unread" />}
    </>
  );
}
