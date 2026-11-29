import { describe, expect, it } from "vitest";
import { deserializeDoc, F_BOUND, serializeDoc, symbols, tokenize } from "../src/core/index.js";

const TEXT = `"Well," said he--and he paused--"I can't _quite_ say; it’s not red, but green.”
Mr. Holmes smiled.

CHAPTER IV

It was a dark night. Upon my word!`;

describe("tokenize", () => {
  const d = tokenize("t", TEXT);
  const real = [...Array(d.n).keys()].filter((i) => !(d.flags[i] & F_BOUND));

  it("keeps char offsets into the raw text", () => {
    for (const i of real) {
      const s = TEXT.slice(d.cs[i], d.ce[i]);
      expect(s.length).toBeGreaterThan(0);
      expect(s.trim()).toBe(s);
    }
    expect(d.exposure).toBe(real.length);
  });

  it("canonicalises dashes, quotes, case and italics markers", () => {
    const lits = real.map((i) => symbols.str[d.lit[i]]);
    expect(lits).toContain("—");
    expect(lits).not.toContain("--");
    expect(lits).not.toContain("_");
    expect(lits).toContain('"');
    expect(lits).not.toContain("”");
    expect(lits).toContain("'s");
    expect(lits).toContain("upon");
  });

  it("abstracts content words to UPOS and keeps function words", () => {
    const i = real.find((j) => symbols.str[d.lit[j]] === "red")!;
    expect(symbols.str[d.abs[i]]).toBe("ADJ");
    const k = real.find((j) => symbols.str[d.lit[j]] === "but")!;
    expect(symbols.str[d.abs[k]]).toBe("but");
  });

  it("marks sentence starts, splitting at paragraph breaks", () => {
    expect(d.nSentences).toBeGreaterThanOrEqual(5);
    const starts = [...Array(d.n).keys()].filter((i) => d.flags[i] & F_BOUND).map((i) => symbols.str[d.lit[i + 1]]);
    expect(starts).toContain("chapter");
    expect(starts).toContain("upon");
  });

  it("round-trips through the cache format", () => {
    const e = deserializeDoc(serializeDoc(d));
    expect(e.n).toBe(d.n);
    expect([...e.lit]).toEqual([...d.lit]);
    expect([...e.abs]).toEqual([...d.abs]);
    expect([...e.cs]).toEqual([...d.cs]);
    expect(e.text).toBe(d.text);
  });
});
