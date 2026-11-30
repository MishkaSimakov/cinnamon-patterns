// Background model: per-pattern dispersion statistics of general English, built offline from
// background books with the same tokenizer and lattice as uploads, serialised compactly.
//
// For every pattern with at least T_family occurrences in the background we store
//   C   total count            Db  books containing it      Dc  full chunks containing it
//   kb  Gamma shape of the between-book rate distribution (book count ~ NB(mean μE, kb))
//   kc  NB shape of the per-chunk count distribution (chunks of `chunkLen` tokens)
// μ = C / N. Patterns below threshold are absent: their background count is known only to be
// < T_family (a rule shared with Blatt's "≥ 1 per million words in the reference corpus").
import { enumerate, specFamily, type LatticeConfig, DEFAULT_LATTICE, FAMILY_NAMES } from "./lattice.js";
import { type Doc, TOKENIZER_VERSION } from "./tokenize.js";

export const MODEL_VERSION = 1;

export interface BackgroundHeader {
  version: number;
  lattice: LatticeConfig;
  chunkLen: number;
  thresholds: Record<string, number>; // per family letter
  nTokens: number;
  nBooks: number;
  nChunks: number;
  bookExposures: number[];
  invExposureMean: number; // mean over books of 1/E_b
  familyCounts: Record<string, number>;
  books?: string[];
  built?: string;
  tokenizer?: number; // TOKENIZER_VERSION used to build the model
}

const K_MIN_LOG = Math.log(1e-3);
const K_STEP = Math.log(1e6) / 254;
export const K_INF = 1e9;

export function quantK(k: number): number {
  if (!(k < 1e3)) return 255;
  const q = Math.round((Math.log(Math.max(k, 1e-3)) - K_MIN_LOG) / K_STEP);
  return Math.max(0, Math.min(254, q));
}
export function dequantK(q: number): number {
  return q === 255 ? K_INF : Math.exp(K_MIN_LOG + q * K_STEP);
}

export class BackgroundModel {
  readonly header: BackgroundHeader;
  readonly size: number;
  readonly keys: Uint32Array; // h1, sorted
  readonly fp: Uint8Array; // low byte of h2
  readonly C: Uint32Array;
  readonly Db: Uint16Array;
  readonly Dc: Uint32Array;
  readonly qkb: Uint8Array;
  readonly qkc: Uint8Array;
  private table: Int32Array;
  private mask: number;

  constructor(header: BackgroundHeader, keys: Uint32Array, fp: Uint8Array, C: Uint32Array,
    Db: Uint16Array, Dc: Uint32Array, qkb: Uint8Array, qkc: Uint8Array) {
    this.header = header;
    this.size = keys.length;
    this.keys = keys; this.fp = fp; this.C = C; this.Db = Db; this.Dc = Dc; this.qkb = qkb; this.qkc = qkc;
    let cap = 1;
    while (cap < this.size * 2) cap <<= 1;
    this.mask = cap - 1;
    this.table = new Int32Array(cap).fill(-1);
    for (let i = 0; i < this.size; i++) {
      let s = (Math.imul(keys[i], 0x9e3779b1) >>> 0) & this.mask;
      while (this.table[s] !== -1) s = (s + 1) & this.mask;
      this.table[s] = i;
    }
  }

  /** Index of the pattern, or −1 if it is not in the background table. */
  lookup(h1: number, h2: number): number {
    const k = h1 >>> 0;
    const f = h2 & 0xff;
    let s = (Math.imul(k, 0x9e3779b1) >>> 0) & this.mask;
    for (;;) {
      const i = this.table[s];
      if (i === -1) return -1;
      if (this.keys[i] === k && this.fp[i] === f) return i;
      s = (s + 1) & this.mask;
    }
  }

  get mu(): number {
    return 1 / this.header.nTokens;
  }
  rate(i: number): number {
    return this.C[i] / this.header.nTokens;
  }
  kb(i: number): number {
    return dequantK(this.qkb[i]);
  }
  kc(i: number): number {
    return dequantK(this.qkc[i]);
  }
  threshold(spec: number): number {
    return this.header.thresholds[FAMILY_NAMES[specFamily(spec)]] ?? 1;
  }
}

