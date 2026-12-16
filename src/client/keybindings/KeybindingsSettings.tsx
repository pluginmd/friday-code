import { useEffect, useMemo, useRef, useState } from "react";
import { DownloadIcon, UploadIcon } from "lucide-react";
import { IconButton } from "@/components/affect";
import { Button, Input } from "../settings-kit.js";
import { Icon } from "../icons.js";
import { SetRow, SetSection, Status } from "../settings/kit.js";
import type { KeyRule } from "./model.js";
import { ACTION_INFO, GROUPS, INFO_BY_ID, conflictsWith, findConflicts, keepChanges, readFile, recordShortcut, shortcutLabels, shortcutText, type ActionInfo } from "./edit.js";
import { displayRules, getRules, onMac, pauseKeys, setUserRules, useUserRules } from "./runtime.js";
import { parseWhen, CONTEXT_KEYS } from "./when.js";
import "./keybindings.css";

/**
 * Settings › Keyboard › Keyboard shortcuts: every action with the keys it has, a key to record in place of any of them, Reset on a
 * row that has been changed, a warning where a new key took one from another action, the `when` each key applies in, and the
 * person's rules as a file to carry (the same JSON shape as VS Code's keybindings.json: key, command, when).
 */

/** What the person's rules for one action would be, as the file keeps them: every key it has in force, edited. */
const rulesOf = (command: string): KeyRule[] => getRules().filter((r) => r.command === command).map((r) => ({ command, key: r.key, ...(r.when ? { when: r.when } : {}) }));

/** Other actions' rules stay as they are; this action's are these. */
function save(mine: readonly KeyRule[], command: string, next: KeyRule[]) {
  // No keys left is a rule of its own (an empty key), or the action would go back to the table's.
  setUserRules(keepChanges([...mine.filter((r) => r.command !== command), ...(next.length ? next : [{ command, key: "" }])]));
}

const PLAIN = /^[^+]+$/;
const needsFocusGuard = (key: string) => PLAIN.test(key) || /^shift\+[^+]+$/.test(key);

