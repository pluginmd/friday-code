/**
 * Tidy context while idle (engine/idle-compact.ts): the person's switch, kept by Friday (GET/PUT /api/idle-compact) since every
 * lane's timer reads it. On unless turned off. Settings › Coding tools › On this computer (settings/rows.tsx).
 */
import { useEffect, useState } from "react";
import { api } from "./api.js";
import type { Identity } from "./storage.js";

export const IDLE_COMPACT_HELP = "When a Claude Code session sits idle with a long conversation, Friday compacts it just before its prompt cache runs out, so your next message doesn't re-read all of it at full price. Never mid-turn, and never with a message waiting.";

let current: boolean | null = null;
const listeners = new Set<(on: boolean) => void>();
let asking: Promise<void> | null = null;

/** The switch, read once and shared; null while the first read is out. */
export function useIdleCompact(identity: Identity): boolean | null {
  const [on, setOn] = useState<boolean | null>(current);
  useEffect(() => {
    listeners.add(setOn);
    if (current === null && identity.id && !asking)
      asking = api<{ on: boolean }>(identity, "/api/idle-compact")
        .then(
          (r) => ((current = r.on !== false), listeners.forEach((l) => l(current!))),
          () => {},
        )
        .finally(() => (asking = null));
    return () => void listeners.delete(setOn);
  }, [identity.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return on;
}

/** Change it: shown at once, kept by Friday behind it (put back as it was if Friday refuses). */
export async function setIdleCompact(identity: Identity, on: boolean): Promise<void> {
  const was = current ?? true;
  current = on;
  listeners.forEach((l) => l(on));
  try {
    current = (await api<{ on: boolean }>(identity, "/api/idle-compact", { method: "PUT", body: JSON.stringify({ on }) })).on !== false;
  } catch (e) {
    current = was;
    throw e;
  } finally {
    listeners.forEach((l) => l(current!));
  }
}
