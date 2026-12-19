/** Settings › Git: "Commit and open PR" offered under a finished turn with changes (GitFlow.tsx FinishBar). Off unless turned on. */
import { useState } from "react";
import { Switch } from "../settings-kit.js";
import { chooseOneStepPr, oneStepPrOn } from "../prefs.js";
import { SetRow } from "./kit.js";

export function OneStepPrRow() {
  const [on, setOn] = useState(oneStepPrOn);
  return (
    <SetRow label="Offer Commit and open PR when a thread finishes" setting="one-step-pr" help="Under a finished reply with changes: one button that commits with a written message, pushes and opens the pull request. Nothing is committed until you press it.">
      <Switch aria-label="Offer Commit and open PR when a thread finishes" checked={on} onCheckedChange={(v) => (setOn(v), chooseOneStepPr(v))} />
    </SetRow>
  );
}
