// Transcription artefacts must not become cinnamon expressions; progress reporting.
import { describe, expect, it } from "vitest";
import {
  BackgroundBuilder, buildReport, DEFAULT_CINNAMON, decodeModel, encodeModel, isPunctOnly, mineDocs,
  symbols, tokenize, type Doc,
} from "../src/core/index.js";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return s / 4294967296;
  };
}
const NOUNS = "man woman house garden river road horse letter window door table city friend child dog".split(" ");
const ADJS = "old young dark bright quiet small large cold warm green".split(" ");
const VERBS = "saw found opened closed watched left reached crossed followed carried".split(" ");
const pick = <T,>(r: () => number, a: T[]) => a[Math.floor(r() * a.length)];
function book(seed: number, n: number, inj: { rate: number; f: (s: string) => string }[]): string {
  const r = rng(seed);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    let s = r() < 0.5
      ? `The ${pick(r, ADJS)} ${pick(r, NOUNS)} ${pick(r, VERBS)} the ${pick(r, NOUNS)}.`
      : `She ${pick(r, VERBS)} the ${pick(r, NOUNS)} and he ${pick(r, VERBS)} the ${pick(r, ADJS)} ${pick(r, NOUNS)}.`;
    for (const j of inj) if (r() < j.rate) s = j.f(s);
    out.push(s);
    if (i % 6 === 5) out.push("\n\n");
  }
  return out.join(" ");
}
const atAnyRate = (s: string) => s.replace(/\.$/, ", at any rate, as it seemed.");

describe("quote and punctuation artefacts", () => {
  it("collapses nested quotation marks into one quote token", () => {
    const d = tokenize("q", "“‘You are late,’ she said.” He laughed. \"'Never!'\" cried he.");
    const lits = [...d.lit].map((i) => symbols.str[i]);
    for (let i = 1; i < lits.length; i++) expect(lits[i] === '"' && lits[i - 1] === '"').toBe(false);
    const q = [...Array(d.n).keys()].find((i) => symbols.str[d.lit[i]] === '"')!;
    expect(d.text.slice(d.cs[q], d.ce[q])).toBe("“‘");
  });

  it("recognises punctuation-only keys", () => {
    expect(isPunctOnly('L:<s> " "')).toBe(true);
    expect(isPunctOnly("G:; … —")).toBe(true);
    expect(isPunctOnly("W:;")).toBe(true);
    expect(isPunctOnly("L:at any rate")).toBe(false);
    expect(isPunctOnly("A:; ADJ")).toBe(false);
  });

  it("keeps rare punctuation-only patterns out of the cinnamon list; reports progress", () => {
    const bg: Doc[] = [];
    for (let b = 0; b < 30; b++) {
      bg.push(tokenize(`bg${b}`, book(300 + b, 600, [
        { rate: 0.03, f: (s) => s.replace(/\.$/, "; it was so.") },
        { rate: 0.003, f: (s) => s.replace(/\.$/, ";— and so.") },
        { rate: 0.003, f: atAnyRate },
      ])));
    }
    const builder = new BackgroundBuilder({ chunkLen: 500, sketchLog2: 18, thresholds: { W: 3, L: 3, A: 3, G: 3, S: 1 } });
    for (const d of bg) builder.sketch(d);
    for (const d of bg) builder.accumulate(d);
    const model = decodeModel(encodeModel(builder.finish()));
    const docs: Doc[] = [];
    for (let b = 0; b < 5; b++) {
      docs.push(tokenize(`a${b}`, book(700 + b, 600, [
        { rate: 0.03, f: (s) => s.replace(/\.$/, "; it was so.") },
        { rate: 0.08, f: (s) => s.replace(/\.$/, ";— and so.") }, // ";—" is rare in the background
        { rate: 0.05, f: atAnyRate },
      ])));
    }
    const stages = new Set<string>();
    const s = mineDocs(docs, model, {
      minRatio: 1.1,
      cinnamon: { ...DEFAULT_CINNAMON, minRate: 1e-4 },
      punctMinBgRate: 5e-3, // the synthetic background is tiny: scale the floor to it
      onProgress: (st, f) => {
        expect(f).toBeGreaterThanOrEqual(0);
        expect(f).toBeLessThanOrEqual(1);
        stages.add(st);
      },
    });
    expect([...stages]).toEqual(expect.arrayContaining(["count", "prefilter", "chunks", "score"]));
    const rep = buildReport(s, "cinnamon", 10);
    expect(rep.patterns.filter((p) => isPunctOnly(p.key)).map((p) => p.rendering)).toEqual([]);
    expect(rep.patterns.some((p) => [p.rendering, ...p.members].some((m) => m.includes("at any rate")))).toBe(true);
    // without the guard the artefact would rank
    const s2 = mineDocs(docs, model, { minRatio: 1.1, cinnamon: { ...DEFAULT_CINNAMON, minRate: 1e-4 }, punctMinBgRate: 0 });
    // without the guard the artefact ranks among the cinnamon candidates; with it, it does not
    expect(s2.rank("cinnamon").slice(0, 20).some((q) => isPunctOnly(s2.keys[q]))).toBe(true);
    expect(s.rank("cinnamon").slice(0, 20).some((q) => isPunctOnly(s.keys[q]) && Number.isFinite(s.scores.cinnamon[q]))).toBe(false);
  }, 30_000); // builds a small background: slow on a loaded machine
});
