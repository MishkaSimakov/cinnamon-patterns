// Mining session: counts the lattice over an author's books, scores candidates against the
// background model with every variant, clusters overlapping patterns and builds the report.
import type { BackgroundModel } from "./background.js";
import {
  enumerate, FAM_A, FAM_G, FAM_L, FAM_S, FAM_W, FAMILY_NAMES, keyHasPropn, patternKey, renderKey, wordHashes,
  specA, specB, specFamily,
} from "./lattice.js";
import {
  bookLevelScores, chunkLevelScores, DEFAULT_SCORE_PARAMS, miaScore, miabScore, type ScoreParams,
  isCinnamonLike, type Variant, VARIANTS,
} from "./scoring.js";
import { BOUNDARY, type Doc, F_ALPHA, F_BOUND, F_CAPMID, F_FUNC, F_PROPN, F_SPEECH, POS_CODE, tokenize } from "./tokenize.js";

const POS_NOUN = POS_CODE.NOUN;
import { type GreedyItem, type GroupKind, groupGreedy, isFamilyKind, nearOverlap, speechShare, unionOccurrences, variantSignature } from "./group.js";
import { spellingAlternates } from "./spelling.js";
import { FUNCTION_WORDS } from "./lexicon.js";
import { lexClass } from "./lexclass.js";
import { isStandardWord } from "./wordlist.js";
import { type CinnamonParams, chunkPresence, cinnamonBook, cinnamonScore, DEFAULT_CINNAMON, textUnits, topicPenalty, typicalLift } from "./cinnamon.js";
import {
  type ExtendContext, extendTemplate, occStats, type Slot, slotPosition, type Template, type TemplateStats, templateKey, templateOf, templateOverlap,
  type TOcc, toTOcc,
} from "./extend.js";
import { symbols } from "./symbols.js";

export interface TextInput {
  name: string;
  text: string;
}

export interface AnalyzeOptions {
  variant: Variant;
  topK: number; // patterns in the report
  minCount: number; // candidate generator: total author occurrences
  minBooks: number; // candidate generator: books containing the pattern (capped at n)
  minRatio: number; // candidate generator: pooled rate ratio
  candidateBudget: number; // candidates scored at chunk level
  allowPropn: boolean; // keep names (PROPN slots, capitalised words) in our variants' rankings
  maxCapShare: number; // W/L patterns capitalised mid-sentence more often than this are names
  params: ScoreParams;
  clusterOverlap: number; // share of a pattern's matches inside a cluster to join it
  clusterCover: number; // share of the cluster head's matches the pattern must touch
  clusterScan: number; // ranked patterns scanned per report pattern (minimum)
  clusterScanMax: number; // hard cap on scanned patterns
  examples: number;
  occCap: number; // stored occurrences per pattern (spread over books)
  unattested: number; // number of unattested words to list (0 = off)
  minLift: number; // a pattern must beat each sub-pattern's rate ratio by this factor
  subsumeRatio: number; // literal words/phrases at least this distinctive absorb their extensions
  families: string; // pattern families allowed in rankings (subset of "WLAGS")
  bandRate: number; // background rate (per token) separating frequent from rare patterns
  cinnamon: CinnamonParams;
  extendMinShare: number; // a template extension keeps at least this share of the matches
  extendMaxLen: number; // longest template (tokens; 0 disables extension)
  fingerprintK: number; // fingerprint (hybrid) patterns added to a cinnamon report
  punctMinBgRate: number; // punctuation-only patterns need this background rate (per token) to be cinnamon
  displayMinLift: number; // cinnamon display floor on the robust lift
  displayMinTypical: number; // cinnamon display floor on the typical-book lift
  displayMinEntries: number; // below this many habits, weaker ones (marked weak) fill the list…
  weakMinLift: number; // …if their robust lift reaches this
  weakMinTypical: number; // …and their typical lift this
  dialectSpeech: number; // share of matches inside quoted speech for a dialect form
  dialectBgRate: number; // a word rarer than this in the background (per token) and not a standard word form (wordlist.ts) is non-standard
  matches: number; // 0.8: matches per pattern in PatternReport.matches (0 = none), spread over the books
  orthographyAfter: number; // spelling-preference entries rank below this many other entries…
  orthographyExtreme: number; // …unless their typical-book lift reaches this
  unitTokens: number; // short texts are binned into units of this many tokens for book-level statistics (0 = off)
  subjectSplit: boolean; // 0.5: split recurring subject matter (topical words) from the habits
  subjectMinWordLift: number; // …when the topical word alone is this much over-used (pooled lift)
  subjectK: number; // subject-matter entries in a report (0 = none)
  /** progress callback: stage name and fraction done in [0, 1] (browser workers) */
  onProgress?: (stage: string, fraction: number) => void;
}

export const DEFAULT_OPTIONS: AnalyzeOptions = {
  variant: "cinnamon",
  topK: 50,
  minCount: 5,
  minBooks: 2,
  minRatio: 1.2,
  candidateBudget: 20000,
  allowPropn: false,
  maxCapShare: 0.5,
  params: DEFAULT_SCORE_PARAMS,
  clusterOverlap: 0.5,
  clusterCover: 0.1,
  clusterScan: 6,
  clusterScanMax: 3000,
  examples: 5,
  occCap: 3000,
  unattested: 20,
  minLift: 1.25,
  subsumeRatio: 2,
  families: "WLAGS",
  bandRate: 1e-4,
  cinnamon: DEFAULT_CINNAMON,
  extendMinShare: 0.4,
  extendMaxLen: 8,
  fingerprintK: 20,
  punctMinBgRate: 5e-5,
  displayMinLift: 2,
  displayMinTypical: 4,
  displayMinEntries: 10,
  weakMinLift: 1.5,
  weakMinTypical: 2.5,
  dialectSpeech: 0.75,
  dialectBgRate: 5e-6,
  matches: 0,
  orthographyAfter: 10,
  orthographyExtreme: 50,
  unitTokens: 20000,
  subjectSplit: true,
  subjectMinWordLift: 3,
  subjectK: 20,
};

export interface Occurrences {
  doc: Int32Array;
  start: Int32Array;
  end: Int32Array;
}

export interface CinnamonCluster {
  cluster: Cluster;
  template: Template | null; // null for sentence-length patterns
  stats: TemplateStats | null;
  steps: string[]; // extension operations applied to the head
  key: string;
  occ: TOcc[]; // matches of the displayed form
  score: number; // display score (group-adjusted)
  speechShare: number;
  variants: { key: string; rendering: string; count: number; note?: string }[]; // merged entries (incl. this one)
  dialect: boolean;
  weak?: boolean; // below the display floors, shown to fill a short list
  kind?: GroupKind;
}

/** An elided form ('tis, ridin', 'a); standard clitics ('s, 've, n't …) are not. */
export function isElided(w: string): boolean {
  return w.includes("'") && !/^[a-z]*'(s|t|ll|re|ve|d|m)$/.test(w) && w !== "n't";
}

/**
 * Dialect class of one word with background rate `bgRate` (per token): "elided" for an elided
 * form, wherever it occurs; "rare" for a word rarer than `maxRate` in the background that is not
 * a standard English word form (thet, mebbe, knowed, hoss; not anymore, shit, slew, slay, which
 * are only rare in the era's or genre's fiction); else "". A "rare" word is dialect when it is
 * used mostly in quoted speech.
 */
export function wordDialectClass(w: string, bgRate: number, maxRate: number): "" | "elided" | "rare" {
  if (isElided(w)) return "elided";
  if (w.includes("'")) return ""; // a standard clitic (don't, he's) never counts
  if (bgRate < maxRate && !isStandardWord(w)) return "rare";
  return "";
}

