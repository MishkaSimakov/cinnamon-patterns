// The pattern lattice: enumerates every pattern occurrence in a token stream.
//
// Families
//   W  single word / punctuation mark (literal, lower-cased), proper nouns excluded
//   L  literal n-grams, n = litMin..litMax (no proper nouns; may start with the sentence marker)
//   A  abstract n-grams, n = absMin..absMax over the "text distortion" alphabet: function words
//      and punctuation literal, other words → UPOS; must contain ≥ 1 abstracted slot
//   G  gapped templates  X … Y  with X, Y literal 1–2-grams of function words / punctuation
//      (|X|+|Y| ≤ 3), a gap of 1..gapMax tokens inside one sentence ("not … but", "as … as",
//      "— … —"); counted once per X position and Y
//   S  sentence-length bin, one per sentence
// A pattern is identified by two 32-bit hashes; `spec` packs family and anchor lengths so a
// pattern can be rendered back from any occurrence.
import { fmix, step1, step2, SEED1, SEED2 } from "./hash.js";
import { symbols } from "./symbols.js";
import { type Doc, F_BOUND, F_FUNC, F_PROPN, F_PUNCT, BOUNDARY } from "./tokenize.js";

export const FAM_W = 1, FAM_L = 2, FAM_A = 3, FAM_G = 4, FAM_S = 5;
export const FAMILY_NAMES = ["", "W", "L", "A", "G", "S"] as const;
export type FamilyName = "W" | "L" | "A" | "G" | "S";

export interface LatticeConfig {
  word: boolean;
  litMin: number;
  litMax: number;
  absMin: number;
  absMax: number;
  gapMax: number; // 0 disables G
  sentLen: boolean;
}

export const DEFAULT_LATTICE: LatticeConfig = {
  word: true, litMin: 2, litMax: 4, absMin: 2, absMax: 5, gapMax: 4, sentLen: true,
};

export const SENT_BINS = [3, 7, 12, 20, 30, 45, 70, Infinity];
export const SENT_BIN_LABELS = ["1-3", "4-7", "8-12", "13-20", "21-30", "31-45", "46-70", "71+"];

export function packSpec(fam: number, a: number, b = 0): number {
  return fam | (a << 4) | (b << 8);
}
export function specFamily(spec: number): number {
  return spec & 15;
}
export function specA(spec: number): number {
  return (spec >> 4) & 15;
}
export function specB(spec: number): number {
  return (spec >> 8) & 15;
}

/** emit(h1, h2, spec, start, end): occurrence covering stream tokens [start, end). */
export type Emit = (h1: number, h2: number, spec: number, start: number, end: number) => void;

const GAP1 = 0x2545f491, GAP2 = 0x6c078965;

function famSeed1(spec: number): number {
  return fmix(SEED1 ^ Math.imul(spec + 1, 0x01000193)) | 0;
}
function famSeed2(spec: number): number {
  return fmix(SEED2 ^ Math.imul(spec + 7, 0x01000193)) | 0;
}

// cache of seeds per spec
const seedCache1 = new Map<number, number>();
const seedCache2 = new Map<number, number>();
function seed1(spec: number): number {
  let s = seedCache1.get(spec);
  if (s === undefined) seedCache1.set(spec, (s = famSeed1(spec)));
  return s;
}
function seed2(spec: number): number {
  let s = seedCache2.get(spec);
  if (s === undefined) seedCache2.set(spec, (s = famSeed2(spec)));
  return s;
}

/** Sentence-length bin symbols for family S. */
const sentBinSym = SENT_BIN_LABELS.map((l) => "SLEN:" + l);

