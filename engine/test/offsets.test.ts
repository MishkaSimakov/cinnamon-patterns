// Token char offsets must point at the token's own text in the raw input, whatever characters
// the input contains: example fragments are cut from the raw text with these offsets, so one lost
// character shifts every later highlight and fragment window. EPUB-to-text conversions carry
// characters that wink-nlp drops without counting them (BOM between chapters, U+2028 line
// separators, form feeds, rare Unicode spaces).
import { describe, expect, it } from "vitest";
import {
  analyzeSession, BackgroundBuilder, decodeModel, encodeModel,
  F_BOUND, symbols, tokenize, type Doc,
} from "../src/core/index.js";
import { canonicalPunct, canonicalWord } from "../src/core/lexicon.js";

const ch = (...cps: number[]) => String.fromCodePoint(...cps);

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return s / 4294967296;
  };
}

/** Plain narrative with "twenty meters above" in most paragraphs, paragraphs separated by \n\n. */
function story(seed: number, paragraphs: number): string[] {
  const r = rng(seed);
  const p = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const NUM = ["twenty", "ten", "a hundred", "fifty", "three"];
  const NOUN = ["meters", "feet", "kilometers", "centimeters"];
  const out: string[] = [];
  for (let i = 0; i < paragraphs; i++) {
    out.push([
      `The ${p(["old", "dark", "cooling"])} ship hung ${p(NUM)} ${p(NOUN)} above the pit wall.`,
      `She walked to the ${p(["window", "door", "balcony"])} and looked down at the river.`,
      `A balcony extruded itself from the bulkhead and the ${p(["men", "children"])} watched it.`,
    ].join(" "));
  }
  return out;
}

/** Ways EPUB-to-text conversions and Windows files differ from clean text. */
const CASES: { name: string; make: (paras: string[]) => string }[] = [
  { name: "clean", make: (ps) => ps.join("\n\n") },
  { name: "CRLF line endings", make: (ps) => ps.join("\r\n\r\n") },
  { name: "ellipsis", make: (ps) => ps.map((x) => x.replace(" and ", ch(0x2026) + " and ")).join("\n\n") },
  { name: "no-break space", make: (ps) => ps.map((x) => x.replace("pit wall", "pit" + ch(0xa0) + "wall")).join("\n\n") },
  { name: "soft hyphen", make: (ps) => ps.map((x) => x.replace("balcony", "bal" + ch(0xad) + "cony")).join("\n\n") },
  { name: "BOM at the start", make: (ps) => ch(0xfeff) + ps.join("\n\n") },
  { name: "BOM at every chapter", make: (ps) => ps.map((x) => ch(0xfeff) + x).join("\n\n") },
  { name: "BOM glued to a word", make: (ps) => ps.map((x) => x.replace("walked", "walk" + ch(0xfeff) + "ed")).join("\n\n") },
  { name: "curly quotes", make: (ps) => ps.map((x) => x.replace("looked down", ch(0x201c) + "looked" + ch(0x201d) + " down")).join("\n\n") },
  { name: "em dash", make: (ps) => ps.map((x) => x.replace(" and the", ch(0x2014) + "and the")).join("\n\n") },
  { name: "emoji (surrogate pair)", make: (ps) => ps.map((x) => x.replace("river.", "river " + ch(0x1f600) + ".")).join("\n\n") },
  { name: "combining accent", make: (ps) => ps.map((x) => x.replace("river", "rive" + ch(0x301) + "r")).join("\n\n") },
  { name: "Windows-1252 mojibake", make: (ps) => ps.map((x) => x.replace("pit wall", "pit" + ch(0xe2, 0x20ac, 0x2122) + "s wall")).join("\n\n") },
  { name: "very long lines", make: (ps) => ps.join(" ") },
  { name: "line separator U+2028", make: (ps) => ps.map((x) => x.replace(/\. /g, "." + ch(0x2028))).join(ch(0x2029)) },
  { name: "form feed page breaks", make: (ps) => ps.join("\n\f\n") },
  { name: "vertical tab", make: (ps) => ps.join("\v\n") },
  { name: "ideographic space", make: (ps) => ps.map((x) => x.replace("ship hung", "ship" + ch(0x3000) + "hung")).join("\n\n") },
  { name: "rare Unicode spaces", make: (ps) => ps.map((x, i) => x.replace("ship hung", "ship" + ch([0x1680, 0x2000, 0x2001, 0x2006, 0x2007, 0x2008][i % 6]) + "hung")).join("\n\n") },
  { name: "zero-width characters", make: (ps) => ps.map((x) => x.replace("walked", "walk" + ch(0x200b) + "ed" + ch(0x2060))).join("\n\n") },
];

