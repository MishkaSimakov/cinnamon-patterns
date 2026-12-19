// Engine 0.8: the dialect rule asks a word list whether a rare spoken word is a standard English
// word form, and reports can carry every match of a pattern (`matches`).
import { describe, expect, it } from "vitest";
import {
  analyzeSession, BackgroundBuilder, decodeModel, encodeModel, F_BOUND, isStandardWord, matchFragments,
  standardWordCount, symbols, tokenize, type PatternReport, type TOcc, wordDialectClass,
} from "../src/core/index.js";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return s / 4294967296;
  };
}

describe("standard English word forms (SCOWL)", () => {
  it("holds era and genre words with their inflections", () => {
    for (const w of ["anymore", "shit", "slew", "slay", "slays", "slaying", "slain", "colour", "color", "realised", "whilst"]) {
      expect(isStandardWord(w), w).toBe(true);
    }
  });
  it("leaves out eye-dialect spellings", () => {
    for (const w of ["knowed", "thet", "mebbe", "hoss", "growed", "hisself", "afeared", "allus", "sez", "purty", "whar"]) {
      expect(isStandardWord(w), w).toBe(false);
    }
  });
  it("leaves out names, ignores case and accents, splits hyphenated words", () => {
    expect(isStandardWord("thar")).toBe(false); // Thar is a desert, not a word
    expect(isStandardWord("Slew")).toBe(true);
    expect(isStandardWord("café")).toBe(true);
    expect(isStandardWord("well-known")).toBe(true);
    expect(isStandardWord("thet-there")).toBe(false);
    expect(standardWordCount()).toBeGreaterThan(70000);
  });
});

describe("dialect class of a word", () => {
  const RATE = 5e-6;
  it("keeps elided forms dialect whatever their rate", () => {
    expect(wordDialectClass("'a", 1e-3, RATE)).toBe("elided");
    expect(wordDialectClass("goin'", 0, RATE)).toBe("elided");
    expect(wordDialectClass("an'", 0, RATE)).toBe("elided");
    expect(wordDialectClass("don't", 0, RATE)).toBe("");
    expect(wordDialectClass("n't", 0, RATE)).toBe("");
  });
  it("counts a rare word only when it is not a standard word form", () => {
    expect(wordDialectClass("thet", 0, RATE)).toBe("rare");
    expect(wordDialectClass("knowed", 1e-6, RATE)).toBe("rare");
    expect(wordDialectClass("anymore", 1e-6, RATE)).toBe("");
    expect(wordDialectClass("slew", 0, RATE)).toBe("");
    expect(wordDialectClass("mebbe", 1e-4, RATE)).toBe(""); // common in this background
  });
});

// ---------------------------------------------------------------------------------------------
const NOUNS = "man woman house garden river road horse letter window door table city friend child dog morning evening tree hill ship".split(" ");
const ADJS = "old young dark bright quiet small large cold warm green narrow heavy".split(" ");
const VERBS = "saw found opened closed watched left reached crossed followed carried".split(" ");
const PREPS = "in near behind across under beside".split(" ");

/**
 * Narrative paragraphs and characters' lines; with probability `rare` a character's sentence uses
 * "thet" (for "that") or "slew" (killed) at a varying place.
 */
function book(seed: number, n: number, rare: number): string {
  const r = rng(seed);
  const p = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const sentence = () => [
    () => `The ${p(ADJS)} ${p(NOUNS)} ${p(VERBS)} the ${p(NOUNS)} ${p(PREPS)} the ${p(NOUNS)}.`,
    () => `A ${p(NOUNS)} ${p(VERBS)} a ${p(ADJS)} ${p(NOUNS)}.`,
    () => `She ${p(VERBS)} the ${p(NOUNS)} and he ${p(VERBS)} the ${p(ADJS)} ${p(NOUNS)}.`,
  ][Math.floor(r() * 3)]();
  const spoken = () => {
    let s = sentence();
    if (r() < rare) s = s.replace(p([/ the /, / a /]), p([" thet ", " slew the "]));
    return s;
  };
  const paras: string[] = [];
  let cur: string[] = [];
  for (let i = 0; i < n; i++) {
    cur.push(sentence());
    if (i % 6 === 5) {
      paras.push(cur.join(" "));
      cur = [];
      paras.push(`"${spoken().slice(0, -1)}," ${p(["he", "she", "the man", "his friend"])} ${p(["said", "answered", "called"])}. "${spoken()}"`);
    }
  }
  if (cur.length) paras.push(cur.join(" "));
  return paras.join("\n\n");
}

