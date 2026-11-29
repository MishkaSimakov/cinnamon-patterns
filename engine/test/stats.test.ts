import { describe, expect, it } from "vitest";
import {
  auc, chunkCdfFactory, kruskalEpsilon2, lcbScore, nbMidCdf, nbP0, softmin, trigamma,
} from "../src/core/index.js";

describe("stats", () => {
  it("NB mid-CDF is monotone and matches Poisson in the limit", () => {
    let prev = 0;
    for (let x = 0; x < 30; x++) {
      const v = nbMidCdf(x, 5, 2);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    expect(nbMidCdf(0, 3, 1e9)).toBeCloseTo(0.5 * Math.exp(-3), 6);
    expect(nbMidCdf(1, 3, 1e9)).toBeCloseTo(Math.exp(-3) + 0.5 * 3 * Math.exp(-3), 6);
    expect(nbP0(2, 1)).toBeCloseTo(1 / 3, 6);
  });

  it("trigamma", () => {
    expect(trigamma(1)).toBeCloseTo((Math.PI * Math.PI) / 6, 5);
    expect(trigamma(10)).toBeCloseTo(0.105166, 5);
  });

  it("AUC with ties", () => {
    expect(auc([3, 4], [1, 2])).toBe(1);
    expect(auc([1], [1])).toBe(0.5);
    expect(auc([2, 0], [1, 1])).toBe(0.5);
  });

  it("Kruskal–Wallis ε² separates grouped data", () => {
    expect(kruskalEpsilon2([1, 2, 3, 10, 11, 12], [0, 0, 0, 1, 1, 1], 2)).toBeGreaterThan(0.6);
    expect(kruskalEpsilon2([1, 2, 3, 4, 5, 6], [0, 1, 1, 0, 0, 1], 2)).toBeLessThan(0.1);
  });

  it("soft-min lies between min and mean", () => {
    const v = softmin([0.9, 0.95, 0.5], 0.05);
    expect(v).toBeGreaterThanOrEqual(0.5);
    expect(v).toBeLessThan(0.56);
  });

  it("LCB rewards consistency and penalises a single-book pattern", () => {
    const E = Float64Array.from([50000, 50000, 50000, 50000]);
    const even = lcbScore({ x: Float64Array.from([50, 55, 45, 52]), E, mu: 2e-4, kb: 20 }, 1.645);
    const burst = lcbScore({ x: Float64Array.from([200, 1, 0, 1]), E, mu: 2e-4, kb: 20 }, 1.645);
    expect(even).toBeGreaterThan(0.5);
    expect(burst).toBeLessThan(0);
  });

  it("hurdle chunk CDF uses the background chunk document frequency at zero", () => {
    const F = chunkCdfFactory({ y: [], book: [], e: [], nBooks: 1, L: 2000, mu: 1e-4, kc: 1, dfBg: 0.1 });
    expect(F(0, 2000)).toBeCloseTo(0.45, 6);
    expect(F(1, 2000)).toBeGreaterThan(0.9);
    expect(F(5, 2000)).toBeLessThanOrEqual(1);
  });
});
