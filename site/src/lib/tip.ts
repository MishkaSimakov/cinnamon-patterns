// Which texts the book-by-book tooltip lists: the ones that use a habit most, never all of them,
// so the popover never needs a scroll bar. Plain erasable TS, unit-tested.

export interface TipRow {
  /** index into AuthorResult.books / Pattern.perBook */
  i: number;
  v: number;
}

export interface TipSelection {
  /** at most `limit` rows, highest value first (ties keep book order) */
  shown: TipRow[];
  /** texts that use it but are not listed: how many, and their range */
  more: { n: number; lo: number; hi: number } | null;
  /** texts where it does not occur (value 0 or missing) */
  none: number;
}

export const TIP_ROWS = 8;

export function selectTipRows(vals: (number | null)[], limit = TIP_ROWS): TipSelection {
  const used = vals
    .map((v, i) => ({ i, v: v ?? 0 }))
    .filter((r) => r.v > 0)
    .sort((a, b) => b.v - a.v || a.i - b.i);
  const shown = used.slice(0, limit), rest = used.slice(limit);
  return {
    shown,
    more: rest.length ? { n: rest.length, lo: rest[rest.length - 1].v, hi: rest[0].v } : null,
    none: vals.length - used.length,
  };
}

/** "×1.2 to ×4.6", or one value when both ends read the same. */
export const liftRange = (fmt: (v: number) => string) => (lo: number, hi: number): string =>
  fmt(lo) === fmt(hi) ? fmt(hi) : `${fmt(lo)} to ${fmt(hi)}`;

/** Occurrence counts (entries almost absent in the background): "1 to 3 times", "once", "twice". */
export const countRange = (lo: number, hi: number): string =>
  lo === hi ? (hi === 1 ? "once" : hi === 2 ? "twice" : `${hi} times`) : `${lo} to ${hi} times`;

/** The muted lines under the rows: "N more texts, ×a to ×b." and "Not found in K texts." */
export function tipSummary(sel: TipSelection, unit: string, range: (lo: number, hi: number) => string): string[] {
  const units = (n: number) => `${n} ${n === 1 ? unit : unit + "s"}`;
  const lines: string[] = [];
  if (sel.more) lines.push(`${sel.more.n} more ${sel.more.n === 1 ? unit : unit + "s"}, ${range(sel.more.lo, sel.more.hi)}.`);
  if (sel.none) lines.push(`Not found in ${units(sel.none)}.`);
  return lines;
}
