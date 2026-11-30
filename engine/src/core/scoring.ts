// Scoring variants for one candidate pattern of one author.
//
// Notation: author books b = 1..n with count x_b and exposure E_b (tokens); background rate
// μ = C/N, between-book Gamma shape kb, chunk-level NB shape kc, chunk document frequency
// Dc/Nc. Chunks have L tokens. Higher score = better cinnamon expression.
import { kruskalEpsilon2, nbMidCdf, nbP0, nbQuantile, softmin, tQuantile, trigamma } from "./stats.js";

export const VARIANTS = [
  "ratio", // pooled log rate ratio, no dispersion (frequency keyness)
  "blatt", // Blatt's rules over the whole lattice: ≥ half the books, ≥1/100k, then ratio
  "blattW", // Blatt's rules, single words only (the classic cinnamon-word list)
  "zeta", // Craig/Burrows Zeta on chunks: docP_author − docP_background
  "lcb", // predictive lower bound of a new book's log rate ratio
  "margin", // predictive lower bound of a new book's log ratio over the background's 95th pct
  "bookauc", // soft-min over books of the book's percentile among background books
  "chunkauc", // soft-min over books of the chunk-level attack AUC
  "mia", // chunk soft-min AUC − λ·within-author discriminability, gated by a book-level bound
  "miab", // book soft-min percentile − λ·within-author discriminability + β·tanh(margin)
  "hybrid", // two bands interleaved: frequent patterns by mia, rare ones by miab
  "fingerprint", // = hybrid: the attribution fingerprint
  "cinnamon", // robust lift across books with coverage/frequency floors (display default)
  "habits", // 0.5: cinnamon without recurring subject matter (the display list)
  "subject", // 0.5: recurring subject matter only (topical words carrying their own lift)
] as const;
export type Variant = (typeof VARIANTS)[number];

/** Rankings built on the cinnamon score (they keep explained patterns, collect full samples). */
export const isCinnamonLike = (v: string): boolean => v === "cinnamon" || v === "habits" || v === "subject";

export interface ScoreParams {
  z: number; // normal quantile for the LCB (1.645 = 5 % one-sided)
  tau: number; // soft-min temperature on AUC scale
  lambda: number; // weight of the within-author discriminability penalty
  blattMinRate: number; // per token
  blattMinBgRate: number; // per token
  miaGate: "margin" | "lcb" | "none";
  beta: number; // weight of tanh(margin) in miab
}

export const DEFAULT_SCORE_PARAMS: ScoreParams = {
  z: 1.645, tau: 0.05, lambda: 0.5, blattMinRate: 1e-5, blattMinBgRate: 1e-6, miaGate: "none", beta: 0.05,
};

export interface BookInput {
  x: Float64Array; // counts per book
  E: Float64Array; // exposures per book
  mu: number; // background rate per token
  kb: number; // background between-book Gamma shape (1e9 = Poisson)
}

/** Per-book log rate ratio with ½-count smoothing. */
export function logRatios(inp: BookInput): Float64Array {
  const n = inp.x.length;
  const out = new Float64Array(n);
  for (let b = 0; b < n; b++) out[b] = Math.log((inp.x[b] + 0.5) / (inp.mu * inp.E[b] + 0.5));
  return out;
}

export function pooledLogRatio(inp: BookInput): number {
  let x = 0, e = 0;
  for (let b = 0; b < inp.x.length; b++) {
    x += inp.x[b];
    e += inp.E[b];
  }
  return Math.log((x + 0.5) / (inp.mu * e + 0.5));
}

/** Variance of the log of a Gamma(k) rate: ψ₁(k). */
export function bgLogVar(kb: number): number {
  return kb >= 1e8 ? 0 : trigamma(kb);
}

/**
 * LCB = mean_b ℓ_b − z·sqrt(s²_ℓ·(1 + 1/n) + ψ₁(kb)) — the lower z-quantile of the predictive
 * log rate ratio of a new, unseen author book against a new background book.
 */
export function lcbScore(inp: BookInput, z: number): number {
  const l = logRatios(inp);
  const n = l.length;
  let m = 0;
  for (let b = 0; b < n; b++) m += l[b];
  m /= n;
  let s2 = 0;
  for (let b = 0; b < n; b++) s2 += (l[b] - m) * (l[b] - m);
  s2 = n > 1 ? s2 / (n - 1) : 1;
  return m - z * Math.sqrt(s2 * (1 + 1 / n) + bgLogVar(inp.kb));
}

/**
 * Margin = predictive lower bound (Student t, 95 %) for a new author book of
 * g_b = log((x_b + ½) / (Q_q(E_b) + ½)), where Q_q(E) is the q-quantile of the background count
 * distribution NB(μE, kb) at the book's length: how far a new book of the author is expected to
 * clear the threshold an attacker would set at the background's q-th percentile.
 */
export function marginScore(inp: BookInput, q = 0.95): number {
  const n = inp.x.length;
  const g = new Float64Array(n);
  let m = 0;
  for (let b = 0; b < n; b++) {
    const Q = nbQuantile(q, inp.mu * inp.E[b], inp.kb);
    g[b] = Math.log((inp.x[b] + 0.5) / (Q + 0.5));
    m += g[b];
  }
  m /= n;
  let s2 = 0;
  for (let b = 0; b < n; b++) s2 += (g[b] - m) * (g[b] - m);
  s2 = n > 1 ? s2 / (n - 1) : 1;
  return m - tQuantile(0.95, Math.max(1, n - 1)) * Math.sqrt(s2 * (1 + 1 / n));
}