// ---------------------------------------------------------------------------------------------
// Varint column codec

class ByteWriter {
  buf = new Uint8Array(1 << 20);
  len = 0;
  ensure(n: number) {
    if (this.len + n <= this.buf.length) return;
    let c = this.buf.length * 2;
    while (c < this.len + n) c *= 2;
    const b = new Uint8Array(c);
    b.set(this.buf.subarray(0, this.len));
    this.buf = b;
  }
  varint(x: number) {
    this.ensure(6);
    while (x >= 0x80) {
      this.buf[this.len++] = (x & 0x7f) | 0x80;
      x = Math.floor(x / 128);
    }
    this.buf[this.len++] = x;
  }
  bytes(b: Uint8Array) {
    this.ensure(b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
  }
  u32(x: number) {
    this.ensure(4);
    new DataView(this.buf.buffer).setUint32(this.len, x, true);
    this.len += 4;
  }
  result() {
    return this.buf.slice(0, this.len);
  }
}

class ByteReader {
  pos = 0;
  constructor(readonly buf: Uint8Array) {}
  varint(): number {
    let x = 0, mul = 1, b: number;
    do {
      b = this.buf[this.pos++];
      x += (b & 0x7f) * mul;
      mul *= 128;
    } while (b & 0x80);
    return x;
  }
  bytes(n: number): Uint8Array {
    const b = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return b;
  }
  u32(): number {
    const v = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 4).getUint32(0, true);
    this.pos += 4;
    return v;
  }
}

const MAGIC = 0x43424731; // "CBG1"

export function encodeModel(m: BackgroundModel): Uint8Array {
  const w = new ByteWriter();
  w.u32(MAGIC);
  const hdr = new TextEncoder().encode(JSON.stringify(m.header));
  w.u32(hdr.length);
  w.bytes(hdr);
  w.u32(m.size);
  let prev = 0;
  for (let i = 0; i < m.size; i++) {
    w.varint(m.keys[i] - prev);
    prev = m.keys[i];
  }
  w.bytes(m.fp);
  for (let i = 0; i < m.size; i++) w.varint(m.C[i]);
  for (let i = 0; i < m.size; i++) w.varint(m.Db[i]);
  for (let i = 0; i < m.size; i++) w.varint(m.Dc[i]);
  w.bytes(m.qkb);
  w.bytes(m.qkc);
  return w.result();
}

/** Decode an (already decompressed) model file. */
export function decodeModel(buf: Uint8Array): BackgroundModel {
  const r = new ByteReader(buf);
  if (r.u32() !== MAGIC) throw new Error("not a cinnamon background model");
  const hl = r.u32();
  const header = JSON.parse(new TextDecoder().decode(r.bytes(hl))) as BackgroundHeader;
  if (header.version !== MODEL_VERSION) throw new Error(`model version ${header.version} unsupported`);
  const n = r.u32();
  const keys = new Uint32Array(n);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    prev += r.varint();
    keys[i] = prev;
  }
  const fp = r.bytes(n).slice();
  const C = new Uint32Array(n);
  for (let i = 0; i < n; i++) C[i] = r.varint();
  const Db = new Uint16Array(n);
  for (let i = 0; i < n; i++) Db[i] = r.varint();
  const Dc = new Uint32Array(n);
  for (let i = 0; i < n; i++) Dc[i] = r.varint();
  const qkb = r.bytes(n).slice();
  const qkc = r.bytes(n).slice();
  return new BackgroundModel(header, keys, fp, C, Db, Dc, qkb, qkc);
}

// ---------------------------------------------------------------------------------------------
// Builder: pass 1 = count-min sketch of all pattern occurrences; pass 2 = exact dispersion
// statistics for patterns whose sketch count reaches the family threshold.

