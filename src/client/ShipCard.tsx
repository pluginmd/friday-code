import { useState, type ReactNode } from "react";
import { AlertDialog, Badge, Button, Card, CardContent, CardFooter, CardHeader, IconButton, Tooltip } from "@/components/affect";
import { shipRows, shipTitle, type ShipRecord } from "../ship.js";
import { Icon } from "./icons.js";
import { openTab } from "./tab-open.js";
import { StatusMark, type Mark } from "./status-mark.js";
import { MODE_CHIP, MODE_WORDS, shipAct, shipNotice, type ShipAction } from "./ship-api.js";
import "./ship-card.css";

/**
 * The one Ship card (ship-run.ts; Arun, 2026-12-11: "so easy to ship and not be confusing with the branches"): at the foot of the
 * session's chat, in the reply's column, while a ship is under way or waits on the person. The affectUI card: its header (the
 * step's mark, what it is now, how this project ships), one row per step, and the one thing to press in its footer. The branch is
 * only under Details. Whoever steers the session presses; everyone else reads. Undo and Release, which change main, ask first.
 */

const titleMark = (r: ShipRecord): Mark =>
  r.phase === "needs" ? "needs" : r.phase === "ready" || r.phase === "live" || r.phase === "merged" || r.phase === "undone" ? "done" : r.phase === "closed" ? "skipped" : "working";

const repoOf = (url?: string) => /github\.com\/([\w.-]+\/[\w.-]+)\//.exec(url ?? "")?.[1];
const SHA = /^[0-9a-f]{7}$/;

type Ask = { title: string; text: string; confirm: string; a: ShipAction };