/** True when every slot of a key is punctuation or the sentence marker (gap allowed). */
export function isPunctOnly(key: string): boolean {
  const toks = key.slice(2).split(" ").filter((t) => t !== "…" && t !== "<s>");
  return toks.length > 0 && toks.every((t) => /^[^\p{L}\p{N}]+$/u.test(t));
}


export interface Cluster {
  head: number; // pool slot with the best score
  rep: number; // displayed representative
  members: number[];
}

export class Session {
  readonly docs: Doc[];
  readonly bg: BackgroundModel;
  readonly opts: AnalyzeOptions;
  readonly n: number;
  readonly E: Float64Array;
  readonly L: number;
  counts: Uint32Array[] = [];
  firstDoc!: Int32Array;
  firstStart!: Int32Array;
  firstEnd!: Int32Array;
  specOf!: Uint16Array;
  capMid!: Uint32Array;
  /** occurrences whose first real token is inside quoted dialogue, per background index */
  speech!: Uint32Array;
  unattestedCounts = new Map<number, Uint32Array>();
  unattestedCap = new Map<number, number>();
  // candidate pool
  pool: number[] = []; // bg indices
  poolOf!: Int32Array;
  keys: string[] = [];
  isName = new Uint8Array(0);
  /** pool slot of the sub-pattern explaining this one, −2 if explained by a non-candidate, −1 if none */
  explainedBy = new Int32Array(0);
  scores: Record<string, Float64Array> = {};
  diag: { minBookAuc: Float64Array; kw: Float64Array; booksWith: Float64Array; ratio: Float64Array } | null = null;
  perBookAuc: Float64Array[] = [];
  /** cinnamon book-level part per pool slot */
  cinRobust = new Float64Array(0);
  cinOk = new Uint8Array(0);
  cinCoverage = new Float64Array(0);
  cinMedianRate = new Float64Array(0);
  /** topic penalty and presence ratio per pool slot */
  topic = new Float64Array(0);
  /** smallest background Gamma shape of the pattern's content nouns (∞ if none) */
  nounKbOf = new Float64Array(0);
  presenceRatio = new Float64Array(0);
  // chunks
  chunkDoc!: Int32Array;
  chunkE!: Float64Array;
  chunkBase!: Int32Array;
  nChunks = 0;
  chunkCounts: Uint16Array | null = null;
  occ = new Map<number, Occurrences>();
  occFull = new Map<number, TOcc[]>();
  occCapUsed = new Map<number, number>();
  /** clusters of the last cinnamonClusters() call (report order) */
  lastCinnamon: CinnamonCluster[] | null = null;
  /** clusters of the last subject-matter list */
  lastSubject: CinnamonCluster[] | null = null;
  /** text unit of each document (textUnits) */
  unitOf: ArrayLike<number> = new Int32Array(0);
  /** 1 when a pool slot is recurring subject matter (topical word carrying its own lift) */
  isSubject = new Uint8Array(0);
  private wordLiftCache = new Map<string, boolean>();
  timings: Record<string, number> = {};

  constructor(docs: Doc[], bg: BackgroundModel, opts: Partial<AnalyzeOptions> = {}) {
    this.docs = docs;
    this.bg = bg;
    this.opts = {
      ...DEFAULT_OPTIONS, ...opts, params: { ...DEFAULT_SCORE_PARAMS, ...(opts.params ?? {}) },
      cinnamon: { ...DEFAULT_CINNAMON, ...(opts.cinnamon ?? {}) },
    };
    this.n = docs.length;
    this.E = Float64Array.from(docs.map((d) => d.exposure));
    this.unitOf = textUnits(this.E, this.opts.unitTokens);
    this.L = bg.header.chunkLen;
  }

  private time<T>(label: string, f: () => T): T {
    const t0 = performance.now();
    const r = f();
    this.timings[label] = (this.timings[label] ?? 0) + performance.now() - t0;
    return r;
  }

  /** Report progress to opts.onProgress (stage, fraction in [0, 1]). */
  progress(stage: string, fraction: number): void {
    this.opts.onProgress?.(stage, Math.max(0, Math.min(1, fraction)));
  }

  /** The four mining steps; each can also be called on its own (count → prefilter → chunks → score). */
  run(): this {
    this.time("count", () => this.countPass());
    this.time("prefilter", () => this.prefilterAndPool());
    this.time("chunks", () => this.chunkPass());
    this.time("score", () => this.scoreChunks());
    return this;
  }

  // ---- pass 1: per-book counts of every background-table pattern -------------------------
  countPass() {
    const bg = this.bg;
    const size = bg.size;
    this.counts = this.docs.map(() => new Uint32Array(size));
    this.firstDoc = new Int32Array(size).fill(-1);
    this.firstStart = new Int32Array(size);
    this.firstEnd = new Int32Array(size);
    this.specOf = new Uint16Array(size);
    this.capMid = new Uint32Array(size);
    this.speech = new Uint32Array(size);
    const lat = bg.header.lattice;
    const wantUnatt = this.opts.unattested > 0;
    const quoteSym = symbols.id('"');
    this.docs.forEach((doc, d) => {
      this.progress("count", d / this.n);
      const cnt = this.counts[d];
      const fd = this.firstDoc, fs = this.firstStart, fe = this.firstEnd, so = this.specOf, cm = this.capMid, sp = this.speech;
      const flags = doc.flags;
      enumerate(doc, lat, (h1, h2, spec, start, end) => {
        const i = bg.lookup(h1, h2);
        const fam = spec & 15;
        if (i < 0) {
          if (wantUnatt && fam === FAM_W && flags[start] & F_ALPHA) {
            const s = doc.lit[start];
            let a = this.unattestedCounts.get(s);
            if (!a) this.unattestedCounts.set(s, (a = new Uint32Array(this.n)));
            a[d]++;
            if (flags[start] & F_CAPMID) this.unattestedCap.set(s, (this.unattestedCap.get(s) ?? 0) + 1);
          }
          return;
        }
        cnt[i]++;
        {
          let t = start;
          while (t < end - 1 && !(flags[t] & F_ALPHA)) t++;
          if (flags[t] & F_SPEECH && flags[t] & F_ALPHA) sp[i]++;
        }
        if (fd[i] < 0) {
          fd[i] = d; fs[i] = start; fe[i] = end; so[i] = spec;
        }
        if (fam === FAM_W || fam === FAM_L) {
          for (let t = start; t < end; t++) {
            if (flags[t] & (F_CAPMID | F_PROPN)) { cm[i]++; break; }
          }
        }
      });
    });
  }

