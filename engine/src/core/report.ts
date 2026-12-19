// Report building: per pattern rendering, rates, book coverage, scores and example fragments
// drawn round-robin from different books; JSON and Markdown renderings.
import { FAMILY_NAMES, renderKey, specA, specB, specFamily, FAM_G } from "./lattice.js";
import type { CinnamonCluster, Session } from "./mine.js";
import { fillersOf, type Fillers, highlightRanges, type TOcc } from "./extend.js";
import { speechShare } from "./group.js";
import { typicalLift } from "./cinnamon.js";
import { VARIANTS, type Variant } from "./scoring.js";
import { F_BOUND, type Doc } from "./tokenize.js";
import { symbols } from "./symbols.js";

export interface Fragment {
  book: string;
  text: string;
  /** highlighted ranges inside `text` */
  highlights: [number, number][];
  /** char range of the match in the original book text */
  charStart: number;
  charEnd: number;
}

export interface PatternReport {
  rank: number;
  key: string;
  rendering: string;
  family: string;
  score: number;
  scores: Record<string, number>;
  ratio: number; // pooled author rate / background rate
  authorPerMillion: number;
  backgroundPerMillion: number;
  backgroundBooks: string; // "37/162"
  booksWith: number;
  nBooks: number;
  perBook: { book: string; count: number; perMillion: number; ratio: number }[];
  withinAuthor: number; // Kruskal–Wallis ε² across books
  minBookAuc: number;
  members: string[];
  examples: Fragment[];
  // ---- added in engine 0.2 (all optional for older readers) ----
  /** class slots and the gap with their most frequent literal fillers */
  fillers?: Fillers[];
  /** cinnamon-ranking details */
  cinnamon?: {
    robustLift: number; // lift held by ~80 % of the books (q-quantile, shrunk)
    coverage: number; // share of books containing it
    medianPer100kWords: number; // median per-book rate, per 100k words (1 word ≈ 1.2 tokens)
    backgroundExact: boolean; // false: background count is an upper bound (template longer than the lattice)
    topicPenalty?: number; // 0.3: topic/genre penalty applied to the score (log units)
    scenePresence?: number; // 0.3: chunks containing it / Poisson expectation (< 1: clumped in scenes)
  };
  /**
   * 0.3, the display number: median over the author's books of the per-book rate divided by the
   * central background rate (C + ½)/N — "in a typical book, N× more often than in general
   * English". A lower bound when ratioIsLowerBound.
   */
  typicalLift?: number;
  /** 0.3: share of the matches inside quoted dialogue (paragraph quote parity) */
  speechShare?: number;
  /**
   * 0.4: habit | dialect | orthography (spelling preference, usually the publisher's);
   * ("tags", inverted dialogue tags, until 0.6; old reports may still carry it)
   * 0.5: subject (recurring subject matter, in Report.subject)
   */
  kind?: "habit" | "dialect" | "orthography" | "subject";
  /** 0.6: below the display floors (robust ×2, typical ×4), shown because the list was short */
  weak?: boolean;
  /** 0.4: background count behind the lift (an upper bound for long templates and groups' estimate) */
  bgHits?: number;
  /** 0.4: bgIsRare(bgHits, typicalLift): the lift is unstable; display "almost absent in general English (n hits in 162 books)" */
  bgRare?: boolean;
  /** key of the lattice pattern the template was grown from (equals key when not extended) */
  baseKey?: string;
  /** extension steps applied (left, right, gapfill, specialise) */
  extendedBy?: string[];
  /** true when ratio is a lower bound (background count bounded, not counted) */
  ratioIsLowerBound?: boolean;
  /**
   * 0.8: up to `options.matches` matches of the entry (absent when the option is 0), in the
   * shape of `examples`: round-robin over the books in book order, each book's share spread evenly
   * through its matches and listed in text order. Lattice entries draw on the stored
   * occurrences (`occCap`, spread over the books).
   */
  matches?: Fragment[];
}

