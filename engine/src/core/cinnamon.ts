// Cinnamon ("surprise") score for display: robust lift across the author's books with coverage
// and frequency floors. The fingerprint (hybrid) score answers "which patterns identify the
// author"; this one answers "which habits would a reader notice in every book".

export interface CinnamonParams {
  coverage: number; // share of the author's books that must contain the pattern
  minRate: number; // per token: median over books of the per-book rate must reach this
  quantile: number; // low quantile over books of the per-book log lift
  pseudo: number; // pseudo-count added to both sides of the per-book ratio (shrinkage)
  lambda: number; // within-author separability penalty (Kruskal–Wallis ε²), in log-lift units
  topicScene: number; // weight of the scene-clumping term of the topic penalty
  topicBackground: number; // weight of the background-burstiness term (noun-only patterns)
  topicKb: number; // background Gamma shape below which a noun counts as bursty
  topicDeadZone: number; // presence ratios at or above this are not scene clumping
  spareAbstract: boolean; // v5: abstract nouns and rare synonyms (WordNet) take no topic penalty
}

export const DEFAULT_CINNAMON: CinnamonParams = {
  coverage: 0.75, minRate: 2.5e-5, quantile: 0.2, pseudo: 0.5, lambda: 1,
  topicScene: 4, topicBackground: 0.8, topicKb: 0.25, topicDeadZone: 0.85, spareAbstract: true,
};

/** ~90 % upper confidence value of the background rate from a count (or a count bound) C. */
export function bgUpperRate(C: number, N: number): number {
  return (C + 1 + 1.2816 * Math.sqrt(C + 1)) / N;
}

export interface CinnamonBook {
  robust: number; // q-quantile over books of log((x_b + a)/(μ⁺E_b + a))
  coverage: number; // share of books containing the pattern
  medianRate: number; // median per-book rate (per token)
  ok: boolean; // both floors met
}

/**
 * Per-book log lift ℓ_b = log((x_b + a) / (μ⁺·E_b + a)) against the upper value μ⁺ of the
 * background rate (shrinks rare counts on both sides towards lift 1), summarised by its
 * q-quantile over the author's books (linear interpolation): a lift that holds in ~80 % of
 * books. Floors: present in ≥ coverage of the books, median per-book rate ≥ minRate.
 */
/**
 * Text units for the book-level statistics. Short texts (magazine stories of 3–15k words) are
 * binned, in input order, into units of at least `target` tokens (at most a sixth of the author's
 * tokens, so ≥ ~6 units); texts at least that long are units of their own. A 3k-word story cannot
 * show a habit used once per 20k words: per-story coverage and lifts would only measure length.
 * target ≤ 0: every text is a unit.
 */
export function textUnits(E: ArrayLike<number>, target: number): Int32Array {
  const n = E.length;
  const unitOf = new Int32Array(n);
  if (target <= 0) { for (let d = 0; d < n; d++) unitOf[d] = d; return unitOf; }
  let total = 0;
  for (let d = 0; d < n; d++) total += E[d];
  const U = Math.min(target, total / 6);
  let next = 0, open = -1, openSize = 0, lastBin = -1;
  for (let d = 0; d < n; d++) {
    if (E[d] >= U) { unitOf[d] = next++; continue; }
    if (open < 0) { open = next++; openSize = 0; }
    unitOf[d] = open;
    openSize += E[d];
    if (openSize >= U) { lastBin = open; open = -1; }
  }
  // a last, under-filled bin joins the previous bin of short texts (when there is one)
  if (open >= 0 && lastBin >= 0) {
    for (let d = 0; d < n; d++) if (unitOf[d] === open) unitOf[d] = lastBin;
    for (let d = 0; d < n; d++) if (unitOf[d] > open) unitOf[d]--;
  }
  return unitOf;
}

/** Sum per-text values into units. */
export function toUnits(x: ArrayLike<number>, unitOf: ArrayLike<number> | undefined): ArrayLike<number> {
  if (!unitOf) return x;
  let m = 0;
  for (let d = 0; d < unitOf.length; d++) m = Math.max(m, unitOf[d] + 1);
  const out = new Float64Array(m);
  for (let d = 0; d < x.length; d++) out[unitOf[d]] += x[d];
  return out;
}

