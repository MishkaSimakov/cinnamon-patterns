// Engine v3: elisions, dialogue-tag sentence breaks, speech share, variant grouping, topic
// penalty, typical lift.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_CINNAMON, F_BOUND, F_SPEECH, groupItems, nearOverlap, signature, speechShare, stem, symbols,
  tokenize, topicPenalty, typicalLift, type Doc, type Slot, type TOcc,
} from "../src/core/index.js";

const words = (d: Doc) => [...Array(d.n).keys()].filter((i) => !(d.flags[i] & F_BOUND)).map((i) => symbols.str[d.lit[i]]);
const startsOfSentences = (d: Doc) => [...Array(d.n).keys()].filter((i) => d.flags[i] & F_BOUND).map((i) => symbols.str[d.lit[i + 1]]);

describe("elision apostrophes", () => {
  const d = tokenize("e", "“’Tis a fine day,” said he. I give ’im a bit o’ my mind, he said, ridin’ off. "
    + "Give him the riding whip and the hard hold. ’Twas ’ard, an’ nothin’ more.");
  const w = words(d);
  it("keeps elided forms as one word, not a quote mark", () => {
    for (const f of ["'tis", "'im", "o'", "ridin'", "'twas", "'ard", "an'", "nothin'"]) expect(w).toContain(f);
    expect(w).not.toContain("tis");
    expect(w).not.toContain("im");
  });
  it("keeps real quotation marks", () => {
    expect(w.filter((x) => x === '"').length).toBe(2);
  });
  it("does not take an opening single quote for an elision", () => {
    const e = tokenize("q", "‘You are late,’ she said and smiled, ‘and the hand is cold.’");
    const ew = words(e);
    expect(ew).toContain("you");
    expect(ew).toContain("and");
    expect(ew.filter((x) => x === '"').length).toBe(4);
  });
});

describe("dialogue-tag sentence breaks", () => {
  it('does not start a sentence after ?" or !" before a lower-case tag', () => {
    const d = tokenize("t", "“Who are you?” asked the Cat. “What!” cried he. 'Is it?' asked she. “Stop!” He ran away.");
    const s = startsOfSentences(d);
    expect(s).not.toContain("asked");
    expect(s).not.toContain("cried");
    expect(s).toContain("he"); // “Stop!” He ran — a real new sentence
  });
});

describe("speech share", () => {
  it("flags tokens inside quotes, paragraph by paragraph", () => {
    const d = tokenize("s", "“I reckon so,” said he, “I reckon.”\n\nI reckon not, thought she.\n\n“Unclosed quote at the end\n\nNew paragraph reckon.");
    const occ: TOcc[] = [];
    for (let i = 0; i < d.n; i++) if (symbols.str[d.lit[i]] === "reckon") occ.push({ doc: 0, start: i, end: i + 1, gs: -1, ge: -1 });
    expect(occ.length).toBe(4);
    expect(speechShare([d], occ)).toBeCloseTo(0.5);
    const said = [...Array(d.n).keys()].find((i) => symbols.str[d.lit[i]] === "said")!;
    expect(d.flags[said] & F_SPEECH).toBe(0);
  });
});

describe("variant grouping", () => {
  const lit = (w: string): Slot => ({ k: "lit", sym: symbols.id(w) });
  it("stems and signatures merge punctuation and inflection variants", () => {
    expect(stem("discerned")).toBe(stem("discern"));
    expect(stem("horses")).toBe(stem("horse"));
    expect(stem("trails")).toBe(stem("trail"));
    expect(signature([lit("trail"), lit(".")])).toBe(signature([lit("the"), lit("trails")]));
    expect(signature([lit("at"), lit("any"), lit("rate")])).not.toBe(signature([lit("first"), lit("rate")]));
  });
  it("merges entries matching the same spans (±2 tokens), not frequent haystacks", () => {
    const occ = (starts: number[], len: number): TOcc[] => starts.map((s) => ({ doc: 0, start: s, end: s + len, gs: -1, ge: -1 }));
    const tagA = occ([100, 300, 500, 700], 2); // `" declared`
    const tagB = occ([101, 301, 501, 701, 901, 1101], 3); // `" VERB the`
    const other = occ([5000, 6000], 2);
    expect(nearOverlap(tagA, tagB)).toBe(1);
    const g = groupItems([
      { slots: [lit("declared")], occ: tagA, score: 2, topic: 0, dialect: false },
      { slots: [lit("asked")], occ: tagB, score: 1, topic: 0, dialect: false },
      { slots: [lit("nameless")], occ: other, score: 1.5, topic: 0, dialect: false },
    ], 100000);
    expect(g.length).toBe(2);
    expect(g.find((x) => x.includes(0))).toContain(1);
  });
  it("collects dialect forms into one group", () => {
    const occ = (s: number): TOcc[] => [{ doc: 0, start: s, end: s + 1, gs: -1, ge: -1 }];
    const g = groupItems([
      { slots: [lit("'tis")], occ: occ(10), score: 2, topic: 0, dialect: true },
      { slots: [lit("knowed")], occ: occ(50), score: 1, topic: 0, dialect: true },
      { slots: [lit("misgiving")], occ: occ(90), score: 1, topic: 0, dialect: false },
    ], 100000);
    expect(g.length).toBe(2);
  });
});

describe("dialogue-tag family", () => {
  it("groups inverted tags that follow different punctuation into one entry", () => {
    const lit = (w: string): Slot => ({ k: "lit", sym: symbols.id(w) });
    const occ = (s: number): TOcc[] => [{ doc: 0, start: s, end: s + 3, gs: -1, ge: -1 }];
    const g = groupItems([
      { slots: [lit('"'), lit("declared"), lit("the")], occ: occ(10), score: 3, topic: 0, dialect: false, tag: true },
      { slots: [lit("?"), lit('"'), lit("asked"), lit("the")], occ: occ(60), score: 2, topic: 0, dialect: false, tag: true },
      { slots: [lit("so"), lit("the")], occ: occ(120), score: 1, topic: 0, dialect: false },
    ], 100000);
    expect(g.length).toBe(2);
  });
});

describe("topic penalty and display number", () => {
  it("penalises scene clumping and bursty background nouns, not spread habits", () => {
    const cp = DEFAULT_CINNAMON;
    const spread = topicPenalty(95, 100, 0.4, 150, true, cp); // attachment-like
    const clumped = topicPenalty(60, 100, 0.08, 700, true, cp); // trail-like
    expect(spread).toBeLessThan(0.15);
    expect(clumped).toBeGreaterThan(1);
    expect(topicPenalty(60, 100, 0.08, 700, false, cp)).toBeLessThan(clumped); // not a noun: scene term only
  });
  it("typical lift is the median per-book lift against the central background rate", () => {
    const E = [100000, 100000, 100000];
    // background rate 1e-5 (C = 99.5 of N = 1e7 plus ½): books at 10×, 20×, 100×
    expect(typicalLift([10, 20, 100], E, 99.5, 1e7)).toBeCloseTo(20, 5);
  });
});