export interface Report {
  engine: string;
  variant: Variant;
  books: { name: string; tokens: number; sentences: number }[];
  background: { tokens: number; books: number; patterns: number };
  candidates: number;
  pool: number;
  timingsMs: Record<string, number>;
  patterns: PatternReport[];
  unattested: { word: string; count: number; booksWith: number; capitalisedShare: number }[];
  /** added in 0.2: the attribution fingerprint (hybrid ranking) next to a cinnamon list */
  fingerprint?: PatternReport[];
  /**
   * added in 0.5: recurring subject matter — topical words (things, beings, places; WordNet) used
   * consistently more than in general English. `patterns` then holds the habits only.
   */
  subject?: PatternReport[];
}

const ENGINE = "cinnamon-engine 0.8";

/** Below this many background hits a lift is not quoted as a number. */
export const BG_RARE = 10;

/**
 * Thin background evidence: fewer than BG_RARE hits, or a ×100+ lift on fewer than 25 hits (the
 * multiplier then rests on the ½ pseudo-count). Shown as "almost absent in general English".
 */
export function bgIsRare(bgHits: number, typical: number): boolean {
  return bgHits < BG_RARE || (typical >= 100 && bgHits < 25);
}



export function buildReport(session: Session, variant: Variant = session.opts.variant, k = session.opts.topK): Report {
  const t0 = performance.now();
  session.progress("report", 0);
  const split = variant === "cinnamon" && session.opts.subjectSplit;
  const subjectK = split ? session.opts.subjectK : 0;
  if (variant === "cinnamon") {
    // one pass over the texts for every list's first clustering scan
    const lists: Variant[] = [split ? "habits" : "cinnamon"];
    if (subjectK > 0) lists.push("subject");
    if (session.opts.fingerprintK > 0) lists.push("fingerprint");
    session.prefetch(lists, session.opts.topK, { cinnamon: Math.ceil(k * 1.6), habits: Math.ceil(k * 1.6), subject: Math.ceil(subjectK * 1.6), fingerprint: session.opts.fingerprintK },
      (done, total) => session.progress("report", 0.1 * (done / Math.max(1, total))));
  }
  session.progress("report", 0.1);
  const patterns = variant === "cinnamon" ? cinnamonPatterns(session, k) : latticePatterns(session, variant, k);
  const subject = subjectK > 0 ? cinnamonPatterns(session, subjectK, "subject") : undefined;
  session.progress("report", 0.75);
  const fingerprint = variant === "cinnamon" && session.opts.fingerprintK > 0
    ? latticePatterns(session, "fingerprint", session.opts.fingerprintK) : undefined;
  session.progress("report", 0.95);
  const bg = session.bg;
  const N = bg.header.nTokens;
  // unattested words obey the cinnamon coverage rule and the name filter
  const minBooks = Math.max(Math.min(session.n, 2), Math.ceil(session.opts.cinnamon.coverage * session.n - 1e-9));
  const unattested = [...session.unattestedCounts.entries()]
    .map(([sym, a]) => {
      const count = a.reduce((x, y) => x + y, 0);
      return {
        word: symbols.str[sym], count, booksWith: a.filter((x) => x > 0).length,
        capitalisedShare: round((session.unattestedCap.get(sym) ?? 0) / count, 3),
      };
    })
    .filter((u) => u.count >= session.opts.minCount && u.booksWith >= minBooks && u.capitalisedShare <= session.opts.maxCapShare)
    .sort((a, b) => b.booksWith - a.booksWith || b.count - a.count)
    .slice(0, session.opts.unattested);
  session.timings.report = performance.now() - t0;
  const rep: Report = {
    engine: ENGINE,
    variant,
    books: session.docs.map((d) => ({ name: d.name, tokens: d.exposure, sentences: d.nSentences })),
    background: { tokens: N, books: bg.header.nBooks, patterns: bg.size },
    candidates: session.timings.candidates ?? 0,
    pool: session.pool.length,
    timingsMs: Object.fromEntries(Object.entries(session.timings).filter(([k]) => k !== "candidates").map(([k, v]) => [k, Math.round(v)])),
    patterns,
    unattested,
  };
  if (fingerprint) rep.fingerprint = fingerprint;
  if (subject) rep.subject = subject;
  return rep;
}

