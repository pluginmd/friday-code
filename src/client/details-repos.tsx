import { useEffect, useState } from "react";
import type { SessionState } from "../session/projection.js";
import type { Member } from "../types.js";
import { repoLabel } from "./repo-label.js";
import { isLocal } from "./edition.js";
import { hostApi } from "./local.js";
import { AddRepo, RepoChip } from "./repo-chips.js";
import type { Identity } from "./storage.js";

/**
 * The repos the thread works in, in sight in Details (Arun, 2026-12-17: "make multiple repo so easy … make it visible"): its own
 * first, then each other one with a remove button, and Add repo opening the repo search. Changes reach the agent from its next
 * message. Only for a thread whose coding tool runs on this computer: the folders are this computer's.
 */
export default function Repos({ state, me, sid, identity, lane }: { state: SessionState; me: Member; sid: string; identity: Identity; lane: string }) {
  const engine = state.engines[lane];
  const mine = isLocal() && !!engine?.tool && engine.hostId === me.id && !state.options.team;
  const [dirs, setDirs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const ask = async (body: Record<string, string> = {}) => {
    const r = await hostApi<{ dirs?: string[] }>(identity, "/api/runner/dirs", { method: "POST", body: JSON.stringify({ sid, lane, ...body }) });
    setDirs(r.dirs ?? []);
  };
  useEffect(() => {
    setDirs([]);
    if (mine) void ask().catch(() => setDirs([]));
  }, [sid, lane, mine]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!mine || !engine?.cwd) return null;
  const home = engine.home || engine.copyOf || engine.cwd;
  const change = async (body: Record<string, string>, done: string) => {
    setBusy(true);
    try {
      await ask(body);
      setSaid(done);
      return true;
    } catch (e) {
      setSaid((e as Error).message || "That didn't work.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="tc-sec tc-repos" role="group" aria-labelledby="tc-repos-head">
      <div className="tc-repos-head" id="tc-repos-head">
        Repos <span className="tc-dim">{dirs.length + 1}</span>
      </div>
      <div className="tc-repos-list">
        <RepoChip path={home} />
        {dirs.map((d) => (
          <RepoChip key={d} path={d} busy={busy} onRemove={() => void change({ remove: d }, `${repoLabel(d)} removed. It stops working there from your next message.`)} />
        ))}
        {dirs.length < 8 && <AddRepo identity={identity} prefer="below" onAdd={(p) => change({ add: p }, `${repoLabel(p)} added. It works there too from your next message.`)} />}
      </div>
      <p className="tc-repos-said" role="status" aria-live="polite">
        {said}
      </p>
    </div>
  );
}