  // ---- candidate generator + book-level scores + pool selection -----------------------------
  prefilterAndPool() {
    this.progress("count", 1);
    this.progress("prefilter", 0);
    const { bg, n, opts } = this;
    const minBooks = Math.min(n, opts.minBooks);
    const p = opts.params;
    const x = new Float64Array(n);
    const totalE = this.E.reduce((a, b) => a + b, 0);
    const cand: number[] = [];
    const nameFlag: boolean[] = [];
    const bookScores: { ratio: number; blatt: number; blattW: number; lcb: number; margin: number; bookauc: number; booksWith: number; zproxy: number; cin: number; cinOk: boolean; cinCov: number; cinMed: number }[] = [];
    const N = bg.header.nTokens;
    for (let i = 0; i < bg.size; i++) {
      if ((i & 0x1ffff) === 0) this.progress("prefilter", (0.6 * i) / bg.size);
      let tot = 0, bw = 0;
      for (let d = 0; d < n; d++) {
        const c = this.counts[d][i];
        tot += c;
        if (c) bw++;
      }
      if (tot < opts.minCount || bw < minBooks) continue;
      const mu = bg.C[i] / N;
      if (tot / totalE < opts.minRatio * mu) continue;
      const spec = this.specOf[i];
      const fam = specFamily(spec);
      const key = patternKey(this.docs[this.firstDoc[i]], spec, this.firstStart[i], this.firstEnd[i]);
      // names: a proper-noun slot, or words mostly capitalised mid-sentence (tagger misses)
      const isName = keyHasPropn(key) || ((fam === FAM_W || fam === FAM_L) && this.capMid[i] > opts.maxCapShare * tot);
      for (let d = 0; d < n; d++) x[d] = this.counts[d][i];
      const s = bookLevelScores({ x, E: this.E, mu, kb: bg.kb(i) }, p, fam === FAM_W, isName);
      nameFlag.push(isName);
      const rateA = tot / totalE;
      const zproxy = 1 - Math.exp(-rateA * this.L) - bg.Dc[i] / Math.max(1, bg.header.nChunks);
      const cb = cinnamonBook(x, this.E, bg.C[i], N, opts.cinnamon, this.unitOf);
      // punctuation-only patterns rare in the background are transcription artefacts (nested
      // quotes, bracket styles), not habits; common marks (";", "—", ", —") stay eligible
      if (cb.ok && isPunctOnly(key) && mu < opts.punctMinBgRate) cb.ok = false;
      cand.push(i);
      // bare numbers (footnote marks, prices, chapter numbers) are not habits
      const numeric = /^W:[\d.,]+$/.test(key);
      bookScores.push({ ...s, zproxy, cin: cb.ok && !isName && !numeric ? cb.robust : -Infinity, cinOk: cb.ok, cinCov: cb.coverage, cinMed: cb.medianRate });
    }
    // sub-pattern explanation (closed-pattern rule): P is explained by a sub-pattern S when
    // its pooled rate ratio is not at least minLift × that of S.
    const candPos = new Int32Array(bg.size).fill(-1);
    cand.forEach((i, j) => (candPos[i] = j));
    const lr = (i: number) => {
      let t = 0;
      for (let d = 0; d < n; d++) t += this.counts[d][i];
      return Math.log((t + 0.5) / ((bg.C[i] / N) * totalE + 0.5));
    };
    const logLift = Math.log(opts.minLift);
    const explainJ = new Int32Array(cand.length).fill(-1); // −1 none, −2 by a non-candidate
    for (let j = 0; j < cand.length; j++) {
      if ((j & 0x3fff) === 0) this.progress("prefilter", 0.6 + (0.4 * j) / cand.length);
      const i = cand[j];
      const subs = this.subPatterns(i);
      if (!subs.length) continue;
      const li = bookScores[j].ratio;
      let best = -1, bestLift = Infinity;
      for (const sIdx of subs) {
        const lift = li - lr(sIdx);
        if (lift < logLift && lift < bestLift) { best = sIdx; bestLift = lift; }
      }
      if (best >= 0) explainJ[j] = candPos[best] >= 0 ? candPos[best] : -2;
    }
    // pool = union of the top of each cheap ranking (our rankings skip explained patterns)
    const budget = opts.candidateBudget;
    const chosen = new Set<number>();
    const rankings: ("lcb" | "margin" | "bookauc" | "ratio" | "blatt" | "blattW" | "zproxy" | "cin")[] = ["lcb", "margin", "bookauc", "ratio", "blatt", "blattW", "zproxy", "cin"];
    const per = Math.ceil(budget / rankings.length);
    const order = cand.map((_, j) => j);
    for (const r of rankings) {
      const skipExplained = r === "lcb" || r === "margin" || r === "bookauc";
      order.sort((a, b) => bookScores[b][r] - bookScores[a][r] || bookScores[b].lcb - bookScores[a].lcb);
      let taken = 0;
      for (const j of order) {
        if (taken >= per) break;
        if (!Number.isFinite(bookScores[j][r])) break;
        if (skipExplained && explainJ[j] !== -1) continue;
        if (!chosen.has(j)) chosen.add(j);
        taken++;
      }
    }
    // explaining roots join the pool
    for (const j of [...chosen]) {
      let k = explainJ[j];
      while (k >= 0 && !chosen.has(k)) { chosen.add(k); k = explainJ[k]; }
    }
    const sel = [...chosen].sort((a, b) => a - b);
    this.pool = sel.map((j) => cand[j]);
    this.poolOf = new Int32Array(bg.size).fill(-1);
    this.pool.forEach((i, s) => (this.poolOf[i] = s));
    const P = this.pool.length;
    for (const v of VARIANTS) this.scores[v] = new Float64Array(P);
    this.isSubject = new Uint8Array(P);
    this.diag = {
      minBookAuc: new Float64Array(P), kw: new Float64Array(P), booksWith: new Float64Array(P),
      ratio: new Float64Array(P),
    };
    this.keys = new Array(P);
    this.isName = new Uint8Array(P);
    this.explainedBy = new Int32Array(P).fill(-1);
    this.cinRobust = new Float64Array(P);
    this.cinOk = new Uint8Array(P);
    this.cinCoverage = new Float64Array(P);
    this.cinMedianRate = new Float64Array(P);
    sel.forEach((j, s) => {
      this.cinRobust[s] = bookScores[j].cin;
      this.cinOk[s] = bookScores[j].cinOk && Number.isFinite(bookScores[j].cin) ? 1 : 0;
      this.cinCoverage[s] = bookScores[j].cinCov;
      this.cinMedianRate[s] = bookScores[j].cinMed;
      this.isName[s] = nameFlag[j] ? 1 : 0;
      const e = explainJ[j];
      this.explainedBy[s] = e === -1 ? -1 : e === -2 ? -2 : this.poolOf[cand[e]];
      const b = bookScores[j];
      this.scores.ratio[s] = b.ratio;
      this.scores.blatt[s] = b.blatt;
      this.scores.blattW[s] = b.blattW;
      this.scores.lcb[s] = b.lcb;
      this.scores.margin[s] = b.margin;
      this.scores.bookauc[s] = b.bookauc;
      this.diag!.booksWith[s] = b.booksWith;
      this.diag!.ratio[s] = b.ratio;
      const i = cand[j];
      this.keys[s] = patternKey(this.docs[this.firstDoc[i]], this.specOf[i], this.firstStart[i], this.firstEnd[i]);
    });
    this.timings.candidates = cand.length;
  }

  // ---- pass 2: chunk counts for pool patterns ---------------------------------------------
  chunkPass() {
    const L = this.L;
    const base = new Int32Array(this.n + 1);
    const cdoc: number[] = [], ce: number[] = [];
    this.docs.forEach((doc, d) => {
      base[d] = cdoc.length;
      const full = Math.floor(doc.exposure / L);
      if (full === 0) {
        cdoc.push(d);
        ce.push(Math.max(1, doc.exposure));
      } else {
        for (let c = 0; c < full; c++) {
          cdoc.push(d);
          ce.push(L);
        }
      }
    });
    base[this.n] = cdoc.length;
    this.chunkBase = base;
    this.chunkDoc = Int32Array.from(cdoc);
    this.chunkE = Float64Array.from(ce);
    const T = (this.nChunks = cdoc.length);
    const P = this.pool.length;
    const cc = (this.chunkCounts = new Uint16Array(P * T));
    const bg = this.bg, poolOf = this.poolOf, lat = bg.header.lattice;
    this.progress("prefilter", 1);
    this.docs.forEach((doc, d) => {
      this.progress("chunks", d / this.n);
      const full = Math.floor(doc.exposure / L);
      const b0 = base[d];
      const widx = doc.widx;
      enumerate(doc, lat, (h1, h2, _spec, start) => {
        const i = bg.lookup(h1, h2);
        if (i < 0) return;
        const s = poolOf[i];
        if (s < 0) return;
        let c = 0;
        if (full > 0) {
          c = Math.floor(widx[start] / L);
          if (c >= full) return;
        }
        const k = s * T + b0 + c;
        if (cc[k] < 65535) cc[k]++;
      });
    });
  }

