import type { IconName } from "./icons.js";

/**
 * What the What's new sheet says after an update (WhatsNew.tsx): the release's few changes worth stopping for, written with its
 * notes at each open-source release (the changelog's top entry says everything; this says four things). The sheet shows once for
 * each `version` here, so a release that leaves this as it was shows nothing new.
 */
export interface WhatsNewNotes {
  /** The release these are for, as tagged (v0.2.10 → "0.2.10"). */
  version: string;
  /** The release's own headline, when it has one worth leading with; else "What's new in Friday". */
  title?: string;
  /** One sentence under the title: what the release adds up to. */
  summary: string;
  /** Up to four, in a two-by-two grid. The sheet without a bento. */
  items?: { icon: IconName; title: string; line: string }[];
  /**
   * The release as a bento of its own (Arun, 2026-12-01, of the release cover: "instead of the whats new modal thing we should have
   * this appear with our own modal design for it"): a headline tile with what else came, then up to five tiles, the first wide, each
   * a small piece of the app drawn by its art (whats-new-bento.tsx) over a one-line title and a one-line description.
   */
  bento?: { headline: string; also: string[]; tiles: { art: BentoArt; title: string; line: string }[] };
}

/** The drawings a bento tile can show (whats-new-bento.tsx); a release with something new to show adds one. */
export type BentoArt = "tabs" | "checks" | "threadtab" | "git" | "captain" | "ticket" | "layout" | "review" | "browser" | "move" | "box" | "keep" | "race" | "cards" | "limits" | "night" | "done" | "phone" | "chat" | "ways" | "steps" | "note" | "commit" | "search" | "sealed" | "linked" | "fastchecks" | "prpanel" | "workin" | "composer";

// 0.4.18 (2026-12-16), as its cover ("Many agents. Every computer.", HQ release-covers/0.4.18): five parts of the release, not one
// feature five ways (Arun, 2026-12-16: "go over everything we have done, not just the same things repeating").
export const WHATS_NEW: WhatsNewNotes = {
  version: "0.4.18",
  title: "Many agents. Every computer.",
  summary: "Big tasks split into linked threads that run across your computers and land as one commit the parent thread checks. A thread can switch coding tools.",
  bento: {
    headline: "Many agents. Every computer.",
    also: ["Switch coding tools in any thread", "A quieter chat", "Teach a crew mate by showing it", "Keyboard shortcuts you can change"],
    tiles: [
      { art: "linked", title: "Linked threads", line: "Split a big task. The parts run side by side, then land as one commit." },
      { art: "fastchecks", title: "Faster checks", line: "Only the tests a change touches." },
      { art: "prpanel", title: "Pull requests, start to merge", line: "One button per step. GitLab too." },
      { art: "workin", title: "Choose where it runs", line: "Another computer, or a sandbox." },
      { art: "composer", title: "A message box that keeps up", line: "Send now, take back, set aside." },
    ],
  },
};

/** The open-source repository, to star (2026-11-25: "I want more users and stars and contributors"). */
export const REPO_URL = "https://github.com/splashxmoon/friday-code";

/** The release's own page, for everything else it changed. */
export const notesUrl = (version: string) => `https://github.com/splashxmoon/friday-code/releases/tag/v${version}`;

/** A version as its release is tagged: 0.2.10-mine.202611040538 is 0.2.10. */
export const releaseOf = (version: string) => version.trim().replace(/^v/, "").replace(/[-+].*$/, "");

/**
 * The sheet is due after an update until it is put away (Arun, 2026-11-04: "only appears after ugrading to new version the first
 * time... like not randomly"; 2026-12-01: "enforce the whats new modal after updating please because sometimes it is hidden after
 * updating"): this Friday is the notes' release, the data here first ran an earlier one (`first`, kept beside the data by
 * local/whats-new-keep.ts: "older" for data from before that was kept), and these notes haven't been put away (`shown`, there or in
 * this page). A fresh install's data first ran this very release, so it gets the welcome, not notes for what it just installed.
 * Nothing is written as Friday merely starts: a start that never showed the sheet (a reload as the update landed, the welcome still
 * up) used to count as having seen this version, and the notes never came.
 */
export function whatsNewDue(p: { notes: string; running: string; first: string | null; shown: (string | null)[] }): boolean {
  const now = releaseOf(p.running);
  if (!now || p.notes !== now || p.shown.includes(p.notes)) return false;
  return !!p.first && p.first !== now;
}
