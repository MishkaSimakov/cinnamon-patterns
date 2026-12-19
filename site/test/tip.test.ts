// The book-by-book tooltip lists at most eight texts, the ones that use the habit most, and sums up
// the rest in two muted lines, so it never needs a scroll bar.
import { describe, expect, it } from "vitest";
import { formatLift } from "../src/lib/model.ts";
import { countRange, liftRange, selectTipRows, tipSummary } from "../src/lib/tip.ts";

// Anderson's "tonelessly" in book order (the user's example: 25 texts, 9 without it)
const anderson = [0, 0, 0, 71.5, 0, 98, 58.2, 30.4, 7.4, 34.4, 8.8, 0, 0, 41.2, 48.1, 80.5, 45.3, 32.3, 27.6, 83, 24.7, 0, 68.2, 0, 0];

describe("tooltip rows", () => {
  it("keeps the eight texts that use it most, highest first", () => {
    const sel = selectTipRows(anderson);
    expect(sel.shown.map((r) => r.v)).toEqual([98, 83, 80.5, 71.5, 68.2, 58.2, 48.1, 45.3]);
    expect(sel.shown.map((r) => r.i)).toEqual([5, 19, 15, 3, 22, 6, 14, 16]);
    expect(sel.more).toEqual({ n: 8, lo: 7.4, hi: 41.2 });
    expect(sel.none).toBe(9);
    expect(tipSummary(sel, "text", liftRange(formatLift))).toEqual(["8 more texts, ×7.4 to ×41.", "Not found in 9 texts."]);
  });
  it("lists every text that uses it when there are eight or fewer, with no 'more' line", () => {
    const sel = selectTipRows([2.1, 0, 5.5, null, 3, 3, 1.2]);
    expect(sel.shown.map((r) => r.i)).toEqual([2, 4, 5, 0, 6]); // ties keep book order
    expect(sel.more).toBeNull();
    expect(sel.none).toBe(2); // null reads as not found
    expect(tipSummary(sel, "book", liftRange(formatLift))).toEqual(["Not found in 2 books."]);
  });
  it("has no summary lines when all texts use it and all fit", () => {
    const sel = selectTipRows([1, 2, 3, 4, 5, 6, 7]);
    expect(sel.shown).toHaveLength(7);
    expect(tipSummary(sel, "book", liftRange(formatLift))).toEqual([]);
  });
  it("uses the singular and a single value when the rest reads the same", () => {
    const sel = selectTipRows([9, 8, 7, 6, 5, 4, 3, 2.5, 2.04, 0]);
    expect(tipSummary(sel, "book", liftRange(formatLift))).toEqual(["1 more book, ×2.0.", "Not found in 1 book."]);
    const two = selectTipRows([9, 8, 7, 6, 5, 4, 3, 2.5, 2.04, 1.96]);
    expect(tipSummary(two, "book", liftRange(formatLift))).toEqual(["2 more books, ×2.0."]);
  });
  it("words occurrence counts for entries almost absent in the background", () => {
    const sel = selectTipRows([5, 1, 1, 2, 3, 4, 6, 7, 8, 1, 2, 0], 8);
    expect(tipSummary(sel, "book", countRange)).toEqual(["3 more books, once.", "Not found in 1 book."]);
    expect(countRange(2, 2)).toBe("twice");
    expect(countRange(1, 3)).toBe("1 to 3 times");
  });
});