  scoreChunks() {
    const P = this.pool.length, T = this.nChunks;
    const bg = this.bg, p = this.opts.params;
    const cc = this.chunkCounts!;
    const book = this.chunkDoc, e = this.chunkE;
    const nc = Math.max(1, bg.header.nChunks);
    const mu0 = 1 / bg.header.nTokens;
    this.perBookAuc = new Array(P);
    this.topic = new Float64Array(P);
    this.nounKbOf = new Float64Array(P).fill(Infinity);
    this.presenceRatio = new Float64Array(P);
    this.progress("chunks", 1);
    for (let s = 0; s < P; s++) {
      if (s % 2000 === 0) this.progress("score", s / P);
      const i = this.pool[s];
      const y = cc.subarray(s * T, (s + 1) * T);
      const r = chunkLevelScores(
        { y, book, e, nBooks: this.n, L: this.L, mu: bg.C[i] * mu0, kc: bg.kc(i), dfBg: bg.Dc[i] / nc },
        p,
      );
      this.scores.zeta[s] = r.zeta;
      this.scores.chunkauc[s] = r.chunkauc;
      const gate = p.miaGate === "none" ? 1 : p.miaGate === "lcb" ? this.scores.lcb[s] : this.scores.margin[s];
      this.scores.mia[s] = miaScore(r.chunkauc, r.kw, gate, p);
      this.scores.miab[s] = miabScore(this.scores.bookauc[s], r.kw, this.scores.margin[s], p);
      this.scores.hybrid[s] = this.isFrequent(s) ? this.scores.mia[s] : this.scores.miab[s];
      this.scores.fingerprint[s] = this.scores.hybrid[s];
      // topic penalty: scene clumping in the author's books + background burstiness of nouns
      const bookRate = this.counts.map((c, d) => c[i] / this.E[d]);
      const pr = chunkPresence(y, book, e, bookRate);
      this.presenceRatio[s] = (pr.presence + 5) / (pr.expected + 5);
      let tot = 0;
      for (let d = 0; d < this.n; d++) tot += this.counts[d][i];
      const nk = this.nounKb(i);
      this.nounKbOf[s] = nk;
      this.topic[s] = topicPenalty(pr.presence, pr.expected, nk, bg.C[i], Number.isFinite(nk), this.opts.cinnamon, this.speech[i] / Math.max(1, tot), this.hasNoun(i));
      const plain = this.cinOk[s]
        ? cinnamonScore({ robust: this.cinRobust[s], coverage: this.cinCoverage[s], medianRate: this.cinMedianRate[s], ok: true }, r.kw, this.opts.cinnamon)
        : -Infinity;
      // v5: recurring subject matter is ranked in its own list, without the topic penalty
      const subj = this.opts.subjectSplit && this.cinOk[s] && this.subjectWordOf(i) !== null;
      this.isSubject[s] = subj ? 1 : 0;
      if (subj) this.topic[s] = 0;
      this.scores.cinnamon[s] = plain - this.topic[s];
      this.scores.habits[s] = subj ? -Infinity : this.scores.cinnamon[s];
      this.scores.subject[s] = subj ? plain : -Infinity;
      this.diag!.minBookAuc[s] = r.minBookAuc;
      this.diag!.kw[s] = r.kw;
      this.perBookAuc[s] = r.perBook;
    }
  }

  /**
   * Phrases inherit the topic penalty of their noun words ("trail." and "tracks of" are as
   * topical as "trail" and "tracks"): topic = max(own, noun sub-words in the pool).
   */
  inheritTopic(): void {
    const P = this.pool.length;
    const own = Float64Array.from(this.topic);
    for (let s = 0; s < P; s++) {
      const fam = this.keys[s][0];
      if (fam === "W" || fam === "S") continue;
      let t = own[s];
      for (const i of this.subPatterns(this.pool[s])) {
        const q = this.poolOf[i];
        if (q < 0 || this.keys[q][0] !== "W" || !this.nounOnly(i)) continue;
        t = Math.max(t, own[q]);
      }
      if (t > own[s] && Number.isFinite(this.scores.cinnamon[s])) this.scores.cinnamon[s] -= t - own[s];
      this.topic[s] = t;
    }
  }

  /** Pool slots ranked by a variant (finite scores only), ties broken by LCB. */
  rank(variant: Variant): number[] {
    if (variant === "hybrid" || variant === "fingerprint") return this.rankHybrid();
    const sc = this.scores[variant];
    const lcb = this.scores.lcb;
    const idx: number[] = [];
    // classical keyness baselines (raw ratio, Zeta) have no name filter
    const baseline = variant === "ratio" || variant === "zeta" || variant === "blatt" || variant === "blattW";
    const filterNames = !this.opts.allowPropn && variant !== "ratio" && variant !== "zeta";
    for (let s = 0; s < this.pool.length; s++) {
      if (!Number.isFinite(sc[s])) continue;
      if (filterNames && this.isName[s]) continue;
      // the cinnamon ranking keeps explained patterns: its representatives are maximal forms
      if (!baseline && !isCinnamonLike(variant) && this.explainedBy[s] !== -1) continue;
      if (!this.opts.families.includes(this.keys[s][0])) continue;
      idx.push(s);
    }
    idx.sort((a, b) => sc[b] - sc[a] || lcb[b] - lcb[a]);
    return idx;
  }

  /** Background rate band of a pool slot: frequent patterns can be attacked in a chunk. */
  isFrequent(s: number): boolean {
    return this.bg.C[this.pool[s]] / this.bg.header.nTokens >= this.opts.bandRate;
  }

  /**
   * Hybrid ranking: frequent patterns (background rate ≥ bandRate) ranked by the chunk-level
   * MIA score, rare ones by the book-level miab score, interleaved one by one.
   */
  private rankHybrid(): number[] {
    const f = this.rank("mia").filter((s) => this.isFrequent(s));
    const r = this.rank("miab").filter((s) => !this.isFrequent(s));
    const out: number[] = [];
    for (let i = 0; i < Math.max(f.length, r.length); i++) {
      if (i < f.length) out.push(f[i]);
      if (i < r.length) out.push(r[i]);
    }
    return out;
  }

  // ---- pass 3: occurrences of selected patterns ----------------------------------------------
  collectOccurrences(slots: Iterable<number>, perDocCapOf?: (slot: number) => number, onDoc?: (done: number, total: number) => void): void {
    const want = new Set<number>();
    for (const s of slots) if (!this.occ.has(s)) want.add(s);
    if (!want.size) return;
    const defCap = Math.max(20, Math.ceil(this.opts.occCap / this.n));
    const capOf = new Map<number, number>();
    for (const s of want) { const c = perDocCapOf ? perDocCapOf(s) : defCap; capOf.set(s, c); this.occCapUsed.set(s, c); }
    const acc = new Map<number, { d: number[]; s: number[]; e: number[]; perDoc: number }>();
    for (const s of want) acc.set(s, { d: [], s: [], e: [], perDoc: 0 });
    const bg = this.bg, lat = bg.header.lattice;
    this.docs.forEach((doc, d) => {
      onDoc?.(d, this.n);
      for (const a of acc.values()) a.perDoc = 0;
      // keep an even spread within the book: count first, then sample every k-th
      const tot = new Map<number, number>();
      for (const s of want) tot.set(s, this.counts[d][this.pool[s]]);
      const seen = new Map<number, number>();
      enumerate(doc, lat, (h1, h2, _spec, start, end) => {
        const i = bg.lookup(h1, h2);
        if (i < 0) return;
        const s = this.poolOf[i];
        if (s < 0 || !want.has(s)) return;
        const a = acc.get(s)!;
        const k = seen.get(s) ?? 0;
        seen.set(s, k + 1);
        const t = tot.get(s)!;
        const perDocCap = capOf.get(s)!;
        const step = t > perDocCap ? t / perDocCap : 1;
        if (Math.floor(k / step) !== Math.floor((k + 1) / step) || step === 1) {
          if (a.perDoc >= perDocCap) return;
          a.perDoc++;
          a.d.push(d); a.s.push(start); a.e.push(end);
        }
      });
    });
    for (const [s, a] of acc) {
      this.occ.set(s, { doc: Int32Array.from(a.d), start: Int32Array.from(a.s), end: Int32Array.from(a.e) });
    }
  }

