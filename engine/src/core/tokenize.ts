// Tokenisation, UPOS tagging and sentence splitting with wink-nlp, turned into a compact token
// stream with sentence-start markers. Browser-safe (no Node APIs).
import winkNLP from "wink-nlp";
import model from "wink-eng-lite-web-model";
import { FUNCTION_WORDS, canonicalPunct, canonicalWord } from "./lexicon.js";
import { symbols } from "./symbols.js";

export const UPOS = [
  "ADJ", "ADP", "ADV", "AUX", "CCONJ", "DET", "INTJ", "NOUN", "NUM", "PART", "PRON", "PROPN",
  "PUNCT", "SCONJ", "SYM", "VERB", "X", "S",
] as const;
export const POS_CODE: Record<string, number> = Object.fromEntries(UPOS.map((p, i) => [p, i]));
export const POS_S = POS_CODE.S; // sentence-start marker

/** Token flags. */
export const F_BOUND = 1; // sentence-start marker "<s>" (not a real token)
export const F_PUNCT = 2;
export const F_FUNC = 4; // literal in the abstract view (function word or punctuation)
export const F_PROPN = 8; // tagged PROPN
export const F_CAPMID = 16; // capitalised, not the first word of its sentence
export const F_ALPHA = 32; // contains a letter
export const F_SPEECH = 64; // inside quoted dialogue (paragraph quote parity)

export const BOUNDARY = "<s>";

export interface Doc {
  name: string;
  text: string;
  /** Stream length (real tokens + one marker per sentence). */
  n: number;
  lit: Int32Array; // symbol id of the literal (lower-cased, canonical) form
  abs: Int32Array; // symbol id of the abstract form (function word / punct / UPOS)
  pos: Uint8Array;
  flags: Uint8Array;
  cs: Int32Array; // char start in text
  ce: Int32Array; // char end (exclusive)
  /** Index of the token among real tokens (exposure clock); markers get the next token's index. */
  widx: Int32Array;
  /** Number of real tokens (exposure). */
  exposure: number;
  nSentences: number;
}

type Nlp = ReturnType<typeof winkNLP>;
let nlpInstance: Nlp | null = null;
function nlp(): Nlp {
  if (!nlpInstance) nlpInstance = winkNLP(model, ["sbd", "pos"]);
  return nlpInstance;
}

/** Version of the token stream; stored in background models built with it. */
export const TOKENIZER_VERSION = 5;

/**
 * Same-length text normalisation applied before tagging (offsets stay valid). Removes Gutenberg
 * transcription conventions that differ between editions and would act as book shortcuts:
 * `_italics_` markers, `[12]` and `{12}` footnote marks, bracketed stage directions, spaced
 * compounds ("any one" → "anyone "), and hyphenated "to-day / to-morrow / to-night"
 * (→ "today " etc.). Quote and dash variants are unified at token level (canonicalPunct).
 */
export function prenormalize(text: string): string {
  return text
    .replace(/_/g, " ")
    .replace(/\r/g, " ")
    // square-bracket spans: footnote marks, [Illustration: …], and stage directions in plays
    // ([Sits down.]); a span may wrap lines but not cross a blank line
    .replace(/\[(?:[^\]\n]|\n(?![ \t]*\n)){1,400}\]|\{\d{1,3}\}/g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\b([Tt])o-(day|morrow|night)\b/g, (_m, t: string, w: string) => t + "o" + w + " ")
    // Gutenberg's spaced compound pronouns (any one, some one, every one) are one word, except as
    // a quantifier ("any one of them"); "no one" is standard spelling and stays two words
    .replace(/\b([Aa]ny|[Ss]ome|[Ee]very) one\b(?! of\b)/g, (_m, a: string) => a + "one ");
}

const SKIP_TYPES = new Set(["tabCRLF", "space"]);

/** Abstract symbol string of a token. */
export function abstractOf(lit: string, posTag: string, isPunct: boolean): string {
  if (isPunct) return lit;
  if (FUNCTION_WORDS.has(lit)) return lit;
  return posTag;
}

