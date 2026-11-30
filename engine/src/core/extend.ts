// Maximal (closed) templates: grow a robust pattern by neighbouring tokens or classes, fill its
// gap, or specialise a class slot, as long as the coverage/frequency floors hold and the
// cinnamon score does not drop. Templates longer than the lattice are scored against an upper
// bound of their background count: the smallest count of any lattice sub-window that generalises
// them (absent windows are below their family threshold).
import { enumerate, FAM_A, FAM_G, FAM_L, FAM_S, FAM_W, specA, specB, specFamily } from "./lattice.js";
import { type CinnamonParams, chunkPresence, cinnamonBook, cinnamonScore, topicPenalty } from "./cinnamon.js";
import { kruskalEpsilon2 } from "./stats.js";
import { speechShare } from "./group.js";
import { symbols } from "./symbols.js";
import { lexClass } from "./lexclass.js";
import { BOUNDARY, type Doc, F_BOUND, F_CAPMID, F_FUNC, F_PROPN, POS_CODE } from "./tokenize.js";
import type { BackgroundModel } from "./background.js";

export type Slot = { k: "lit" | "abs"; sym: number } | { k: "gap"; max: number };

export interface TOcc {
  doc: number;
  start: number; // first token
  end: number; // exclusive
  gs: number; // gap start (−1 if none)
  ge: number; // gap end (exclusive)
}

export interface Template {
  slots: Slot[];
  occ: TOcc[];
}

export interface TemplateStats {
  topic: number; // topic penalty (see cinnamon.ts)
  presenceRatio: number;
  counts: number[]; // per book
  bgCount: number; // exact count or upper bound
  bgExact: boolean;
  bgBooks: number; // books of the background containing the bounding pattern
  kw: number;
  cin: number; // cinnamon score
  robust: number;
  coverage: number;
  medianRate: number;
}

export interface Fillers {
  slot: string; // e.g. "ADJ" or "…"
  position: number; // slot index in the template
  distinct: number;
  top: { text: string; count: number }[];
}

const GAP_SYM = "…";

/** Template slots of a lattice pattern from its key family and one occurrence. */
export function templateOf(doc: Doc, spec: number, start: number, end: number): Slot[] | null {
  const fam = specFamily(spec);
  if (fam === FAM_S) return null;
  const slots: Slot[] = [];
  const tok = (t: number, abstract: boolean): Slot =>
    abstract && !(doc.flags[t] & F_FUNC) ? { k: "abs", sym: doc.abs[t] } : { k: "lit", sym: doc.lit[t] };
  if (fam === FAM_G) {
    const a = specA(spec), b = specB(spec);
    for (let q = 0; q < a; q++) slots.push(tok(start + q, false));
    slots.push({ k: "gap", max: 4 });
    for (let q = b; q > 0; q--) slots.push(tok(end - q, false));
    return slots;
  }
  for (let t = start; t < end; t++) slots.push(tok(t, fam === FAM_A));
  return slots;
}

/** Align an occurrence of the original lattice pattern (gap position for G). */
export function toTOcc(doc: number, spec: number, start: number, end: number): TOcc {
  if (specFamily(spec) === FAM_G) {
    const a = specA(spec), b = specB(spec);
    return { doc, start, end, gs: start + a, ge: end - b };
  }
  return { doc, start, end, gs: -1, ge: -1 };
}

export function slotText(s: Slot): string {
  if (s.k === "gap") return GAP_SYM;
  return symbols.str[s.sym];
}

/** Canonical key of a template ("X:" + slot texts). */
export function templateKey(slots: Slot[]): string {
  return "X:" + slots.map(slotText).join(" ");
}