/** Cinnamon list: maximal templates of the cinnamon clusters. */
export function cinnamonPatterns(session: Session, k: number, list?: "habits" | "subject" | "cinnamon"): PatternReport[] {
  const bg = session.bg;
  const N = bg.header.nTokens;
  const totalE = session.E.reduce((a, b) => a + b, 0);
  return session.cinnamonClusters(k, list).map((cc: CinnamonCluster, r) => {
    const h = cc.cluster.head;
    const i = session.pool[h];
    if (!cc.template || !cc.stats) {
      const p = latticeEntry(session, h, cc.cluster.members, "cinnamon", r);
      p.speechShare = round(cc.speechShare, 3);
      if (session.opts.matches > 0) p.matches = matchFragments(session.docs, cc.occ, session.opts.matches);
      return p;
    }
    const st = cc.stats;
    const tot = st.counts.reduce((a, b) => a + b, 0);
    const bgc = Math.max(st.bgCount, 0.5);
    const mu = bgc / N;
    const scores: Record<string, number> = {};
    for (const v of VARIANTS) scores[v] = round(session.scores[v][h], 4);
    scores.cinnamon = round(st.cin, 4);
    let fam = cc.steps.length ? "X" : session.keys[h].slice(0, 1);
    const fillers = fillersOf(session.docs, cc.template);
    let key = cc.key, rendering = renderKey(cc.key);
    // group renderings lead with the representative (whose numbers the entry shows)
    const lead = [cc.variants.find((v) => v.key === cc.key), ...cc.variants.filter((v) => v.key !== cc.key)].filter((v): v is { key: string; rendering: string; count: number; note?: string } => !!v);
    if (cc.kind === "orthography") {
      // spelling preferences (toward, gray, center): usually the publisher's house style
      fam = "O";
      const forms = lead.length ? lead : [{ key: cc.key, rendering: renderKey(cc.key), count: cc.occ.length }];
      key = "O:" + forms.slice(0, 4).map((v) => v.key.slice(2)).join(" | ");
      rendering = "spelling: " + forms.slice(0, 3).map((v) => v.rendering).join(" · ");
    } else if (cc.dialect && cc.variants.length > 1) {
      // one entry for the author's eye-dialect; the forms are the variant fillers
      fam = "D";
      key = "D:" + lead.slice(0, 4).map((v) => v.key.slice(2)).join(" | ");
      rendering = "dialect: " + lead.slice(0, 3).map((v) => v.rendering).join(" · ");
    }
    if (cc.variants.length > 1) {
      fillers.unshift({
        slot: "variant", position: -1, distinct: cc.variants.length,
        top: cc.variants.slice(0, 8).map((v) => ({ text: v.note ? `${v.rendering} — ${v.note}` : v.rendering, count: v.count })),
      });
    }
    const out: PatternReport = {
      rank: r + 1,
      key,
      rendering,
      family: fam,
      score: round(cc.score, 4),
      scores,
      ratio: round(tot / totalE / mu, 3),
      authorPerMillion: round((tot / totalE) * 1e6, 2),
      backgroundPerMillion: round(mu * 1e6, 3),
      backgroundBooks: `${st.bgExact ? "" : "≤"}${st.bgBooks}/${bg.header.nBooks}`,
      booksWith: st.counts.filter((x) => x > 0).length,
      nBooks: session.n,
      perBook: st.counts.map((x, d) => ({
        book: session.docs[d].name, count: x, perMillion: round((x / session.E[d]) * 1e6, 2),
        ratio: round(x / session.E[d] / mu, 3),
      })),
      withinAuthor: round(st.kw, 4),
      minBookAuc: round(session.diag!.minBookAuc[h], 4),
      members: cc.cluster.members.filter((m) => session.keys[m] !== cc.key).map((m) => renderKey(session.keys[m])).slice(0, 30),
      examples: templateExamples(session, cc.template.occ, session.opts.examples),
      cinnamon: {
        robustLift: round(Math.exp(st.robust), 3),
        coverage: round(st.coverage, 3),
        medianPer100kWords: round(st.medianRate * 1.2e5, 2),
        backgroundExact: st.bgExact,
        topicPenalty: round(st.topic, 3),
        scenePresence: round(st.presenceRatio, 3),
      },
      typicalLift: round(typicalLift(st.counts, session.E, st.bgCount, N, session.unitOf), 2),
      speechShare: round(cc.speechShare, 3),
      kind: cc.kind ?? "habit",
      ...(cc.weak ? { weak: true } : {}),
      bgHits: Math.round(st.bgCount),
      bgRare: bgIsRare(st.bgCount, typicalLift(st.counts, session.E, st.bgCount, N, session.unitOf)),
      baseKey: session.keys[h],
      extendedBy: cc.steps,
      ratioIsLowerBound: !st.bgExact,
    };
    if (fillers.length) out.fillers = fillers;
    // all of the entry's matches (a group's union), as counted in perBook
    if (session.opts.matches > 0) out.matches = matchFragments(session.docs, cc.occ, session.opts.matches);
    void i;
    return out;
  });
}