interface Surface {
  lit: number;
  flags: number; // F_PUNCT | F_FUNC | F_ALPHA
  upper: boolean; // capitalised (and not "I")
}
const surfaceCache = new Map<string, Surface>();
function surface(v: string): Surface {
  let s = surfaceCache.get(v);
  if (s) return s;
  const punct = canonicalPunct(v);
  if (punct !== null) s = { lit: symbols.id(punct), flags: F_PUNCT | F_FUNC, upper: false };
  else {
    const lit = canonicalWord(v);
    let flags = 0;
    if (/\p{L}/u.test(v)) flags |= F_ALPHA;
    if (FUNCTION_WORDS.has(lit)) flags |= F_FUNC;
    s = { lit: symbols.id(lit), flags, upper: /^\p{Lu}/u.test(v) && lit !== "i" };
  }
  if (surfaceCache.size < 2_000_000) surfaceCache.set(v, s);
  return s;
}
const posSymCache: number[] = [];
function posSym(code: number): number {
  return (posSymCache[code] ??= symbols.id(UPOS[code]));
}

/** Characters wink-nlp may drop between tokens without counting them as preceding spaces. */
const DROPPABLE = /[\s\p{Cf}]/u;

/**
 * Char start of every wink token in `piece`. wink reports each token's value and the spaces
 * before it, but it drops some whitespace and format characters without counting them (U+FEFF,
 * U+2028/U+2029, form feed, vertical tab, U+1680, U+2000/U+2001, U+2006–U+2008, U+3000): offsets
 * summed from values and spaces alone drift by one per such character, and EPUB-to-text
 * conversions carry hundreds of them. Each token is therefore found in the text: where the sum
 * does not land on the token's value, the dropped characters after the previous token are
 * skipped. Only offsets change; the tokens themselves are wink's.
 */
export function tokenStarts(piece: string, values: string[], spaces: string[]): Int32Array {
  const starts = new Int32Array(values.length);
  let off = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    let s = off + spaces[i].length;
    if (!piece.startsWith(v, s)) {
      let p = off;
      while (p < piece.length && !piece.startsWith(v, p) && DROPPABLE.test(piece[p])) p++;
      if (piece.startsWith(v, p)) s = p;
    }
    starts[i] = s;
    off = s + v.length;
  }
  return starts;
}

export function tokenize(name: string, text: string): Doc {
  const norm = prenormalize(text);
  const its = nlp().its;
  const BLOCK = 200_000; // feed the tagger paragraph-aligned blocks to bound memory
  const tokLit: number[] = [];
  const tokAbs: number[] = [];
  const tokPos: number[] = [];
  const tokFlags: number[] = [];
  const tokCs: number[] = [];
  const tokCe: number[] = [];
  let nSent = 0;
  let blockStart = 0;
  const bSym = symbols.id(BOUNDARY);
  while (blockStart < norm.length) {
    let blockEnd = Math.min(norm.length, blockStart + BLOCK);
    if (blockEnd < norm.length) {
      const para = norm.indexOf("\n\n", blockEnd);
      blockEnd = para < 0 ? norm.length : para;
    }
    const piece = norm.slice(blockStart, blockEnd);
    const doc = nlp().readDoc(piece);
    const toks = doc.tokens();
    const values = toks.out(its.value) as string[];
    const types = toks.out(its.type) as string[];
    const tags = toks.out(its.pos) as string[];
    const spaces = toks.out(its.precedingSpaces) as string[];
    const starts = tokenStarts(piece, values, spaces);
    const sentOf = new Int32Array(values.length).fill(-1);
    const spans: number[][] = [];
    doc.sentences().each((s: { out: (x: unknown) => unknown }) => {
      spans.push(s.out(its.span) as number[]);
    });
    for (let si = 0; si < spans.length; si++) {
      const [a, b] = spans[si];
      for (let i = a; i <= b; i++) sentOf[i] = si;
    }
    let curSent = -1;
    let firstWordSeen = false;
    for (let i = 0; i < values.length; i++) {
      const ty = types[i];
      if (SKIP_TYPES.has(ty)) continue;
      const v = values[i];
      if (v === "*" || /^\s+$/.test(v)) continue;
      const si = sentOf[i];
      if (si !== curSent) {
        curSent = si;
        firstWordSeen = false;
        nSent++;
        tokLit.push(bSym);
        tokAbs.push(bSym);
        tokPos.push(POS_S);
        tokFlags.push(F_BOUND | F_FUNC);
        tokCs.push(blockStart + starts[i]);
        tokCe.push(blockStart + starts[i]);
      }
      const info = surface(v);
      let flags = info.flags;
      let tag = tags[i] ?? "X";
      if (flags & F_PUNCT) tag = "PUNCT";
      else {
        if (tag === "PUNCT" || tag === "SPACE") tag = "SYM";
        if (flags & F_ALPHA) {
          if (firstWordSeen && info.upper) flags |= F_CAPMID;
          firstWordSeen = true;
        }
        if (tag === "PROPN") flags |= F_PROPN;
      }
      const posCode = POS_CODE[tag] ?? POS_CODE.X;
      tokLit.push(info.lit);
      tokAbs.push(flags & F_FUNC ? info.lit : posSym(posCode));
      tokPos.push(posCode);
      tokFlags.push(flags);
      tokCs.push(blockStart + starts[i]);
      tokCe.push(blockStart + starts[i] + v.length);
    }
    blockStart = blockEnd;
  }
  void nSent;
  const t = postProcess(text, { lit: tokLit, abs: tokAbs, pos: tokPos, flags: tokFlags, cs: tokCs, ce: tokCe });
  return buildDoc(name, text, t.lit, t.abs, t.pos, t.flags, t.cs, t.ce, t.nSent);
}

