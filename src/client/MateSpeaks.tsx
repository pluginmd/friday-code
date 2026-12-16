import { useState } from "react";
import { BellIcon, CheckIcon, ClockIcon, HandIcon, TriangleAlertIcon, WandSparklesIcon } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { api } from "./api.js";
import type { Identity } from "./storage.js";
import { refreshTeam, useTeamNow } from "./Teammates.js";
import { INITIATIVE_BLURBS, INITIATIVE_NAMES, initiativeOf, type Initiative } from "../mate-initiative-words.js";

/**
 * When a crew mate speaks up (spec 28, behaviour 1; mock 08): Only when asked, When something needs me, or Offers work too, saved the
 * moment one is picked. Rows in the app's own access-option style, as Access under Permissions draws them.
 */
const ICON = { asked: BellIcon, needs: HandIcon, offers: WandSparklesIcon } as const;

const PHONE_ROWS = (n: string): [typeof ClockIcon, string, string][] => [
  [ClockIcon, `${n} needs an answer`, "After 3 minutes, only if you haven't seen it"],
  [TriangleAlertIcon, "Something failed", "Right away"],
  [CheckIcon, "Finished work", "Never on its own. It waits in the chat and the morning brief"],
];

export function MateSpeaks({ identity, id, name }: { identity: Identity; id: string; name: string }) {
  const t = useTeamNow();
  const m = t?.teammates.find((x) => x.id === id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const now = m ? initiativeOf(m) : "needs";
  const pick = async (mode: Initiative) => {
    if (busy || mode === now) return;
    setBusy(true);
    setError("");
    try {
      await api(identity, `/api/teammates/${encodeURIComponent(id)}/initiative`, { method: "POST", body: JSON.stringify({ mode }), headers: { "Content-Type": "application/json" } });
      await refreshTeam(identity);
    } catch (e) {
      setError((e as Error).message || "That didn't save.");
    } finally {
      setBusy(false);
    }
  };
  const [doneBusy, setDoneBusy] = useState(false);
  const phoneDone = !!m?.phoneDone;
  const setPhoneDone = async (on: boolean) => {
    if (doneBusy) return;
    setDoneBusy(true);
    setError("");
    try {
      await api(identity, `/api/teammates/${encodeURIComponent(id)}/phone-done`, { method: "POST", body: JSON.stringify({ on }), headers: { "Content-Type": "application/json" } });
      await refreshTeam(identity);
    } catch (e) {
      setError((e as Error).message || "That didn't save.");
    } finally {
      setDoneBusy(false);
    }
  };
  return (
    <div className="tm-form tm-form-inline" style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <fieldset className="tm-where tm-access" style={{ margin: 0 }} disabled={busy}>
        <legend>When {name} speaks up</legend>
        <div className="tm-access-opts" role="radiogroup" aria-label={`When ${name} speaks up`}>
          {(Object.keys(INITIATIVE_NAMES) as Initiative[]).map((id) => {
            const I = ICON[id];
            return (
              <button key={id} type="button" role="radio" aria-checked={now === id} tabIndex={now === id ? 0 : -1} className="tm-access-opt" data-mode={id} onClick={() => void pick(id)}>
                <span className="tm-access-icon" aria-hidden="true">
                  <I />
                </span>
                <span className="tm-access-text">
                  <span className="tm-access-name">{INITIATIVE_NAMES[id]}</span>
                  <span className="tm-access-blurb">{INITIATIVE_BLURBS[id](name)}</span>
                </span>
                <span className="tm-access-radio" aria-hidden="true" />
              </button>
            );
          })}
        </div>
        {error && (
          <small className="tm-err" role="alert">
            {error}
          </small>
        )}
      </fieldset>
      <section className="tm-phone" aria-label="What reaches your phone">
        <h4 className="tm-phone-h">What reaches your phone</h4>
        <ul className="tm-phone-list">
          {PHONE_ROWS(name).map(([Ic, what, when]) => (
            <li key={what} className="tm-phone-row">
              <span className="tm-phone-tile" aria-hidden="true">
                <Ic />
              </span>
              <span className="tm-access-text">
                <span className="tm-access-name">{what}</span>
                <span className="tm-access-blurb">{when}</span>
              </span>
            </li>
          ))}
          <li className="tm-phone-row">
            <label className="tm-phone-sw">
              <span className="tm-access-name">Also tell my phone when {name} finishes something</span>
              <Switch aria-label={`Also tell my phone when ${name} finishes something`} checked={phoneDone} disabled={doneBusy} onCheckedChange={(on) => void setPhoneDone(on)} />
            </label>
          </li>
        </ul>
      </section>
    </div>
  );
}