export interface ExtendContext {
  docs: Doc[];
  bg: BackgroundModel;
  E: ArrayLike<number>;
  L: number; // chunk length for the within-author penalty
  cp: CinnamonParams;
  /** text unit of each document (short texts binned; see textUnits) */
  unitOf?: ArrayLike<number>;
  minShare: number; // an extension keeps at least this share of the current occurrences
  maxLen: number; // max template length in tokens (gap counts as one)
  maxSteps: number;
  punctMinBgRate?: number;
}

/** Per-book counts, background bound, within-author penalty and cinnamon score. */
/** Some content slot of the template is a noun (first occurrence). */
function templateHasNoun(ctx: ExtendContext, t: Template): boolean {
  const o = t.occ[0];
  if (!o) return false;
  const d = ctx.docs[o.doc];
  for (let i = 0; i < t.slots.length; i++) {
    const p = slotPosition(t.slots, o, i);
    if (p < 0 || d.flags[p] & (F_FUNC | F_BOUND)) continue;
    if (d.pos[p] === POS_CODE.NOUN && !(ctx.cp.spareAbstract && isAbstractNoun(symbols.str[d.lit[p]]))) return true;
  }
  return false;
}

/** v5: an abstract noun or a rare synonym (WordNet): word choice, spared the topic penalty. */
export function isAbstractNoun(w: string): boolean {
  return lexClass(w, true) === "abstract";
}

/** Every literal/class content slot of the template is a noun (first occurrence). */
function templateNounOnly(ctx: ExtendContext, t: Template): boolean {
  const o = t.occ[0];
  if (!o) return false;
  const d = ctx.docs[o.doc];
  let any = false;
  for (let i = 0; i < t.slots.length; i++) {
    const p = slotPosition(t.slots, o, i);
    if (p < 0 || d.flags[p] & (F_FUNC | F_BOUND)) continue;
    if (d.pos[p] !== POS_CODE.NOUN) return false;
    any = true;
  }
  return any;
}

export function templateStats(ctx: ExtendContext, t: Template, seedBg: { count: number; books: number; kb?: number } | null): TemplateStats {
  let bgCount = Infinity, bgBooks = 0, exact = false;
  if (seedBg) { bgCount = seedBg.count; bgBooks = seedBg.books; }
  if (t.occ.length) {
    const b = bgBound(ctx, t.slots, t.occ[0]);
    if (b.exact && b.count <= bgCount) { exact = true; bgCount = b.count; bgBooks = b.books; }
    else if (b.count < bgCount) { bgCount = b.count; bgBooks = b.books; exact = false; }
  }
  if (!Number.isFinite(bgCount)) bgCount = 0;
  const nk = seedBg?.kb ?? Infinity;
  return occStats(ctx, t.occ, t.slots, bgCount, exact, bgBooks, nk, Number.isFinite(nk) && templateHasNoun(ctx, t), templateHasNoun(ctx, t));
}

/**
 * Statistics of a set of matches against a background count: per-book counts, within-author
 * separability, topic penalty (scene clumping, background burstiness of nouns), cinnamon score.
 * Used for single templates and for merged display groups (their union of matches).
 */
