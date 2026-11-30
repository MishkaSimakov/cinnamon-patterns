// Cinnamon ("surprise") score for display: robust lift across the author's books with coverage
// and frequency floors. The fingerprint (hybrid) score answers "which patterns identify the
// author"; this one answers "which habits would a reader notice in every book".

export interface CinnamonParams {
  coverage: number; // share of the author's books that must contain the pattern
  minRate: number; // per token: median over books of the per-book rate must reach this
  quantile: number; // low quantile over books of the per-book log lift
  pseudo: number; // pseudo-count added to both sides of the per-book ratio (shrinkage)
  lambda: number; // within-author separability penalty (Kruskal–Wallis ε²), in log-lift units
}

export const DEFAULT_CINNAMON: CinnamonParams = {
  coverage: 0.75, minRate: 2.5e-5, quantile: 0.2, pseudo: 0.5, lambda: 1,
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
export function cinnamonBook(x: ArrayLike<number>, E: ArrayLike<number>, bgCount: number, N: number, cp: CinnamonParams): CinnamonBook {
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