export function KeybindingsPanel() {
  const mine = useUserRules();
  const mac = onMac();
  const [q, setQ] = useState("");
  const [recording, setRecording] = useState<{ command: string; index: number | "new" } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const conflicts = useMemo(() => findConflicts(getRules(), mac), [mine, mac]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = new Set(mine.map((r) => r.command));

  // Listening for a key: nothing else answers to it meanwhile (runtime.ts pauseKeys), and the key is the one the person means.
  useEffect(() => {
    if (!recording) return;
    pauseKeys(true);
    const on = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const { command, index } = recording;
      if (e.key === "Escape") return setRecording(null);
      const current = rulesOf(command);
      const shown = displayRules(command).map((r) => r.key);
      const at = index === "new" ? -1 : current.findIndex((r) => r.key === shown[index]);
      // Backspace on its own takes that key away.
      if ((e.key === "Backspace" || e.key === "Delete") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        if (at >= 0) save(mine, command, current.filter((_, i) => i !== at));
        return setRecording(null);
      }
      const key = recordShortcut(e, navigator.platform);
      if (!key) return;
      const def = INFO_BY_ID.get(command)!;
      const base = at >= 0 ? current[at]!.when : current[0]?.when ?? def.rules[0]?.when;
      // A plain key would type into a box: it applies where nothing is being typed.
      const when = needsFocusGuard(key) && !/editableFocus/.test(base ?? "") ? (base ? `(${base}) && !editableFocus` : "!editableFocus") : base;
      const rule: KeyRule = { command, key, ...(when ? { when } : {}) };
      const next = at >= 0 ? current.map((r, i) => (i === at ? rule : r)) : [...current, rule];
      save(mine, command, next);
      setRecording(null);
      const taken = conflictsWith(rule, getRules(), mac);
      setNote(taken.length ? { ok: false, text: `${shortcutText(key, mac)} is also ${taken.map((t) => INFO_BY_ID.get(t)?.label ?? t).join(", ")}.` } : null);
    };
    addEventListener("keydown", on, true);
    return () => {
      removeEventListener("keydown", on, true);
      pauseKeys(false);
    };
  }, [recording]); // eslint-disable-line react-hooks/exhaustive-deps

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (a: ActionInfo) => {
    const hay = `${a.label} ${a.words ?? ""} ${a.id} ${a.group} ${displayRules(a.id).map((r) => shortcutText(r.key, mac)).join(" ")}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  };

  const download = () => {
    const rules = ACTION_INFO.flatMap((a) => { const r = rulesOf(a.id); return r.length ? r : [{ command: a.id, key: "" }]; });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(rules, null, 2)], { type: "application/json" }));
    a.download = "friday-keybindings.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setNote({ ok: true, text: "Saved friday-keybindings.json." });
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    const got = readFile(await f.text());
    if (file.current) file.current.value = "";
    if (!got.rules.length) return setNote({ ok: false, text: got.errors[0] ?? "That file has no rules." });
    const commands = new Set(got.rules.map((r) => r.command));
    setUserRules(keepChanges([...mine.filter((r) => !commands.has(r.command)), ...got.rules]));
    setNote({ ok: got.errors.length === 0, text: `Took ${got.rules.length} rule${got.rules.length === 1 ? "" : "s"}.${got.errors.length ? ` ${got.errors.slice(0, 2).join(" ")}${got.errors.length > 2 ? ` And ${got.errors.length - 2} more.` : ""}` : ""}` });
  };

  const groups = GROUPS.map((g) => ({ g, list: ACTION_INFO.filter((a) => a.group === g && (changed.has(a.id) || displayRules(a.id).length > 0) && matches(a)) })).filter((x) => x.list.length);

  return (
    <div className="kb" data-kb="">
      <SetSection id="keys" title="Keyboard shortcuts">
        <SetRow stack label="Find a shortcut" setting="keybindings">
          <div className="kb-bar">
            <Input className="kb-search" type="search" placeholder="Search by action or key" value={q} spellCheck={false} aria-label="Search shortcuts" onChange={(e) => setQ(e.target.value)} />
            <div className="kb-bar-btns">
              <Button variant="outline" size="sm" onClick={() => file.current?.click()}>
                <UploadIcon /> Import
              </Button>
              <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => void upload(e.target.files?.[0])} />
              <Button variant="outline" size="sm" onClick={download}>
                <DownloadIcon /> Export
              </Button>
              <Button variant="outline" size="sm" disabled={!mine.length} onClick={() => (setUserRules([]), setNote({ ok: true, text: "Every shortcut is back to its own key." }))}>
                Reset all
              </Button>
            </div>
          </div>
          {note && (
            <p className={note.ok ? "kb-note" : "kb-note kb-note-bad"} role="status" data-kb-note="">
              {note.text}
            </p>
          )}
        </SetRow>
      </SetSection>
      {groups.map(({ g, list }) => (
        <SetSection key={g} id={`keys-${g.toLowerCase().replace(/\W+/g, "-")}`} title={g}>
          {list.map((a) => {
            const shown = displayRules(a.id);
            const clash = conflicts.filter((c) => c.command === a.id);
            const open = editing === a.id;
            return (
              <div key={a.id} className="kb-item" data-kb-action={a.id} data-changed={changed.has(a.id) || undefined}>
                <SetRow label={a.label} badge={clash.length ? <Status tone="warn" title="Another action answers to the same key">Also {INFO_BY_ID.get(clash[0]!.other)?.label ?? clash[0]!.other}</Status> : undefined}>
                  <div className="kb-keys">
                    {shown.map((r, i) => {
                      const on = recording?.command === a.id && recording.index === i;
                      return (
                        <button key={r.key + i} type="button" className="kb-chip" data-recording={on || undefined} data-kb-chip={r.key} aria-label={`Change ${shortcutText(r.key, mac)} for ${a.label}`} title="Click, then press the new keys" onClick={() => setRecording(on ? null : { command: a.id, index: i })}>
                          {on ? (
                            <span className="kb-press">Press the new keys</span>
                          ) : (
                            shortcutLabels(r.shortcut, mac).map((k, j) => (
                              <kbd key={j}>{k}</kbd>
                            ))
                          )}
                        </button>
                      );
                    })}
                    {!shown.length && (
                      <button type="button" className="kb-chip kb-chip-empty" data-recording={(recording?.command === a.id && recording.index === "new") || undefined} data-kb-chip="" onClick={() => setRecording({ command: a.id, index: "new" })}>
                        {recording?.command === a.id && recording.index === "new" ? <span className="kb-press">Press the new keys</span> : "Not set"}
                      </button>
                    )}
                    <IconButton variant="ghost" size="md" label="Add a key" icon={<Icon name="plus" size={14} />} className="kb-btn" onClick={() => setRecording({ command: a.id, index: "new" })} />
                    <IconButton variant="ghost" size="md" label="Where it applies" pressed={open} icon={<Icon name="sliders" size={14} />} className="kb-btn" data-kb-when-btn="" onClick={() => setEditing(open ? null : a.id)} />
                    {changed.has(a.id) && <IconButton variant="ghost" size="md" label="Reset to the original key" icon={<Icon name="rotate" size={14} />} className="kb-btn" data-kb-reset="" onClick={() => (setUserRules(mine.filter((r) => r.command !== a.id)), setNote(null))} />}
                  </div>
                </SetRow>
                {open && <WhenEditor command={a.id} mine={mine} />}
              </div>
            );
          })}
        </SetSection>
      ))}
      {!groups.length && (
        <div className="kb-none" role="status">
          No shortcut matches "{q}".
        </div>
      )}
    </div>
  );
}

/** The `when` of an action's keys: where they apply, written the way VS Code does. Saved as it is typed, if it can be read. */
function WhenEditor({ command, mine }: { command: string; mine: KeyRule[] }) {
  const shown = displayRules(command);
  const first = shown[0]?.when ?? "";
  const [text, setText] = useState(first);
  const ok = text.trim() === "" || !!parseWhen(text);
  const apply = (v: string) => {
    setText(v);
    if (v.trim() !== "" && !parseWhen(v)) return;
    const keys = new Set(shown.map((r) => r.key));
    const all = rulesOf(command).map((r) => (keys.has(r.key) ? { command, key: r.key, ...(v.trim() ? { when: v.trim() } : {}) } : r));
    save(mine, command, all);
  };
  return (
    <div className="kb-when" data-kb-when="">
      <label className="kb-when-label" htmlFor={`kbw-${command}`}>
        Applies when
      </label>
      <Input id={`kbw-${command}`} className="kb-when-input font-mono" value={text} placeholder="Always. For example: !terminalFocus" spellCheck={false} aria-invalid={!ok} onChange={(e) => apply(e.target.value)} />
      {!ok && <Status tone="bad">Can't read this</Status>}
      <div className="kb-names" role="group" aria-label="Names you can use">
        {CONTEXT_KEYS.map((n) => (
          <button key={n} type="button" className="kb-name" onClick={() => apply(text.trim() ? `${text.trim()} && ${n}` : n)}>
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}