export default function ShipCard({ ship: r, sid, invite, may, readyNow = false }: { ship: ShipRecord; sid: string; invite: string; may: boolean; /** Some agents are done while others work: Ship what's ready can go now. */ readyNow?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const run = async (label: string, a: ShipAction) => {
    setBusy(label);
    try {
      await shipAct(sid, invite, a);
    } catch (e) {
      shipNotice((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const btn = (label: string, a: ShipAction, variant: "primary" | "secondary" | "ghost" = "secondary", confirm?: Omit<Ask, "a" | "confirm">) => (
    <Button key={label} size="sm" variant={variant} loading={busy === label} disabled={!!busy && busy !== label} onClick={() => (confirm ? setAsk({ ...confirm, confirm: label, a }) : void run(label, a))}>
      {label}
    </Button>
  );

  const repo = repoOf(r.prUrl);
  const undoAsk = { title: "Undo this change?", text: r.prUrl ? "A revert pull request is opened and merged straight away." : "A revert goes straight onto main." };
  const releaseAsk = { title: "Release what's on main?", text: "Tags it with the next version and publishes the release on GitHub with its notes." };

  // The one thing to press leads at the footer's end; what steps back sits before it.
  const acts: ReactNode[] = [];
  if (may) {
    const k = r.needs?.kind;
    if (r.phase === "queued") {
      acts.push(btn("Cancel", { action: "cancel" }, "ghost"));
      if (readyNow && !r.asked) acts.push(btn(r.update ? "Update with what's ready" : "Ship what's ready", { action: "start", ready: true }, "secondary"));
    } else if (r.phase === "needs") {
      if (k !== "deploy" && !r.merged) acts.push(btn("Leave it", { action: "dismiss" }, "ghost"));
      if (k === "proof") acts.push(btn("Ship anyway", { action: "start", force: true }, "primary"));
      else if (k === "checks" && r.prUrl) {
        // The agent that made it fixes it, and the pull request updates itself after; merging red is the person's own call.
        acts.push(btn("Merge anyway", { action: "merge" }, "secondary"));
        acts.push(btn("Ask the agent", { action: "ask" }, "primary"));
      } else if (k === "conflict" && r.prUrl) acts.push(btn("Ask the agent", { action: "ask" }, "primary"));
      else if (k === "deploy" || r.merged) acts.push(btn("Undo", { action: "undo" }, "primary", undoAsk));
      else acts.push(btn("Try again", { action: "start" }, "primary"));
    } else if (r.phase === "ready")
      // The Changes panel is the one place to merge (the Changes mock, 2026-12-13): this card links to it. Without tab groups to open it in, Merge as before.
      acts.push(
        <Button key="merge" size="sm" variant="primary" loading={busy === "Merge"} disabled={!!busy && busy !== "Merge"} onClick={() => !openTab({ sid, spec: { kind: "changes" }, where: "focus" }) && void run("Merge", { action: "merge" })}>
          Merge in Changes
        </Button>,
      );
    else if (r.phase === "merged" || r.phase === "live") {
      acts.push(btn("Undo", { action: "undo" }, "ghost", undoAsk));
      if (!r.release && repo) acts.push(btn("Release", { action: "release" }, "secondary", releaseAsk));
    }
  }

  // A step's value links to where it is on GitHub when there is somewhere to go: the merge commit, the deploy's page.
  const right = (words: string, value?: string): ReactNode => {
    if (!value) return null;
    const dep = (r.deploys ?? []).find((d) => d.url && (words === `${d.env} deploy` || (words === "Production deploy" && /^(prod|production|live)/i.test(d.env))));
    if (dep?.url) return <a className="shp-r shp-link" href={dep.url} target="_blank" rel="noreferrer">Open</a>;
    const sha = SHA.test(value);
    const commit = sha && repo && r.merged?.sha?.startsWith(value) ? `https://github.com/${repo}/commit/${r.merged.sha}` : undefined;
    if (commit) return <a className="shp-r shp-link shp-sha" href={commit} target="_blank" rel="noreferrer">{value}</a>;
    return <span className={`shp-r${sha ? " shp-sha" : ""}`}>{value}</span>;
  };

  return (
    <Card as="section" className="shp" aria-label="Ship">
      <CardHeader
        icon={<StatusMark state={titleMark(r)} />}
        titleAs="h4"
        title={
          <span className="shp-head">
            <span className="shp-title" aria-live="polite">{shipTitle(r)}</span>
            <Tooltip content={MODE_WORDS[r.mode]}>
              <Badge size="md" tabIndex={0}>{MODE_CHIP[r.mode]}</Badge>
            </Tooltip>
          </span>
        }
        action={
          <>
            {r.prUrl && <IconButton size="sm" label="Open the pull request" icon={<Icon name="external" size={14} />} onClick={() => window.open(r.prUrl, "_blank", "noopener")} />}
            <IconButton size="sm" label={details ? "Hide details" : "Details"} pressed={details} icon={<Icon name={details ? "chevronDown" : "chevronRight"} size={14} />} onClick={() => setDetails(!details)} />
          </>
        }
      />
      <CardContent>
        <ul className="shp-rows">
          {shipRows(r).map((x, i) => (
            <li key={i}>
              <StatusMark state={x.mark} size="sm" />
              <span className="shp-w">{x.words}</span>
              {right(x.words, x.right)}
            </li>
          ))}
        </ul>
        {r.phase === "needs" && r.needs && <p className="shp-say">{r.needs.text}</p>}
        {r.note && r.phase !== "needs" && <p className="shp-say">{r.note}</p>}
        {details && (
          <dl className="shp-details">
            {r.branch && (
              <>
                <dt>Branch</dt>
                <dd className="shp-code">{r.branch}</dd>
              </>
            )}
            {r.base && (
              <>
                <dt>Into</dt>
                <dd className="shp-code">{r.base}</dd>
              </>
            )}
            {r.sha && (
              <>
                <dt>Commit</dt>
                <dd className="shp-code">{r.sha.slice(0, 7)}</dd>
              </>
            )}
            {!!r.guard?.length && (
              <>
                <dt>Waits for you</dt>
                <dd>{r.guard.join(", ")}</dd>
              </>
            )}
            {r.folder?.text && (
              <>
                <dt>Folder</dt>
                <dd>{r.folder.text}</dd>
              </>
            )}
            <dt>Shipped by</dt>
            <dd>{r.by.name}</dd>
          </dl>
        )}
      </CardContent>
      {acts.length > 0 && <CardFooter className="shp-acts">{acts}</CardFooter>}
      <AlertDialog
        open={!!ask}
        onOpenChange={(o) => !o && setAsk(null)}
        title={ask?.title ?? ""}
        description={ask?.text}
        confirmLabel={ask?.confirm}
        cancelLabel="Cancel"
        onConfirm={() => {
          const a = ask;
          return a ? run(a.confirm, a.a) : undefined;
        }}
      />
    </Card>
  );
}
