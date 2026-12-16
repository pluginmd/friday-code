/**
 * The next session that waits on the person, after the one they are in (composer pack: Send and go to next; the keyboard's
 * next-thread key uses the same rule). Ideas from T3 Code's advanceToNextThread.ts (MIT, (c) 2026 T3 Tools Inc.): the list is read
 * when the key is pressed, and the move is planned from where the person is now, not from where they were.
 *
 * `needs`: the sessions the Needs you list names, in its order; `attention`: the ones the attention count holds; `listed`: the
 * sessions this person has; `here`: where they are. A session waiting but not in the list can't be opened, so it is left out.
 * Returns the one after `here` round to the first; `here` itself only when it is the only one.
 */
export function nextNeeding(needs: string[], attention: string[], listed: string[], here: string): string | undefined {
  const sids = [...new Set([...needs, ...attention])].filter((s) => listed.includes(s));
  if (!sids.length) return undefined;
  const others = sids.filter((s) => s !== here);
  if (!others.length) return undefined;
  const at = sids.indexOf(here);
  // Not in the list (it is running now, so it no longer waits): the first. In it: the one after, round to the start.
  for (let i = 1; i <= sids.length; i++) {
    const s = sids[(at + i + sids.length) % sids.length]!;
    if (s !== here) return s;
  }
  return others[0];
}

export const GO_NEXT_EVENT = "friday:go-next-needing";
