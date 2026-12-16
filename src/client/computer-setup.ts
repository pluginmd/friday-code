import type { AddStep } from "./hosts.js";

/** Accept the common paste from a terminal, but never turn options into a different target. */
export function sshTarget(input: string): string {
  const value = input.trim().replace(/^ssh\s+/, "");
  return /^(?!-)[\w.-]+(@[\w.-]+)?$/.test(value) ? value : "";
}

export type JoinJob = {
  id: string;
  done: boolean;
  steps: (Omit<AddStep, "id"> & { id: string })[];
  ok?: boolean;
  linked?: string;
  error?: string;
  warn?: string;
  windows?: boolean;
  how?: string;
};

/** Older local servers finish in the POST. New ones return a job to follow. */
export function joinResult(job: Partial<JoinJob>, host: string): string {
  if (!job.ok) return job.error || `Couldn’t link ${host}. Check the SSH address and try again.`;
  return [`${job.linked || host} is linked. Open a Git project, then choose Work in → Another computer.`, job.warn].filter(Boolean).join(" ");
}
