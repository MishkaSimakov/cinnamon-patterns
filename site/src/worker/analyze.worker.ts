// Web Worker: downloads the background model once, then tokenises and mines the uploaded texts
// with the engine's public API. Nothing leaves the browser: the only request is the model file.
import { gunzipSync } from "fflate";
import {
  type BackgroundModel, buildReport, DEFAULT_OPTIONS, decodeModel, type Doc, mineDocs, type Report, tokenize, VARIANTS,
} from "@engine/index.ts";
import type { FromWorker, Stage, ToWorker } from "./protocol.ts";

// Throughput measured in headless Chromium (see site-notes); used only to animate the bar while
// a blocking engine call runs.
const MINE_MS_PER_MTOKEN = 9300;
// engine 0.1: one lattice report; engine 0.2: cinnamon report with template extension + fingerprint
const REPORT_MS_PER_MTOKEN = (VARIANTS as readonly string[]).includes("cinnamon") ? 6600 : 2500;

let model: BackgroundModel | null = null;
let modelLoading: Promise<BackgroundModel> | null = null;

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);
const progress = (stage: Stage, fraction: number | null, detail: string, estimateMs?: number) =>
  post({ type: "progress", stage, fraction, detail, estimateMs });

async function fetchModel(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`could not download the background model (${res.status} ${res.statusText})`);
  const total = Number(res.headers.get("content-length")) || 8_000_000;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    progress("download", Math.min(1, got / total), `Downloading the background model · ${(got / 1e6).toFixed(1)} MB`);
  }
  const buf = new Uint8Array(got);
  let o = 0;
  for (const p of parts) { buf.set(p, o); o += p.length; }
  return buf;
}

async function gunzip(buf: Uint8Array): Promise<Uint8Array> {
  if (buf[0] !== 0x1f || buf[1] !== 0x8b) return buf; // server already decoded it
  if (typeof DecompressionStream !== "undefined") {
    const stream = new Blob([buf as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return gunzipSync(buf);
}

function loadModel(url: string): Promise<BackgroundModel> {
  if (model) return Promise.resolve(model);
  modelLoading ??= (async () => {
    const t0 = performance.now();
    const gz = await fetchModel(url);
    progress("decode", null, "Unpacking the background model");
    const raw = await gunzip(gz);
    model = decodeModel(raw);
    timings.model = performance.now() - t0;
    return model;
  })().catch((e) => {
    modelLoading = null;
    throw e;
  });
  return modelLoading;
}

let timings: Record<string, number> = {};

/** Rankings to build: the engine's display ("cinnamon") and attribution ("fingerprint") lists. */
function rankingVariants(): { id: string; variant: string }[] {
  const have = VARIANTS as readonly string[];
  const out: { id: string; variant: string }[] = [];
  if (have.includes("cinnamon")) out.push({ id: "cinnamon", variant: "cinnamon" });
  if (have.includes("fingerprint")) out.push({ id: "fingerprint", variant: "fingerprint" });
  else if (have.includes("hybrid")) out.push({ id: "fingerprint", variant: "hybrid" });
  if (!out.length) out.push({ id: String(DEFAULT_OPTIONS.variant), variant: String(DEFAULT_OPTIONS.variant) });
  return out;
}

async function run(texts: { name: string; text: string }[], modelUrl: string) {
  timings = {};
  const t0 = performance.now();
  const bg = await loadModel(modelUrl);
  const docs: Doc[] = [];
  let tokens = 0;
  const tt = performance.now();
  for (let i = 0; i < texts.length; i++) {
    progress("tokenize", i / texts.length, `Tagging text ${i + 1} of ${texts.length}: ${texts[i].name}`);
    const d = tokenize(texts[i].name, texts[i].text);
    docs.push(d);
    tokens += d.exposure;
  }
  timings.tokenize = performance.now() - tt;
  const mt = tokens / 1e6;
  progress("mine", 0, `Counting and scoring patterns in ${tokens.toLocaleString("en")} tokens`, MINE_MS_PER_MTOKEN * mt + 1500);
  const tm = performance.now();
  const session = mineDocs(docs, bg, {});
  timings.mine = performance.now() - tm;
  const variants = rankingVariants();
  const reports: Record<string, Report> = {};
  const tr = performance.now();
  for (let i = 0; i < variants.length; i++) {
    const { id, variant } = variants[i];
    // engine 0.2 embeds a fingerprint list in the cinnamon report; don't build it twice
    if (Object.values(reports).some((r) => Array.isArray((r as unknown as Record<string, unknown>)[id]))) continue;
    progress("report", i / variants.length, `Clustering and picking examples (${id} ranking)`, REPORT_MS_PER_MTOKEN * mt + 500);
    reports[id] = buildReport(session, variant as Report["variant"]);
  }
  timings.report = performance.now() - tr;
  for (const [k, v] of Object.entries(session.timings)) if (k !== "candidates") timings["engine." + k] = v;
  timings.total = performance.now() - t0;
  const defaultRanking = variants[0].id;
  progress("done", 1, "Done");
  post({
    type: "result",
    bundle: { reports, defaultRanking, tokens, timingsMs: Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, Math.round(v)])) },
  });
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  const task = m.type === "run" ? run(m.texts, m.modelUrl) : loadModel(m.modelUrl).then(() => post({ type: "ready" }));
  task.catch((err: unknown) => post({ type: "error", message: err instanceof Error ? err.message : String(err) }));
};