/** Per-book percentile of the author book among background books of equal length. */
export function bookPercentiles(inp: BookInput): Float64Array {
  const n = inp.x.length;
  const out = new Float64Array(n);
  for (let b = 0; b < n; b++) out[b] = nbMidCdf(Math.round(inp.x[b]), inp.mu * inp.E[b], inp.kb);
  return out;
}

export interface ChunkInput {
  /** chunk counts, concatenated over books */
  y: ArrayLike<number>;
  /** book index of each chunk */
  book: ArrayLike<number>;
  /** exposure of each chunk (L for full chunks) */
  e: ArrayLike<number>;
  nBooks: number;
  L: number;
  mu: number;
  kc: number;
  /** background share of full chunks containing the pattern */
  dfBg: number;
}

/**
 * Mid-rank CDF of the background chunk count distribution at y: a hurdle model whose zero mass
 * is the observed background chunk document frequency and whose positive part is a
 * zero-truncated NB(μL, kc). Chunks of other lengths use the plain NB.
 */
export function chunkCdfFactory(c: ChunkInput): (y: number, e: number) => number {
  const m = c.mu * c.L;
  const p0 = 1 - c.dfBg;
  const nb0 = nbP0(m, c.kc);
  const cache = new Map<number, number>();
  return (y: number, e: number) => {
    if (e !== c.L) return nbMidCdf(y, c.mu * e, c.kc);
    let v = cache.get(y);
    if (v !== undefined) return v;
    if (y === 0) v = 0.5 * p0;
    else if (nb0 >= 1) v = 1;
    else v = p0 + (1 - p0) * Math.max(0, (nbMidCdf(y, m, c.kc) - nb0) / (1 - nb0));
    cache.set(y, v);
    return v;
  };
}

/** Per-book chunk attack AUC: mean over the book's chunks of F_bg(y). */
export function chunkAucs(c: ChunkInput): Float64Array {
  const F = chunkCdfFactory(c);
  const s = new Float64Array(c.nBooks), cnt = new Float64Array(c.nBooks);
  for (let j = 0; j < c.y.length; j++) {
    s[c.book[j]] += F(c.y[j], c.e[j]);
    cnt[c.book[j]]++;
  }
  for (let b = 0; b < c.nBooks; b++) s[b] = cnt[b] ? s[b] / cnt[b] : 0.5;
  return s;
}

/** Within-author discriminability: Kruskal–Wallis ε² of chunk rates across the author's books. */
export function withinAuthor(c: ChunkInput): number {
  const r = new Float64Array(c.y.length);
  for (let j = 0; j < c.y.length; j++) r[j] = c.y[j] / c.e[j];
  return kruskalEpsilon2(r, c.book, c.nBooks);
}

export interface AllScores {
  ratio: number;
  blatt: number;
  blattW: number;
  zeta: number;
  lcb: number;
  margin: number;
  bookauc: number;
  chunkauc: number;
  mia: number;
  miab: number;
  hybrid: number;
  fingerprint: number;
  cinnamon: number;
  // diagnostics
  minBookAuc: number;
  kw: number;
  booksWith: number;
}

export function bookLevelScores(inp: BookInput, p: ScoreParams, isWord: boolean, hasPropn: boolean) {
  const n = inp.x.length;
  let booksWith = 0, x = 0, e = 0;
  for (let b = 0; b < n; b++) {
    if (inp.x[b] > 0) booksWith++;
    x += inp.x[b];
    e += inp.E[b];
  }
  const ratio = pooledLogRatio(inp);
  const blattOk = booksWith * 2 >= n && x / e >= p.blattMinRate && inp.mu >= p.blattMinBgRate && !hasPropn;
  const lcb = lcbScore(inp, p.z);
  const margin = marginScore(inp);
  const pct = bookPercentiles(inp);
  const bookauc = softmin(pct, p.tau);
  return {
    ratio,
    blatt: blattOk ? ratio : -Infinity,
    blattW: blattOk && isWord ? ratio : -Infinity,
    lcb,
    margin,
    bookauc,
    booksWith,
  };
}

export function chunkLevelScores(c: ChunkInput, p: ScoreParams) {
  const a = chunkAucs(c);
  let present = 0;
  for (let j = 0; j < c.y.length; j++) if (c.y[j] > 0) present++;
  const zeta = present / Math.max(1, c.y.length) - c.dfBg;
  const sm = softmin(a, p.tau);
  let mn = 1;
  for (let b = 0; b < a.length; b++) mn = Math.min(mn, a[b]);
  const kw = withinAuthor(c);
  return { zeta, chunkauc: sm, minBookAuc: mn, kw, perBook: a };
}

/**
 * The proposed default: book-robust chunk attack strength (soft-min over books of the chunk
 * AUC, rescaled to [−1, 1]) minus λ × within-author separability (Kruskal–Wallis ε²), for
 * patterns that pass the gate — a positive book-level bound (margin or lcb) that a new book of
 * the author clears the background. Patterns failing the gate are ranked below all others.
 */
export function miaScore(chunkauc: number, kw: number, gate: number, p: ScoreParams): number {
  const s = 2 * (chunkauc - 0.5) - p.lambda * kw;
  return gate > 0 ? s : s - 4;
}

/**
 * Book-level MIA score: soft-min over the author's books of the book's percentile among
 * background books of the same length (single-pattern threshold attack on every book), minus
 * λ × within-author separability, plus β·tanh(margin) to order patterns that saturate the
 * percentile by how far a new book clears the background's upper tail.
 */
export function miabScore(bookauc: number, kw: number, margin: number, p: ScoreParams): number {
  return bookauc - p.lambda * kw + p.beta * Math.tanh(margin);
}