/** Literal symbol of a raw token string, as the tokenizer derives it. */
const litOf = (raw: string) => canonicalPunct(raw) ?? canonicalWord(raw);

/** Real tokens whose offsets do not point at their own text. */
function misplaced(d: Doc): string[] {
  const bad: string[] = [];
  const quote = symbols.id('"');
  for (let i = 0; i < d.n; i++) {
    if (d.flags[i] & F_BOUND) continue;
    const raw = d.text.slice(d.cs[i], d.ce[i]);
    const lit = symbols.str[d.lit[i]];
    if (d.lit[i] === quote && /^["'\u2018\u2019\u201c\u201d]+$/.test(raw)) continue; // nested quotes merge
    if (litOf(raw) !== lit) bad.push(`#${i} ${JSON.stringify(lit)} at ${d.cs[i]} reads ${JSON.stringify(raw)}`);
  }
  return bad;
}

describe("token offsets on ebook-converted text", () => {
  const paras = story(7, 300);
  for (const c of CASES) {
    it(`${c.name}: every token's offsets point at its own text`, () => {
      const text = c.make(paras);
      const d = tokenize(c.name, text);
      expect(misplaced(d).slice(0, 3)).toEqual([]);
      // the last match of "NUM NOUN above", far into the text
      let last = -1;
      for (let i = 0; i < d.n; i++) if (symbols.str[d.lit[i]] === "above") last = i;
      expect(last).toBeGreaterThan(0);
      expect(text.slice(d.cs[last], d.ce[last])).toBe("above");
    });
  }

  it("the token stream is the same with and without the dropped characters", () => {
    const clean = tokenize("a", paras.join("\n\n"));
    const dirty = tokenize("b", paras.map((x) => ch(0xfeff) + x.replace(/\. /g, "." + ch(0x2028))).join("\n\f\n"));
    expect([...dirty.lit]).toEqual([...clean.lit]);
    expect([...dirty.abs]).toEqual([...clean.abs]);
  });
});

// ---------------------------------------------------------------------------------------------
// The same through analyze(): every reported fragment highlights the tokens the pattern matched.

const NOUNS = "man woman house garden river road horse letter window door table city friend child dog morning evening tree hill ship".split(" ");
const ADJS = "old young dark bright quiet small large cold warm green narrow heavy".split(" ");
const VERBS = "saw found opened closed watched left reached crossed followed carried".split(" ");
const PREPS = "in near behind across under beside".split(" ");

function book(seed: number, n: number, injectRate: number): string[] {
  const r = rng(seed);
  const p = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const paras: string[] = [];
  let cur: string[] = [];
  for (let i = 0; i < n; i++) {
    let s = [
      () => `The ${p(ADJS)} ${p(NOUNS)} ${p(VERBS)} the ${p(NOUNS)} ${p(PREPS)} the ${p(NOUNS)}.`,
      () => `A ${p(NOUNS)} ${p(VERBS)} a ${p(ADJS)} ${p(NOUNS)}.`,
      () => `She ${p(VERBS)} the ${p(NOUNS)} and he ${p(VERBS)} the ${p(ADJS)} ${p(NOUNS)}.`,
    ][Math.floor(r() * 3)]();
    if (r() < injectRate) s = s.replace(/\.$/, `, ${p(["twenty", "ten", "fifty"])} ${p(["meters", "feet"])} above the ${p(NOUNS)}.`);
    cur.push(s);
    if (i % 6 === 5) { paras.push(cur.join(" ")); cur = []; }
  }
  if (cur.length) paras.push(cur.join(" "));
  return paras;
}

/** Literal tokens of a string, tokenised on its own. */
function lits(s: string): string[] {
  const d = tokenize("h", s);
  const out: string[] = [];
  for (let i = 0; i < d.n; i++) if (!(d.flags[i] & F_BOUND)) out.push(symbols.str[d.lit[i]]);
  return out;
}

describe("fragments of an analysis of ebook-converted texts", () => {
  const builder = new BackgroundBuilder({ chunkLen: 500, sketchLog2: 18, thresholds: { W: 3, L: 3, A: 3, G: 3, S: 1 } });
  const bgDocs = Array.from({ length: 30 }, (_, b) => tokenize(`bg${b}`, book(1000 + b, 700, 0.004).join("\n\n")));
  for (const d of bgDocs) builder.sketch(d);
  for (const d of bgDocs) builder.accumulate(d);
  const model = decodeModel(encodeModel(builder.finish()));

  // one problem per book, as converters produce them
  const dirty = [
    (ps: string[]) => ps.map((x) => ch(0xfeff) + x).join("\r\n\r\n"), // BOM per chapter file, CRLF
    (ps: string[]) => ps.map((x) => x.replace(/\. /g, "." + ch(0x2028))).join(ch(0x2029)), // line/paragraph separators
    (ps: string[]) => ps.join("\n\f\n"), // page breaks
    (ps: string[]) => ps.map((x) => x.replace(/ the /, " the" + ch(0x3000))).join("\n\n"), // ideographic space
    (ps: string[]) => ps.map((x) => x.replace(/ a /, " a" + ch(0x2007))).join("\n\n"), // figure space
  ];
  const texts = dirty.map((f, b) => ({ name: `book${b}`, text: f(book(5000 + b, 2200, 0.08)) }));
  const { report, session } = analyzeSession(texts, model, { topK: 20, minRatio: 1.1, examples: 8 });

  it("finds the injected construction", () => {
    expect(report.patterns.some((p) => p.rendering.includes("above"))).toBe(true);
  });

  it("every highlight is the text of the matched tokens, late fragments included", () => {
    const bad: string[] = [];
    let checked = 0;
    for (const p of [...report.patterns, ...(report.fingerprint ?? [])]) {
      for (const f of p.examples) {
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
        if (!ok) bad.push(`${p.rendering} in ${f.book} @${f.charStart}: highlights ${JSON.stringify(f.highlights.map(([a, b]) => f.text.slice(a, b)))}, matched ${JSON.stringify(matched.join(" "))}`);
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(bad.slice(0, 4)).toEqual([]);
  });

  it("fragment windows and matches do not cut words", () => {
    const isL = (c: string | undefined) => !!c && /\p{L}/u.test(c);
    const cuts = (t: string, a: number, b: number) => (isL(t[a - 1]) && isL(t[a])) || (isL(t[b - 1]) && isL(t[b]));
    const bad: string[] = [];
    for (const p of [...report.patterns, ...(report.fingerprint ?? [])]) {
      for (const f of p.examples) {
        const doc = session.docs.find((d) => d.name === f.book)!;
        // the window is the collapsed source text; some occurrence of it must sit on word bounds
        const flat = doc.text.replace(/[_\s\p{Cf}]+/gu, " ");
        const w = f.text.replace(/^\u2026|\u2026$/g, "").replace(/[\p{Cf}]+/gu, " ");
        let ok = false;
        for (let at = flat.indexOf(w); at >= 0 && !ok; at = flat.indexOf(w, at + 1)) ok = !cuts(flat, at, at + w.length);
        if (cuts(doc.text, f.charStart, f.charEnd) || !ok) bad.push(`${p.rendering} in ${f.book}: ${JSON.stringify(f.text)}`);
      }
    }
    expect(bad.slice(0, 4)).toEqual([]);
  });
});
