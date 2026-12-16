// One agent per thread, as the page decides it (spec 31 phase 3). Small, as it loads with every session: the group itself is read in
// group-strip.tsx (useGroup), which loads when it is drawn.
import type { SessionState } from "../session/projection.js";
import { codeThread, leadOf } from "../orchestration.js";

/**
 * One agent per thread (Arun, 2026-12-14): a Code thread that has its agent opens any other as a linked thread, filed under it. Not a
 * crew's room or Work, which keep their agents together. A linked thread opens none of its own (depth 1): it offers no way to add one.
 * Every thread made since says so (options.oneAgent), as does one whose driver a swap named, whatever runs it (Friday Code too).
 */
export const linksInstead = (state: SessionState): boolean => codeThread(state) && (!!state.options.oneAgent || state.driverLane !== undefined || Object.values(state.engines).some((e) => !!e?.tool));

/** The lane that drives a Code thread, the only agent the Details panel lists (old threads with several keep them all). */
export const drivingLane = (state: SessionState): string => leadOf(state, "main");