  /**
   * Background indices of the sub-patterns of pattern i that generalise it in the same view:
   * contiguous sub-n-grams (abstract or all-literal for A; literal for L) and the anchors (and
   * their sub-n-grams) of a gapped template.
   */
  subPatterns(i: number): number[] {
    const spec = this.specOf[i];
    const fam = specFamily(spec);
    if (fam === FAM_W || fam === FAM_S) return [];
    const doc = this.docs[this.firstDoc[i]];
    const st = this.firstStart[i], en = this.firstEnd[i];
    const a = specA(spec), b = specB(spec);
    const out: number[] = [];
    enumerate(doc, this.bg.header.lattice, (h1, h2, sp, s, e) => {
      if (e > en || (s === st && e === en)) return;
      const f = sp & 15;
      if (f === FAM_G || f === FAM_S) return;
      if (fam === FAM_G) {
        if (f !== FAM_W && f !== FAM_L) return;
        if (!((s >= st && e <= st + a) || (s >= en - b && e <= en))) return;
      } else if (fam === FAM_L) {
        if (f !== FAM_L && f !== FAM_W) return;
      } else if (f !== FAM_A) {
        for (let t = s; t < e; t++) if (!(doc.flags[t] & F_FUNC)) return;
      }
      const k = this.bg.lookup(h1, h2);
      if (k >= 0) out.push(k);
    }, st, en);
    return out;
  }

  /**
   * Background burstiness of a pattern's nouns: the smallest Gamma shape kb among its content
   * nouns as single words with ≥ 25 background hits (a phrase like "the forecastle," is as genre-
   * bound as "forecastle"). ∞ when it has no such noun.
   */
  nounKb(i: number): number {
    const doc = this.docs[this.firstDoc[i]];
    let kb = Infinity;
    for (let t = this.firstStart[i]; t < this.firstEnd[i]; t++) {
      if (doc.flags[t] & (F_FUNC | F_BOUND) || doc.pos[t] !== POS_NOUN || this.spared(doc.lit[t])) continue;
      const [h1, h2] = wordHashes(doc.lit[t]);
      const k = this.bg.lookup(h1, h2);
      if (k >= 0 && this.bg.C[k] >= 25) kb = Math.min(kb, this.bg.kb(k));
    }
    return kb;
  }

  /** True when pattern i (first occurrence) has a content noun. */
  hasNoun(i: number): boolean {
    const doc = this.docs[this.firstDoc[i]];
    for (let t = this.firstStart[i]; t < this.firstEnd[i]; t++) {
      if (doc.flags[t] & (F_FUNC | F_BOUND)) continue;
      if (doc.pos[t] === POS_NOUN && !this.spared(doc.lit[t])) return true;
    }
    return false;
  }

  /** v5: abstract nouns and rare synonyms (WordNet) are word choice: no topic penalty. */
  private spared(sym: number): boolean {
    return this.opts.cinnamon.spareAbstract && lexClass(symbols.str[sym], true) === "abstract";
  }

  /**
   * v5: the topical word of a subject-matter pattern, or null. Subject matter = exactly one
   * content word, given literally (no class slots or gaps), whose WordNet main sense is a thing,
   * being, place or group, and which carries the lift itself (the word alone is used ≥
   * subjectMinWordLift× as often as in the background): "hoofs", "tracks of", "the sailor", but
   * not "hand upon" (the lift is the construction's) nor "edifice" (a rare synonym: word choice).
   */
  subjectWord(slots: Slot[], doc: Doc, posOf: (j: number) => number): string | null {
    let w: string | null = null, p = -1;
    for (let j = 0; j < slots.length; j++) {
      const sl = slots[j];
      if (sl.k !== "lit") return null;
      const str = symbols.str[sl.sym];
      if (str === BOUNDARY || !/\p{L}/u.test(str) || FUNCTION_WORDS.has(str)) continue;
      if (w !== null) return null;
      w = str;
      p = posOf(j);
    }
    if (w === null || p < 0 || doc.flags[p] & (F_PROPN | F_CAPMID)) return null;
    if (lexClass(w, this.mostlyNoun(doc.lit[p])) !== "topical") return null;
    return this.wordCarriesLift(w) ? w : null;
  }

  /** subjectWord of pool pattern i (its first occurrence). */
  subjectWordOf(i: number): string | null {
    const doc = this.docs[this.firstDoc[i]];
    const slots = templateOf(doc, this.specOf[i], this.firstStart[i], this.firstEnd[i]);
    if (!slots) return null;
    return this.subjectWord(slots, doc, (j) => this.firstStart[i] + j);
  }

  /** subjectWord of a template (its first match). */
  subjectWordOfTemplate(t: Template): string | null {
    const o = t.occ[0];
    if (!o) return null;
    return this.subjectWord(t.slots, this.docs[o.doc], (j) => slotPosition(t.slots, o, j));
  }

  private nounShareOf: Map<number, number> | null = null;

  /** True when the author's texts tag this word as a noun at least half the time. */
  mostlyNoun(sym: number): boolean {
    if (!this.nounShareOf) {
      const noun = new Map<number, number>(), all = new Map<number, number>();
      for (const d of this.docs) {
        for (let t = 0; t < d.n; t++) {
          if (d.flags[t] & (F_FUNC | F_BOUND)) continue;
          const s = d.lit[t];
          all.set(s, (all.get(s) ?? 0) + 1);
          if (d.pos[t] === POS_NOUN) noun.set(s, (noun.get(s) ?? 0) + 1);
        }
      }
      this.nounShareOf = new Map([...all].map(([s, n]) => [s, (noun.get(s) ?? 0) / n]));
    }
    return (this.nounShareOf.get(sym) ?? 0) >= 0.5;
  }

  private wordCarriesLift(w: string): boolean {
    let ok = this.wordLiftCache.get(w);
    if (ok === undefined) {
      const c = this.wordCounts(w);
      const totalE = this.E.reduce((a, b) => a + b, 0);
      ok = c.author / totalE >= this.opts.subjectMinWordLift * ((c.bg + 0.5) / this.bg.header.nTokens);
      this.wordLiftCache.set(w, ok);
    }
    return ok;
  }

  /** True when every content token of pattern i (first occurrence) is a noun. */
  nounOnly(i: number): boolean {
    const doc = this.docs[this.firstDoc[i]];
    let any = false;
    for (let t = this.firstStart[i]; t < this.firstEnd[i]; t++) {
      if (doc.flags[t] & (F_FUNC | F_BOUND)) continue;
      if (doc.pos[t] !== POS_NOUN) return false;
      any = true;
    }
    return any;
  }

  /** Root of the explanation chain of a pool slot (itself if unexplained). */
  explanationRoot(s: number): number {
    let r = s;
    for (let guard = 0; guard < 16 && this.explainedBy[r] >= 0; guard++) r = this.explainedBy[r];
    return r;
  }