function occSpeech(session: Session, s: number): number {
  const o = session.occ.get(s);
  if (!o) return 0;
  const occ: TOcc[] = [];
  for (let j = 0; j < o.doc.length; j++) occ.push({ doc: o.doc[j], start: o.start[j], end: o.end[j], gs: -1, ge: -1 });
  return speechShare(session.docs, occ);
}

/** Round-robin fragments from template occurrences (gap not highlighted). */
export function templateExamples(session: Session, occ: TOcc[], k: number): Fragment[] {
  const byDoc = new Map<number, TOcc[]>();
  for (const o of occ) {
    if (!byDoc.has(o.doc)) byDoc.set(o.doc, []);
    byDoc.get(o.doc)!.push(o);
  }
  const docs = [...byDoc.keys()].sort((a, b) => byDoc.get(b)!.length - byDoc.get(a)!.length || a - b);
  const out: Fragment[] = [];
  for (let round = 0; out.length < k && round < 50; round++) {
    let added = false;
    for (const d of docs) {
      if (out.length >= k) break;
      const list = byDoc.get(d)!;
      if (round >= list.length) continue;
      const o = list[Math.floor(((round * 0.618 + 0.31) % 1) * list.length)];
      out.push(fragmentTokens(session.docs[d], o.start, o.end, highlightRanges(o)));
      added = true;
    }
    if (!added) break;
  }
  return out;
}

/** Ranked lattice patterns of a variant (the 0.1 report list). */
export function latticePatterns(session: Session, variant: Variant, k: number): PatternReport[] {
  return session.cluster(variant, k).map((c, r) => latticeEntry(session, c.rep, c.members, variant, r));
}

function latticeEntry(session: Session, s: number, members: number[], variant: Variant, r: number): PatternReport {
  const bg = session.bg;
  const N = bg.header.nTokens;
  const totalE = session.E.reduce((a, b) => a + b, 0);
  {
    const i = session.pool[s];
    const counts = session.bookCounts(s);
    const tot = counts.reduce((a, b) => a + b, 0);
    const mu = bg.C[i] / N;
    const scores: Record<string, number> = {};
    for (const v of VARIANTS) scores[v] = round(session.scores[v][s], 4);
    session.collectOccurrences([s]);
    const p: PatternReport = {
      rank: r + 1,
      key: session.keys[s],
      rendering: renderKey(session.keys[s]),
      family: session.keys[s].slice(0, 1),
      score: round(session.scores[variant][s], 4),
      scores,
      ratio: round(tot / totalE / mu, 3),
      authorPerMillion: round((tot / totalE) * 1e6, 2),
      backgroundPerMillion: round(mu * 1e6, 2),
      backgroundBooks: `${bg.Db[i]}/${bg.header.nBooks}`,
      booksWith: counts.filter((x) => x > 0).length,
      nBooks: session.n,
      perBook: counts.map((x, d) => ({
        book: session.docs[d].name, count: x, perMillion: round((x / session.E[d]) * 1e6, 2),
        ratio: round(x / session.E[d] / mu, 3),
      })),
      withinAuthor: round(session.diag!.kw[s], 4),
      minBookAuc: round(session.diag!.minBookAuc[s], 4),
      members: members.filter((m) => m !== s).map((m) => renderKey(session.keys[m])),
      examples: examples(session, s, session.opts.examples),
      typicalLift: round(typicalLift(counts, session.E, bg.C[i], N, session.unitOf), 2),
      speechShare: round(occSpeech(session, s), 3),
      bgHits: bg.C[i],
      bgRare: bgIsRare(bg.C[i], typicalLift(counts, session.E, bg.C[i], N, session.unitOf)),
    };
    if (session.opts.matches > 0) p.matches = matchFragments(session.docs, latticeOcc(session, s), session.opts.matches);
    return p;
  }
}