function buildDoc(
  name: string, text: string, lit: number[], abs: number[], pos: number[], flags: number[],
  cs: number[], ce: number[], nSentences: number,
): Doc {
  const n = lit.length;
  const widx = new Int32Array(n);
  let w = 0;
  for (let i = 0; i < n; i++) {
    widx[i] = w;
    if (!(flags[i] & F_BOUND)) w++;
  }
  return {
    name, text, n,
    lit: Int32Array.from(lit), abs: Int32Array.from(abs), pos: Uint8Array.from(pos),
    flags: Uint8Array.from(flags), cs: Int32Array.from(cs), ce: Int32Array.from(ce),
    widx, exposure: w, nSentences,
  };
}

// ---------------------------------------------------------------------------------------------
// Serialisation (cache files, worker transfer). Symbol ids are process-local, so the literal
// vocabulary of the document is stored alongside.

export function serializeDoc(d: Doc): Uint8Array {
  const localOf = new Map<number, number>();
  const vocab: string[] = [];
  const litL = new Int32Array(d.n);
  const absL = new Int32Array(d.n);
  const loc = (g: number) => {
    let l = localOf.get(g);
    if (l === undefined) {
      l = vocab.length;
      vocab.push(symbols.str[g]);
      localOf.set(g, l);
    }
    return l;
  };
  for (let i = 0; i < d.n; i++) {
    litL[i] = loc(d.lit[i]);
    absL[i] = loc(d.abs[i]);
  }
  const enc = new TextEncoder();
  const header = enc.encode(JSON.stringify({ name: d.name, n: d.n, nSentences: d.nSentences, vocab }));
  const textB = enc.encode(d.text);
  const n = d.n;
  const size = 12 + header.length + 4 + textB.length + n * (4 * 4 + 2);
  const buf = new Uint8Array(size + 16);
  const dv = new DataView(buf.buffer);
  let o = 0;
  dv.setUint32(o, 0x43494e31, true); o += 4; // "CIN1"
  dv.setUint32(o, header.length, true); o += 4;
  dv.setUint32(o, textB.length, true); o += 4;
  buf.set(header, o); o += header.length;
  buf.set(textB, o); o += textB.length;
  o = (o + 3) & ~3;
  for (const arr of [litL, absL, d.cs, d.ce]) {
    new Int32Array(buf.buffer, o, n).set(arr);
    o += 4 * n;
  }
  buf.set(d.pos, o); o += n;
  buf.set(d.flags, o); o += n;
  return buf.subarray(0, o);
}

