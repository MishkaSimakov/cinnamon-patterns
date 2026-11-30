// Synthetic injection test: a construction injected into every book of an "author" must rank at
// the top; an equally frequent construction injected into one book only must not.
import { describe, expect, it } from "vitest";
import {
  BackgroundBuilder, buildReport, decodeModel, encodeModel, mineDocs, renderKey, tokenize,
  type Doc, type Variant,
} from "../src/core/index.js";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return s / 4294967296;
  };
}

const NOUNS = "man woman house garden river road horse letter window door table city friend child dog morning evening tree hill ship".split(" ");
const ADJS = "old young dark bright quiet small large cold warm green narrow heavy".split(" ");
const VERBS = "saw found opened closed watched left reached crossed followed carried".split(" ");
const PREPS = "in near behind across under beside".split(" ");

function sentence(r: () => number): string {
  const p = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const forms = [
    () => `The ${p(ADJS)} ${p(NOUNS)} ${p(VERBS)} the ${p(NOUNS)} ${p(PREPS)} the ${p(NOUNS)}.`,
    () => `A ${p(NOUNS)} ${p(VERBS)} a ${p(ADJS)} ${p(NOUNS)}.`,
    () => `She ${p(VERBS)} the ${p(NOUNS)} and he ${p(VERBS)} the ${p(ADJS)} ${p(NOUNS)}.`,
    () => `They ${p(VERBS)} the ${p(NOUNS)} ${p(PREPS)} a ${p(ADJS)} ${p(NOUNS)}.`,
  ];
  return p(forms)();
}

/** A book of n sentences; `inject` maps a sentence to its injected form with probability `rate`. */
function book(seed: number, n: number, inj: { rate: number; f: (s: string, r: () => number) => string }[] = []): string {
  const r = rng(seed);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    let s = sentence(r);
    for (const j of inj) if (r() < j.rate) s = j.f(s, r);
    out.push(s);
    if (i % 6 === 5) out.push("\n\n");
  }
  return out.join(" ");
}

const byTheBye = (s: string) => "By the bye, " + s[0].toLowerCase() + s.slice(1);
const noLess = (s: string, r: () => number) => s.replace(/\.$/, `, no less ${ADJS[Math.floor(r() * ADJS.length)]} than before.`);

describe("synthetic injection", () => {
  // background: 30 books with both constructions at a low base rate
  const bgDocs: Doc[] = [];
  for (let b = 0; b < 30; b++) {
    bgDocs.push(tokenize(`bg${b}`, book(1000 + b, 700, [{ rate: 0.004, f: byTheBye }, { rate: 0.004, f: noLess }])));
  }
  const builder = new BackgroundBuilder({
    chunkLen: 500, sketchLog2: 18, thresholds: { W: 3, L: 3, A: 3, G: 3, S: 1 },
  });
  for (const d of bgDocs) builder.sketch(d);
  for (const d of bgDocs) builder.accumulate(d);
  const model = decodeModel(encodeModel(builder.finish()));

  // author: 6 books; "by the bye" in every book, "no less ADJ than" in book 0 only, same rate
  const authorDocs: Doc[] = [];
  for (let b = 0; b < 6; b++) {
    const inj: { rate: number; f: (s: string, r: () => number) => string }[] = [{ rate: 0.06, f: byTheBye }];
    if (b === 0) inj.push({ rate: 0.06, f: noLess });
    authorDocs.push(tokenize(`a${b}`, book(5000 + b, 700, [...inj, { rate: 0.004, f: noLess }])));
  }
  const s = mineDocs(authorDocs, model, { topK: 20, minRatio: 1.1 });

  it("background model round-trips and knows both constructions", () => {
    expect(model.size).toBeGreaterThan(1000);
    expect(s.keys.some((k) => k.includes("bye"))).toBe(true);
  });

  for (const v of ["mia", "miab", "hybrid", "margin", "lcb", "bookauc", "chunkauc"] as Variant[]) {
    it(`${v}: the all-books template ranks first, the one-book template stays out of the top 10`, () => {
      const top = s.cluster(v, 10).map((c) => [c.rep, ...c.members].map((m) => s.keys[m]));
      expect(top[0].some((k) => k.includes("bye"))).toBe(true);
      const oneBook = top.findIndex((ks) => ks.some((k) => k.includes("less")));
      expect(oneBook).toBe(-1);
    });
  }

  it("the raw ratio baseline is fooled by the one-book template", () => {
    const top = s.cluster("ratio", 10).map((c) => [c.rep, ...c.members].map((m) => s.keys[m]));
    expect(top.findIndex((ks) => ks.some((k) => k.includes("less")))).toBeGreaterThanOrEqual(0);
  });

  it("report has examples from different books with highlighted matches", () => {
    const r = buildReport(s, "mia", 5);
    const p = r.patterns[0];
    expect(renderKey(p.key)).toBe(p.rendering);
    expect(p.examples.length).toBe(5);
    expect(new Set(p.examples.map((e) => e.book)).size).toBe(5);
    for (const e of p.examples) {
      const [a, b] = e.highlights[0];
      expect(e.text.slice(a, b).toLowerCase()).toContain("by");
    }
    expect(p.booksWith).toBe(6);
  });

  it("maps a character range to the lattice patterns covering it", () => {
    const d = authorDocs[1];
    const at = d.text.indexOf("By the bye");
    const hits = s.patternsInRange(1, at, at + 10);
    expect(hits.some((h) => h.key === "L:by the bye")).toBe(true);
    expect(hits.every((h) => h.charEnd > at && h.charStart < at + 10)).toBe(true);
  });
});