/** Stored occurrences of a lattice pattern; a gapped pattern's gap is not highlighted. */
function latticeOcc(session: Session, s: number): TOcc[] {
  const o = session.occ.get(s);
  if (!o) return [];
  const spec = specOfKey(session.keys[s]);
  const out: TOcc[] = [];
  for (let j = 0; j < o.doc.length; j++) {
    const start = o.start[j], end = o.end[j];
    out.push(spec.gapped ? { doc: o.doc[j], start, end, gs: start + spec.a, ge: end - spec.b } : { doc: o.doc[j], start, end, gs: -1, ge: -1 });
  }
  return out;
}

/**
 * Up to n match fragments (built like the examples, so the highlights sit on the matched tokens):
 * the books take turns in book order, so each gets an equal share (a book with fewer matches
 * gives the rest to the others); a book's share is spread evenly through its matches. The list is
 * round-robin — every book's first pick, then every book's second … — and each book's picks are
 * in text order.
 */
export function matchFragments(docs: Doc[], occ: TOcc[], n: number): Fragment[] {
  if (n <= 0 || !occ.length) return [];
  const byDoc = new Map<number, TOcc[]>();
  for (const o of occ) {
    let l = byDoc.get(o.doc);
    if (!l) byDoc.set(o.doc, (l = []));
    l.push(o);
  }
  const ds = [...byDoc.keys()].sort((a, b) => a - b);
  for (const d of ds) byDoc.get(d)!.sort((a, b) => a.start - b.start || a.end - b.end);
  // shares: water-filling in rounds
  const share = new Map<number, number>(ds.map((d) => [d, 0]));
  let left = Math.min(n, occ.length);
  let open = ds;
  while (left > 0 && open.length) {
    const next: number[] = [];
    for (const d of open) {
      if (left === 0) break;
      const q = share.get(d)! + 1;
      share.set(d, q);
      left--;
      if (q < byDoc.get(d)!.length) next.push(d);
    }
    open = next;
  }
  // picks: q of L matches at evenly spaced positions, in text order
  const picks = new Map<number, TOcc[]>();
  for (const d of ds) {
    const list = byDoc.get(d)!, q = share.get(d)!, L = list.length;
    picks.set(d, q >= L ? list : Array.from({ length: q }, (_, j) => list[Math.floor(((j + 0.5) * L) / q)]));
  }
  const out: Fragment[] = [];
  for (let round = 0; out.length < n; round++) {
    let added = false;
    for (const d of ds) {
      const o = picks.get(d)![round];
      if (!o) continue;
      out.push(fragmentTokens(docs[d], o.start, o.end, highlightRanges(o)));
      added = true;
      if (out.length >= n) break;
    }
    if (!added) break;
  }
  return out;
}

function round(x: number, d: number): number {
  if (!Number.isFinite(x)) return x;
  const f = 10 ** d;
  return Math.round(x * f) / f;
}

/** Up to k fragments, one book at a time (books with most occurrences first), spread in-book. */
export function examples(session: Session, s: number, k: number): Fragment[] {
  const o = session.occ.get(s);
  if (!o) return [];
  const byDoc = new Map<number, number[]>();
  for (let j = 0; j < o.doc.length; j++) {
    const d = o.doc[j];
    if (!byDoc.has(d)) byDoc.set(d, []);
    byDoc.get(d)!.push(j);
  }
  const docs = [...byDoc.keys()].sort((a, b) => byDoc.get(b)!.length - byDoc.get(a)!.length || a - b);
  const out: Fragment[] = [];
  const spec = specOfKey(session.keys[s]);
  for (let round = 0; out.length < k && round < 50; round++) {
    let added = false;
    for (const d of docs) {
      if (out.length >= k) break;
      const list = byDoc.get(d)!;
      if (round >= list.length) continue;
      // golden-ratio stride for an even spread through the book
      const j = list[Math.floor(((round * 0.618 + 0.31) % 1) * list.length)];
      out.push(fragment(session.docs[d], o.start[j], o.end[j], spec));
      added = true;
    }
    if (!added) break;
  }
  return out;
}