export interface BuildOptions {
  lattice?: LatticeConfig;
  chunkLen?: number;
  thresholds?: Record<string, number>;
  sketchLog2?: number; // buckets per sketch row
  /** Max stored patterns per family; the threshold of a family is raised until it fits. */
  budget?: Record<string, number>;
}

// Chosen on the full background (162 books, 18.3M tokens): 1.19M patterns, 7.95 MB gzipped.
export const DEFAULT_THRESHOLDS: Record<string, number> = { W: 5, L: 8, A: 12, G: 12, S: 1 };
export const DEFAULT_BUDGET: Record<string, number> = {
  W: 120_000, L: 700_000, A: 600_000, G: 400_000, S: 64,
};
export const DEFAULT_CHUNK = 2000;

export class BackgroundBuilder {
  readonly lattice: LatticeConfig;
  readonly chunkLen: number;
  readonly thresholds: Record<string, number>;
  readonly budget: Record<string, number>;
  private row1: Uint8Array;
  private row2: Uint8Array;
  private smask: number;
  private exposures: number[] = [];
  private names: string[] = [];
  private nChunks = 0;
  private nTokens = 0;
  private thrBySpecFam: Int32Array;
  // exact table
  private cap = 1 << 20;
  private used = 0;
  private k1 = new Int32Array(this.cap);
  private k2 = new Int32Array(this.cap);
  private occ = new Uint8Array(this.cap);
  private spec = new Uint16Array(this.cap);
  private cnt = new Int32Array(this.cap);
  private cntChunk = new Int32Array(this.cap);
  private bdf = new Int32Array(this.cap);
  private cdf = new Int32Array(this.cap);
  private curB = new Int32Array(this.cap);
  private curBc = new Int32Array(this.cap);
  private curC = new Int32Array(this.cap);
  private curCc = new Int32Array(this.cap);
  private sR = new Float64Array(this.cap);
  private sR2 = new Float64Array(this.cap);
  private sY2 = new Float64Array(this.cap);
  private pass2Books = 0;

