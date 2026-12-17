import { CheckIcon, CircleAlertIcon, FileDiffIcon, FolderGit2Icon, MonitorIcon, TerminalIcon, TimerIcon } from "lucide-react";
import type { TimelineEvent, UiCard } from "../gen-ui-model.js";
import { Badge } from "./components/affect/badge.js";
import { Card, CardContent, CardHeader } from "./components/affect/card.js";

// One machine card can span several computers or include setup jobs in the same turn.
export function isMachineRun(id: string, card: UiCard) {
  if (!id.startsWith("machines-") || !card.title.startsWith("On ") || !card.events?.length || card.note?.startsWith("Stopped:")) return false;
  const name = card.title.slice(3);
  return card.events.every(({ title }) =>
    title === `Ran on ${name}` || title.startsWith(`Ran on ${name}: exit `) ||
    title === `Running on ${name}` || title === `Couldn't run on ${name}` ||
    (title.startsWith("Stopped after ") && title.endsWith(` s on ${name}`))
  );
}

// Older machine cards only stored the last two output lines, joined by a middle dot.
// Recognize complete summaries only. Keep the original output available verbatim.
function result(step: TimelineEvent, machine: string, index: number) {
  const output = step.detail?.trim() ?? "";
  const title = step.title.replace(`Ran on ${machine}`, `Command ${index + 1}`);
  if (step.when === "Done") {
    const paths = output.split(" · ");
    if (paths.every(path => /^\/.*\/\.friday\/worktrees\/[^/]+$/.test(path))) {
      return { icon: FolderGit2Icon, title: paths.length === 1 ? "Worktree" : "Worktrees",
        body: paths.map((path, i) => <code key={i}>{path.split("/").pop()}</code>) };
    }
    const diff = /^(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?(?: · \s*>)?$/.exec(output);
    if (diff) return { icon: FileDiffIcon, title: `${diff[1]} ${diff[1] === "1" ? "file" : "files"} changed`,
      body: <span className="mt-diff"><span>+{diff[2] ?? 0} insertions</span><span>−{diff[3] ?? 0} deletions</span></span> };
    const stopped = /^stopped (\S+) · (v\d+\.\d+\.\d+)$/.exec(output);
    if (stopped && Number.isFinite(Date.parse(stopped[1]))) return { icon: TimerIcon, title: "Stopped",
      body: <time dateTime={stopped[1]}>{new Date(stopped[1]).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" })} · {stopped[2]}</time> };
  }
  return { icon: TerminalIcon, title, body: null };
}

export function MachineTimeline({ card }: { card: UiCard }) {
  const machine = card.title.slice(3);
  const steps = card.events ?? [];
  const failed = steps.filter(s => s.when === "Failed").length;
  const running = steps.some(s => s.when === "Now");
  const done = steps.filter(s => s.when === "Done").length;
  const status = running ? "Running" : failed ? `${failed} failed` : done === steps.length ? "Complete" : card.note;
  return (
    <Card as="section" className="machine-timeline" aria-label={card.title}>
      <CardHeader icon={<MonitorIcon size={18} />} title={machine}
        description={`${done} of ${steps.length} steps completed`}
        action={<Badge size="md" live={running} tone={running ? "info" : failed ? "danger" : "success"}
          icon={failed ? <CircleAlertIcon /> : <CheckIcon />}>{status}</Badge>} />
      <CardContent>
        <ol>
          {steps.map((step, index) => {
            const { icon: Icon, title, body } = result(step, machine, index);
            return (
              <li key={index}>
                <Icon size={16} aria-hidden="true" />
                <div>
                  <div className="mt-heading">
                    <strong>{title}</strong>
                    {step.when !== "Done" && <Badge tone={step.when === "Failed" ? "danger" : "info"}>{step.when}</Badge>}
                    {step.tag && step.tag !== "live" && <span className="mt-duration">{step.tag}</span>}
                  </div>
                  {body}
                  {body ? <details><summary>Raw output</summary><code>{step.detail}</code></details> : step.detail && <code>{step.detail}</code>}
                </div>
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
