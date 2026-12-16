import { useContext } from "react";
import type { SessionEvent } from "../../types.js";
import { nowEvent, nowLine } from "../now-line.js";
import { useNow } from "../shared-clock.js";
import { ThreadsCtx } from "../threads-data.js";
import { useLogMemo } from "../log-memo.js";
import { jumpTo } from "./fold.js";

/**
 * The Now line over a coding session's box (now-line.ts, Arun 2026-12-16): one muted line with a live dot, read from what is live
 * each time it is drawn, nothing when nothing is. Pressed, the chat goes to the card it is about.
 */
const NONE: ReadonlySet<string> = new Set();

export function NowRow({ sid, events }: { sid: string; events: readonly SessionEvent[] }) {
  const d = useContext(ThreadsCtx);
  const a = d?.attention;
  const mine = useLogMemo(events, (l) => l.filter(nowEvent), nowEvent);
  // Its clock, once a second (one shared timer, shared-clock.ts).
  const now = useNow(1000);
  // Without the app's live read (a shared link, before it comes), what this log says still shows: threads being brought together.
  const n = nowLine({ sid, events: mine, working: a?.working ?? NONE, checking: a?.checking ?? new Map(), needs: (s) => !!a && (a.needSids.has(s) || a.items.some((i) => i.sid === s)), now });
  // Its card the chat's last word, right over this line: said once, there (Arun, 2026-12-16: nothing said twice).
  if (!n || (n.seq !== undefined && n.seq === events.at(-1)?.seq)) return null;
  return (
    <button type="button" className="now-line" data-tone={n.tone} title={n.title} role="status" disabled={!n.seq} onClick={() => n.seq && jumpTo(n.seq)}>
      <span className="now-dot" aria-hidden="true" />
      <span className="now-text">{n.text}</span>
    </button>
  );
}