function specOfKey(key: string): { gapped: boolean; a: number; b: number } {
  if (key[0] !== "G") return { gapped: false, a: 0, b: 0 };
  const parts = key.slice(2).split(" ");
  const g = parts.indexOf("…");
  return { gapped: true, a: g, b: parts.length - g - 1 };
}

const MAX_SIDE = 110;

export function fragment(doc: Doc, start: number, end: number, spec: { gapped: boolean; a: number; b: number }): Fragment {
  const r: [number, number][] = spec.gapped ? [[start, start + spec.a], [end - spec.b, end]] : [[start, end]];
  return fragmentTokens(doc, start, end, r);
}

/** Fragment around tokens [start, end) highlighting the given token ranges. */
export function fragmentTokens(doc: Doc, start: number, end: number, tokRanges: [number, number][]): Fragment {
  // match char range (skip a leading sentence marker)
  let ms = start;
  while (ms < end - 1 && doc.flags[ms] & F_BOUND) ms++;
  const mcs = doc.cs[ms], mce = doc.ce[end - 1];
  // sentence bounds
  let a = start;
  while (a > 0 && !(doc.flags[a] & F_BOUND)) a--;
  let b = end;
  while (b < doc.n && !(doc.flags[b] & F_BOUND)) b++;
  let first = a;
  while (first < b && doc.flags[first] & F_BOUND) first++;
  let fcs = doc.cs[first], fce = doc.ce[b - 1];
  if (mcs - fcs > MAX_SIDE) fcs = cutLeft(doc.text, mcs - MAX_SIDE);
  if (fce - mce > MAX_SIDE) fce = cutRight(doc.text, mce + MAX_SIDE);
  const ranges: [number, number][] = [];
  for (const [x, y] of tokRanges) {
    let x2 = x;
    while (x2 < y - 1 && doc.flags[x2] & F_BOUND) x2++;
    if (doc.flags[x2] & F_BOUND) continue;
    ranges.push([doc.cs[x2], doc.ce[y - 1]]);
  }
  // build collapsed text with highlight offsets
  let text = "";
  const highlights: [number, number][] = [];
  let pos = fcs;
  const clean = (s: string) => s.replace(/[_\s]+/g, " ");
  if (fcs > doc.cs[first]) text += "…";
  for (const [x, y] of ranges) {
    text += clean(doc.text.slice(pos, x));
    const h0 = text.length;
    text += clean(doc.text.slice(x, y));
    highlights.push([h0, text.length]);
    pos = y;
  }
  text += clean(doc.text.slice(pos, fce));
  if (fce < doc.ce[b - 1]) text += "…";
  return { book: doc.name, text, highlights, charStart: mcs, charEnd: mce };
}

function cutLeft(t: string, i: number): number {
  const j = t.lastIndexOf(" ", i);
  return j < 0 ? i : j + 1;
}
function cutRight(t: string, i: number): number {
  const j = t.indexOf(" ", i);
  return j < 0 ? i : j;
}

export function fragmentMarkdown(f: Fragment): string {
  let out = "", pos = 0;
  for (const [a, b] of f.highlights) {
    out += esc(f.text.slice(pos, a)) + "**" + esc(f.text.slice(a, b)).trim() + "**";
    pos = b;
  }
  out += esc(f.text.slice(pos));
  return out.replace(/\*\*\*\*/g, "");
}

