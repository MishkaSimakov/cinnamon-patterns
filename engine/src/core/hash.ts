// Deterministic 2×32-bit hashing of strings and symbol sequences. Patterns are identified by
// (h1, h2) only, so the browser and the offline background builder must hash identically.

export function strHash(s: string, seed: number): number {
  // FNV-1a over UTF-16 code units, then a murmur3 finaliser.
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return fmix(h);
}

export function fmix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** One step of the sequence hash (lane 1). */
export function step1(h: number, x: number): number {
  h = Math.imul(h ^ x, 0x5bd1e995);
  return (h ^ (h >>> 15)) | 0;
}

/** One step of the sequence hash (lane 2, independent constants). */
export function step2(h: number, x: number): number {
  h = Math.imul(h ^ x, 0x27d4eb2f);
  return (h ^ (h >>> 13)) | 0;
}

export const SEED1 = 0x9e3779b1;
export const SEED2 = 0x7f4a7c15;

export function hex32(x: number): string {
  return (x >>> 0).toString(16).padStart(8, "0");
}