export function occStats(
  ctx: ExtendContext, occ: TOcc[], slots: Slot[], bgCount: number, exact: boolean, bgBooks: number, kb: number, nounOnly: boolean,
  hasNoun = true,
): TemplateStats {
  const n = ctx.docs.length;
  const counts = new Array(n).fill(0);
  for (const o of occ) counts[o.doc]++;
  // chunk-level within-author separability
  const L = ctx.L;
  const chunkBase: number[] = [];
  const chunkE: number[] = [], chunkDoc: number[] = [];
  ctx.docs.forEach((d, i) => {
    chunkBase.push(chunkE.length);
    const full = Math.floor(d.exposure / L);
    if (full === 0) { chunkE.push(Math.max(1, d.exposure)); chunkDoc.push(i); }
    for (let c = 0; c < full; c++) { chunkE.push(L); chunkDoc.push(i); }
  });
  const y = new Float64Array(chunkE.length);
  for (const o of occ) {
    const d = ctx.docs[o.doc];
    const full = Math.floor(d.exposure / L);
    const c = full === 0 ? 0 : Math.floor(d.widx[o.start] / L);
    if (full > 0 && c >= full) continue;
    y[chunkBase[o.doc] + c]++;
  }
  const bookRate = counts.map((c, d) => c / ctx.E[d]);
  const pres = chunkPresence(y, chunkDoc, chunkE, bookRate);
  for (let j = 0; j < y.length; j++) y[j] /= chunkE[j];
  const kw = kruskalEpsilon2(y, chunkDoc, n);
  const N = ctx.bg.header.nTokens;
  const cb = cinnamonBook(counts, ctx.E, bgCount, N, ctx.cp, ctx.unitOf);
  const topic = topicPenalty(pres.presence, pres.expected, kb, bgCount, nounOnly, ctx.cp, speechShare(ctx.docs, occ), hasNoun);
  const punctOnly = slots.every((sl) => sl.k === "gap" || (sl.k === "lit" && (symbols.str[sl.sym] === BOUNDARY || /^[^\p{L}\p{N}]+$/u.test(symbols.str[sl.sym]))));
  if (punctOnly && bgCount / N < (ctx.punctMinBgRate ?? 0)) cb.ok = false;
  return {
    counts, bgCount, bgExact: exact, bgBooks, kw, cin: cinnamonScore(cb, kw, ctx.cp) - readabilityPenalty(slots) - topic, robust: cb.robust,
    topic, presenceRatio: (pres.presence + 5) / (pres.expected + 5),
    coverage: cb.coverage, medianRate: cb.medianRate,
  };
}

/**
 * Display penalty (log-lift units): an unfilled gap costs 0.3, and a bare punctuation mark
 * next to the gap (", … —.", "yes; ….") another 0.2 — such templates are hard to read.
 */
export function readabilityPenalty(slots: Slot[]): number {
  const g = slots.findIndex((s) => s.k === "gap");
  if (g < 0) return 0;
  let p = 0.3;
  const isPunct = (s: Slot | undefined) => !!s && s.k === "lit" && /^[^\p{L}\p{N}]+$/u.test(symbols.str[s.sym]) && symbols.str[s.sym] !== BOUNDARY;
  const leftWordless = slots.slice(0, g).every((s) => isPunct(s) || (s.k === "lit" && symbols.str[s.sym] === BOUNDARY));
  const rightWordless = slots.slice(g + 1).every((s) => isPunct(s));
  if (leftWordless || rightWordless) p += 0.2;
  return p;
}

/** Share of the occurrences of a that overlap (share a token with) an occurrence of b. */
export function templateOverlap(a: TOcc[], b: TOcc[]): number {
  if (!a.length) return 0;
  const byDoc = new Map<number, [number, number][]>();
  for (const o of b) {
    if (!byDoc.has(o.doc)) byDoc.set(o.doc, []);
    byDoc.get(o.doc)!.push([o.start, o.end]);
  }
  for (const l of byDoc.values()) l.sort((x, y) => x[0] - y[0]);
  let hit = 0;
  for (const o of a) {
    const l = byDoc.get(o.doc);
    if (!l) continue;
    let lo = 0, hi = l.length - 1, k = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (l[m][0] < o.end) { k = m; lo = m + 1; } else hi = m - 1;
    }
    // intervals are short; look back a few for one reaching o.start
    for (let j = k; j >= 0 && j > k - 8; j--) if (l[j][1] > o.start) { hit++; break; }
  }
  return hit / a.length;
}

/**
 * Upper bound of the background count of a template from one of its occurrences: the minimum
 * over lattice emissions inside the occurrence that generalise the template (W/L windows over
 * literal slots, A windows over any non-gap slots, G emissions whose anchors are literal slots).
 * A generalising emission absent from the table bounds the count by its family threshold − 1.
 * `exact` when the template itself is a lattice pattern found in the table.
 */
