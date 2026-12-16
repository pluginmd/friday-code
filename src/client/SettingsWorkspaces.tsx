/**
 * Settings › Workspaces (spec 32 section 5 item 6), small: the worktrees on this computer at a glance, and the repos whose shared
 * setup this computer allowed, each with its exact commands and Revoke. Approval is per computer and never synced (section 4.2).
 * Cleanup stays in Storage.
 */
import { useEffect, useState } from "react";
import { Button } from "@/components/affect";
import { hostApi } from "./local.js";
import { SetRow } from "./settings/kit.js";
import type { Identity } from "./storage.js";
import type { WorkspaceInfo } from "../workspace-model.js";

type Approved = { repo: string; at: number; commands: string[] };

export function WorkspacesSection({ identity }: { identity: Identity }) {
  const [list, setList] = useState<WorkspaceInfo[] | null>(null);
  const [approved, setApproved] = useState<Approved[] | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    void hostApi<{ workspaces: WorkspaceInfo[] }>(identity, "/api/runner/workspace.list").then((r) => setList(r.workspaces), () => setList([]));
    void hostApi<{ approved: Approved[] }>(identity, "/api/runner/workspace.approved").then((r) => setApproved(r.approved), () => setApproved([]));
  }, [identity, n]);
  const revoke = async (repo: string) => {
    await hostApi(identity, "/api/runner/workspace.revoke", { method: "POST", body: JSON.stringify({ repo }) }).catch(() => null);
    setN((x) => x + 1);
  };
  const live = (list ?? []).filter((w) => w.state !== "gone");
  const parked = live.filter((w) => w.state === "parked").length;
  const boxed = live.filter((w) => w.kind === "container" || w.boxed).length;
  // A card of rows as every other part of Settings is (it was bare lines under its heading, the one page that looked different).
  const summary = list === null ? "Looking…" : live.length ? `${live.length} workspace${live.length === 1 ? "" : "s"} on this computer${parked ? `, ${parked} parked` : ""}${boxed ? `, ${boxed} in a container` : ""}` : "No workspaces yet";
  return (
    <div className="set-card2" data-testid="settings-workspaces">
      <SetRow label={summary} help="Each linked thread gets its own worktree, branch and ports." />
      <SetRow label="Setup allowed on this computer" help="A repo's setup runs only once you allow its exact commands here; a change asks again." meta={approved?.length === 0 ? "None" : undefined} />
      {approved?.map((a) => (
        <SetRow key={a.repo} label={a.repo.split(/[\\/]/).filter(Boolean).pop() ?? a.repo} meta={`${a.commands.length} command${a.commands.length === 1 ? "" : "s"}`} sub={<code className="ws-set-cmds">{a.commands.join("  ·  ")}</code>}>
          <Button variant="ghost" size="sm" onClick={() => void revoke(a.repo)}>
            Revoke
          </Button>
        </SetRow>
      ))}
    </div>
  );
}
