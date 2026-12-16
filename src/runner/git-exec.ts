import { execFile } from "node:child_process";

/**
 * One plain git call for code that runs git in a folder it owns (thread-combine.ts, the app's own checks): never through a shell,
 * no prompts, git's messages in English, merges and commits without an editor.
 */

const QUICK = 30_000;

function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_MESSAGES: "C", GIT_EDITOR: "true", GIT_MERGE_AUTOEDIT: "no" };
  delete env.LANGUAGE;
  return env;
}

/** One git call, never through a shell: stdout, or an Error with git's own last words. */
export function git(cwd: string, args: string[], o: { ok?: number[]; timeout?: number; /** Added to git's own (GIT_INDEX_FILE for a throwaway index). */ env?: Record<string, string> } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd, timeout: o.timeout ?? QUICK, maxBuffer: 64 * 1024 * 1024, env: o.env ? { ...gitEnv(), ...o.env } : gitEnv(), windowsHide: true, encoding: "utf8" }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      const e = err as NodeJS.ErrnoException & { code?: number | string };
      if (typeof e.code === "number" && o.ok?.includes(e.code)) return resolve(stdout);
      if (e.code === "ENOENT") return reject(new Error("Git isn't installed on this computer."));
      reject(Object.assign(new Error(`${stderr}\n${stdout}`.trim().split("\n").filter(Boolean).slice(-4).join(" ") || e.message), { code: e.code }));
    });
  });
}
