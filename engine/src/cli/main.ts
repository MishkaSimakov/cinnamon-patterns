#!/usr/bin/env node
// cinnamon CLI: build-background | analyze | eval | reports
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isMainThread, workerData } from "node:worker_threads";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  BackgroundBuilder, type BackgroundModel, buildReport, cleanText, decodeModel, dedupeTexts, type Doc, encodeModel, mineDocs,
  reportMarkdown, tokenize, VARIANTS, type Variant,
} from "../core/index.js";
import { expandInputs, readSplit, resolveDataRoot, tokenizeFiles, workerMain } from "./corpus.js";

export function parseArgs(argv: string[]): { _: string[]; [k: string]: string | string[] | boolean } {
  const out: { _: string[]; [k: string]: string | string[] | boolean } = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) out[k] = true;
      else { out[k] = v; i++; }
    } else out._.push(a);
  }
  return out;
}

export function loadModel(path: string): BackgroundModel {
  let buf = new Uint8Array(readFileSync(path));
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = new Uint8Array(gunzipSync(buf));
  return decodeModel(buf);
}

export function log(...a: unknown[]) {
  const t = new Date().toISOString().slice(11, 19);
  console.log(`[${t}]`, ...a);
}

async function buildBackground(args: ReturnType<typeof parseArgs>) {
  const data = String(args.data ?? "../data");
  const root = resolveDataRoot(data);
  const rows = readSplit(String(args.split ?? join(dirname(data), "corpus/split.csv")));
  let bgRows = rows.filter((r) => r.role === "background" && r.split === "train");
  if (args.limit) bgRows = bgRows.slice(0, Number(args.limit));
  const out = String(args.out ?? "background.bin.gz");
  log(`background books: ${bgRows.length}`);
  const t0 = performance.now();
  const docs = await tokenizeFiles(bgRows.map((r) => ({ name: `${r.author}/${r.book}`, path: join(root, r.path) })), args.cache ? String(args.cache) : undefined);
  const tTok = performance.now() - t0;
  const tokens = docs.reduce((a, d) => a + d.exposure, 0);
  log(`tokenised ${tokens} tokens in ${(tTok / 1000).toFixed(1)} s`);
  const thresholds = args.thresholds ? JSON.parse(String(args.thresholds)) : undefined;
  const budget = args.budget ? JSON.parse(String(args.budget)) : undefined;
  const b = new BackgroundBuilder({ thresholds, budget, sketchLog2: args.sketch ? Number(args.sketch) : undefined });
  const t1 = performance.now();
  for (const d of docs) b.sketch(d);
  log(`pass 1 (sketch) ${((performance.now() - t1) / 1000).toFixed(1)} s`);
  const t2 = performance.now();
  for (const d of docs) b.accumulate(d);
  log(`pass 2 (exact) ${((performance.now() - t2) / 1000).toFixed(1)} s, table ${b.tableSize}`);
  const model = b.finish({ built: new Date().toISOString() });
  const raw = encodeModel(model);
  const gz = gzipSync(raw, { level: 9 });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, gz);
  log(`model: ${model.size} patterns ${JSON.stringify(model.header.familyCounts)} thresholds ${JSON.stringify(model.header.thresholds)}`);
  log(`size raw ${(raw.length / 1e6).toFixed(2)} MB, gzip ${(gz.length / 1e6).toFixed(2)} MB → ${out}`);
}

async function analyzeCmd(args: ReturnType<typeof parseArgs>) {
  const model = loadModel(String(args.model ?? "background.bin.gz"));
  const jobs = expandInputs(args._.slice(1));
  log(`texts: ${jobs.length}`);
  const t0 = performance.now();
  let docs: Doc[];
  if (args.clean) {
    // the site's upload cleaning: Gutenberg boilerplate, page headers, second copies of one book
    const texts = jobs.map((j) => {
      const c = cleanText(readFileSync(j.path, "utf8"));
      if (c.headerLines) log(`${j.name}: ${c.headerLines} page-header lines removed`);
      return { name: j.name, text: c.text };
    });
    const { kept, dropped } = dedupeTexts(texts);
    for (const d of dropped) log(`Skipped ${d.text.name}: same book as ${d.sameAs.name} (${(d.overlap * 100).toFixed(0)} % shared)`);
    docs = kept.map((t) => tokenize(t.name, t.text));
  } else docs = await tokenizeFiles(jobs, args.cache ? String(args.cache) : undefined, args.workers ? Number(args.workers) : undefined);
  const tTok = performance.now() - t0;
  const variant = (args.variant ?? "cinnamon") as Variant;
  if (!VARIANTS.includes(variant)) throw new Error(`unknown variant ${variant}`);
  const opts = { ...(args.options ? JSON.parse(String(args.options)) : {}), ...matchesOption(args) };
  const session = mineDocs(docs, model, { variant, topK: Number(args.topk ?? 50), ...opts });
  const report = buildReport(session, variant);
  report.timingsMs.tokenize = Math.round(tTok);
  const words = docs.reduce((a, d) => a + d.exposure, 0);
  log(`tokens ${words}, timings ${JSON.stringify(report.timingsMs)}`);
  const out = String(args.out ?? "report.json");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 1));
  writeFileSync(out.replace(/\.json$/, "") + ".md", reportMarkdown(report, String(args.title ?? "Cinnamon expressions")));
  log(`→ ${out}`);
  if (args.gallery) {
    // the site's gallery export (gallery/README.md); file name = author slug
    const { galleryOf } = await import("./reports.js");
    const g = String(args.gallery);
    mkdirSync(dirname(g), { recursive: true });
    writeFileSync(g, JSON.stringify(galleryOf(String(args.author ?? basename(g, ".json")), report)));
    log(`→ ${g}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  if (cmd === "build-background") return buildBackground(args);
  if (cmd === "analyze") return analyzeCmd(args);
  if (cmd === "eval" || cmd === "evaluate") {
    const { evalCmd } = await import("./eval.js");
    return evalCmd(args);
  }
  console.log(`usage:
  cinnamon build-background --data <dir> --split <split.csv> --out model.bin.gz [--cache dir] [--limit n]
  cinnamon analyze <dir-or-files...> --model model.bin.gz --out report.json [--variant cinnamon] [--topk 50] [--clean]
      (--clean: cut Gutenberg boilerplate and page headers, drop second copies of a book; no cache)
      [--gallery <author_slug>.json] [--author slug]   (also writes the site's gallery export)
      [--matches n]   (up to n matches per pattern in the report and the gallery export; default 0)
  cinnamon eval --data <dir> --split <split.csv> --model model.bin.gz --out <dir> [--authors a,b] [--reports]
      [--reports-only [--matches n]]`);
}

/** `--matches n`: the engine's `matches` option (matches per pattern; 0 = none). */
export function matchesOption(args: ReturnType<typeof parseArgs>): { matches?: number } {
  if (args.matches === undefined) return {};
  const n = Number(args.matches);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--matches needs a whole number ≥ 0, got ${String(args.matches)}`);
  return { matches: n };
}

if (!isMainThread && workerData?.cinnamonWorker) {
  workerMain();
} else {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