export function deserializeDoc(buf: Uint8Array): Doc {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== 0x43494e31) throw new Error("bad doc cache magic");
  const hl = dv.getUint32(4, true);
  const tl = dv.getUint32(8, true);
  let o = 12;
  const dec = new TextDecoder();
  const header = JSON.parse(dec.decode(buf.subarray(o, o + hl))) as {
    name: string; n: number; nSentences: number; vocab: string[];
  };
  o += hl;
  const text = dec.decode(buf.subarray(o, o + tl));
  o += tl;
  o = (o + 3) & ~3;
  const n = header.n;
  const copy = buf.slice(o, o + n * 18); // aligned private copy
  const g = header.vocab.map((s) => symbols.id(s));
  const litL = new Int32Array(copy.buffer, 0, n);
  const absL = new Int32Array(copy.buffer, 4 * n, n);
  const cs = new Int32Array(copy.buffer, 8 * n, n);
  const ce = new Int32Array(copy.buffer, 12 * n, n);
  const pos = new Uint8Array(copy.buffer, 16 * n, n);
  const flags = new Uint8Array(copy.buffer, 17 * n, n);
  const lit = new Int32Array(n);
  const abs = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    lit[i] = g[litL[i]];
    abs[i] = g[absL[i]];
  }
  const widx = new Int32Array(n);
  let w = 0;
  for (let i = 0; i < n; i++) {
    widx[i] = w;
    if (!(flags[i] & F_BOUND)) w++;
  }
  return {
    name: header.name, text, n, lit, abs, pos, flags, cs, ce, widx, exposure: w,
    nSentences: header.nSentences,
  };
}

// ---------------------------------------------------------------------------------------------
// Post-pass over the token stream: elisions, nested quotes, dialogue-tag sentence breaks, speech.

interface Stream { lit: number[]; abs: number[]; pos: number[]; flags: number[]; cs: number[]; ce: number[] }

