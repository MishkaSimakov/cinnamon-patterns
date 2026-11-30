// Small numeric toolkit: negative binomial distribution, trigamma, rank statistics.

export function lgamma(x: number): number {
  // Lanczos approximation (g = 7, n = 9)
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  x -= 1;
  let a = c[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

export function trigamma(x: number): number {
  let r = 0;
  while (x < 6) {
    r += 1 / (x * x);
    x += 1;
  }
  const x2 = 1 / (x * x);
  return r + 1 / x + x2 / 2 + (1 / 6 - x2 * (1 / 30 - x2 * (1 / 42 - x2 / 30))) / (x * x * x);
}

/**
 * Mid-rank CDF of a negative binomial NB(mean m, shape k) at integer x:
 * P(Y < x) + ½·P(Y = x). k ≥ 1e8 is treated as Poisson.
 */
export function nbMidCdf(x: number, m: number, k: number): number {
  if (m <= 0) return x > 0 ? 1 : 0.5;
  const pois = k >= 1e8;
  // pmf recursion from 0; for large means start near the mode in log space
  if (x > 4000 || m > 4000) return normalMidCdf(x, m, Math.sqrt(m + (pois ? 0 : (m * m) / k)));
  let logp0: number;
  if (pois) logp0 = -m;
  else logp0 = k * Math.log(k / (k + m));
  let p = Math.exp(logp0);
  if (p === 0) {
    // underflow: fall back to normal approximation
    return normalMidCdf(x, m, Math.sqrt(m + (pois ? 0 : (m * m) / k)));
  }
  let cdf = 0;
  const ratio = pois ? 0 : m / (m + k);
  for (let y = 0; y < x; y++) {
    cdf += p;
    p = pois ? (p * m) / (y + 1) : (p * (y + k) * ratio) / (y + 1);
  }
  return Math.min(1, cdf + 0.5 * p);
}

/** Probability mass at 0 of NB(m, k). */
export function nbP0(m: number, k: number): number {
  if (m <= 0) return 1;
  if (k >= 1e8) return Math.exp(-m);
  return Math.exp(k * Math.log(k / (k + m)));
}

export function normalMidCdf(x: number, m: number, sd: number): number {
  if (sd <= 0) return x > m ? 1 : x < m ? 0 : 0.5;
  return phi((x - m) / sd);
}

export function phi(z: number): number {
  // Abramowitz-Stegun 7.1.26 via erf
  const t = 1 / (1 + 0.3275911 * Math.abs(z / Math.SQRT2));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/** Soft minimum: −τ·log(mean(exp(−x/τ))). τ → 0 gives the minimum, τ → ∞ the mean. */
export function softmin(xs: ArrayLike<number>, tau: number): number {
  let mn = Infinity;
  for (let i = 0; i < xs.length; i++) mn = Math.min(mn, xs[i]);
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += Math.exp(-(xs[i] - mn) / tau);
  return mn - tau * Math.log(s / xs.length);
}

/** AUC = P(X > Y) + ½P(X = Y) for two samples (Mann-Whitney). */
export function auc(pos: ArrayLike<number>, neg: ArrayLike<number>): number {
  const n1 = pos.length, n0 = neg.length;
  if (!n1 || !n0) return 0.5;
  const all: [number, number][] = [];
  const v = (x: number) => (Number.isNaN(x) ? -Infinity : x); // NaN would break tie grouping
  for (let i = 0; i < n1; i++) all.push([v(pos[i]), 1]);
  for (let i = 0; i < n0; i++) all.push([v(neg[i]), 0]);
  all.sort((a, b) => a[0] - b[0]);
  let rankSum = 0;
  for (let i = 0; i < all.length;) {
    let j = i;
    while (j < all.length && all[j][0] === all[i][0]) j++;
    const r = (i + j + 1) / 2; // average 1-based rank
    for (let q = i; q < j; q++) if (all[q][1]) rankSum += r;
    i = j;
  }
  return (rankSum - (n1 * (n1 + 1)) / 2) / (n1 * n0);
}

/**
 * Kruskal–Wallis ε² effect size of values grouped by label (0 = no group differences,
 * 1 = groups perfectly separated). Tie-corrected.
 */
export function kruskalEpsilon2(values: ArrayLike<number>, groups: ArrayLike<number>, nGroups: number): number {
  const n = values.length;
  if (n < 3 || nGroups < 2) return 0;
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => values[a] - values[b]);
  const ranks = new Float64Array(n);
  let tieSum = 0;
  for (let i = 0; i < n;) {
    let j = i;
    while (j < n && values[idx[j]] === values[idx[i]]) j++;
    const r = (i + j + 1) / 2;
    for (let q = i; q < j; q++) ranks[idx[q]] = r;
    const t = j - i;
    tieSum += t * t * t - t;
    i = j;
  }
  const rs = new Float64Array(nGroups), ns = new Float64Array(nGroups);
  for (let i = 0; i < n; i++) {
    rs[groups[i]] += ranks[i];
    ns[groups[i]]++;
  }
  let h = 0;
  for (let g = 0; g < nGroups; g++) if (ns[g] > 0) h += (rs[g] * rs[g]) / ns[g];
  h = (12 / (n * (n + 1))) * h - 3 * (n + 1);
  const corr = 1 - tieSum / (n * n * n - n);
  if (corr <= 0) return 0;
  h /= corr;
  return Math.max(0, Math.min(1, h / (n - 1)));
}

export function mean(xs: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < xs.length; i++) s += xs[i];
  return xs.length ? s / xs.length : 0;
}

export function variance(xs: ArrayLike<number>): number {
  const n = xs.length;
  if (n < 2) return 0;
  const m = mean(xs);
  let s = 0;
  for (let i = 0; i < n; i++) s += (xs[i] - m) * (xs[i] - m);
  return s / (n - 1);
}

/** Smallest count q with P(Y ≤ q) ≥ p for Y ~ NB(mean m, shape k) (Poisson when k ≥ 1e8). */
export function nbQuantile(p: number, m: number, k: number): number {
  if (m <= 0) return 0;
  const pois = k >= 1e8;
  const sd = Math.sqrt(m + (pois ? 0 : (m * m) / k));
  if (m > 2000) return Math.max(0, Math.round(m + zQuantile(p) * sd));
  let pr = pois ? Math.exp(-m) : Math.exp(k * Math.log(k / (k + m)));
  if (pr === 0) return Math.max(0, Math.round(m + zQuantile(p) * sd));
  const ratio = pois ? 0 : m / (m + k);
  let cdf = pr, y = 0;
  while (cdf < p && y < 1e6) {
    pr = pois ? (pr * m) / (y + 1) : (pr * (y + k) * ratio) / (y + 1);
    y++;
    cdf += pr;
  }
  return y;
}

/** Standard normal quantile (Acklam's rational approximation). */
export function zQuantile(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pl) return -zQuantile(1 - p);
  const q = p - 0.5, r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Student-t quantile via the Cornish–Fisher expansion (good to ~1 % for df ≥ 3). */
export function tQuantile(p: number, df: number): number {
  const z = zQuantile(p);
  if (!(df < 1e6)) return z;
  const z3 = z * z * z, z5 = z3 * z * z;
  return z + (z3 + z) / (4 * df) + (5 * z5 + 16 * z3 + 3 * z) / (96 * df * df);
}