export function bgBound(ctx: ExtendContext, slots: Slot[], o: TOcc): { count: number; books: number; exact: boolean } {
  const doc = ctx.docs[o.doc];
  const bg = ctx.bg;
  // slot kind per stream position
  const kind = new Map<number, "lit" | "abs" | "gap">();
  let si = 0;
  for (let t = o.start; t < o.end; t++) {
    if (o.gs >= 0 && t >= o.gs && t < o.ge) { kind.set(t, "gap"); continue; }
    const s = slots[si];
    if (s.k === "gap") { si++; }
    const s2 = slots[si];
    kind.set(t, s2.k === "gap" ? "gap" : s2.k);
    si++;
  }
  let count = Infinity, books = 0, exact = false;
  const hasGap = o.gs >= 0;
  enumerate(doc, bg.header.lattice, (h1, h2, spec, a, b) => {
    if (a < o.start || b > o.end) return;
    const fam = spec & 15;
    if (fam === FAM_S) return;
    let ok = true;
    if (fam === FAM_G) {
      const la = specA(spec), lb = specB(spec);
      for (let t = a; t < a + la; t++) if (kind.get(t) !== "lit") ok = false;
      for (let t = b - lb; t < b; t++) if (kind.get(t) !== "lit") ok = false;
    } else {
      for (let t = a; t < b; t++) {
        const k = kind.get(t);
        if (k === "gap" || (k === "abs" && (fam === FAM_W || fam === FAM_L))) { ok = false; break; }
      }
    }
    if (!ok) return;
    const i = bg.lookup(h1, h2);
    const c = i >= 0 ? bg.C[i] : bg.threshold(spec) - 1;
    const whole = a === o.start && b === o.end;
    let isSelf = false;
    if (whole && i >= 0) {
      if (fam === FAM_G) isSelf = hasGap && slots.length === specA(spec) + specB(spec) + 1;
      else if (!hasGap) {
        // the same view: A ⇔ every content token is a class slot; L/W ⇔ all literal
        let allContentAbs = true, allLit = true;
        for (let t = a; t < b; t++) {
          const k = kind.get(t);
          if (k !== "lit") allLit = false;
          if ((k === "abs") !== !(doc.flags[t] & F_FUNC)) allContentAbs = false;
        }
        isSelf = fam === FAM_A ? allContentAbs : allLit;
      }
    }
    if (c < count || (c === count && isSelf)) {
      count = c;
      books = i >= 0 ? bg.Db[i] : 0;
      exact = isSelf;
    }
  }, o.start, o.end);
  return { count, books, exact };
}

type Op = { kind: "left" | "right" | "gapfill" | "specialise"; slots: Slot[]; occ: TOcc[] };

function slotEq(a: Slot, b: Slot): boolean {
  if (a.k !== b.k) return false;
  if (a.k === "gap" || b.k === "gap") return a.k === b.k;
  return a.sym === (b as { sym: number }).sym;
}