function esc(s: string): string {
  return s.replace(/([*_`|<>[\]\\])/g, "\\$1");
}

export function reportMarkdown(r: Report, title = "Cinnamon expressions"): string {
  const lines: string[] = [];
  lines.push(`# ${title}`, "");
  lines.push(`Scoring: \`${r.variant}\` · ${r.books.length} books · ${r.books.reduce((a, b) => a + b.tokens, 0).toLocaleString("en")} tokens · background ${r.background.books} books, ${r.background.tokens.toLocaleString("en")} tokens`, "");
  lines.push("| # | pattern | × typical book | × pooled | books | in dialogue | score |", "|---|---|---|---|---|---|---|");
  for (const p of r.patterns) {
    lines.push(`| ${p.rank} | \`${p.rendering.replace(/\|/g, "\\|")}\` | ${p.bgRare ? `almost absent (${p.bgHits} hits)` : p.typicalLift !== undefined ? "×" + p.typicalLift.toFixed(1) : ""} | ${p.ratioIsLowerBound ? "≥" : ""}×${p.ratio.toFixed(1)} | ${p.booksWith}/${p.nBooks} | ${p.speechShare !== undefined ? Math.round(p.speechShare * 100) + " %" : ""} | ${p.score.toFixed(3)} |`);
  }
  lines.push("");
  for (const p of r.patterns) {
    lines.push(`## ${p.rank}. \`${p.rendering}\``, "");
    lines.push(`×${p.ratio.toFixed(2)} vs background (${p.authorPerMillion} vs ${p.backgroundPerMillion} per million tokens; background books ${p.backgroundBooks}) · in ${p.booksWith}/${p.nBooks} books · family ${p.family}`);
    if (p.bgRare) lines.push(`Almost absent in general English (${p.bgHits} hits in ${r.background.books} background books)${p.speechShare !== undefined ? ` · ${Math.round(p.speechShare * 100)} % inside dialogue` : ""}`);
    else if (p.typicalLift !== undefined) lines.push(`In a typical book ×${p.typicalLift} more often than in the background${p.speechShare !== undefined ? ` · ${Math.round(p.speechShare * 100)} % inside dialogue` : ""}`);
    if (p.kind === "orthography") lines.push("Spelling preference: often the publisher's house style rather than the author's.");
    if (p.cinnamon) lines.push(`Robust lift ×${p.cinnamon.robustLift.toFixed(1)} (held in ~80 % of books) · median ${p.cinnamon.medianPer100kWords} per 100k words${p.ratioIsLowerBound ? " · background count bounded: ratio is a lower bound" : ""}`);
    for (const f of p.fillers ?? []) lines.push(`Fillers of \`${f.slot}\` (${f.distinct} distinct): ${f.top.map((t) => `${t.text} (${t.count})`).join(", ")}`);
    if (p.members.length) lines.push(`Also covers: ${p.members.slice(0, 6).map((m) => "`" + m + "`").join(", ")}`);
    lines.push("");
    for (const f of p.examples) lines.push(`- *${f.book}*: ${fragmentMarkdown(f)}`);
    lines.push("");
  }
  if (r.subject?.length) {
    lines.push("## Recurring subject matter", "");
    lines.push("Things, beings and places the author keeps writing about in every book (WordNet classes), kept apart from the habits.", "");
    lines.push("| # | pattern | × typical book | books | in dialogue |", "|---|---|---|---|---|");
    for (const p of r.subject) lines.push(`| ${p.rank} | \`${p.rendering.replace(/\|/g, "\\|")}\` | ${p.bgRare ? `almost absent (${p.bgHits} hits)` : p.typicalLift !== undefined ? "×" + p.typicalLift.toFixed(1) : ""} | ${p.booksWith}/${p.nBooks} | ${p.speechShare !== undefined ? Math.round(p.speechShare * 100) + " %" : ""} |`);
    lines.push("");
  }
  if (r.fingerprint?.length) {
    lines.push("## Fingerprint (attribution ranking)", "");
    lines.push("| # | pattern | × background | books | score |", "|---|---|---|---|---|");
    for (const p of r.fingerprint) lines.push(`| ${p.rank} | \`${p.rendering.replace(/\|/g, "\\|")}\` | ×${p.ratio.toFixed(2)} | ${p.booksWith}/${p.nBooks} | ${p.score.toFixed(3)} |`);
    lines.push("");
  }
  if (r.unattested.length) {
    lines.push("## Words absent from the background", "");
    lines.push("Not ranked (no background estimate): coinages, names, dialect.", "");
    lines.push(r.unattested.map((u) => `${u.word} (${u.count}, ${u.booksWith} books)`).join(" · "), "");
  }
  return lines.join("\n");
}

export { FAMILY_NAMES, specA, specB, specFamily, FAM_G };