describe("an analysis with rare spoken words and matches", () => {
  const builder = new BackgroundBuilder({ chunkLen: 500, sketchLog2: 18, thresholds: { W: 3, L: 3, A: 3, G: 3, S: 1 } });
  // thet and slew occur in the background too, rarely (the rate limit is raised to match this small background)
  const bgDocs = Array.from({ length: 30 }, (_, b) => tokenize(`bg${b}`, book(1000 + b, 700, 0.005)));
  for (const d of bgDocs) builder.sketch(d);
  for (const d of bgDocs) builder.accumulate(d);
  const model = decodeModel(encodeModel(builder.finish()));
  const texts = Array.from({ length: 4 }, (_, b) => ({ name: `book${b}`, text: book(5000 + b, 1500, 0.5) }));
  const { report, session } = analyzeSession(texts, model, { topK: 20, minRatio: 1.1, examples: 4, matches: 30, dialectBgRate: 2e-3 });
  const all: PatternReport[] = [...report.patterns, ...(report.fingerprint ?? []), ...(report.subject ?? [])];
  const has = (p: PatternReport, w: string) => p.key.split(/[\s|:]+/).includes(w);

  it("calls the non-standard spelling dialect and the standard word not", () => {
    const thet = report.patterns.filter((p) => has(p, "thet"));
    const slew = report.patterns.filter((p) => has(p, "slew"));
    expect(thet.length).toBeGreaterThan(0);
    expect(slew.length).toBeGreaterThan(0);
    expect(thet.every((p) => p.kind === "dialect")).toBe(true);
    expect(slew.some((p) => p.kind === "dialect")).toBe(false);
  });

  it("gives every pattern up to `matches` matches, spread over the books", () => {
    for (const p of all) {
      expect(p.matches, p.rendering).toBeDefined();
      const m = p.matches!;
      const total = p.perBook.reduce((a, b) => a + b.count, 0);
      expect(m.length, p.rendering).toBe(Math.min(30, total));
      const books = new Set(m.map((f) => f.book));
      expect(books.size, p.rendering).toBe(p.perBook.filter((b) => b.count > 0).length);
    }
  });

  it("highlights the matched tokens in every match", () => {
    const lits = (s: string) => {
      const d = tokenize("h", s);
      const out: string[] = [];
      for (let i = 0; i < d.n; i++) if (!(d.flags[i] & F_BOUND)) out.push(symbols.str[d.lit[i]]);
      return out;
    };
    let checked = 0;
    const bad: string[] = [];
    for (const p of all) {
      for (const f of p.matches!) {
        const doc = session.docs.find((d) => d.name === f.book)!;
        const matched: string[] = [];
        for (let i = 0; i < doc.n; i++) {
          if (doc.flags[i] & F_BOUND) continue;
          if (doc.cs[i] >= f.charStart && doc.ce[i] <= f.charEnd) matched.push(symbols.str[doc.lit[i]]);
        }
        const hs = f.highlights.map(([a, b]) => lits(f.text.slice(a, b)));
        const first = hs[0], lastH = hs[hs.length - 1];
        const ok = hs.length === 1
          ? first.join(" ") === matched.join(" ")
          : matched.slice(0, first.length).join(" ") === first.join(" ") && matched.slice(-lastH.length).join(" ") === lastH.join(" ");
        checked++;
        if (!ok) bad.push(`${p.rendering}: ${JSON.stringify(f.highlights.map(([a, b]) => f.text.slice(a, b)))} vs ${matched.join(" ")}`);
      }
    }
    expect(checked).toBeGreaterThan(100);
    expect(bad.slice(0, 4)).toEqual([]);
  });

  it("leaves matches out by default", () => {
    const { report: plain } = analyzeSession(texts.slice(0, 2), model, { topK: 5, minRatio: 1.1 });
    expect(plain.patterns.length).toBeGreaterThan(0);
    expect(plain.patterns.some((p) => "matches" in p)).toBe(false);
  });

  it("takes the books in turn and keeps text order within a book", () => {
    const docs = session.docs;
    const occ: TOcc[] = [];
    // book 0: 10 matches, book 1: 2, book 2: 6
    const add = (doc: number, k: number) => {
      for (let j = 0; j < k; j++) occ.push({ doc, start: 100 + j * 50, end: 102 + j * 50, gs: -1, ge: -1 });
    };
    add(2, 6);
    add(0, 10);
    add(1, 2);
    const m = matchFragments(docs, occ, 9);
    expect(m.map((f) => f.book)).toEqual(["book0", "book1", "book2", "book0", "book1", "book2", "book0", "book2", "book0"]);
    for (const b of ["book0", "book2"]) {
      const starts = m.filter((f) => f.book === b).map((f) => f.charStart);
      expect(starts).toEqual([...starts].sort((x, y) => x - y));
    }
    // book 0's four picks spread through its ten matches, not its first four
    const d0 = m.filter((f) => f.book === "book0").map((f) => f.charStart);
    expect(d0[3]).toBeGreaterThan(docs[0].cs[100 + 6 * 50]);
    expect(matchFragments(docs, occ, 100)).toHaveLength(18);
    expect(matchFragments(docs, occ, 0)).toEqual([]);
  });
});
