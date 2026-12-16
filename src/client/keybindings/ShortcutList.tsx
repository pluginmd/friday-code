import { shortcutGroups, IS_MAC, keyLabel } from "../Shortcuts.js";
import { shortcutLabels } from "./edit.js";
import { displayRules, useUserRules } from "./runtime.js";

/**
 * The keys a row names, but as the table has them now: the rows that are an action of the table follow the person's own rules (a
 * rebound key shows here, an unbound one drops out), the rest (ranges, mouse, the message box's own keys) are as written.
 */
const ROW_ACTION: Record<string, [string, number]> = {
  "Anywhere|Sessions, pages, settings and what the open session can do": ["palette.toggle", 0],
  "Anywhere|New thread": ["thread.new", 0],
  "Anywhere|The same, as editors bind it": ["palette.toggle", 1],
  "Anywhere|Search sessions and everything said in them": ["search.toggle", 0],
  "Anywhere|Show or hide the sidebar": ["sidebar.toggle", 0],
  "Anywhere|Back to the session you were in before (⇧ goes the other way)": ["session.recent", 0],
  "Anywhere|Next session that's waiting on you": ["session.nextWaiting", 0],
  "Anywhere|Everything waiting on you, with Friday's suggested answers": ["needs.open", 0],
  "Anywhere|Home": ["home.open", 0],
  "Anywhere|Agents or the IDE": ["mode.swap", 0],
  "Anywhere|Show this list": ["shortcuts.open", 0],
  "In a session|Open a file": ["file.open", 0],
  "In a session|Show or hide the document": ["doc.toggle", 0],
  "In a session|Tasks": ["panel.overview", 0],
  "In a session|Changes": ["panel.files", 0],
  "In a session|Terminal": ["panel.terminal", 0],
  "In a session|Browser": ["panel.preview", 0],
  "In a session|The next thing an agent is waiting on you for": ["needs.next", 0],
  "In a session|History": ["history.toggle", 0],
  "Message box|Jump to the message box": ["composer.focus", 0],
  "Message box|Attach files or photos": ["composer.attach", 0],
  "Message box|Set the draft aside": ["composer.stash", 0],
  "Message box|Bring back the last draft set aside": ["composer.stash.pop", 0],
  "Message box|Send, then go to the next session that needs you": ["composer.sendAndNext", 0],
  "Message box|Change the mode: Plan, Manual or Full access": ["composer.mode", 0],
  "Tabs|New thread": ["tab.new", 0],
  "Tabs|The thread's Details tab": ["tab.details", 0],
  "Tabs|Open a file in a tab": ["file.open", 0],
  "Tabs|Next tab": ["tab.next", 0],
  "Tabs|Previous tab": ["tab.previous", 0],
  "Tabs|The tab you used before (else the session before)": ["tab.recent", 0],
  "Tabs|Close the tab": ["tab.close", 0],
  "Tabs|Close every file": ["tab.closeFiles", 0],
  "Tabs|Split right": ["tab.splitRight", 0],
};
function liveKeys(group: string, keys: string[], what: string): string[] | null {
  const at = ROW_ACTION[`${group}|${what}`];
  if (!at) return keys;
  const rule = displayRules(at[0])[at[1]];
  return rule ? shortcutLabels(rule.shortcut, IS_MAC) : null;
}

/** The list, as the "?" sheet and Settings › Shortcuts both show it: one source, so the two can't drift apart. */
export function ShortcutList() {
  const mine = useUserRules();
  return (
    <div className="kbd-groups" data-custom={mine.length || undefined}>
      {shortcutGroups().map((g) => ({ ...g, keys: g.keys.flatMap(([keys, what]) => { const k = liveKeys(g.title, keys, what); return k ? [[k, what] as [string[], string]] : []; }) })).map((g) => (
        <section key={g.title} className="kbd-group" aria-labelledby={`kbd-${g.title.replace(/\W+/g, "-")}`}>
          <h3 className="kbd-group-title" id={`kbd-${g.title.replace(/\W+/g, "-")}`}>
            {g.title}
          </h3>
          <ul className="kbd-list">
            {g.keys.map(([keys, what]) => (
              <li key={what}>
                <span>{what}</span>
                <span className="keys">
                  {keys.map((k, i) =>
                    k === "/" && i > 0 && i < keys.length - 1 ? (
                      <span key={i} className="kbd-sep">/</span>
                    ) : k === "–" ? (
                      <span key={i} className="kbd-sep">–</span>
                    ) : (
                      <kbd key={i}>{keyLabel(k)}</kbd>
                    ),
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