/** Candidate one-step extensions of a template, with their surviving occurrences. */
function candidates(ctx: ExtendContext, t: Template): Op[] {
  const left = new Map<string, Op>(), right = new Map<string, Op>(), gap = new Map<string, Op>();
  const spec = new Map<string, Op>();
  const gapIdx = t.slots.findIndex((s) => s.k === "gap");
  const absIdx = t.slots.map((s, i) => (s.k === "abs" ? i : -1)).filter((i) => i >= 0);
  const add = (m: Map<string, Op>, key: string, mk: () => Slot[], kind: Op["kind"], o: TOcc) => {
    let op = m.get(key);
    if (!op) m.set(key, (op = { kind, slots: mk(), occ: [] }));
    op.occ.push(o);
  };
  for (const o of t.occ) {
    const d = ctx.docs[o.doc];
    // left neighbour (sentence marker allowed, nothing beyond it)
    if (!(d.flags[o.start] & F_BOUND) && o.start > 0) {
      const p = o.start - 1;
      const lit: Slot = { k: "lit", sym: d.lit[p] };
      add(left, "l" + lit.sym, () => [lit, ...t.slots], "left", { ...o, start: p });
      if (!(d.flags[p] & (F_FUNC | F_BOUND))) {
        const ab: Slot = { k: "abs", sym: d.abs[p] };
        add(left, "a" + ab.sym, () => [ab, ...t.slots], "left", { ...o, start: p });
      }
    }
    // two tokens on the left: an outer literal and an inner class ("as" + ADJ before "as a NOUN")
    if (!(d.flags[o.start] & F_BOUND) && o.start > 1 && !(d.flags[o.start - 1] & (F_FUNC | F_BOUND))) {
      const p = o.start - 1, q = o.start - 2;
      {
        const outer: Slot = { k: "lit", sym: d.lit[q] };
        const inner: Slot = { k: "abs", sym: d.abs[p] };
        add(left, "L2" + outer.sym + ":" + inner.sym, () => [outer, inner, ...t.slots], "left", { ...o, start: q });
      }
    }
    // two tokens on the right: an inner class and an outer literal
    if (o.end + 1 < d.n && !(d.flags[o.end] & (F_BOUND | F_FUNC)) && !(d.flags[o.end + 1] & F_BOUND)) {
      const p = o.end, q = o.end + 1;
      const inner: Slot = { k: "abs", sym: d.abs[p] };
      const outer: Slot = { k: "lit", sym: d.lit[q] };
      add(right, "R2" + inner.sym + ":" + outer.sym, () => [...t.slots, inner, outer], "right", { ...o, end: q + 1 });
    }
    // right neighbour (same sentence)
    if (o.end < d.n && !(d.flags[o.end] & F_BOUND)) {
      const p = o.end;
      const lit: Slot = { k: "lit", sym: d.lit[p] };
      add(right, "l" + lit.sym, () => [...t.slots, lit], "right", { ...o, end: p + 1 });
      if (!(d.flags[p] & F_FUNC)) {
        const ab: Slot = { k: "abs", sym: d.abs[p] };
        add(right, "a" + ab.sym, () => [...t.slots, ab], "right", { ...o, end: p + 1 });
      }
    }
    // gap fill: the literal or abstract content of the gap
    if (gapIdx >= 0 && o.gs >= 0) {
      const litS: Slot[] = [], absS: Slot[] = [];
      for (let q = o.gs; q < o.ge; q++) {
        litS.push({ k: "lit", sym: d.lit[q] });
        absS.push(d.flags[q] & F_FUNC ? { k: "lit", sym: d.lit[q] } : { k: "abs", sym: d.abs[q] });
      }
      const mk = (fill: Slot[]) => () => [...t.slots.slice(0, gapIdx), ...fill, ...t.slots.slice(gapIdx + 1)];
      const filled = { ...o, gs: -1, ge: -1 };
      add(gap, "l" + litS.map((s) => (s as { sym: number }).sym).join(","), mk(litS), "gapfill", filled);
      add(gap, "a" + absS.map((s) => s.k + (s as { sym: number }).sym).join(","), mk(absS), "gapfill", filled);
    }
    // specialise a class slot to its literal filler
    for (const i of absIdx) {
      const tokPos = slotPosition(t.slots, o, i);
      if (tokPos < 0) continue;
      const lit: Slot = { k: "lit", sym: d.lit[tokPos] };
      add(spec, i + ":" + lit.sym, () => t.slots.map((s, j) => (j === i ? lit : s)), "specialise", o);
    }
  }
  return [...left.values(), ...right.values(), ...gap.values(), ...spec.values()];
}

