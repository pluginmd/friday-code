import { CheckIcon, CircleXIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/affect/button";
import { api } from "../api.js";
import { openOutside } from "../openOutside.js";
import { Notice } from "./notices.js";
import type { Ctx, Ev } from "./fold.js";

/**
 * Watch it land (landed-watch.ts) in the session's feed. Only two of its states say anything here: main green after the merge, in
 * one quiet line, and main red, in one card with Fix it, which starts a fix turn with the failing log on a branch of its own and a
 * pull request (never main). Watching, fixing and stopped are said by the PR card and the sidebar's mark, not the feed.
 */
export function LandedLine({ ev, ctx }: { ev: Ev<"pr.landed">; ctx: Ctx }) {
  const b = ev.body;
  const n = /\/pull\/(\d+)/.exec(b.prUrl)?.[1];
  const [busy, setBusy] = useState(false);
  if (b.state === "landed") {
    return (
      <Notice ev={ev} icon={CheckIcon} tone="landed">
        Landed: {b.base || "main"} is green after #{n}.
      </Notice>
    );
  }
  if (b.state !== "red") return null;
  const fixing = ctx.events.some((e) => e.seq > ev.seq && e.body.type === "pr.landed" && e.body.prUrl === b.prUrl && e.body.state === "fixing");
  const first = b.failing?.find((f) => f.url);
  return (
    <Notice ev={ev} icon={CircleXIcon} tone="danger landed-red">
      <span>{b.text ?? `main went red after #${n}`}</span>
      {first?.url && (
        <button type="button" className="link-btn" title={first.url} onClick={() => openOutside(first.url!)}>
          See the log
        </button>
      )}
      {fixing ? (
        <span className="landed-fixing">Fix started</span>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          loading={busy}
          title="Start a fix turn with the failing log, on a new branch and a pull request"
          onClick={async () => {
            setBusy(true);
            try {
              await api(ctx.identity, `/api/sessions/${encodeURIComponent(ctx.sid)}/landed-fix?invite=${encodeURIComponent(ctx.invite)}`, { method: "POST", body: JSON.stringify({ seq: ev.seq }) });
            } catch (e) {
              ctx.notify(e instanceof Error ? e.message : "Couldn't start the fix.");
            } finally {
              setBusy(false);
            }
          }}
        >
          Fix it
        </Button>
      )}
    </Notice>
  );
}
