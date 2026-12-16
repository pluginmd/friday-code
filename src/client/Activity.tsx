import "./session-chat.css";
import "./thread-polish.css";
import "./session-polish.css";
import { agentNameFor, laneNamesFrom } from "./agent-name.js";
import { patchLines } from "./patchLines.js";
import { group } from "./activity/fold.js";

export { patchLines };

/**
 * One agent's consecutive steps form one run block; anything the team does in that agent's lane starts a new one.
 *
 * Per lane, because two agents work at once and their steps arrive interleaved. Grouped as one column, the
 * second agent's steps were folded into the first agent's block and read as the first agent doing both jobs.
 * `streaming` is the lanes whose agent is working right now (a bare true means the main lane).
 */
export { group as groupForTest };

/** What to call the thing driving a lane: the person's CLI, a custom agent, or Friday's own. */
export { agentNameFor, laneNamesFrom };

export * from "./activity/shared.js";
export * from "./activity/fold.js";
export * from "./activity/feed.js";
export * from "./activity/notices.js";
export * from "./activity/messages.js";
export * from "./activity/run-block.js";
export * from "./activity/diff-card.js";
export * from "./activity/permissions.js";
export * from "./activity/event-item.js";
export * from "./activity/plan-queue.js";
export * from "./activity/lane-pills.js";
export * from "./activity/composer.js";
export * from "./activity/flow.js";