/** Stream position of slot i in an occurrence (−1 for a gap). */
export function slotPosition(slots: Slot[], o: TOcc, i: number): number {
  let t = o.start;
  for (let j = 0; j < slots.length; j++) {
    if (slots[j].k === "gap") {
      if (j === i) return -1;
      t = o.ge;
      continue;
    }
    if (j === i) return t;
    t++;
  }
  return -1;
}

/**
 * Greedy maximal extension. Each step takes the candidate with the best cinnamon score among
 * those keeping ≥ minShare of the current occurrences, passing the floors and not lowering the
 * score; stops when none qualifies.
 */
export function extendTemplate(ctx: ExtendContext, seed: Template, seedBg: { count: number; books: number; kb?: number } | null): { t: Template; st: TemplateStats; steps: string[] } {
  let cur = seed;
  let st = templateStats(ctx, cur, seedBg);
  const seedCin = st.cin;
  const steps: string[] = [];
  for (let step = 0; step < ctx.maxSteps; step++) {
    if (cur.slots.length >= ctx.maxLen) break;
    let best: { t: Template; st: TemplateStats; kind: string } | null = null;
    for (const op of candidates(ctx, cur)) {
      if (op.occ.length < ctx.minShare * cur.occ.length) continue;
      if (op.slots.length > ctx.maxLen) continue;
      const t: Template = { slots: op.slots, occ: op.occ };
      const s = templateStats(ctx, t, seedBg ? { count: Infinity, books: 0, kb: seedBg.kb } : null);
      // a near-universal continuation (≥ 80 % of matches) is the more readable form: allow a
      // small drop of the score for it ("with reference" → "with reference to")
      // a class slot added at an edge ("NOUN, as …") must earn its place: +0.05 at least
      const edge = op.kind === "left" ? op.slots[0] : op.kind === "right" ? op.slots[op.slots.length - 1] : null;
      const edgeAbs = edge !== null && edge.k === "abs";
      const tol = edgeAbs ? -0.05 : op.occ.length >= 0.8 * cur.occ.length ? 0.1 : 1e-9;
      if (!Number.isFinite(s.cin) || s.cin < st.cin - tol || s.cin < seedCin - 0.15) continue;
      if (!best || s.cin > best.st.cin) best = { t, st: s, kind: op.kind };
    }
    if (!best) break;
    cur = best.t;
    st = best.st;
    steps.push(best.kind);
  }
  return { t: cur, st, steps };
}

/** Top literal fillers of every class slot and of the gap. */
export function fillersOf(docs: Doc[], t: Template, k = 5): Fillers[] {
  const out: Fillers[] = [];
  t.slots.forEach((s, i) => {
    if (s.k === "lit") return;
    const m = new Map<string, number>();
    for (const o of t.occ) {
      const d = docs[o.doc];
      let text: string;
      // names (PROPN-tagged or capitalised mid-sentence) are not shown as fillers
      const isName = (q: number) => (d.flags[q] & (F_PROPN | F_CAPMID)) !== 0;
      if (s.k === "gap") {
        if (o.gs < 0) continue;
        const parts: string[] = [];
        let name = false;
        for (let q = o.gs; q < o.ge; q++) { parts.push(symbols.str[d.lit[q]]); if (isName(q)) name = true; }
        if (name) continue;
        text = parts.join(" ");
      } else {
        const p = slotPosition(t.slots, o, i);
        if (p < 0 || isName(p)) continue;
        text = symbols.str[d.lit[p]];
      }
      m.set(text, (m.get(text) ?? 0) + 1);
    }
    const top = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map(([text, count]) => ({ text, count }));
    out.push({ slot: slotText(s), position: i, distinct: m.size, top });
  });
  return out;
}

/** Highlight token ranges of an occurrence (everything but the gap). */
export function highlightRanges(o: TOcc): [number, number][] {
  if (o.gs < 0) return [[o.start, o.end]];
  return [[o.start, o.gs], [o.ge, o.end]];
}

export { BOUNDARY, FAM_L, FAM_W, slotEq };