  /**
   * Every occurrence (up to `cap` per pattern) of the given pool slots, aligned for template
   * extension; one pass over the texts.
   */
  fullOccurrences(slots: number[], cap = 40000): Map<number, TOcc[]> {
    const want = new Map<number, TOcc[]>();
    // the clustering sample is complete when no book exceeded its per-book cap: reuse it
    for (const s of slots) {
      if (this.occFull.has(s)) continue;
      const o = this.occ.get(s);
      const i = this.pool[s];
      const perDocCap = this.occCapUsed.get(s) ?? 0;
      if (o && this.counts.every((c) => c[i] <= perDocCap)) {
        const spec = this.specOf[i];
        const list: TOcc[] = [];
        for (let j = 0; j < o.doc.length; j++) list.push(toTOcc(o.doc[j], spec, o.start[j], o.end[j]));
        this.occFull.set(s, list);
        continue;
      }
      want.set(s, []);
    }
    if (want.size) {
      const bg = this.bg, lat = bg.header.lattice;
      this.docs.forEach((doc, d) => {
        enumerate(doc, lat, (h1, h2, spec, start, end) => {
          const i = bg.lookup(h1, h2);
          if (i < 0) return;
          const sl = this.poolOf[i];
          if (sl < 0) return;
          const a = want.get(sl);
          if (!a || a.length >= cap) return;
          a.push(toTOcc(d, spec, start, end));
        });
      });
      for (const [k, v] of want) this.occFull.set(k, v);
    }
    const out = new Map<number, TOcc[]>();
    for (const s of slots) out.set(s, this.occFull.get(s)!);
    return out;
  }

  /** Extension context for maximal templates. */
  extendContext(): ExtendContext {
    return {
      docs: this.docs, bg: this.bg, E: this.E, L: this.L, cp: this.opts.cinnamon, unitOf: this.unitOf,
      minShare: this.opts.extendMinShare, maxLen: this.opts.extendMaxLen, maxSteps: 6,
      punctMinBgRate: this.opts.punctMinBgRate,
    };
  }

  /**
   * Cinnamon clusters with maximal representatives: each cluster head is extended to its most
   * specific readable template (see extend.ts); clusters reaching the same template merge.
   */
  cinnamonClusters(k = this.opts.topK, list: "habits" | "subject" | "cinnamon" = this.opts.subjectSplit ? "habits" : "cinnamon"): CinnamonCluster[] {
    const subjectList = list === "subject";
    const clusters = this.cluster(list, Math.ceil(k * 1.6));
    const heads = clusters.map((c) => c.head);
    const occ = this.fullOccurrences(heads);
    const ctx = this.extendContext();
    const ext: CinnamonCluster[] = [];
    const byKey = new Map<string, CinnamonCluster>();
    clusters.forEach((c, ci) => {
      this.progress("report", 0.1 + 0.5 * (ci / clusters.length));
      const h = c.head;
      const i = this.pool[h];
      const doc = this.docs[this.firstDoc[i]];
      const slots = templateOf(doc, this.specOf[i], this.firstStart[i], this.firstEnd[i]);
      let res: CinnamonCluster;
      const seedBg = { count: this.bg.C[i], books: this.bg.Db[i], kb: this.nounKb(i) };
      const hOcc = occ.get(h)!;
      if (!slots || this.opts.extendMaxLen <= 0) {
        res = { cluster: c, template: null, stats: null, steps: [], key: this.keys[h], occ: hOcc, score: this.scores.cinnamon[h], speechShare: 0, variants: [], dialect: false };
      } else {
        const seed: Template = { slots, occ: hOcc };
        const e = extendTemplate(ctx, seed, seedBg);
        const inherited = this.topic[h];
        if (subjectList) { e.st.cin += e.st.topic; e.st.topic = 0; }
        else if (e.st.topic < inherited) { e.st.cin -= inherited - e.st.topic; e.st.topic = inherited; }
        const key = e.steps.length ? templateKey(e.t.slots) : this.keys[h];
        res = { cluster: c, template: e.t, stats: e.st, steps: e.steps, key, occ: e.t.occ, score: e.st.cin, speechShare: 0, variants: [], dialect: false };
      }
      // same template, or ≥ 50 % of its matches inside an earlier template: one habit
      let prev = byKey.get(res.key);
      if (!prev && res.template) prev = ext.find((q) => q.template && templateOverlap(res.template!.occ, q.template.occ) >= 0.5);
      if (prev) { prev.cluster.members.push(...c.members); return; }
      byKey.set(res.key, res);
      ext.push(res);
    });
    // display grouping (v4): greedy against group heads only; numbers from the union of matches
    const kindOf = (r: CinnamonCluster): GroupKind => {
      if (!r.template) return "habit";
      const ns = this.nonStandard(r.template);
      // eye-dialect: elided spellings ('im, ridin') wherever they occur, or rare non-standard
      // spellings (thet, mebbe; not slew or anymore, standard words) used mostly in characters' speech
      if (ns === "elided" || (ns === "rare" && r.speechShare >= this.opts.dialectSpeech)) return "dialect";
      if (this.spelling(r.template)) return "orthography";
      if (this.opts.subjectSplit && this.subjectWordOfTemplate(r.template) !== null) return "subject";
      return "habit";
    };
    for (const r of ext) {
      r.speechShare = speechShare(this.docs, r.occ);
      r.kind = kindOf(r);
      r.dialect = r.kind === "dialect";
    }
    // each list keeps its own kind: a habit grown into subject matter (or the reverse) leaves it
    // (dialect and spelling stay habits even when their word is topical: 'cos, mate)
    const own = ext.filter((r) => list === "cinnamon" || (subjectList ? r.kind === "subject" : r.kind !== "subject"));
    ext.length = 0;
    ext.push(...own);
    ext.sort((x, y) => y.score - x.score);
    const items: GreedyItem[] = ext.map((r) => ({ sig: r.template ? variantSignature(r.template.slots) : null, kind: r.kind!, occ: r.occ }));
    const groups = groupGreedy(items);
    const N = this.bg.header.nTokens;
    const out: CinnamonCluster[] = [];
    for (const g of groups) {
      const members = g.map((j) => ext[j]);
      const head = members[0];
      if (members.length === 1 || !head.template) {
        out.push({ ...head, variants: [] });
        continue;
      }
      // representative: dialect and spelling show their most distinctive member (the head); a
      // habit's variants show the most frequent plain form ("trail", not "trail.")
      let rep = head;
      if (!isFamilyKind(head.kind!)) {
        rep = [...members].filter((m) => m.template).sort((x, y) => y.occ.length - x.occ.length)[0];
      }
      // union of matches; background count = Σ members' counts, each weighted by the share of its
      // matches not already covered by earlier members (overlapping renderings are not double counted)
      const lists: TOcc[][] = [];
      let bgCount = 0, bgBooks = 0, nounOnly = true, kb = Infinity, hasNoun = false;
      for (const m of members) {
        const covered = lists.length ? nearOverlap(m.occ, unionOccurrences(lists), 0) : 0;
        const mb = m.stats ? m.stats.bgCount : this.bg.C[this.pool[m.cluster.head]];
        bgCount += mb * (1 - covered);
        bgBooks = Math.max(bgBooks, m.stats ? m.stats.bgBooks : this.bg.Db[this.pool[m.cluster.head]]);
        lists.push(m.occ);
        const i = this.pool[m.cluster.head];
        nounOnly = nounOnly && this.nounOnly(i);
        hasNoun = hasNoun || this.hasNoun(i);
        kb = Math.min(kb, this.nounKb(i));

      }
      const occ = unionOccurrences(lists);
      const st = occStats(this.extendContext(), occ, rep.template!.slots, bgCount, false, bgBooks, kb, Number.isFinite(kb), hasNoun);
      if (subjectList) { st.cin += st.topic; st.topic = 0; }
      // rank: a habit by its union; a family (dialect, spelling) is as notable as its best
      // member, since its weaker forms dilute the union lift the entry displays. Floors use the union.
      const score = !isFamilyKind(head.kind!) ? st.cin : Math.max(st.cin, head.score);
      out.push({
        ...rep, kind: head.kind, dialect: head.kind === "dialect",
        stats: st, occ, score, speechShare: speechShare(this.docs, occ),
        cluster: { ...rep.cluster, members: [...new Set(members.flatMap((m) => m.cluster.members))] },
        variants: members.map((m) => ({ key: m.key, rendering: renderKey(m.key), count: m.occ.length, note: m.kind === "orthography" ? this.spellingNote(m.template!) : undefined })),
      });
    }
    out.sort((a, b) => b.score - a.score);
    // display floor on each entry's own (union) numbers
    const floor = Math.log(this.opts.displayMinLift);
    const lifts = (c: CinnamonCluster) => {
      const robust = c.stats ? c.stats.robust : this.cinRobust[c.cluster.head];
      const i = this.pool[c.cluster.head];
      const typ = c.stats ? typicalLift(c.stats.counts, this.E, c.stats.bgCount, N, this.unitOf) : typicalLift(this.bookCounts(c.cluster.head), this.E, this.bg.C[i], N, this.unitOf);
      return { robust, typ };
    };
    const kept = out.filter((c) => {
      if (!Number.isFinite(c.score)) return false;
      const { robust, typ } = lifts(c);
      return robust >= floor && typ >= this.opts.displayMinTypical;
    });
    // an author close to the background (Leiber against mid-century fiction) may have few habits
    // above the floors: fill up to displayMinEntries with weaker ones, marked, after the strong
    if (!subjectList && kept.length < this.opts.displayMinEntries) {
      const have = new Set(kept);
      for (const c of out) {
        if (kept.length >= this.opts.displayMinEntries) break;
        if (have.has(c) || !Number.isFinite(c.score)) continue;
        const { robust, typ } = lifts(c);
        if (robust >= Math.log(this.opts.weakMinLift) && typ >= this.opts.weakMinTypical) { c.weak = true; kept.push(c); }
      }
    }
    // spelling preferences are usually the publisher's: below the first `orthographyAfter` other
    // entries unless their typical-book lift is extreme
    const others = kept.filter((c) => c.kind !== "orthography");
    const cap = others.length ? others[Math.min(others.length, this.opts.orthographyAfter) - 1].score - 1e-6 : Infinity;
    for (const c of kept) {
      if (c.kind !== "orthography") continue;
      const typ = c.stats ? typicalLift(c.stats.counts, this.E, c.stats.bgCount, N, this.unitOf) : 0;
      if (typ < this.opts.orthographyExtreme) c.score = Math.min(c.score, cap);
    }
    kept.sort((a, b) => Number(!!a.weak) - Number(!!b.weak) || b.score - a.score); // weaker fill-ins last
    const res = kept.slice(0, k);
    if (subjectList) this.lastSubject = res;
    else this.lastCinnamon = res;
    this.progress("report", 0.7);
    return res;
  }