export function enumerate(doc: Doc, cfg: LatticeConfig, emit: Emit, from = 0, to = doc.n): void {
  const { lit, abs, flags } = doc;
  const H1 = symbols.h1, H2 = symbols.h2;
  const n = doc.n;
  const end = Math.min(n, to);
  const maxN = Math.max(cfg.litMax, cfg.absMax);
  const specL = new Int32Array(maxN + 1), specAbs = new Int32Array(maxN + 1);
  const sL1 = new Int32Array(maxN + 1), sL2 = new Int32Array(maxN + 1);
  const sA1 = new Int32Array(maxN + 1), sA2 = new Int32Array(maxN + 1);
  for (let k = 1; k <= maxN; k++) {
    specL[k] = packSpec(FAM_L, k);
    specAbs[k] = packSpec(FAM_A, k);
    sL1[k] = seed1(specL[k]); sL2[k] = seed2(specL[k]);
    sA1[k] = seed1(specAbs[k]); sA2[k] = seed2(specAbs[k]);
  }
  const specW = packSpec(FAM_W, 1);
  const w1 = seed1(specW), w2 = seed2(specW);
  const gSpec = [packSpec(FAM_G, 1, 1), packSpec(FAM_G, 1, 2), packSpec(FAM_G, 2, 1)];
  const gS1 = gSpec.map(seed1), gS2 = gSpec.map(seed2);
  const specS = packSpec(FAM_S, 1);
  const sS1 = seed1(specS), sS2 = seed2(specS);
  const K = cfg.gapMax;
  const seen1 = new Int32Array(64), seen2 = new Int32Array(64);

  for (let i = from; i < end; i++) {
    const fi = flags[i];
    const bound = (fi & F_BOUND) !== 0;
    // ---- S: sentence length bin, emitted at the marker
    if (bound && cfg.sentLen) {
      let j = i + 1, words = 0;
      while (j < n && !(flags[j] & F_BOUND)) {
        if (!(flags[j] & F_PUNCT)) words++;
        j++;
      }
      let b = 0;
      while (words > SENT_BINS[b]) b++;
      const sid = symbols.id(sentBinSym[b]);
      emit(fmix(step1(sS1, H1[sid])), fmix(step2(sS2, H2[sid])), specS, i, j);
    }
    // ---- W
    if (cfg.word && !bound && !(fi & F_PROPN)) {
      const s = lit[i];
      emit(fmix(step1(w1, H1[s]) ^ 1), fmix(step2(w2, H2[s]) ^ 1), specW, i, i + 1);
    }
    // ---- L and A n-grams starting at i (marker allowed only in first slot)
    {
      let hl1 = 0, hl2 = 0, ha1 = 0, ha2 = 0;
      let litOk = true, content = false;
      for (let k = 1; k <= maxN && i + k - 1 < n; k++) {
        const t = i + k - 1;
        const ft = flags[t];
        if (k > 1 && ft & F_BOUND) break;
        if (ft & F_PROPN) litOk = false;
        if (!(ft & F_FUNC)) content = true;
        if (k === 1) {
          hl1 = step1(sL1[1], H1[lit[t]]); hl2 = step2(sL2[1], H2[lit[t]]);
          ha1 = step1(sA1[1], H1[abs[t]]); ha2 = step2(sA2[1], H2[abs[t]]);
        } else {
          hl1 = step1(hl1, H1[lit[t]]); hl2 = step2(hl2, H2[lit[t]]);
          ha1 = step1(ha1, H1[abs[t]]); ha2 = step2(ha2, H2[abs[t]]);
        }
        if (k >= cfg.litMin && k <= cfg.litMax && litOk) {
          emit(fmix(hl1 ^ k), fmix(hl2 ^ k), specL[k], i, i + k);
        }
        if (k >= cfg.absMin && k <= cfg.absMax && content) {
          emit(fmix(ha1 ^ (k << 8)), fmix(ha2 ^ (k << 8)), specAbs[k], i, i + k);
        }
      }
    }
    // ---- G: X … Y
    if (K > 0) {
      for (let a = 1; a <= 2; a++) {
        if (a === 1 && bound) continue;
        if (i + a > n) break;
        if (a === 2 && flags[i + 1] & F_BOUND) break;
        // anchors are literal: function words, punctuation (and the sentence marker)
        const litA = (fi & F_FUNC) !== 0 && (a === 1 || (flags[i + 1] & F_FUNC) !== 0);
        if (!litA) continue;
        for (let b = 1; a + b <= 3; b++) {
          const gi = a === 1 ? (b === 1 ? 0 : 1) : 2;
          let x1 = step1(gS1[gi], H1[abs[i]]), x2 = step2(gS2[gi], H2[abs[i]]);
          if (a === 2) { x1 = step1(x1, H1[abs[i + 1]]); x2 = step2(x2, H2[abs[i + 1]]); }
          x1 = step1(x1, GAP1); x2 = step2(x2, GAP2);
          let nSeen = 0;
          for (let g = 1; g <= K; g++) {
            const ys = i + a + g; // first token of Y
            if (ys + b > n) break;
            if (flags[ys - 1] & F_BOUND) break; // gap crossed a sentence boundary
            let ok = true, litB = true;
            let y1 = x1, y2 = x2;
            for (let q = 0; q < b; q++) {
              const t = ys + q;
              const ft = flags[t];
              if (ft & F_BOUND) { ok = false; break; }
              if (!(ft & F_FUNC)) litB = false;
              y1 = step1(y1, H1[abs[t]]); y2 = step2(y2, H2[abs[t]]);
            }
            if (!ok) break;
            if (!litB) continue;
            const f1 = fmix(y1 ^ (a | (b << 4))), f2 = fmix(y2 ^ (a | (b << 4)));
            let dup = false;
            for (let q = 0; q < nSeen; q++) if (seen1[q] === (f1 | 0) && seen2[q] === (f2 | 0)) { dup = true; break; }
            if (dup) continue;
            seen1[nSeen] = f1 | 0; seen2[nSeen] = f2 | 0; nSeen++;
            emit(f1, f2, gSpec[gi], i, ys + b);
          }
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Rendering

const POS_DISPLAY: Record<string, string> = {};

function symAt(doc: Doc, i: number, abstract: boolean): string {
  return symbols.str[abstract ? doc.abs[i] : doc.lit[i]];
}

/** Canonical key, e.g. "A:not ADJ , but ADJ", "G:as … as", "W:mauve". */
export function patternKey(doc: Doc, spec: number, start: number, end: number): string {
  const fam = specFamily(spec);
  const a = specA(spec), b = specB(spec);
  const parts: string[] = [];
  if (fam === FAM_S) {
    let words = 0;
    for (let j = start + 1; j < end; j++) if (!(doc.flags[j] & F_PUNCT)) words++;
    let bin = 0;
    while (words > SENT_BINS[bin]) bin++;
    return "S:" + sentBinSym[bin];
  }
  if (fam === FAM_G) {
    for (let q = 0; q < a; q++) parts.push(symAt(doc, start + q, true));
    parts.push("…");
    for (let q = b; q > 0; q--) parts.push(symAt(doc, end - q, true));
  } else {
    const abstract = fam === FAM_A;
    for (let j = start; j < end; j++) parts.push(symAt(doc, j, abstract));
  }
  return FAMILY_NAMES[fam] + ":" + parts.join(" ");
}

/** Human rendering of a canonical key: tidy spacing around punctuation, readable markers. */
export function renderKey(key: string): string {
  const fam = key.slice(0, 1);
  const body = key.slice(2);
  if (fam === "S") return "sentence of " + body.slice(5) + " words";
  const toks = body.split(" ").map((t) => (t === BOUNDARY ? "[sentence start]" : POS_DISPLAY[t] ?? t));
  let out = "";
  for (const t of toks) {
    if (out === "") out = t;
    else if (/^[.,;:!?)\]]$|^\.\.\.$|^'s$|^n't$|^'(re|ve|ll|d|m)$/.test(t)) out += t;
    else if (out.endsWith("(") || out.endsWith("[")) out += t;
    else out += " " + t;
  }
  return out;
}

/** True when the pattern contains a proper-noun slot (abstract PROPN or a PROPN-tagged word). */
export function keyHasPropn(key: string): boolean {
  return /(^|[ :])PROPN( |$)/.test(key);
}

/** (h1, h2) of the single-word pattern (family W) of a symbol, as the lattice emits it. */
export function wordHashes(sym: number): [number, number] {
  const spec = packSpec(FAM_W, 1);
  return [fmix(step1(seed1(spec), symbols.h1[sym]) ^ 1), fmix(step2(seed2(spec), symbols.h2[sym]) ^ 1)];
}
