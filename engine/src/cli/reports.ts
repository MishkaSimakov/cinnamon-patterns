// Full reports for every target author (all books): cinnamon list + fingerprint, Markdown,
// compact gallery export for the site, and optional neural-span integration.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AnalyzeOptions, type BackgroundModel, buildReport, type Doc, mineDocs, type PatternReport,
  type Report, reportMarkdown, type Session, type TOcc, type Variant,
} from "../core/index.js";
import type { BookRow } from "./corpus.js";
import { log, type parseArgs } from "./main.js";
import { attentionOf, type BookSpans, loadSpans, type Proposal, proposals } from "./neural.js";

export const GALLERY_VERSION = 4;

/**
 * Compact per-author export consumed by the site (schema in gallery/README.md). A report run with
 * the `matches` option also carries each pattern's `matches` (site/scripts/gallery.ts moves them
 * to gallery/matches/<slug>.json).
 */
export function galleryOf(author: string, rep: Report, cinK = 40, fpK = 20, frags = 6, subjK = 20) {
  const frag = (e: { book: string; text: string; highlights: [number, number][] }) => ({
    book: e.book.replace(/^.*\//, ""), text: e.text, highlights: e.highlights,
  });
  const slim = (p: PatternReport) => ({
    rank: p.rank,
    rendering: p.rendering,
    key: p.key,
    family: p.family,
    ratio: p.ratio,
    ratioIsLowerBound: p.ratioIsLowerBound ?? false,
    robustLift: p.cinnamon?.robustLift ?? null,
    typicalLift: p.typicalLift ?? null,
    kind: p.kind ?? "habit",
    bgHits: p.bgHits ?? null,
    bgRare: p.bgRare ?? false,
    weak: p.weak ?? false,
    speechShare: p.speechShare ?? null,
    topicPenalty: p.cinnamon?.topicPenalty ?? null,
    score: p.score,
    booksWith: p.booksWith,
    nBooks: p.nBooks,
    authorPerMillion: p.authorPerMillion,
    backgroundPerMillion: p.backgroundPerMillion,
    medianPer100kWords: p.cinnamon?.medianPer100kWords ?? null,
    perBook: p.perBook.map((b) => [b.book.replace(/^.*\//, ""), b.count, b.perMillion]),
    fillers: p.fillers ?? [],
    members: p.members.slice(0, 8),
    attention: (p as PatternReport & { attention?: unknown }).attention ?? null,
    examples: p.examples.slice(0, frags).map(frag),
    ...(p.matches ? { matches: p.matches.map(frag) } : {}),
  });
  return {
    version: GALLERY_VERSION,
    engine: rep.engine,
    author,
    books: rep.books.map((b) => ({ name: b.name.replace(/^.*\//, ""), tokens: b.tokens })),
    background: rep.background,
    cinnamon: rep.patterns.slice(0, cinK).map(slim),
    fingerprint: (rep.fingerprint ?? []).slice(0, fpK).map(slim),
    subject: (rep.subject ?? []).slice(0, subjK).map(slim),
    unattested: rep.unattested.slice(0, 20),
  };
}

export function writeReports(
  args: ReturnType<typeof parseArgs>, authors: string[], docs: Doc[], docIdx: (p: (r: BookRow) => boolean) => number[],
  rowOf: BookRow[], model: BackgroundModel, opts: Partial<AnalyzeOptions>, out: string,
) {
  const rdir = join(out, "reports");
  const gdir = join(out, "gallery");
  const ndir = join(out, "neural");
  mkdirSync(rdir, { recursive: true });
  mkdirSync(gdir, { recursive: true });
  const variant = (args.variant ?? "cinnamon") as Variant;
  const spans: Map<string, BookSpans> | null = args.spans && args["chunk-index"]
    ? loadSpans(String(args.spans), String(args["chunk-index"])) : null;
  if (spans) mkdirSync(ndir, { recursive: true });
  const neuralSummary: Record<string, unknown>[] = [];
  for (const a of authors) {
    const ids = docIdx((r) => r.author === a);
    const t = performance.now();
    const s = mineDocs(ids.map((i) => docs[i]), model, { examples: 6, ...opts, variant, topK: Number(args.topk ?? 50) });
    const rep = buildReport(s, variant);
    if (spans) neuralSummary.push(neural(a, s, rep, ids.map((i) => rowOf[i].path), spans, ndir));
    writeFileSync(join(rdir, `${a}.json`), JSON.stringify(rep, null, 1));
    writeFileSync(join(rdir, `${a}.md`), reportMarkdown(rep, `Cinnamon expressions — ${a}`));
    writeFileSync(join(gdir, `${a}.json`), JSON.stringify(galleryOf(a, rep)));
    log(`report ${a}: ${ids.length} books, ${((performance.now() - t) / 1000).toFixed(1)} s`);
  }
  if (spans) {
    writeFileSync(join(ndir, "summary.json"), JSON.stringify(neuralSummary, null, 1));
    log(`neural summary ${JSON.stringify(aggregate(neuralSummary))}`);
  }
}

function toTOccs(s: Session, slot: number): TOcc[] {
  const o = s.occ.get(slot);
  if (!o) return [];
  const out: TOcc[] = [];
  for (let j = 0; j < o.doc.length; j++) out.push({ doc: o.doc[j], start: o.start[j], end: o.end[j], gs: -1, ge: -1 });
  return out;
}

/** Attention support on the report's patterns and neural proposals for one author. */
function neural(author: string, s: Session, rep: Report, paths: string[], spans: Map<string, BookSpans>, dir: string) {
  const cin = s.lastCinnamon ?? [];
  const templates = cin.map((c, r) => ({ rank: r + 1, occ: c.template?.occ ?? toTOccs(s, c.cluster.head) }));
  rep.patterns.forEach((p, r) => {
    const occ = templates[r]?.occ ?? [];
    (p as PatternReport & { attention?: unknown }).attention = attentionOf(s, paths, spans, occ);
  });
  for (const p of rep.fingerprint ?? []) {
    const slot = s.keys.indexOf(p.key);
    if (slot >= 0) (p as PatternReport & { attention?: unknown }).attention = attentionOf(s, paths, spans, toTOccs(s, slot));
  }
  const props: Proposal[] = proposals(s, paths, spans, templates, 40);
  writeFileSync(join(dir, `${author}.json`), JSON.stringify({ author, proposals: props }, null, 1));
  const att = (ps: PatternReport[]) => ps.map((p) => (p as PatternReport & { attention?: { enrichment: number; inChunks: number } }).attention)
    .filter((x): x is { enrichment: number; inChunks: number } => !!x && x.inChunks >= 5);
  const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : NaN);
  const cinAtt = att(rep.patterns.slice(0, 30));
  const fpAtt = att(rep.fingerprint ?? []);
  return {
    author,
    cinnamonTop30MedianEnrichment: med(cinAtt.map((x) => x.enrichment)),
    fingerprintTop20MedianEnrichment: med(fpAtt.map((x) => x.enrichment)),
    proposals: props.length,
    pass: props.filter((p) => p.pass).length,
    passMissed: props.filter((p) => p.pass && p.coveredBy === null).length,
    passMissedExamples: props.filter((p) => p.pass && p.coveredBy === null).slice(0, 8).map((p) => `${p.rendering} (×${p.cinnamon.robustLift}, z ${p.z})`),
    failExamples: props.filter((p) => !p.pass).slice(0, 6).map((p) => p.rendering),
  };
}

function aggregate(xs: Record<string, unknown>[]) {
  const num = (k: string) => xs.map((x) => x[k] as number).filter((v) => Number.isFinite(v));
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
  return {
    authors: xs.length,
    cinnamonMedianEnrichment: mean(num("cinnamonTop30MedianEnrichment")),
    fingerprintMedianEnrichment: mean(num("fingerprintTop20MedianEnrichment")),
    proposals: num("proposals").reduce((a, b) => a + b, 0),
    pass: num("pass").reduce((a, b) => a + b, 0),
    passMissed: num("passMissed").reduce((a, b) => a + b, 0),
  };
}