  /**
   * A spelling choice: a content word with a US/UK or archaic alternate that is common in the
   * background too (both ≥ 20 hits, the alternate ≥ 25 % of the pair), which the author prefers.
   */
  spelling(t: Template): { w: string; alt: string; author: number; authorAlt: number; bg: number; bgAlt: number } | null {
    for (const s of t.slots) {
      if (s.k !== "lit") continue;
      const w = symbols.str[s.sym];
      if (!/^\p{L}+$/u.test(w) || FUNCTION_WORDS.has(w) && !["toward", "towards", "among", "amongst", "while", "whilst"].includes(w)) continue;
      const own = this.wordCounts(w);
      for (const alt of spellingAlternates(w)) {
        if (alt.includes(" ")) continue;
        const other = this.wordCounts(alt);
        if (own.bg < 20 || other.bg < 20 || other.bg < 0.25 * (own.bg + other.bg)) continue;
        if (own.author < 4 * Math.max(1, other.author)) continue; // a clear preference
        return { w, alt, author: own.author, authorAlt: other.author, bg: own.bg, bgAlt: other.bg };
      }
    }
    return null;
  }

  spellingNote(t: Template): string | undefined {
    const sp = this.spelling(t);
    return sp ? `${sp.w} ${sp.author} vs ${sp.alt} ${sp.authorAlt} (background ${sp.bg} vs ${sp.bgAlt})` : undefined;
  }

  /** Author and background counts of a single word. */
  wordCounts(w: string): { author: number; bg: number } {
    const [h1, h2] = wordHashes(symbols.id(w));
    const i = this.bg.lookup(h1, h2);
    if (i < 0) return { author: 0, bg: 0 };
    let a = 0;
    for (const c of this.counts) a += c[i];
    return { author: a, bg: this.bg.C[i] };
  }

  /**
   * "elided" for a form like 'tis / ridin', "rare" for a non-standard word rare in the background
   * (thet, mebbe), else "" (wordDialectClass).
   */
  nonStandard(t: Template): "" | "elided" | "rare" {
    const o = t.occ[0];
    if (!o) return "";
    let rare = false;
    const d = this.docs[o.doc];
    for (let i = 0; i < t.slots.length; i++) {
      const s = t.slots[i];
      if (s.k !== "lit") continue;
      const w = symbols.str[s.sym];
      if (!/\p{L}/u.test(w)) continue;
      if (isElided(w)) return "elided";
      const p = slotPosition(t.slots, o, i);
      if (p < 0) continue;
      let c = -1;
      enumerate(d, this.bg.header.lattice, (h1, h2, spec, a, b) => {
        if (a === p && b === p + 1 && (spec & 15) === FAM_W) { const k2 = this.bg.lookup(h1, h2); c = k2 >= 0 ? this.bg.C[k2] : 0; }
      }, p, p + 1);
      if (c >= 0 && wordDialectClass(w, c / this.bg.header.nTokens, this.opts.dialectBgRate) === "rare") rare = true;
    }
    return rare ? "rare" : "";
  }

  /**
   * Collect occurrences for the clustering scans of several rankings in one pass. Cinnamon
   * patterns (rare-ish) are collected completely up to 2500 per book, so template extension
   * needs no second pass.
   */
  prefetch(variants: readonly Variant[], k = this.opts.topK, kFor: Partial<Record<Variant, number>> = {}, onDoc?: (done: number, total: number) => void): void {
    const want = new Set<number>();
    const cin = new Set<number>();
    for (const v of variants) {
      const kv = kFor[v] ?? k;
      for (const s of this.rank(v).slice(0, Math.max(kv * this.opts.clusterScan, kv))) {
        want.add(s);
        if (isCinnamonLike(v)) cin.add(s);
      }
    }
    const def = Math.max(20, Math.ceil(this.opts.occCap / this.n));
    this.collectOccurrences(want, (s) => (cin.has(s) ? Math.max(def, 2500) : def), onDoc);
  }