export function cinnamonBook(x0: ArrayLike<number>, E0: ArrayLike<number>, bgCount: number, N: number, cp: CinnamonParams, unitOf?: ArrayLike<number>): CinnamonBook {
  const x = toUnits(x0, unitOf), E = toUnits(E0, unitOf);
  const n = x.length;
  const mu = bgUpperRate(bgCount, N);
  const l: number[] = [], r: number[] = [];
  let bw = 0;
  for (let b = 0; b < n; b++) {
    l.push(Math.log((x[b] + cp.pseudo) / (mu * E[b] + cp.pseudo)));
    r.push(x[b] / E[b]);
    if (x[b] > 0) bw++;
  }
  l.sort((a, b) => a - b);
  r.sort((a, b) => a - b);
  const pos = cp.quantile * (n - 1);
  const lo = Math.floor(pos), hi = Math.min(n - 1, lo + 1);
  const robust = l[lo] + (l[hi] - l[lo]) * (pos - lo);
  const med = n % 2 ? r[(n - 1) / 2] : (r[n / 2 - 1] + r[n / 2]) / 2;
  const coverage = bw / n;
  return { robust, coverage, medianRate: med, ok: coverage >= cp.coverage - 1e-9 && med >= cp.minRate };
}

/** Cinnamon score: robust log lift − λ·ε²_KW, or −∞ when a floor fails. */
export function cinnamonScore(c: CinnamonBook, kw: number, cp: CinnamonParams): number {
  return c.ok ? c.robust - cp.lambda * kw : -Infinity;
}

/**
 * Topic/genre penalty (log-lift units). Scene vocabulary clumps: in the author's own books it
 * occurs in fewer 2000-token chunks than its per-book rate predicts (trail, the deck: 60–75 % of
 * the Poisson presence; habits 85–100 %). Nouns concentrated in a few background books (Gamma
 * shape kb < topicKb, i.e. bursty: westerns, sea novels) get a second, smaller term.
 *   penalty = topicScene · max(0, −log(presenceRatio / topicDeadZone)) + topicBackground · max(0, log(topicKb / kb))·[noun-only, C ≥ 25]
 * presenceRatio = (chunks containing it + 5) / (Σ_chunks (1 − exp(−r_b·e_j)) + 5) with r_b the
 * book's own rate (the +5 shrinks small counts towards 1). The scene term is scaled by the
 * factor min(1, 2·(1 − speech share)): dialogue-dominant patterns clump in dialogue scenes, not topics.
 */
export function topicPenalty(presence: number, expectedPresence: number, kb: number, bgCount: number, nounOnly: boolean, cp: CinnamonParams, speechShare = 0, hasNoun = true): number {
  const ratio = Math.min(1, (presence + 5) / (expectedPresence + 5));
  // dialogue clumps in dialogue scenes: the scene term applies to the narration share only
  // v4: a dead zone — habits spread over passages sit at 0.85–1.05 (edifice 0.80, tedious 0.85,
  // attachment 0.85 were hit in v3), scene vocabulary at 0.6–0.8 (trail 0.68, valley 0.68)
  // the scene term needs a noun: settings are nouns (trail, deck); "tedious" and "was he to" are not
  let p = hasNoun ? cp.topicScene * Math.max(0, -Math.log(ratio / cp.topicDeadZone)) * Math.min(1, 2 * (1 - Math.min(1, speechShare))) : 0;
  // v4: `nounOnly` = "has a content noun whose single-word background stats (≥ 25 hits) give kb"
  void bgCount;
  if (nounOnly && kb < cp.topicKb) p += cp.topicBackground * Math.log(cp.topicKb / Math.max(kb, 1e-3));
  return p;
}

/** Observed and Poisson-expected number of chunks containing a pattern (per-book rates). */
export function chunkPresence(y: ArrayLike<number>, chunkDoc: ArrayLike<number>, chunkE: ArrayLike<number>, bookRate: ArrayLike<number>): { presence: number; expected: number } {
  let presence = 0, expected = 0;
  for (let j = 0; j < y.length; j++) {
    if (y[j] > 0) presence++;
    expected += 1 - Math.exp(-bookRate[chunkDoc[j]] * chunkE[j]);
  }
  return { presence, expected };
}

/** Median over books of the per-book rate / central background rate (the display "×N"). */
export function typicalLift(counts0: ArrayLike<number>, E0: ArrayLike<number>, bgCount: number, N: number, unitOf?: ArrayLike<number>): number {
  const counts = toUnits(counts0, unitOf), E = toUnits(E0, unitOf);
  const mu = (bgCount + 0.5) / N;
  const r: number[] = [];
  for (let b = 0; b < counts.length; b++) r.push(counts[b] / E[b] / mu);
  r.sort((a, b) => a - b);
  const n = r.length;
  return n % 2 ? r[(n - 1) / 2] : (r[n / 2 - 1] + r[n / 2]) / 2;
}
