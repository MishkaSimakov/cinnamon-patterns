// Report building: per pattern rendering, rates, book coverage, scores and example fragments
// drawn round-robin from different books; JSON and Markdown renderings.
import { FAMILY_NAMES, renderKey, specA, specB, specFamily, FAM_G } from "./lattice.js";
import type { Session } from "./mine.js";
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
}

const ENGINE = "cinnamon-engine 0.1";

export function buildReport(session: Session, variant: Variant = session.opts.variant, k = session.opts.topK): Report {
  const t0 = performance.now();
  const clusters = session.cluster(variant, k);
  const bg = session.bg;
  const N = bg.header.nTokens;
  const totalE = session.E.reduce((a, b) => a + b, 0);
  const patterns: PatternReport[] = clusters.map((c, r) => {
    const s = c.rep;
    const i = session.pool[s];
    const counts = session.bookCounts(s);
    const tot = counts.reduce((a, b) => a + b, 0);
    const mu = bg.C[i] / N;
    const scores: Record<string, number> = {};
    for (const v of VARIANTS) scores[v] = round(session.scores[v][s], 4);
    session.collectOccurrences([s]);
    return {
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
      members: c.members.filter((m) => m !== s).map((m) => renderKey(session.keys[m])),
      examples: examples(session, s, session.opts.examples),
    };
  });
  const unattested = [...session.unattestedCounts.entries()]
    .map(([sym, a]) => {
      const count = a.reduce((x, y) => x + y, 0);
      return {
        word: symbols.str[sym], count, booksWith: a.filter((x) => x > 0).length,
        capitalisedShare: round((session.unattestedCap.get(sym) ?? 0) / count, 3),
      };
    })
    .filter((u) => u.count >= session.opts.minCount && u.booksWith >= Math.min(session.n, 2))
    .sort((a, b) => b.booksWith - a.booksWith || b.count - a.count)
    .slice(0, session.opts.unattested);
  session.timings.report = performance.now() - t0;
  return {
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
  if (spec.gapped) {
    ranges.push([mcs, doc.ce[ms + spec.a - 1]]);
    ranges.push([doc.cs[end - spec.b], mce]);
  } else ranges.push([mcs, mce]);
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
  lines.push("| # | pattern | × background | books | score |", "|---|---|---|---|---|");
  for (const p of r.patterns) {
    lines.push(`| ${p.rank} | \`${p.rendering.replace(/\|/g, "\\|")}\` | ×${p.ratio.toFixed(2)} | ${p.booksWith}/${p.nBooks} | ${p.score.toFixed(3)} |`);
  }
  lines.push("");
  for (const p of r.patterns) {
    lines.push(`## ${p.rank}. \`${p.rendering}\``, "");
    lines.push(`×${p.ratio.toFixed(2)} vs background (${p.authorPerMillion} vs ${p.backgroundPerMillion} per million tokens; background books ${p.backgroundBooks}) · in ${p.booksWith}/${p.nBooks} books · family ${p.family}`);
    if (p.members.length) lines.push(`Also covers: ${p.members.slice(0, 6).map((m) => "`" + m + "`").join(", ")}`);
    lines.push("");
    for (const f of p.examples) lines.push(`- *${f.book}*: ${fragmentMarkdown(f)}`);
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
