import { useEffect, useState } from "react";
import type { PrStatus } from "../github-status.js";
import type { PrDetail } from "../pr-detail.js";
import type { PrView } from "./changes-step.js";

/**
 * The open pull request as the Changes panel's button needs it: where it stands on GitHub, and how many of its checks have finished.
 * Asked of the session's pull request route (the PR panel asks it too, and the server remembers the answer for a minute), every 45
 * seconds, every 8 while a check is still running, and at once when the window comes back.
 */
export interface PrNow {
  view: PrView;
  /** Checks that have finished, and all of them. */
  done: number;
  total: number;
  /** Of those finished, the ones that failed. */
  failed: number;
  head?: string;
}

/** Asked after a move on the pull request (a merge): read it again at once. */
export const PR_CHANGED = "friday:pr-changed";
const EVERY_MS = 45_000;
const BUSY_MS = 8_000;

export function usePrNow(sid: string, invite: string, url: string): PrNow | null {
  const [now, setNow] = useState<{ url: string; got: PrNow | null } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    let t: ReturnType<typeof setTimeout> | null = null;
    const ask = () => {
      if (t) clearTimeout(t);
      return fetch(`/api/sessions/${encodeURIComponent(sid)}/pr?invite=${encodeURIComponent(invite)}&detail=1&url=${encodeURIComponent(url)}`, { credentials: "same-origin" })
        .then((r) => r.json() as Promise<{ pr?: { status?: PrStatus | null; detail?: PrDetail | null } | null }>)
        .then((d) => {
          if (!live) return;
          const st = d.pr?.status;
          const list = d.pr?.detail?.checks ?? [];
          const merged = st?.state === "merged" || !!d.pr?.detail?.mergedAt;
          const got: PrNow | null = st || merged
            ? {
                view: { state: merged ? "merged" : st?.state ?? "open", draft: !!st?.draft, checks: st?.checks ?? "none", mergeable: st?.mergeable ?? null },
                done: list.filter((c) => c.state !== "pending").length,
                total: list.length,
                failed: list.filter((c) => c.state === "fail").length,
                ...(st?.head ? { head: st.head } : {}),
              }
            : null;
          setNow({ url, got });
          t = setTimeout(() => void ask(), st?.checks === "pending" ? BUSY_MS : EVERY_MS);
        })
        .catch(() => {
          if (live) t = setTimeout(() => void ask(), EVERY_MS);
        });
    };
    void ask();
    const back = () => document.visibilityState === "visible" && void ask();
    document.addEventListener("visibilitychange", back);
    addEventListener(PR_CHANGED, back);
    return () => {
      removeEventListener(PR_CHANGED, back);
      live = false;
      if (t) clearTimeout(t);
      document.removeEventListener("visibilitychange", back);
    };
  }, [sid, invite, url]);
  return url && now?.url === url ? now.got : null;
}
