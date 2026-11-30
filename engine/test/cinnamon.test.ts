// Cinnamon ranking, maximal templates, fillers and normalisation.
import { describe, expect, it } from "vitest";
import {
  BackgroundBuilder, buildReport, cinnamonBook, DEFAULT_CINNAMON, decodeModel, encodeModel, mineDocs,
  prenormalize, readabilityPenalty, symbols, tokenize, type Doc,
} from "../src/core/index.js";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return s / 4294967296;
  };
}
const NOUNS = "man woman house garden river road horse letter window door table city friend child dog morning tree hill ship".split(" ");
const ADJS = "old young dark bright quiet small large cold warm green narrow heavy".split(" ");
const VERBS = "saw found opened closed watched left reached crossed followed carried".split(" ");
const pick = <T,>(r: () => number, a: T[]) => a[Math.floor(r() * a.length)];
function sentence(r: () => number): string {
  const forms = [
    () => `The ${pick(r, ADJS)} ${pick(r, NOUNS)} ${pick(r, VERBS)} the ${pick(r, NOUNS)}.`,
    () => `A ${pick(r, NOUNS)} ${pick(r, VERBS)} a ${pick(r, ADJS)} ${pick(r, NOUNS)} near the ${pick(r, NOUNS)}.`,
    () => `She ${pick(r, VERBS)} the ${pick(r, NOUNS)} and he ${pick(r, VERBS)} the ${pick(r, ADJS)} ${pick(r, NOUNS)}.`,
  ];
  return pick(r, forms)();
}
function book(seed: number, n: number, inj: { rate: number; f: (s: string, r: () => number) => string }[]): string {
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
// "at any rate" (habit) built from words that also occur alone in the background
const atAnyRate = (s: string) => s.replace(/\.$/, ", at any rate, as it seemed.");
const rateAlone = (s: string) => s.replace(/\.$/, " at a slow rate.");
const asAdjAsA = (s: string, r: () => number) => s.replace(/\.$/, `, as ${pick(r, ADJS)} as a ${pick(r, NOUNS)}.`);
const oneBook = (s: string) => s.replace(/\.$/, " with great solemnity of manner.");

describe("cinnamon ranking", () => {
  const bgDocs: Doc[] = [];
  for (let b = 0; b < 30; b++) {
    bgDocs.push(tokenize(`bg${b}`, book(100 + b, 700, [
      { rate: 0.002, f: atAnyRate }, { rate: 0.01, f: rateAlone }, { rate: 0.003, f: asAdjAsA }, { rate: 0.002, f: oneBook },
    ])));
  }
  const builder = new BackgroundBuilder({ chunkLen: 500, sketchLog2: 18, thresholds: { W: 3, L: 3, A: 3, G: 3, S: 1 } });
  for (const d of bgDocs) builder.sketch(d);
  for (const d of bgDocs) builder.accumulate(d);
  const model = decodeModel(encodeModel(builder.finish()));
  const authorDocs: Doc[] = [];
  for (let b = 0; b < 6; b++) {
    const inj = [
      { rate: 0.05, f: atAnyRate }, { rate: 0.01, f: rateAlone }, { rate: 0.04, f: asAdjAsA },
      { rate: b === 0 ? 0.08 : 0.002, f: oneBook },
    ];
    authorDocs.push(tokenize(`a${b}`, book(900 + b, 700, inj)));
  }
  const s = mineDocs(authorDocs, model, {
    topK: 15, minRatio: 1.1, cinnamon: { ...DEFAULT_CINNAMON, minRate: 1e-4 }, fingerprintK: 5,
  });
  const rep = buildReport(s, "cinnamon", 15);
  if (process.env.SHOW) console.log(rep.patterns.map((p) => `${p.rendering} x${p.ratio} ${p.booksWith} ${p.extendedBy}`).join("\n"));

  it("ranks the all-books habit first, as its maximal readable form", () => {
    const top = rep.patterns[0];
    expect(top.rendering).toContain("at any rate");
    expect(top.booksWith).toBe(6);
    expect(top.cinnamon!.coverage).toBe(1);
    expect(top.cinnamon!.robustLift).toBeGreaterThan(3);
  });

  it("keeps the one-book construction out", () => {
    expect(rep.patterns.some((p) => p.rendering.includes("solemnity"))).toBe(false);
  });

  it("shows a lexical-variable template with its slot fillers", () => {
    const t = rep.patterns.find((p) => /as ADJ as a/.test(p.rendering));
    expect(t).toBeDefined();
    const f = t!.fillers!.find((x) => x.slot === "ADJ")!;
    expect(f.distinct).toBeGreaterThan(5);
    expect(f.top.length).toBe(5);
    expect(ADJS).toContain(f.top[0].text);
  });

  it("adds the fingerprint list and keeps the 0.1 fields", () => {
    expect(rep.fingerprint!.length).toBeGreaterThan(0);
    for (const p of rep.patterns) {
      expect(typeof p.key).toBe("string");
      expect(p.perBook.length).toBe(6);
      expect(p.examples.length).toBeGreaterThan(0);
    }
  });
});

describe("cinnamon score", () => {
  it("needs coverage and frequency", () => {
    const E = [50000, 50000, 50000, 50000];
    const N = 1e7;
    expect(cinnamonBook([10, 12, 9, 11], E, 20, N, DEFAULT_CINNAMON).ok).toBe(true);
    expect(cinnamonBook([40, 0, 0, 2], E, 20, N, DEFAULT_CINNAMON).ok).toBe(false);
    expect(cinnamonBook([1, 1, 1, 1], E, 20, N, DEFAULT_CINNAMON).ok).toBe(false);
  });
  it("robust lift is a low quantile of per-book lift", () => {
    const E = [50000, 50000, 50000, 50000, 50000];
    const c = cinnamonBook([50, 50, 50, 50, 5], E, 100, 1e7, DEFAULT_CINNAMON);
    const all = cinnamonBook([50, 50, 50, 50, 50], E, 100, 1e7, DEFAULT_CINNAMON);
    expect(c.robust).toBeLessThan(all.robust);
  });
  it("penalises unfilled gaps next to bare punctuation", () => {
    const lit = (w: string) => ({ k: "lit" as const, sym: symbols.id(w) });
    expect(readabilityPenalty([lit("not"), { k: "gap", max: 4 }, lit("but")])).toBeCloseTo(0.3);
    expect(readabilityPenalty([lit("yes"), lit(";"), { k: "gap", max: 4 }, lit(".")])).toBeCloseTo(0.5);
    expect(readabilityPenalty([lit("at"), lit("any"), lit("rate")])).toBe(0);
  });
});

describe("transcription normalisation", () => {
  it("is same-length and removes edition conventions", () => {
    const t = "He came to-day, _quite_ late[12]; ‘yes,’ he said--“no.”";
    const n = prenormalize(t);
    expect(n.length).toBe(t.length);
    expect(n).toContain("today ");
    expect(n).not.toContain("[12]");
    const d = tokenize("x", t);
    const lits = [...d.lit].map((i) => symbols.str[i]);
    expect(lits).toContain("today");
    expect(lits).not.toContain("12");
    expect(lits.filter((w) => w === '"').length).toBe(4);
    expect(lits).toContain("—");
  });
});
