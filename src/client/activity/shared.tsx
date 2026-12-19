import { ANSWER } from "../AnswerParts.js";
import { ApprovalCard } from "@/components/aicss/ApprovalCard";
import { type SessionState } from "../../session/projection.js";
import { lazy } from "react";
import { NotesBar, ThreadView } from "./fold.js";

/** An agent's words, with what it shows drawn live: pages, drawings, diagrams and pictures. A person's own messages stay as written. */
export const LIVE = ANSWER;

/** A phone-wide window: the team's box says less (Arun, 2026-10-28: the critique's "at 420px the placeholder is short"). */
export const narrowBox = () => typeof matchMedia === "function" && matchMedia("(max-width: 600px)").matches;

// A sandboxed thread's Sandbox menu (SessionSandbox.tsx): loaded with the first one, so the session screen stays in budget.
export const SessionSandbox = lazy(() => import("../SessionSandbox.js").then((m) => ({ default: m.SessionSandbox })));

// The kit's Approval Card (affectUI Pro, rebuilt by hand; components/affect-pro), loaded with the first go-ahead (kit experiment).
// The kit's Collaboration Stream row for a message between threads (affectUI Pro, rebuilt; components/affect-pro), kit experiment.
export const KitApprovalCard = lazy(() => import("@/components/affect-pro/approval-card").then((m) => ({ default: m.ApprovalCard })));

export const GenCard = lazy(() => import("../GenUI.js").then((m) => ({ default: m.GenCard })));

// The next step on a commit's line (fix 13), with the git flow it reads: loaded once a commit is in the chat.
export const CommitNext = lazy(() => import("../GitFlow.js").then((m) => ({ default: m.CommitNext })));
// Commit and open PR under a finished turn with changes, when Settings › Git offers it.
export const FinishBar = lazy(() => import("../GitFlow.js").then((m) => ({ default: m.FinishBar })));

// The crew's Work (Work.tsx) and the room's plan (crew-plan.tsx), loaded only where a crew has them: never with a session's first draw.
export const ArtifactCards = lazy(() => import("../work-embeds.js").then((m) => ({ default: m.ArtifactCards })));

export const AppAskCards = lazy(() => import("../mate-apps.js").then((m) => ({ default: m.AppAskCards })));

export const GoalSteps = lazy(() => import("../goal-cards.js").then((m) => ({ default: m.GoalSteps })));

// A crew workflow a mate built in this reply (manage_workflow), a card opening its canvas; the card loads with the first one shown.
export const WorkflowCards = lazy(() => import("../workflow-embed.js").then((m) => ({ default: m.WorkflowCards })));

// A crew mate's sign-in asked of the person (browser-screen.ts; MateScreen.tsx), under the reply that reached it.
export const SignInCard = lazy(() => import("../MateScreen.js").then((m) => ({ default: m.SignInCard })));

// A server's own screen for a tool a coding tool called (MCP Apps, mcp-app.tsx), only once one is called.
export const McpAppCards = lazy(() => import("../mcp-app.js").then((m) => ({ default: m.McpAppCards })));

export const RoomPlanStrip = lazy(() => import("../crew-plan.js").then((m) => ({ default: m.RoomPlanStrip })));

// A hand-off's line, and its styles, load with the first one shown (crew-carry.tsx).
export const RuleCard = lazy(() => import("../RuleCard.js").then((m) => ({ default: m.RuleCard })));

export const HandedLine = lazy(() => import("../crew-carry.js").then((m) => ({ default: m.HandedLine })));

export const RoomHandedLine = lazy(() => import("../crew-carry.js").then((m) => ({ default: m.RoomHandedLine })));

export const BringReady = lazy(() => import("../crew-carry.js").then((m) => ({ default: m.BringReady })));

// Several agents in one thread (TeamCard.tsx): fetched only in a thread that has two or more.
export const TeamCard = lazy(() => import("../TeamCard.js").then((m) => ({ default: m.TeamCard })));

// Proof in the chat (a clip, the tests a check ran, where a check stands), and its styles, load with the first one shown: proof is
// only in the IDE's chats, and off until turned on (Arun, 2026-11-25), so most sessions never draw one.
export const ProofClipCard = lazy(() => import("../ProofClipCard.js").then((m) => ({ default: m.ProofClipCard })));

export const ProofStatusCard = lazy(() => import("../ProofClipCard.js").then((m) => ({ default: m.ProofStatusCard })));

export const TestProofCard = lazy(() => import("../TestProofCard.js").then((m) => ({ default: m.TestProofCard })));

// The ADE cards a turn draws from what its agent did (ade/AdeCards.tsx): its plan, story diffs, tests, long output, preview, data, crew.
export const AdeTurn = lazy(() => import("../ade/AdeCards.js").then((m) => ({ default: m.AdeTurn })));

export const QuestionForm = lazy(() => import("../ade/AdeCards.js").then((m) => ({ default: m.QuestionForm })));

// Where a turn's tokens went, opened from its count (CostWaterfall.tsx): loaded at the first press.
export const TurnFall = lazy(() => import("../CostWaterfall.js").then((m) => ({ default: m.TurnFall })));

export const ProposedTeam = lazy(() => import("../TeamCard.js").then((m) => ({ default: m.ProposedTeam })));

export const OpenedThread = lazy(() => import("../TeamCard.js").then((m) => ({ default: m.OpenedThread })));
/** Threads an agent runs and bringing them together (ThreadSplit.tsx): the split card, the combine card, a thread managed. */
export const SplitCard = lazy(() => import("../ThreadSplit.js").then((m) => ({ default: m.SplitCard })));
export const ManagedLine = lazy(() => import("../ThreadSplit.js").then((m) => ({ default: m.ManagedLine })));

export const TakeOver = lazy(() => import("../TeamCard.js").then((m) => ({ default: m.TakeOver })));

export const severalAgents = (state: SessionState) => !state.options.team && Object.keys(state.engines).length > 1;

// The dock itself waits for its own chunk: a session link draws without it (test/client-bundle.test.ts).
export const DecisionDock = lazy(() => import("../DecisionDock.js").then((m) => ({ default: m.DecisionDock })));

// A race started from Code (ide/race-column.tsx): loaded when one is on screen.
export const RaceColumn = lazy(() => import("../ide/race-column.js").then((m) => ({ default: m.RaceColumn })));

// The card a session ends on once its pull request has merged (MergedCard.tsx): loaded when one has.
export const MergedCard = lazy(() => import("../MergedCard.js").then((m) => ({ default: m.MergedCard })));

export const EvidenceCard = lazy(() => import("../EvidenceCard.js").then((m) => ({ default: m.EvidenceCard })));

export const TriesLine = lazy(() => import("../EvidenceCard.js").then((m) => ({ default: m.TriesLine })));

// The note box comes with the first + on a line, not with the session screen (its first-load budget, client-bundle.test.ts).
export const ThreadViewLazy = lazy(() => import("../diff-notes.js").then((m) => ({ default: m.ThreadView })));

export const NotesBarLazy = lazy(() => import("../diff-notes.js").then((m) => ({ default: m.NotesBar })));
