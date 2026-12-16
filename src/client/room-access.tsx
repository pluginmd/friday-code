import { api } from "./api.js";
import { matesIn, refreshTeam, teamSid, threadLaneOf, useTeamVersion } from "./Teammates.js";
import type { Identity } from "./storage.js";
import { MenuButton } from "./ui.js";

/**
 * Auto or Full access for everyone in a room at once (the v4 mock's control at the room's head): each mate's own setting, the same
 * PATCH as its profile's switch; "Mixed" when they differ.
 */
export function RoomAccess({ identity, sid }: { identity: Identity; sid: string }) {
  useTeamVersion();
  const mates = matesIn(sid);
  if (!mates.length || sid === teamSid() || threadLaneOf(sid)) return null;
  const full = mates.filter(({ m }) => m.access === "full").length;
  const now = full === mates.length ? "full" : full === 0 ? "auto" : "mixed";
  const set = (access: "auto" | "full") =>
    void Promise.all(mates.filter(({ m }) => (m.access === "full" ? "full" : "auto") !== access).map(({ m }) => api(identity, `/api/teammates/${m.id}`, { method: "PATCH", body: JSON.stringify({ access, ...(m.mode && m.mode !== "full" ? { mode: "full" } : {}) }), headers: { "Content-Type": "application/json" } }))).then(() => refreshTeam(identity));
  return (
    <MenuButton
      className="menu-pill tm-room-access"
      label="How this room's mates work"
      text={now === "full" ? "Full access" : now === "auto" ? "Auto" : "Mixed"}
      end
      compact
      items={() => [
        { label: "Auto", checked: now === "auto", onSelect: () => set("auto") },
        { label: "Full access", checked: now === "full", onSelect: () => set("full") },
      ]}
    />
  );
}
