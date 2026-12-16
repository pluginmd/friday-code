import { useState, type FormEvent } from "react";
import { CalendarIcon, GitPullRequestIcon, GlobeIcon, LockIcon, MailIcon, PlusIcon, ReceiptIcon, ShieldIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "./api.js";
import type { Identity } from "./storage.js";
import { MenuButton } from "./ui.js";
import { refreshTeam, useTeamNow } from "./Teammates.js";
import { doesWords, MAX_RULES, parseRule, ruleTitle, rulesOf, type Rule } from "../mate-rules.js";
import "./mate-rules.css";

/**
 * A crew mate's rules (mate-rules.ts; spec 28 wave 1, the approved mock 04): what it may do without asking and what it asks first,
 * each changed here with a menu, taken back with Remove, and added in plain words. Beside Access under Permissions. A rule saved from
 * a go-ahead's Always allow lands here too. Money, keys and deleting stay locked below, whatever is saved.
 */

const ICON = { mail: MailIcon, pr: GitPullRequestIcon, globe: GlobeIcon, calendar: CalendarIcon, shield: ShieldIcon } as const;
const iconOf = (r: Rule): keyof typeof ICON => (r.where?.kind === "person" || r.where?.kind === "domain" ? "mail" : r.what === "ship" || r.where?.kind === "repo" || r.where?.kind === "branch" ? "pr" : r.where?.kind === "site" || r.where?.kind === "channel" ? "globe" : "shield");
const metaOf = (r: Rule, name: string) => {
  const day = r.at ? new Date(r.at).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
  if (r.from === "card") return `Saved from a go-ahead${day ? ` on ${day}` : ""}`;
  if (r.from === "trust") return `${name} was already trusted with this`;
  return r.words ? doesWords(r).replace(/^./, (c) => c.toUpperCase()) : `Added${day ? ` on ${day}` : ""}`;
};

export function MateRules({ identity, id, name }: { identity: Identity; id: string; name: string }) {
  const t = useTeamNow();
  const m = t?.teammates.find((x) => x.id === id);
  const rules = m ? rulesOf(m) : [];
  const own = m?.ownRules ?? [];
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const save = (patch: { rules?: readonly Rule[]; ownRules?: string[] }) => {
    setBusy(true);
    setErr("");
    return api(identity, `/api/teammates/${id}`, { method: "PATCH", body: JSON.stringify(patch), headers: { "Content-Type": "application/json" } })
      .then(() => refreshTeam(identity))
      .then(
        () => true,
        (e: Error) => (setErr(e.message || "That didn't save."), false),
      )
      .finally(() => setBusy(false));
  };
  const add = async (e: FormEvent) => {
    e.preventDefault();
    const said = text.trim();
    if (!said || busy) return;
    const p = parseRule(said);
    // What it can't read as a rule is kept as the person's own words, told to the mate with every message (crew-access.ts rulesNote).
    const ok = p ? await save({ rules: [...rules, { id: `r-${Date.now().toString(36)}`, what: p.what, ...(p.where ? { where: p.where } : {}), answer: p.answer, words: p.words ?? said, at: Date.now(), from: "page" }] }) : await save({ ownRules: [...own, said] });
    if (ok) setText("");
  };
  const set = (r: Rule, answer: Rule["answer"]) => void save({ rules: rules.map((x) => (x.id === r.id ? { ...x, answer } : x)) });
  const full = rules.length + own.length >= MAX_RULES;
  return (
    <div className="mrl">
      <p className="mrl-lead">
        {name} asks first unless a rule says it may go ahead. When two rules disagree, Ask first wins.
      </p>
      <section aria-label="Your rules">
        <h4 className="mrl-sec">Your rules</h4>
        <ul className="mrl-list">
          {rules.map((r) => {
            const I = ICON[iconOf(r)];
            return (
              <li key={r.id} className="mrl-li">
                <span className="mrl-tile" aria-hidden="true">
                  <I />
                </span>
                <span className="mrl-text">
                  <span className="mrl-name">{ruleTitle(r)}</span>
                  <span className="mrl-meta">{metaOf(r, name)}</span>
                </span>
                <MenuButton
                  className="mrl-pick"
                  label={`Rule: ${ruleTitle(r)}`}
                  text={r.answer === "allow" ? "Allow automatically" : "Ask first"}
                  compact
                  end
                  items={() => [
                    { label: "Allow automatically", checked: r.answer === "allow", disabled: r.what === "money" || r.what === "keys" || r.what === "delete" || (!r.where && (r.what === "outside" || r.what === "ship") && r.from !== "trust"), onSelect: () => set(r, "allow") },
                    { label: "Ask first", checked: r.answer === "ask", onSelect: () => set(r, "ask") },
                    { label: "Remove rule", icon: "trash", danger: true, onSelect: () => void save({ rules: rules.filter((x) => x.id !== r.id) }) },
                  ]}
                />
              </li>
            );
          })}
          {own.map((w) => (
            <li key={w} className="mrl-li">
              <span className="mrl-tile" aria-hidden="true">
                <ShieldIcon />
              </span>
              <span className="mrl-text">
                <span className="mrl-name">{w}</span>
                <span className="mrl-meta">Told to {name} as you wrote it</span>
              </span>
              <button type="button" className="mrl-x" aria-label={`Remove: ${w}`} title="Remove" disabled={busy} onClick={() => void save({ ownRules: own.filter((x) => x !== w) })}>
                <Trash2Icon aria-hidden="true" />
              </button>
            </li>
          ))}
          <li className="mrl-li mrl-add">
            <form onSubmit={(e) => void add(e)}>
              <PlusIcon aria-hidden="true" />
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder={'Add a rule, like "Reply to Zendesk tickets under 2 lines"'} aria-label="Add a rule" maxLength={160} disabled={full} />
              <Button type="submit" size="sm" variant="outline" disabled={busy || full || !text.trim()}>
                Add
              </Button>
            </form>
          </li>
        </ul>
        {err && (
          <p className="sp-err" role="alert">
            {err}
          </p>
        )}
      </section>
      <section aria-label={`${name} always asks before`}>
        <h4 className="mrl-sec">{name} always asks before</h4>
        <ul className="mrl-list">
          {[
            [ReceiptIcon, "Spending or moving money"],
            [LockIcon, "Using keys, passwords or sign-ins"],
            [Trash2Icon, "Deleting what is not its own"],
          ].map(([I, label]) => {
            const Ic = I as typeof LockIcon;
            return (
              <li key={label as string} className="mrl-li">
                <span className="mrl-tile" aria-hidden="true">
                  <Ic />
                </span>
                <span className="mrl-text">
                  <span className="mrl-name">{label as string}</span>
                </span>
                <span className="mrl-chip">Always asks</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
