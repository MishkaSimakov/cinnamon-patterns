// Neural integration (offline, Node): map integrated-gradient spans of the neural branch onto
// lattice patterns. (a) attention support of reported patterns; (b) neural-proposed patterns
// (lattice patterns enriched inside top spans), verified by the cinnamon score.
import { readFileSync } from "node:fs";
import {
  cinnamonBook, cinnamonScore, enumerate, F_BOUND, keyHasPropn, patternKey, renderKey, type Session,
  type TOcc, templateOverlap,
} from "../core/index.js";

export interface BookSpans {
  spans: [number, number, number][]; // char start, end, score (sorted by start)
  chunks: [number, number][]; // attributed chunk char ranges (sorted)
  chunkSpans: [number, number][][]; // spans per chunk
}

/** spans.jsonl + chunk index (id → [path, charStart, charEnd, set]) → per book path. */
export function loadSpans(spansPath: string, chunkIndexPath: string): Map<string, BookSpans> {
  const index = JSON.parse(readFileSync(chunkIndexPath, "utf8")) as Record<string, [string, number, number, string]>;
  const out = new Map<string, BookSpans>();
  const chunkOf = new Map<string, number>();
  for (const [id, [path, a, b]] of Object.entries(index)) {
    let bs = out.get(path);
    if (!bs) out.set(path, (bs = { spans: [], chunks: [], chunkSpans: [] }));
    bs.chunks.push([a, b]);
    chunkOf.set(id, -1);
  }
  for (const bs of out.values()) bs.chunks.sort((x, y) => x[0] - y[0]);
  for (const line of readFileSync(spansPath, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const d = JSON.parse(line) as { book_path: string; char_start: number; char_end: number; score: number };
    const bs = out.get(d.book_path);
    if (!bs) continue;
    bs.spans.push([d.char_start, d.char_end, d.score]);
  }
  for (const bs of out.values()) {
    bs.spans.sort((x, y) => x[0] - y[0]);
    bs.chunkSpans = bs.chunks.map(() => []);
    for (const s of bs.spans) {
      const c = findChunk(bs, s[0]);
      if (c >= 0) bs.chunkSpans[c].push([s[0], s[1]]);
    }
  }
  return out;
}

function findChunk(bs: BookSpans, pos: number): number {
  let lo = 0, hi = bs.chunks.length - 1, k = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (bs.chunks[m][0] <= pos) { k = m; lo = m + 1; } else hi = m - 1;
  }
  return k >= 0 && pos < bs.chunks[k][1] ? k : -1;
}

interface OccHit {
  inChunk: boolean;
  hit: boolean;
  p: number; // chance that a random placement of an interval this long in the chunk hits a span
}

/** Locate an occurrence (char range) among attributed chunks and spans. */
function occHit(bs: BookSpans | undefined, cs: number, ce: number): OccHit {
  if (!bs) return { inChunk: false, hit: false, p: 0 };
  const c = findChunk(bs, cs);
  if (c < 0 || ce > bs.chunks[c][1]) return { inChunk: false, hit: false, p: 0 };
  const [a, b] = bs.chunks[c];
  const len = ce - cs;
  let hit = false, cover = 0;
  for (const [s, e] of bs.chunkSpans[c]) {
    if (s < ce && e > cs) hit = true;
    cover += e - s + len;
  }
  return { inChunk: true, hit, p: Math.min(1, cover / Math.max(1, b - a)) };
}

function charRange(s: Session, d: number, start: number, end: number): [number, number] {
  const doc = s.docs[d];
  let a = start;
  while (a < end - 1 && doc.flags[a] & F_BOUND) a++;
  return [doc.cs[a], doc.ce[end - 1]];
}

export interface Attention {
  inChunks: number; // occurrences inside attributed chunks
  hits: number; // … overlapping a top span
  expected: number; // expected hits under random placement
  enrichment: number; // hits / expected
}

/** Attention support of a pattern from its (template) occurrences. */
export function attentionOf(s: Session, paths: string[], spans: Map<string, BookSpans>, occ: TOcc[]): Attention {
  let n = 0, h = 0, ex = 0;
  for (const o of occ) {
    const [cs, ce] = charRange(s, o.doc, o.start, o.end);
    const r = occHit(spans.get(paths[o.doc]), cs, ce);
    if (!r.inChunk) continue;
    n++;
    if (r.hit) h++;
    ex += r.p;
  }
  return { inChunks: n, hits: h, expected: round(ex, 2), enrichment: round(ex > 0 ? h / ex : 0, 3) };
}

