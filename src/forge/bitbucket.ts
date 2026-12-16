import { wordsOf } from "./detect.js";
import { newChangeUrl, parseRemote } from "./remote.js";
import type { Forge } from "./types.js";

/**
 * Bitbucket Cloud: a stub, on purpose. It is here so the interface is shown to fit a third host, and so a Bitbucket link is told
 * apart from a GitHub one instead of being sent to `gh`. Nothing of it is built.
 *
 * How each method would be done, for whoever builds it (REST API 2.0, https://api.bitbucket.org/2.0, a repository access token or an
 * app password; T3 Code's source-control-bitbucket, MIT, is the reference for the endpoint shapes):
 *  - create        POST /repositories/{ws}/{repo}/pullrequests {title, source:{branch:{name}}, destination:{branch:{name}}, description, close_source_branch}
 *  - statusJson    GET  .../pullrequests/{id} (state OPEN|MERGED|DECLINED|SUPERSEDED), .../statuses (commit statuses = checks)
 *  - detailJson    the same plus .../commits and .../diffstat, shaped as gh's JSON
 *  - feedback      GET  .../pullrequests/{id}/comments (inline has `inline.path` and `inline.to`; a reply has `parent.id`)
 *  - panel         threads are comment trees with `resolution` (resolved in the UI), required checks are branch restrictions,
 *                  auto-merge is not offered (merge_when_pipeline succeeds has no counterpart: the button stays off)
 *  - act           POST .../merge {merge_strategy: merge_commit|squash|fast_forward, close_source_branch}, .../approve, .../request-changes,
 *                  .../decline (= close), DELETE of the branch through /refs/branches/{name}
 *  - checkLog      Pipelines: GET /repositories/{ws}/{repo}/pipelines/{uuid}/steps/{step}/log
 * Merge requests' "draft", "reopen" and "queue" have no Bitbucket counterpart; those throw a clear sentence, as `unbuilt` does.
 */
const unbuilt = (what: string) => async (): Promise<never> => {
  throw new Error(`Bitbucket isn't connected to Friday yet, so ${what} can't be done here. Open it on Bitbucket.`);
};

export const bitbucketForge: Forge = {
  kind: "bitbucket",
  words: wordsOf("bitbucket"),
  account: async () => ({ connected: false, host: "bitbucket.org", error: "Bitbucket isn't supported yet." }),
  create: async () => ({ url: null, why: "Bitbucket isn't connected to Friday yet" }),
  newChangeUrl(remote, base, branch) {
    const r = parseRemote(remote);
    return r?.kind === "bitbucket" ? newChangeUrl(r, base, branch) : null;
  },
  statusJson: async () => ({ error: "Bitbucket isn't connected to Friday yet." }),
  detailJson: async () => ({ error: "Bitbucket isn't connected to Friday yet." }),
  failures: async () => ({ error: "Bitbucket isn't connected to Friday yet." }),
  feedback: async () => ({ error: "Bitbucket isn't connected to Friday yet." }),
  panel: unbuilt("its pull request panel"),
  checkLog: unbuilt("a check's log"),
  files: unbuilt("its files"),
  detail: unbuilt("its description"),
  act: unbuilt("that"),
};
