import { numberMark, parseChangeUrl, wordsOfUrl } from "../forge/detect.js";
import { Icon } from "./icons.js";
import { openedPrFacts, showPr } from "./pr-pick.js";
import "./pr-opened-card.css";

/**
 * A pull request opened in the chat, as a card (Arun, 2026-12-15: "a card or something for when a PR is opened with an option to
 * open it in the side panel or on github"): the merged card's slim shape (MergedCard.tsx) with the open-PR mark, its number and
 * title, where it goes, and the two ways to it.
 */
export function PrOpenedCard(p: { url: string; /** The opening tool call's arguments, read for what it said of it (pr-pick.ts). */ args?: Record<string, unknown>; title?: string | undefined; branch?: string | undefined; base?: string | undefined; draft?: boolean | undefined }) {
  const { url, title, branch, base, draft } = p.args ? { ...openedPrFacts(p.url, p.args) } : p;
  const ref = parseChangeUrl(url);
  const words = wordsOfUrl(url);
  const what = (title ?? "").split("\n")[0]!.trim();
  return (
    <div className="pr-opened" role="group" aria-label={`${words.Change} ${ref ? `${numberMark(ref.kind)}${ref.number} ` : ""}opened`}>
      <span className="pr-opened-mark" aria-hidden="true">
        <Icon name="gitPullRequest" size={14} />
      </span>
      <span className="pr-opened-body">
        <span className="pr-opened-title" title={what || undefined}>
          <b>
            {draft ? "Draft opened" : "Opened"}
            {ref ? ` ${numberMark(ref.kind)}${ref.number}` : ` ${words.short}`}
          </b>
          {what && <span className="pr-opened-what"> · {what}</span>}
        </span>
        <span className="pr-opened-line">
          {ref && <span>{ref.project}</span>}
          {branch && <code title={branch}>{branch}</code>}
          {base && <span>→ {base}</span>}
        </span>
      </span>
      <span className="pr-opened-actions">
        <button type="button" className="btn small" title={`Show this ${words.change} beside the chat`} onClick={(e) => showPr(url, e.currentTarget)}>
          <Icon name="panelRight" size={12} /> Open in side panel
        </button>
        <a className="btn ghost small" href={url} title={`Open it on ${words.name}`} onClick={(e) => (e.preventDefault(), window.open(url, "_blank", "noopener"))}>
          <Icon name="external" size={12} /> Open on {words.name}
        </a>
      </span>
    </div>
  );
}