export interface Proposal {
  key: string;
  rendering: string;
  inChunks: number;
  hits: number;
  expected: number;
  enrichment: number;
  z: number;
  hitBooks: number;
  cinnamon: { score: number; robustLift: number; coverage: number; ok: boolean };
  pass: boolean;
  coveredBy: number | null; // rank of the cinnamon pattern whose matches contain it
}

/**
 * Lattice patterns most enriched in top spans of the author's attributed chunks
 * (z = (hits − E)/√Σp(1−p), ≥ 8 hits in ≥ 3 books, names excluded), verified by the cinnamon
 * score on all of the author's books; `pass` = floors met and score ≥ log 2.
 */
export function proposals(
  s: Session, paths: string[], spans: Map<string, BookSpans>, cinnamonTemplates: { rank: number; occ: TOcc[] }[], k = 40,
): Proposal[] {
  type Acc = { n: number; h: number; ex: number; v: number; books: Set<number>; occ: TOcc[]; d: number; st: number; en: number; spec: number };
  const acc = new Map<number, Acc>();
  const bg = s.bg;
  s.docs.forEach((doc, d) => {
    const bs = spans.get(paths[d]);
    if (!bs) return;
    for (const [a, b] of bs.chunks) {
      // token range of the chunk
      let from = 0;
      while (from < doc.n && doc.ce[from] <= a) from++;
      let to = from;
      while (to < doc.n && doc.cs[to] < b) to++;
      enumerate(doc, bg.header.lattice, (h1, h2, spec, st, en) => {
        if (en > to) return;
        const i = bg.lookup(h1, h2);
        if (i < 0) return;
        const [cs, ce] = charRange(s, d, st, en);
        const r = occHit(bs, cs, ce);
        if (!r.inChunk) return;
        let x = acc.get(i);
        if (!x) acc.set(i, (x = { n: 0, h: 0, ex: 0, v: 0, books: new Set(), occ: [], d, st, en, spec }));
        x.n++;
        x.ex += r.p;
        x.v += r.p * (1 - r.p);
        if (r.hit) { x.h++; x.books.add(d); }
        if (x.occ.length < 2000) x.occ.push({ doc: d, start: st, end: en, gs: -1, ge: -1 });
      }, from, to);
    }
  });
  const N = bg.header.nTokens;
  const cands: (Proposal & { i: number; occ: TOcc[] })[] = [];
  for (const [i, x] of acc) {
    if (x.h < 8 || x.books.size < 3) continue;
    const key = patternKey(s.docs[x.d], x.spec, x.st, x.en);
    if (keyHasPropn(key)) continue;
    const z = (x.h - x.ex) / Math.sqrt(Math.max(x.v, 1e-9));
    const counts = s.counts.map((c) => c[i]);
    const cb = cinnamonBook(counts, s.E, bg.C[i], N, s.opts.cinnamon);
    const slot = s.poolOf[i];
    const kw = slot >= 0 ? s.diag!.kw[slot] : 0;
    const score = cinnamonScore(cb, kw, s.opts.cinnamon);
    cands.push({
      i, occ: x.occ, key, rendering: renderKey(key), inChunks: x.n, hits: x.h, expected: round(x.ex, 2),
      enrichment: round(x.h / Math.max(x.ex, 1e-9), 3), z: round(z, 2), hitBooks: x.books.size,
      cinnamon: { score: round(score, 3), robustLift: round(Math.exp(cb.robust), 3), coverage: round(cb.coverage, 3), ok: cb.ok },
      pass: Number.isFinite(score) && score >= Math.log(2), coveredBy: null,
    });
  }
  cands.sort((a, b) => b.z - a.z);
  const top = cands.slice(0, k);
  for (const p of top) {
    for (const t of cinnamonTemplates) {
      if (templateOverlap(p.occ, t.occ) >= 0.5) { p.coveredBy = t.rank; break; }
    }
  }
  return top.map(({ i: _i, occ: _o, ...rest }) => rest);
}

function round(x: number, d: number): number {
  if (!Number.isFinite(x)) return x;
  const f = 10 ** d;
  return Math.round(x * f) / f;
}
