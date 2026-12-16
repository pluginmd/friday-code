import { evalWhen, type WhenNode } from "./when.js";

// Whether two conditions can hold at once, for the shortcut table's conflict check (only Settings loads this).

export function whenNames(node: WhenNode | undefined, into = new Set<string>()): Set<string> {
  if (!node) return into;
  if (node.type === "identifier") into.add(node.name);
  else if (node.type === "not") whenNames(node.node, into);
  else (whenNames(node.left, into), whenNames(node.right, into));
  return into;
}

/** Names that are never true together: one place holds the focus. */
const EXCLUSIVE: string[][] = [["composerFocus", "terminalFocus", "editorFocus"]];
/** Names that imply another one. */
const IMPLIES: [string, string][] = [
  ["composerFocus", "editableFocus"],
  ["editorFocus", "editableFocus"],
  ["composerFocus", "inSession"],
];
/** Names that are opposites of a platform or an edition: both sides never hold. */
const NOT_BOTH: [string, string][] = [];

function possible(ctx: Record<string, boolean>): boolean {
  for (const group of EXCLUSIVE) if (group.filter((n) => ctx[n]).length > 1) return false;
  for (const [a, b] of IMPLIES) if (ctx[a] && ctx[b] === false) return false;
  for (const [a, b] of NOT_BOTH) if (ctx[a] && ctx[b]) return false;
  return true;
}

/**
 * Whether two conditions can hold at once: a truth table over the names in them, minus the combinations the app can't be in (the
 * focus is in one place). A missing condition always holds. Used to tell a conflict (two actions on one key that both apply) from
 * two actions that share a key because they apply in different places.
 */
export function whenCanOverlap(a: WhenNode | undefined, b: WhenNode | undefined): boolean {
  if (!a || !b) return true;
  const names = [...whenNames(a, whenNames(b))];
  if (names.length > 14) return true;
  for (let bits = 0; bits < 1 << names.length; bits++) {
    const ctx: Record<string, boolean> = {};
    names.forEach((n, i) => (ctx[n] = !!(bits & (1 << i))));
    if (possible(ctx) && evalWhen(a, ctx) && evalWhen(b, ctx)) return true;
  }
  return false;
}

export function whenEqual(a: WhenNode | undefined, b: WhenNode | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === "identifier") return b.type === "identifier" && a.name === b.name;
  if (a.type === "not") return b.type === "not" && whenEqual(a.node, b.node);
  return (b.type === "and" || b.type === "or") && whenEqual(a.left, b.left) && whenEqual(a.right, b.right);
}
