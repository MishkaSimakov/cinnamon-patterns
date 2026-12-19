// Engine v4: non-transitive grouping, union statistics, speech share of tags, stage directions,
// spaced compounds, spelling alternates, name-free fillers.
import { describe, expect, it } from "vitest";
import {
  bgIsRare, F_BOUND, fillersOf, groupGreedy, prenormalize, speechShare, spellingAlternates, symbols, tokenize,
  unionOccurrences, variantSignature, type Slot, type TOcc,
} from "../src/core/index.js";

const lit = (w: string): Slot => ({ k: "lit", sym: symbols.id(w) });
const occAt = (starts: number[], len = 2): TOcc[] => starts.map((s) => ({ doc: 0, start: s, end: s + len, gs: -1, ge: -1 }));

describe("variant signatures", () => {
  it("merge punctuation and inflection variants of one head, not distinct heads", () => {
    expect(variantSignature([lit("trail"), lit(".")])).toBe(variantSignature([lit("the"), lit("trails")]));
    expect(variantSignature([lit("discerned")])).toBe(variantSignature([lit("discern")]));
    expect(variantSignature([lit("came"), lit("upon")])).not.toBe(variantSignature([lit("came"), lit("into")]));
    expect(variantSignature([lit("pursued")])).not.toBe(variantSignature([lit("well"), lit("!")]));
  });
});

describe("greedy grouping", () => {
  it("never chains: an entry joins a group only through its head", () => {
    // A overlaps B, B overlaps C, A and C are far apart: two groups, not one
    const items = [
      { sig: "a", kind: "habit" as const, occ: occAt([100, 200, 300]) },
      { sig: "b", kind: "habit" as const, occ: occAt([101, 201, 301]) },
      { sig: "c", kind: "habit" as const, occ: occAt([5000, 6000]) },
    ];
    const g = groupGreedy(items);
    expect(g).toEqual([[0, 1], [2]]);
  });
  it("needs mutual overlap: a frequent neighbour does not absorb a rarer habit", () => {
    const big = occAt([...Array(50).keys()].map((i) => i * 20));
    const small = occAt([1, 21]);
    const g = groupGreedy([
      { sig: "big", kind: "habit" as const, occ: big },
      { sig: "small", kind: "habit" as const, occ: small },
    ]);
    expect(g.length).toBe(2);
  });
  it("collects families by kind", () => {
    const g = groupGreedy([
      { sig: null, kind: "dialect" as const, occ: occAt([10]) },
      { sig: null, kind: "habit" as const, occ: occAt([50]) },
      { sig: null, kind: "dialect" as const, occ: occAt([90]) },
    ]);
    expect(g).toEqual([[0, 2], [1]]);
  });
  it("union of matches counts overlapping matches once", () => {
    const u = unionOccurrences([occAt([10, 40]), occAt([11, 80])]);
    expect(u.map((o) => o.start)).toEqual([10, 40, 80]);
  });
});

describe("speech share of dialogue tags", () => {
  it("counts a tag as narration, the quoted words as speech", () => {
    const d = tokenize("t", "“I am late,” said he. “Very late,” said he.");
    const q = symbols.id('"');
    const tag: TOcc[] = [];
    const quoted: TOcc[] = [];
    for (let i = 0; i + 2 < d.n; i++) {
      if (symbols.str[d.lit[i]] === "," && d.lit[i + 1] === q) tag.push({ doc: 0, start: i, end: i + 4, gs: -1, ge: -1 }); // , " said he
      if (symbols.str[d.lit[i]] === "late") quoted.push({ doc: 0, start: i, end: i + 1, gs: -1, ge: -1 });
    }
    expect(tag.length).toBe(2);
    expect(speechShare([d], tag)).toBe(0);
    expect(speechShare([d], quoted)).toBe(1);
  });
});

describe("transcription", () => {
  it("blanks bracketed stage directions without moving offsets", () => {
    const t = "LADY B. [Sits down.] I am tired.\n[Exit.]\n\nHe [laughing] said so.";
    const n = prenormalize(t);
    expect(n.length).toBe(t.length);
    expect(n).not.toContain("Sits");
    expect(n).not.toContain("Exit");
    expect(n).not.toContain("laughing");
    const d = tokenize("p", t);
    const w = [...Array(d.n).keys()].filter((i) => !(d.flags[i] & F_BOUND)).map((i) => symbols.str[d.lit[i]]);
    expect(w).not.toContain("sits");
  });
  it("joins spaced compound pronouns except the quantifier", () => {
    expect(prenormalize("any one should know; some one came; any one of them")).toBe("anyone  should know; someone  came; any one of them");
  });
});

describe("spelling alternates", () => {
  it("knows US/UK and archaic pairs", () => {
    expect(spellingAlternates("toward")).toContain("towards");
    expect(spellingAlternates("gray")).toContain("grey");
    expect(spellingAlternates("center")).toContain("centre");
    expect(spellingAlternates("colour")).toContain("color");
    expect(spellingAlternates("realize")).toContain("realise");
    expect(spellingAlternates("traveled")).toContain("travelled");
    expect(spellingAlternates("attachment")).toEqual([]);
  });
});

describe("fillers", () => {
  it("do not show names", () => {
    const d = tokenize("f", "The Scarecrow said yes. The Woodman said no. The girl said maybe. The cat said yes.");
    const occ: TOcc[] = [];
    for (let i = 0; i + 2 < d.n; i++) if (symbols.str[d.lit[i]] === "the" && symbols.str[d.lit[i + 2]] === "said") occ.push({ doc: 0, start: i, end: i + 3, gs: -1, ge: -1 });
    const slots: Slot[] = [lit("the"), { k: "abs", sym: symbols.id("NOUN") }, lit("said")];
    const f = fillersOf([d], { slots, occ });
    const texts = f[0].top.map((t) => t.text);
    expect(texts).not.toContain("scarecrow");
    expect(texts).not.toContain("woodman");
    expect(texts).toContain("girl");
  });
});

describe("thin background evidence", () => {
  it("flags few hits, and ×100+ lifts on a handful of hits", () => {
    expect(bgIsRare(7, 139)).toBe(true); // Trollope's "Well;"
    expect(bgIsRare(13, 144)).toBe(true); // Conrad's "immobility"
    expect(bgIsRare(13, 34)).toBe(false);
    expect(bgIsRare(226, 15)).toBe(false);
  });
});
