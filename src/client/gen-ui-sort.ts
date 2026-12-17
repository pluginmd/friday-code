export type ColumnSort = { col: number; up: boolean } | null;

/** A third press restores the agent's order, even on a column that starts high first. */
export function nextSort(sort: ColumnSort, col: number, numeric: boolean): ColumnSort {
  if (sort?.col !== col) return { col, up: !numeric };
  return sort.up === numeric ? null : { col, up: !sort.up };
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const value = /^([+-]?[\d,]+(?:\.\d+)?)\s*(%|ms|s|KB|MB|GB|x|×)?$/;
const scale: Record<string, number> = { s: 1000, MB: 1024, GB: 1024 ** 2 };

export const numeric = (v: string) => value.test(v.trim());
const number = (m: RegExpExecArray) => Number(m[1]!.replaceAll(",", "")) * (scale[m[2] ?? ""] ?? 1);

export function sortRows<T>(rows: T[], sort: ColumnSort, cell: (row: T, col: number) => string | undefined): T[] {
  if (!sort) return rows;
  return [...rows].sort((a, b) => {
    const left = cell(a, sort.col)?.trim() ?? "";
    const right = cell(b, sort.col)?.trim() ?? "";
    if (!left || !right) return Number(!left) - Number(!right);
    const x = value.exec(left);
    const y = value.exec(right);
    return (x && y ? number(x) - number(y) : byName.compare(left, right)) * (sort.up ? 1 : -1);
  });
}