/** Elided forms written with a leading apostrophe ('tis, 'twas, 'em …); h-dropping is checked against the text. */
const LEAD_ELISIONS = new Set([
  "tis", "twas", "twere", "twill", "twould", "tisn't", "twasn't", "twon't", "em", "cause", "bout", "gainst",
  "neath", "tween", "twixt", "til", "nough", "spose", "pon", "e", "im", "er", "ad",
  "ave", "ow", "ome", "ead", "eard", "eart", "ouse", "orse", "alf", "oo", "ee",
]);
/** Elided forms written with a trailing apostrophe (o', an', th' …); g-dropping is checked against the text. */
const TRAIL_ELISIONS = new Set(["o", "an", "th", "ol", "wi", "fo", "yo", "lo", "jes", "jus", "nothin", "somethin", "anythin", "mornin", "evenin"]);
const SINGLE_QUOTE = /^[‘’'`]$/;

function postProcess(text: string, t: Stream): Stream & { nSent: number } {
  const quoteSym = symbols.id('"');
  const n = t.lit.length;
  const raw = (i: number) => text.slice(t.cs[i], t.ce[i]);
  const isLetter = (c: string | undefined) => !!c && /\p{L}/u.test(c);
  // document vocabulary for h-dropping ('im ⇐ him) and g-dropping (ridin' ⇐ riding)
  // (only words not glued to an apostrophe count: "ard" in "’ard" is not evidence for "ard")
  const vocab = new Set<string>();
  for (let i = 0; i < n; i++) {
    if (!(t.flags[i] & F_ALPHA)) continue;
    const gluedLeft = i > 0 && t.lit[i - 1] === quoteSym && t.ce[i - 1] === t.cs[i] && SINGLE_QUOTE.test(raw(i - 1));
    const gluedRight = i + 1 < n && t.lit[i + 1] === quoteSym && t.cs[i + 1] === t.ce[i] && SINGLE_QUOTE.test(raw(i + 1));
    if (!gluedLeft && !gluedRight) vocab.add(symbols.str[t.lit[i]]);
  }
  const out: Stream = { lit: [], abs: [], pos: [], flags: [], cs: [], ce: [] };
  const push = (i: number) => {
    out.lit.push(t.lit[i]); out.abs.push(t.abs[i]); out.pos.push(t.pos[i]); out.flags.push(t.flags[i]);
    out.cs.push(t.cs[i]); out.ce.push(t.ce[i]);
  };
  const pushMerged = (litS: string, from: number, wordIdx: number, to: number) => {
    const sym = symbols.id(litS);
    let flags = t.flags[wordIdx] & ~F_FUNC;
    if (FUNCTION_WORDS.has(litS)) flags |= F_FUNC;
    out.lit.push(sym);
    out.abs.push(flags & F_FUNC ? sym : t.abs[wordIdx] === t.lit[wordIdx] ? symbols.id(UPOS[t.pos[wordIdx]]) : t.abs[wordIdx]);
    out.pos.push(t.pos[wordIdx]); out.flags.push(flags); out.cs.push(t.cs[from]); out.ce.push(t.ce[to]);
  };
  for (let i = 0; i < n; i++) {
    const f = t.flags[i];
    // leading elision: a single quote glued to the following word ('tis, 'im) that starts a word
    if (t.lit[i] === quoteSym && SINGLE_QUOTE.test(raw(i)) && !isLetter(text[t.cs[i] - 1])) {
      let j = i + 1;
      const markers: number[] = [];
      while (j < n && t.flags[j] & F_BOUND) { markers.push(j); j++; }
      if (j < n && t.cs[j] === t.ce[i] && t.flags[j] & F_ALPHA) {
        const w = symbols.str[t.lit[j]];
        const r = raw(j);
        const lowerInitial = r[0] === r[0].toLowerCase();
        const ok = (LEAD_ELISIONS.has(w) && (lowerInitial || /^t(is|was|were|will|would)/.test(w)))
          // h-dropping: "h" + form is a word of this text and the form itself is not ("and" ⇐ "hand" is not)
          || (lowerInitial && vocab.has("h" + w) && !vocab.has(w) && w.length >= 2);
        if (ok) {
          for (const m of markers) push(m);
          pushMerged("'" + w, i, j, j);
          i = j;
          continue;
        }
      }
    }
    // trailing elision: a word glued to a following single quote not followed by a letter (ridin', o')
    if (f & F_ALPHA && i + 1 < n && t.lit[i + 1] === quoteSym && SINGLE_QUOTE.test(raw(i + 1)) && t.cs[i + 1] === t.ce[i]
      && !isLetter(text[t.ce[i + 1]])) {
      const w = symbols.str[t.lit[i]];
      if (TRAIL_ELISIONS.has(w) || (w.length >= 3 && w.endsWith("in") && vocab.has(w + "g"))) {
        pushMerged(w + "'", i, i, i + 1);
        i++;
        continue;
      }
    }
    // nested quotation (“‘You …’”): a quote right after a quote is the same boundary written twice
    if (t.lit[i] === quoteSym && out.lit.length && out.lit[out.lit.length - 1] === quoteSym) {
      out.ce[out.ce.length - 1] = t.ce[i];
      continue;
    }
    push(i);
  }
  // dialogue tags: no sentence break between ?" / !" and a lower-case continuation ("…?" asked the Cat)
  const res: Stream = { lit: [], abs: [], pos: [], flags: [], cs: [], ce: [] };
  const m = out.lit.length;
  for (let i = 0; i < m; i++) {
    if (out.flags[i] & F_BOUND && i >= 2 && i + 1 < m && out.lit[i - 1] === quoteSym) {
      const prev = symbols.str[out.lit[i - 2]];
      const next = text.slice(out.cs[i + 1], out.ce[i + 1]);
      if ((prev === "?" || prev === "!") && out.flags[i + 1] & F_ALPHA && next[0] === next[0].toLowerCase() && next[0] !== next[0].toUpperCase()) {
        continue; // drop the marker
      }
    }
    res.lit.push(out.lit[i]); res.abs.push(out.abs[i]); res.pos.push(out.pos[i]); res.flags.push(out.flags[i]);
    res.cs.push(out.cs[i]); res.ce.push(out.ce[i]);
  }
  // speech: quote parity within a paragraph (a blank line resets it)
  let inSpeech = false, nSent = 0, prevEnd = 0;
  for (let i = 0; i < res.lit.length; i++) {
    if (res.flags[i] & F_BOUND) { nSent++; continue; }
    if (/\n[ \t]*\n/.test(text.slice(prevEnd, res.cs[i]))) inSpeech = false;
    prevEnd = res.ce[i];
    if (res.lit[i] === quoteSym) {
      res.flags[i] |= F_SPEECH;
      inSpeech = !inSpeech;
      continue;
    }
    if (inSpeech) res.flags[i] |= F_SPEECH;
  }
  // markers take the speech state of the token they introduce
  for (let i = 0; i + 1 < res.lit.length; i++) if (res.flags[i] & F_BOUND && res.flags[i + 1] & F_SPEECH) res.flags[i] |= F_SPEECH;
  return { ...res, nSent };
}
