// Evaluation harness (Node): held-out books, series transfer, leakage, variant comparison,
// background-model validation and full per-author reports.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type BackgroundModel, buildReport, type Doc, enumerate, keyHasPropn, mineDocs, nbMidCdf,
  reportMarkdown, auc, type Session, VARIANTS, type Variant, type AnalyzeOptions, mean,
  chunkCdfFactory, F_CAPMID, F_PROPN, renderKey,
} from "../core/index.js";
import { type BookRow, readSplit, resolveDataRoot, tokenizeFiles } from "./corpus.js";
import { loadModel, log, type parseArgs } from "./main.js";

export const SERIES_RUNS: { author: string; series: string }[] = [
  { author: "edgar-rice-burroughs", series: "Barsoom" },
  { author: "l-frank-baum", series: "Oz" },
  { author: "arthur-conan-doyle", series: "Sherlock Holmes" },
  { author: "anthony-trollope", series: "Barsetshire" },
  { author: "h-p-lovecraft", series: "Cthulhu Mythos" },
  { author: "mark-twain", series: "Tom Sawyer" },
];

/** Evaluation chunk sizes (tokens) and their metric-name suffixes. */
const EVAL_CHUNKS: [number, string][] = [[5000, ""], [1000, "1k"]];

interface RunList {
  id: string;
  kind: "heldout" | "series" | "all";
  author: string;
  variant: Variant;
  bgIdx: number[]; // reps in rank order
  keys: string[];
  leakage: Leakage;
  positives: number[]; // eval doc ids
}

interface Leakage {
  k: number;
  propn: number; // share with a proper-noun slot or mostly capitalised words
  book: number; // share with > 50 % of the author's occurrences in one book
  group: number; // share with > 50 % of the rate mass in one series/book group
  any: number;
}