  constructor(opts: BuildOptions = {}) {
    this.lattice = opts.lattice ?? DEFAULT_LATTICE;
    this.chunkLen = opts.chunkLen ?? DEFAULT_CHUNK;
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...(opts.thresholds ?? {}) };
    this.budget = { ...DEFAULT_BUDGET, ...(opts.budget ?? {}) };
    const lg = opts.sketchLog2 ?? 27;
    this.row1 = new Uint8Array(1 << lg);
    this.row2 = new Uint8Array(1 << lg);
    this.smask = (1 << lg) - 1;
    this.thrBySpecFam = new Int32Array(16);
    for (let f = 1; f < FAMILY_NAMES.length; f++) {
      this.thrBySpecFam[f] = Math.min(255, this.thresholds[FAMILY_NAMES[f]] ?? 1);
    }
  }

  /** Pass 1 over one background book. */
  sketch(doc: Doc): void {
    const r1 = this.row1, r2 = this.row2, m = this.smask;
    enumerate(doc, this.lattice, (h1, h2) => {
      const a = (h1 >>> 0) & m;
      const b = ((h2 >>> 0) ^ Math.imul(h1, 0x2545f491)) & m;
      if (r1[a] < 255) r1[a]++;
      if (r2[b] < 255) r2[b]++;
    });
  }

  /** Pass 2 over one background book (books must be fed in the same set as pass 1). */
  accumulate(doc: Doc): void {
    const bookId = this.pass2Books++;
    this.exposures.push(doc.exposure);
    this.names.push(doc.name);
    this.nTokens += doc.exposure;
    const L = this.chunkLen;
    const fullChunks = Math.floor(doc.exposure / L);
    const chunkBase = this.nChunks;
    this.nChunks += fullChunks;
    const E = doc.exposure;
    const r1 = this.row1, r2 = this.row2, m = this.smask, thr = this.thrBySpecFam;
    const widx = doc.widx;
    enumerate(doc, this.lattice, (h1, h2, spec, start) => {
      const a = (h1 >>> 0) & m;
      const b = ((h2 >>> 0) ^ Math.imul(h1, 0x2545f491)) & m;
      const est = Math.min(r1[a], r2[b]);
      if (est < thr[spec & 15]) return;
      const p = this.slot(h1 | 0, h2 | 0, spec);
      this.cnt[p]++;
      if (this.curB[p] !== bookId) {
        this.flushBook(p);
        this.curB[p] = bookId;
      }
      this.curBc[p]++;
      const lc = Math.floor(widx[start] / L);
      if (lc < fullChunks) {
        const cid = chunkBase + lc;
        if (this.curC[p] !== cid) {
          this.flushChunk(p);
          this.curC[p] = cid;
        }
        this.curCc[p]++;
        this.cntChunk[p]++;
      }
    });
    void E;
  }

  private flushBook(p: number) {
    const b = this.curB[p];
    if (b >= 0 && this.curBc[p] > 0) {
      const r = this.curBc[p] / this.exposures[b];
      this.sR[p] += r;
      this.sR2[p] += r * r;
      this.bdf[p]++;
    }
    this.curBc[p] = 0;
  }
  private flushChunk(p: number) {
    if (this.curC[p] >= 0 && this.curCc[p] > 0) {
      const y = this.curCc[p];
      this.sY2[p] += y * y;
      this.cdf[p]++;
    }
    this.curCc[p] = 0;
  }

  private slot(h1: number, h2: number, spec: number): number {
    if (this.used * 10 > this.cap * 6) this.grow();
    const mask = this.cap - 1;
    let s = (Math.imul(h1, 0x9e3779b1) >>> 0) & mask;
    for (;;) {
      if (!this.occ[s]) {
        this.occ[s] = 1;
        this.k1[s] = h1;
        this.k2[s] = h2;
        this.spec[s] = spec;
        this.curB[s] = -1;
        this.curC[s] = -1;
        this.used++;
        return s;
      }
      if (this.k1[s] === h1 && this.k2[s] === h2) return s;
      s = (s + 1) & mask;
    }
  }

  private grow() {
    const old = {
      k1: this.k1, k2: this.k2, occ: this.occ, spec: this.spec, cnt: this.cnt, cntChunk: this.cntChunk,
      bdf: this.bdf, cdf: this.cdf, curB: this.curB, curBc: this.curBc, curC: this.curC, curCc: this.curCc,
      sR: this.sR, sR2: this.sR2, sY2: this.sY2,
    };
    const oc = this.cap;
    this.cap *= 2;
    const c = this.cap;
    this.k1 = new Int32Array(c); this.k2 = new Int32Array(c); this.occ = new Uint8Array(c);
    this.spec = new Uint16Array(c); this.cnt = new Int32Array(c); this.cntChunk = new Int32Array(c);
    this.bdf = new Int32Array(c); this.cdf = new Int32Array(c); this.curB = new Int32Array(c);
    this.curBc = new Int32Array(c); this.curC = new Int32Array(c); this.curCc = new Int32Array(c);
    this.sR = new Float64Array(c); this.sR2 = new Float64Array(c); this.sY2 = new Float64Array(c);
    const mask = c - 1;
    for (let i = 0; i < oc; i++) {
      if (!old.occ[i]) continue;
      let s = (Math.imul(old.k1[i], 0x9e3779b1) >>> 0) & mask;
      while (this.occ[s]) s = (s + 1) & mask;
      this.occ[s] = 1; this.k1[s] = old.k1[i]; this.k2[s] = old.k2[i]; this.spec[s] = old.spec[i];
      this.cnt[s] = old.cnt[i]; this.cntChunk[s] = old.cntChunk[i]; this.bdf[s] = old.bdf[i];
      this.cdf[s] = old.cdf[i]; this.curB[s] = old.curB[i]; this.curBc[s] = old.curBc[i];
      this.curC[s] = old.curC[i]; this.curCc[s] = old.curCc[i]; this.sR[s] = old.sR[i];
      this.sR2[s] = old.sR2[i]; this.sY2[s] = old.sY2[i];
    }
  }

  get tableSize(): number {
    return this.used;
  }

  finish(extra: Partial<BackgroundHeader> = {}): BackgroundModel {
    const Nb = this.exposures.length;
    const Nc = this.nChunks;
    const N = this.nTokens;
    const L = this.chunkLen;
    const invE = this.exposures.reduce((s, e) => s + 1 / e, 0) / Math.max(1, Nb);
    // flush and pick survivors per family
    const byFam: number[][] = FAMILY_NAMES.map(() => []);
    for (let p = 0; p < this.cap; p++) {
      if (!this.occ[p]) continue;
      this.flushBook(p);
      this.flushChunk(p);
      const f = this.spec[p] & 15;
      if (this.cnt[p] >= (this.thresholds[FAMILY_NAMES[f]] ?? 1)) byFam[f].push(p);
    }
    const keep: number[] = [];
    const thresholds = { ...this.thresholds };
    const familyCounts: Record<string, number> = {};
    for (let f = 1; f < FAMILY_NAMES.length; f++) {
      const name = FAMILY_NAMES[f];
      let list = byFam[f];
      const cap = this.budget[name] ?? Infinity;
      if (list.length > cap) {
        list.sort((a, b) => this.cnt[b] - this.cnt[a]);
        const t = this.cnt[list[cap - 1]];
        list = list.filter((p) => this.cnt[p] > t);
        thresholds[name] = t + 1;
      }
      familyCounts[name] = list.length;
      for (const p of list) keep.push(p);
    }
    keep.sort((a, b) => (this.k1[a] >>> 0) - (this.k1[b] >>> 0) || (this.k2[a] & 0xff) - (this.k2[b] & 0xff));
    // drop exact (h1, fp) duplicates — ambiguous at lookup
    const uniq: number[] = [];
    for (let i = 0; i < keep.length; i++) {
      const p = keep[i];
      const q = uniq.length ? uniq[uniq.length - 1] : -1;
      if (q >= 0 && this.k1[q] === this.k1[p] && (this.k2[q] & 0xff) === (this.k2[p] & 0xff)) continue;
      uniq.push(p);
    }
    const n = uniq.length;
    const keys = new Uint32Array(n), fp = new Uint8Array(n), C = new Uint32Array(n);
    const Db = new Uint16Array(n), Dc = new Uint32Array(n), qkb = new Uint8Array(n), qkc = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const p = uniq[i];
      keys[i] = this.k1[p] >>> 0;
      fp[i] = this.k2[p] & 0xff;
      C[i] = this.cnt[p];
      Db[i] = this.bdf[p];
      Dc[i] = this.cdf[p];
      // book level: Gamma-Poisson moments over all background books (zeros included)
      const rbar = this.sR[p] / Nb;
      const s2 = Nb > 1 ? Math.max(0, (this.sR2[p] - Nb * rbar * rbar) / (Nb - 1)) : 0;
      const tau2 = s2 - rbar * invE;
      qkb[i] = quantK(tau2 > 0 ? (rbar * rbar) / tau2 : K_INF);
      // chunk level: NB moments over full chunks
      const mY = this.cntChunk[p] / Math.max(1, Nc);
      const vY = Nc > 1 ? Math.max(0, (this.sY2[p] - Nc * mY * mY) / (Nc - 1)) : 0;
      qkc[i] = quantK(vY > mY ? (mY * mY) / (vY - mY) : K_INF);
    }
    void L;
    const header: BackgroundHeader = {
      version: MODEL_VERSION, lattice: this.lattice, chunkLen: this.chunkLen, thresholds,
      nTokens: N, nBooks: Nb, nChunks: Nc, bookExposures: this.exposures, invExposureMean: invE,
      familyCounts, books: this.names, tokenizer: TOKENIZER_VERSION, ...extra,
    };
    return new BackgroundModel(header, keys, fp, C, Db, Dc, qkb, qkc);
  }
}