  // ---- redundancy clustering ---------------------------------------------------------------
  cluster(variant: Variant, k = this.opts.topK): Cluster[] {
    const ranking = this.rank(variant);
    // scan the ranking until k clusters exist and at least k·clusterScan patterns were seen
    const minScan = Math.max(k * this.opts.clusterScan, k);
    const maxScan = Math.max(minScan, this.opts.clusterScanMax);
    const inScan = new Set<number>();
    type C = Cluster & { union: Intervals[]; anchor: number };
    const clusters: C[] = [];
    const byAnchor = new Map<number, C>();
    // subsumption: patterns sharing a distinctive literal sub-pattern (a W/L pattern with rate
    // ratio ≥ subsumeRatio, e.g. "upon" in "of NOUN upon" and "NOUN upon the NOUN.") are one
    // habit; the most general such anchor is the group key.
    const logSub = Math.log(this.opts.subsumeRatio);
    const isAnchor = (t: number) => (this.keys[t][0] === "W" || this.keys[t][0] === "L") && this.diag!.ratio[t] >= logSub && !this.isName[t];
    const anchorOf = (q: number): number => {
      let best = isAnchor(q) ? q : -1;
      for (const i of this.subPatterns(this.pool[q])) {
        const t = this.poolOf[i];
        if (t < 0 || !isAnchor(t)) continue;
        if (best < 0 || complexity(this.keys[t]) < complexity(this.keys[best])) best = t;
      }
      return best;
    };
    let fetched = 0;
    for (let qi0 = 0; qi0 < ranking.length && qi0 < maxScan; qi0++) {
      if (qi0 >= minScan && clusters.length >= k) break;
      if (qi0 >= fetched) {
        // one pass over the texts per batch; batches grow geometrically
        const next = Math.min(maxScan, Math.max(minScan, fetched * 2));
        this.collectOccurrences(ranking.slice(fetched, next));
        fetched = next;
      }
      const q = ranking[qi0];
      inScan.add(q);
      const oq = this.occ.get(q)!;
      const qi = toIntervals(oq, this.n);
      const an = anchorOf(q);
      let target = an >= 0 ? byAnchor.get(an) : undefined;
      // sentence-length patterns span whole sentences: they neither absorb nor join by overlap
      const isS = this.keys[q][0] === "S";
      if (!target && !isS) {
        for (const c of clusters) {
          if (this.keys[c.head][0] === "S") continue;
          if (overlapShare(oq, c.union) < this.opts.clusterOverlap) continue;
          if (overlapShare(this.occ.get(c.head)!, qi) < this.opts.clusterCover) continue;
          target = c;
          break;
        }
      }
      if (!target) {
        if (clusters.length >= k) continue;
        target = { head: q, rep: q, members: [], union: qi, anchor: an };
        clusters.push(target);
      } else target.union = mergeIntervals(target.union, qi);
      target.members.push(q);
      if (an >= 0 && !byAnchor.has(an)) byAnchor.set(an, target);
    }
    const sc = this.scores[variant];
    // explained patterns are shown as members of their root's cluster
    const clusterOf = new Map<number, number>();
    clusters.forEach((c, ci) => c.members.forEach((m) => clusterOf.set(m, ci)));
    const baseline = variant === "ratio" || variant === "zeta" || variant === "blatt" || variant === "blattW";
    if (!baseline && !isCinnamonLike(variant)) {
      const explained: number[] = [];
      for (let s = 0; s < this.pool.length; s++) if (this.explainedBy[s] >= 0 && Number.isFinite(sc[s])) explained.push(s);
      explained.sort((x, y) => sc[y] - sc[x]);
      for (const s of explained) {
        const ci = clusterOf.get(this.explanationRoot(s));
        if (ci !== undefined && clusters[ci].members.length < 40) clusters[ci].members.push(s);
      }
    }
    for (const c of clusters) {
      if (c.anchor >= 0 && inScan.has(c.anchor) && c.members.includes(c.anchor)) {
        c.rep = c.anchor; // the shared word/phrase itself ranks: show it
        continue;
      }
      // otherwise the simplest of the cluster's three best-scoring unexplained members
      let top = c.members.filter((m) => baseline || isCinnamonLike(variant) || this.explainedBy[m] === -1).sort((a, b) => sc[b] - sc[a]).slice(0, 3);
      if (!top.length) top = [c.head];
      top.sort((a, b) => complexity(this.keys[a]) - complexity(this.keys[b]) || sc[b] - sc[a]);
      c.rep = top[0];
    }
    return clusters.map(({ head, rep, members }) => ({ head, rep, members }));
  }

  /** Per-book counts of a pool slot. */
  bookCounts(s: number): number[] {
    const i = this.pool[s];
    return this.counts.map((c) => c[i]);
  }

  /**
   * Lattice patterns matching inside a character range of one document (for mapping neural
   * attribution spans to patterns). Returns every occurrence overlapping [charStart, charEnd)
   * with its key, background presence and, when the pattern was scored, its scores.
   */
  patternsInRange(docIndex: number, charStart: number, charEnd: number, variant: Variant = this.opts.variant) {
    const doc = this.docs[docIndex];
    let from = 0;
    while (from < doc.n && doc.ce[from] <= charStart) from++;
    from = Math.max(0, from - 8); // n-grams starting a few tokens earlier can reach in
    let to = from;
    while (to < doc.n && doc.cs[to] < charEnd) to++;
    const out: {
      key: string; rendering: string; family: string; charStart: number; charEnd: number;
      inBackground: boolean; score: number | null; rank: number | null;
    }[] = [];
    const ranking = this.rank(variant);
    const rankOf = new Map<number, number>();
    ranking.forEach((s, r) => rankOf.set(s, r + 1));
    enumerate(doc, this.bg.header.lattice, (h1, h2, spec, start, end) => {
      const cs = doc.cs[start], ce = doc.ce[end - 1];
      if (ce <= charStart || cs >= charEnd) return;
      const i = this.bg.lookup(h1, h2);
      const s = i >= 0 ? this.poolOf[i] : -1;
      const key = patternKey(doc, spec, start, end);
      out.push({
        key, rendering: renderKey(key), family: FAMILY_NAMES[specFamily(spec)], charStart: cs, charEnd: ce,
        inBackground: i >= 0, score: s >= 0 ? this.scores[variant][s] : null, rank: s >= 0 ? rankOf.get(s) ?? null : null,
      });
    }, from, to);
    return out;
  }
}

// ---- interval helpers (per document, sorted, merged) -----------------------------------------

export type Intervals = { s: Int32Array; e: Int32Array };

function toIntervals(o: Occurrences, nDocs: number): Intervals[] {
  const per: [number, number][][] = Array.from({ length: nDocs }, () => []);
  for (let j = 0; j < o.doc.length; j++) per[o.doc[j]].push([o.start[j], o.end[j]]);
  return per.map(merge);
}

function merge(list: [number, number][]): Intervals {
  list.sort((a, b) => a[0] - b[0]);
  const s: number[] = [], e: number[] = [];
  for (const [a, b] of list) {
    if (s.length && a <= e[e.length - 1]) e[e.length - 1] = Math.max(e[e.length - 1], b);
    else { s.push(a); e.push(b); }
  }
  return { s: Int32Array.from(s), e: Int32Array.from(e) };
}

function mergeIntervals(a: Intervals[], b: Intervals[]): Intervals[] {
  return a.map((x, d) => {
    const l: [number, number][] = [];
    for (let i = 0; i < x.s.length; i++) l.push([x.s[i], x.e[i]]);
    for (let i = 0; i < b[d].s.length; i++) l.push([b[d].s[i], b[d].e[i]]);
    return merge(l);
  });
}

/** Share of occurrences that intersect (share ≥ 1 token with) some interval of the set. */
function overlapShare(o: Occurrences, set: Intervals[]): number {
  if (!o.doc.length) return 0;
  let hit = 0;
  for (let j = 0; j < o.doc.length; j++) {
    const iv = set[o.doc[j]];
    const a = o.start[j], b = o.end[j];
    // last interval with start < b
    let lo = 0, hi = iv.s.length - 1, k = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (iv.s[m] < b) { k = m; lo = m + 1; } else hi = m - 1;
    }
    if (k >= 0 && iv.e[k] > a) hit++;
  }
  return hit / o.doc.length;
}

/** Readability cost of a key: abstract slots and gaps cost more than literal words. */
export function complexity(key: string): number {
  const body = key.slice(2).split(" ");
  let c = 0;
  for (const t of body) {
    if (t === "…") c += 1.5;
    else if (/^[A-Z]+$/.test(t) && t !== "I") c += 1;
    else c += 0.6;
  }
  return c;
}

// ---- public entry points ---------------------------------------------------------------------

export function mineDocs(docs: Doc[], bg: BackgroundModel, opts: Partial<AnalyzeOptions> = {}): Session {
  if (docs.length < 2) throw new Error("need at least 2 texts (3 or more recommended)");
  return new Session(docs, bg, opts).run();
}

export function tokenizeAll(texts: TextInput[]): Doc[] {
  return texts.map((t) => tokenize(t.name, t.text));
}

export { specA, specB, FAM_A, FAM_G, symbols };