export async function evalCmd(args: ReturnType<typeof parseArgs>): Promise<void> {
  const data = String(args.data ?? "../data");
  const root = resolveDataRoot(data);
  const rows = readSplit(String(args.split));
  const model = loadModel(String(args.model));
  const out = String(args.out ?? "eval-out");
  mkdirSync(out, { recursive: true });
  const variants = (args.variants ? String(args.variants).split(",") : [...VARIANTS]) as Variant[];
  const Ks = args.k ? String(args.k).split(",").map(Number) : [10, 30, 100];
  const Kmax = Math.max(...Ks);
  let authors = [...new Set(rows.filter((r) => r.role === "target").map((r) => r.author))];
  if (args.authors) authors = String(args.authors).split(",");
  const maxBg = args["max-bg-test"] ? Number(args["max-bg-test"]) : Infinity;
  const opts: Partial<AnalyzeOptions> = args.options ? JSON.parse(String(args.options)) : {};
  const cache = args.cache ? String(args.cache) : undefined;

  // ---- documents ----
  const targetRows = rows.filter((r) => r.role === "target" && authors.includes(r.author));
  const bgTest = rows.filter((r) => r.role === "background" && r.split === "test").slice(0, maxBg);
  const allRows = [...targetRows, ...bgTest];
  const t0 = performance.now();
  const docs = await tokenizeFiles(allRows.map((r) => ({ name: `${r.author}/${r.book}`, path: join(root, r.path) })), cache);
  log(`tokenised ${docs.length} docs, ${docs.reduce((a, d) => a + d.exposure, 0)} tokens in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  const rowOf = allRows;
  const docIdx = (pred: (r: BookRow) => boolean) => rowOf.map((r, i) => (pred(r) ? i : -1)).filter((i) => i >= 0);

  if (args["reports-only"]) {
    writeReports(args, authors, docs, docIdx, rowOf, model, opts, out);
    return;
  }
  const runs: RunList[] = [];
  const timing: Record<string, number> = {};
  const mineOpts: Partial<AnalyzeOptions> = { ...opts, topK: Kmax };

  const doRun = (kind: RunList["kind"], author: string, mineIds: number[], posIds: number[], tag: string) => {
    const t = performance.now();
    const s = mineDocs(mineIds.map((i) => docs[i]), model, mineOpts);
    s.prefetch(variants, Kmax);
    const groups = mineIds.map((i) => (rowOf[i].series ? "S:" + rowOf[i].series : "B:" + rowOf[i].book));
    for (const v of variants) {
      const cl = s.cluster(v, Kmax);
      const reps = cl.map((c) => c.rep);
      runs.push({
        id: `${kind}/${author}${tag}/${v}`, kind, author, variant: v,
        bgIdx: reps.map((r) => s.pool[r]), keys: reps.map((r) => s.keys[r]),
        leakage: leakage(s, reps.slice(0, 30), groups), positives: posIds,
      });
    }
    const words = mineIds.reduce((a, i) => a + docs[i].exposure, 0);
    timing[`${kind}/${author}${tag}`] = performance.now() - t;
    log(`${kind} ${author}${tag}: ${mineIds.length} books, ${words} tokens, pool ${s.pool.length}, ${((performance.now() - t) / 1000).toFixed(1)} s ${JSON.stringify(Object.fromEntries(Object.entries(s.timings).map(([k, v]) => [k, Math.round(v)])))}`);
    return s;
  };

  for (const a of authors) {
    const train = docIdx((r) => r.author === a && r.split === "train");
    const test = docIdx((r) => r.author === a && r.split === "test");
    if (train.length < 2 || !test.length) continue;
    doRun("heldout", a, train, test, "");
  }
  if (!args["no-series"]) {
    for (const { author, series } of SERIES_RUNS) {
      if (!authors.includes(author)) continue;
      const inS = docIdx((r) => r.author === author && r.series === series);
      const outS = docIdx((r) => r.author === author && r.series !== series);
      if (inS.length < 2 || !outS.length) continue;
      doRun("series", author, inS, outS, `:${series}`);
    }
  }

  // ---- count the union of listed patterns on evaluation documents ----
  const evalDocIds = new Set<number>();
  for (const r of runs) r.positives.forEach((i) => evalDocIds.add(i));
  const negIds = docIdx((r) => r.split === "test");
  negIds.forEach((i) => evalDocIds.add(i));
  const union = new Map<number, number>();
  for (const r of runs) for (const i of r.bgIdx) if (!union.has(i)) union.set(i, union.size);
  const U = union.size;
  const evalList = [...evalDocIds].sort((a, b) => a - b);
  const countedBy = EVAL_CHUNKS.map(([L]) => countUnion(evalList.map((i) => docs[i]), model, union, L));
  const counted = countedBy[0];
  const posOfDoc = new Map<number, number>();
  evalList.forEach((d, j) => posOfDoc.set(d, j));
  log(`counted ${U} patterns on ${evalList.length} eval docs`);

  // ---- AUCs ----
  const N = model.header.nTokens;
  const scoreDoc = (j: number, list: number[], method: "nbz" | "meanlog", chunk = -1, ci = 0) => {
    let s = 0;
    const cc = countedBy[ci];
    const L = EVAL_CHUNKS[ci][0];
    for (const i of list) {
      const u = union.get(i)!;
      const x = chunk < 0 ? counted.doc[u * evalList.length + j] : cc.chunk[u * cc.nChunks + chunk];
      const E = chunk < 0 ? docs[evalList[j]].exposure : L;
      const m = (model.C[i] / N) * E;
      if (method === "nbz") {
        const kb = model.kb(i);
        const z = (x - m) / Math.sqrt(m + (kb >= 1e8 ? 0 : (m * m) / kb) + 1);
        s += Math.max(-5, Math.min(5, z));
      } else s += Math.max(-3, Math.min(3, Math.log((x + 0.5) / (m + 0.5))));
    }
    return s / list.length;
  };
  const results: Record<string, unknown>[] = [];
  for (const r of runs) {
    const pos = r.positives.map((d) => posOfDoc.get(d)!);
    const neg = negIds.filter((d) => rowOf[d].author !== r.author).map((d) => posOfDoc.get(d)!);
    const res: Record<string, unknown> = { id: r.id, kind: r.kind, author: r.author, variant: r.variant, leakage: r.leakage, top10: r.keys.slice(0, 10).map(renderKey) };
    for (const K of Ks) {
      const list = r.bgIdx.slice(0, K);
      if (!list.length) continue;
      for (const method of ["nbz", "meanlog"] as const) {
        const ps = pos.map((j) => scoreDoc(j, list, method));
        const ns = neg.map((j) => scoreDoc(j, list, method));
        res[`book_${method}_${K}`] = round4(auc(ps, ns));
        EVAL_CHUNKS.forEach(([, suf], ci) => {
          if (method === "meanlog" && ci > 0) return;
          const cc = countedBy[ci];
          const chunksOf = (j: number) => range(cc.chunkStart[j], cc.chunkStart[j + 1]);
          const pc = pos.flatMap(chunksOf).map((c) => scoreDoc(cc.chunkDoc[c], list, method, c, ci));
          const nc = neg.flatMap(chunksOf).map((c) => scoreDoc(cc.chunkDoc[c], list, method, c, ci));
          res[`chunk${suf}_${method}_${K}`] = round4(auc(pc, nc));
          // worst positive book: AUC of its chunks vs all negative chunks
          let worst = 1;
          for (const j of pos) {
            const cs = chunksOf(j).map((c) => scoreDoc(j, list, method, c, ci));
            if (cs.length) worst = Math.min(worst, auc(cs, nc));
          }
          res[`worst${suf ? suf : "book"}_${method}_${K}`] = round4(worst);
        });
      }
    }
    results.push(res);
  }

  // ---- optional: background-model validation (model approximations vs exact counts) ----
  let validation: unknown = null;
  if (args.validate) {
    validation = await validateModel(args, root, rows, model, union, cache);
  }

  const summary = summarize(results, variants, Ks);
  writeFileSync(join(out, "eval.json"), JSON.stringify({ variants, Ks, authors, results, timing, validation, options: opts }, null, 1));
  writeFileSync(join(out, "eval-summary.md"), summary);
  log(`eval written to ${out}`);
  console.log(summary);

  if (args.reports) writeReports(args, authors, docs, docIdx, rowOf, model, opts, out);
}

function writeReports(args: ReturnType<typeof parseArgs>, authors: string[], docs: Doc[], docIdx: (p: (r: BookRow) => boolean) => number[], rowOf: BookRow[], model: BackgroundModel, opts: Partial<AnalyzeOptions>, out: string) {
  const rdir = join(out, "reports");
  mkdirSync(rdir, { recursive: true });
  const variant = (args.variant ?? "hybrid") as Variant;
  for (const a of authors) {
    const ids = docIdx((r) => r.author === a);
    const t = performance.now();
    const s = mineDocs(ids.map((i) => docs[i]), model, { ...opts, variant, topK: Number(args.topk ?? 50) });
    const rep = buildReport(s, variant);
    writeFileSync(join(rdir, `${a}.json`), JSON.stringify(rep, null, 1));
    writeFileSync(join(rdir, `${a}.md`), reportMarkdown(rep, `Cinnamon expressions — ${a}`));
    log(`report ${a}: ${ids.length} books (${rowOf[ids[0]]?.author}), ${((performance.now() - t) / 1000).toFixed(1)} s`);
  }
}

function range(a: number, b: number): number[] {
  const r: number[] = [];
  for (let i = a; i < b; i++) r.push(i);
  return r;
}

function round4(x: number) {
  return Math.round(x * 1e4) / 1e4;
}

function leakage(s: Session, reps: number[], groups: string[]): Leakage {
  let propn = 0, book = 0, group = 0, any = 0;
  const gNames = [...new Set(groups)];
  for (const r of reps) {
    const i = s.pool[r];
    const x = s.bookCounts(r);
    const tot = x.reduce((a, b) => a + b, 0);
    const p = keyHasPropn(s.keys[r]) || s.capMid[i] > 0.5 * tot;
    const bk = tot > 0 && Math.max(...x) > 0.5 * tot;
    const rates = gNames.map((g) => {
      let c = 0, e = 0;
      groups.forEach((gg, d) => { if (gg === g) { c += x[d]; e += s.E[d]; } });
      return c / e;
    });
    const rs = rates.reduce((a, b) => a + b, 0);
    const gr = gNames.length > 1 && rs > 0 && Math.max(...rates) > 0.5 * rs;
    if (p) propn++;
    if (bk) book++;
    if (gr) group++;
    if (p || bk || gr) any++;
  }
  const k = Math.max(1, reps.length);
  return { k: reps.length, propn: propn / k, book: book / k, group: group / k, any: any / k };
}

interface Counted {
  doc: Float64Array; // [u * nDocs + j]
  chunk: Uint16Array; // [u * nChunks + c]
  nChunks: number;
  chunkStart: Int32Array; // per doc j
  chunkDoc: Int32Array; // chunk → doc j
}

export function countUnion(docs: Doc[], model: BackgroundModel, union: Map<number, number>, L: number): Counted {
  const U = union.size;
  const nd = docs.length;
  const chunkStart = new Int32Array(nd + 1);
  let nc = 0;
  docs.forEach((d, j) => {
    chunkStart[j] = nc;
    nc += Math.floor(d.exposure / L);
  });
  chunkStart[nd] = nc;
  const chunkDoc = new Int32Array(nc);
  for (let j = 0; j < nd; j++) for (let c = chunkStart[j]; c < chunkStart[j + 1]; c++) chunkDoc[c] = j;
  const docC = new Float64Array(U * nd);
  const chunkC = new Uint16Array(U * nc);
  const idxMap = new Int32Array(model.size).fill(-1);
  for (const [i, u] of union) idxMap[i] = u;
  docs.forEach((d, j) => {
    const full = Math.floor(d.exposure / L);
    enumerate(d, model.header.lattice, (h1, h2, _spec, start) => {
      const i = model.lookup(h1, h2);
      if (i < 0) return;
      const u = idxMap[i];
      if (u < 0) return;
      docC[u * nd + j]++;
      const c = Math.floor(d.widx[start] / L);
      if (c < full) {
        const k = u * nc + chunkStart[j] + c;
        if (chunkC[k] < 65535) chunkC[k]++;
      }
    });
  });
  return { doc: docC, chunk: chunkC, nChunks: nc, chunkStart, chunkDoc };
}

function summarize(results: Record<string, unknown>[], variants: Variant[], Ks: number[]): string {
  const lines: string[] = [];
  const K = Ks.includes(30) ? 30 : Ks[0];
  const metrics = [`book_nbz_${K}`, `chunk_nbz_${K}`, `worstbook_nbz_${K}`, `chunk1k_nbz_${K}`, `worst1k_nbz_${K}`, `chunk_meanlog_${K}`];
  for (const kind of ["heldout", "series"]) {
    const rs = results.filter((r) => r.kind === kind);
    if (!rs.length) continue;
    lines.push(`## ${kind} — mean over runs (K=${K})`, "");
    lines.push(`| variant | ${metrics.join(" | ")} | leak any | leak propn | leak book | leak group |`);
    lines.push(`|---|${metrics.map(() => "---").join("|")}|---|---|---|---|`);
    for (const v of variants) {
      const vr = rs.filter((r) => r.variant === v);
      const m = metrics.map((k) => mean(vr.map((r) => (r[k] as number) ?? NaN)).toFixed(3));
      const lk = (f: keyof Leakage) => mean(vr.map((r) => (r.leakage as Leakage)[f])).toFixed(3);
      lines.push(`| ${v} | ${m.join(" | ")} | ${lk("any")} | ${lk("propn")} | ${lk("book")} | ${lk("group")} |`);
    }
    lines.push("");
    for (const Kx of Ks) {
      lines.push(`chunk1k_nbz AUC by K=${Kx}: ` + variants.map((v) => `${v} ${mean(rs.filter((r) => r.variant === v).map((r) => (r[`chunk1k_nbz_${Kx}`] as number) ?? NaN)).toFixed(3)}`).join(", "));
    }
    lines.push("");
    // per-author table for chunk AUC
    const authors = [...new Set(rs.map((r) => (r.id as string).split("/")[1]))];
    lines.push(`### per run: chunk1k_nbz_${K} / worst1k_nbz_${K}`, "");
    lines.push(`| run | ${variants.join(" | ")} |`, `|---|${variants.map(() => "---").join("|")}|`);
    for (const a of authors) {
      const cells = variants.map((v) => {
        const r = rs.find((x) => x.variant === v && (x.id as string).split("/")[1] === a);
        return r ? `${(r[`chunk1k_nbz_${K}`] as number)?.toFixed(3)} / ${(r[`worst1k_nbz_${K}`] as number)?.toFixed(3)}` : "";
      });
      lines.push(`| ${a} | ${cells.join(" | ")} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

// ---- background model validation -----------------------------------------------------------

async function validateModel(args: ReturnType<typeof parseArgs>, root: string, rows: BookRow[], model: BackgroundModel, union: Map<number, number>, cache?: string) {
  const bgTrain = rows.filter((r) => r.role === "background" && r.split === "train");
  const docs = await tokenizeFiles(bgTrain.map((r) => ({ name: `${r.author}/${r.book}`, path: join(root, r.path) })), cache);
  const L = model.header.chunkLen;
  const c = countUnion(docs, model, union, L);
  const nd = docs.length;
  const N = model.header.nTokens;
  // compare stored stats with exact recount, and NB approximations with empirical distributions
  const sample = [...union.entries()].slice(0, Number(args.validate) || 2000);
  let dC = 0, dDb = 0;
  const errBook: number[] = [], errChunk: number[] = [];
  for (const [i, u] of sample) {
    let tot = 0, db = 0;
    const bookCounts: number[] = [];
    for (let j = 0; j < nd; j++) {
      const x = c.doc[u * nd + j];
      tot += x;
      if (x > 0) db++;
      bookCounts.push(x);
    }
    dC += Math.abs(tot - model.C[i]) / Math.max(1, model.C[i]);
    dDb += Math.abs(db - model.Db[i]);
    // book percentile of a probe count at the median background exposure: model vs empirical
    const mu = model.C[i] / N;
    const kb = model.kb(i);
    for (const q of [0.5, 0.9]) {
      // probe: the q-quantile of background book rates, applied to a 60k-token book
      const rates = bookCounts.map((x, j) => x / docs[j].exposure).sort((a, b) => a - b);
      const E = 60000;
      const probe = Math.round(rates[Math.floor(q * (rates.length - 1))] * E * 1.5 + 1);
      const emp = rates.reduce((a, r) => a + (r * E < probe ? 1 : r * E === probe ? 0.5 : 0), 0) / rates.length;
      errBook.push(Math.abs(nbMidCdf(probe, mu * E, kb) - emp));
    }
    // chunk CDF at a few probes: hurdle-NB vs empirical chunk distribution
    const ys: number[] = [];
    for (let k = 0; k < c.nChunks; k++) ys.push(c.chunk[u * c.nChunks + k]);
    ys.sort((a, b) => a - b);
    const F = chunkCdfFactory({ y: [], book: [], e: [], nBooks: 1, L, mu, kc: model.kc(i), dfBg: model.Dc[i] / model.header.nChunks });
    for (const q of [0.5, 0.9, 0.99]) {
      const probe = ys[Math.floor(q * (ys.length - 1))] + 1;
      let lt = 0, eq = 0;
      for (const y of ys) { if (y < probe) lt++; else if (y === probe) eq++; }
      errChunk.push(Math.abs(F(probe, L) - (lt + 0.5 * eq) / ys.length));
    }
  }
  const q = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.floor(p * (a.length - 1))];
  const v = {
    patterns: sample.length,
    meanRelErrC: dC / sample.length, meanAbsErrDb: dDb / sample.length,
    bookCdfAbsErr: { mean: mean(errBook), p90: q(errBook, 0.9), max: q(errBook, 1) },
    chunkCdfAbsErr: { mean: mean(errChunk), p90: q(errChunk, 0.9), max: q(errChunk, 1) },
  };
  log(`validation ${JSON.stringify(v)}`);
  void F_CAPMID; void F_PROPN;
  return v;
}
