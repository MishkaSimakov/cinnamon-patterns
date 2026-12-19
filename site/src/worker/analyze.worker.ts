// Web Worker: downloads the background model once, then runs the engine's analyze() on the
// uploaded texts. Nothing leaves the browser: the only request is the model file.
import { gunzipSync } from "fflate";
import { analyze, type AnalyzeOptions, type BackgroundModel, decodeModel, TOKENIZER_VERSION } from "@engine/index.ts";
import type { FromWorker, Stage, ToWorker } from "./protocol.ts";

// the model of the chosen background, loaded on first use; switching backgrounds replaces it
let modelUrl: string | null = null;
let model: BackgroundModel | null = null;
let modelLoading: Promise<BackgroundModel> | null = null;
let modelMs = 0;

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);
const progress = (stage: Stage, fraction: number | null, detail: string) => post({ type: "progress", stage, fraction, detail });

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
  if (buf[0] !== 0x1f || buf[1] !== 0x8b) return buf; // the server already decoded it
  if (typeof DecompressionStream !== "undefined") {
    const stream = new Blob([buf as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return gunzipSync(buf);
}

function loadModel(url: string): Promise<BackgroundModel> {
  if (url !== modelUrl) { model = null; modelLoading = null; modelUrl = url; modelMs = 0; }
  if (model) return Promise.resolve(model);
  modelLoading ??= (async () => {
    const t0 = performance.now();
    const gz = await fetchModel(url);
    progress("decode", null, "Unpacking the background model");
    const m = decodeModel(await gunzip(gz));
    // decodeModel checks the binary format; the text normalisation has its own version, and a
    // model built with another one would silently mis-count every pattern
    const built = m.header.tokenizer ?? 0;
    if (built !== TOKENIZER_VERSION) {
      throw new Error(`the background model was built for tokenizer ${built || "1–2"}, but this engine tokenises with version ${TOKENIZER_VERSION}; reload the page, and if this persists the site is mid-deployment`);
    }
    model = m;
    modelMs = performance.now() - t0;
    return m;
  })().catch((e) => {
    modelLoading = null;
    throw e;
  });
  return modelLoading;
}

/** Matches kept per pattern for the pattern pages of an upload. */
const MATCHES = 2000;

const STAGE_TEXT: Record<string, string> = {
  tokenize: "Tagging the texts",
  count: "Counting patterns in each text",
  prefilter: "Comparing with the background",
  chunks: "Checking consistency across the texts",
  score: "Scoring candidates",
  report: "Growing templates and picking examples",
};

async function run(texts: { name: string; text: string }[], modelUrl: string) {
  const t0 = performance.now();
  modelMs = 0;
  const bg = await loadModel(modelUrl);
  const tRun = performance.now();
  // `matches`: every match of each pattern up to this many (PatternReport.matches), for the
  // pattern pages; an engine without the option ignores it
  const options: Partial<AnalyzeOptions> & { matches?: number } = {
    onProgress: (stage, fraction) => progress(stage as Stage, fraction, STAGE_TEXT[stage] ?? stage),
    matches: MATCHES,
  };
  const report = analyze(texts, bg, options);
  const timingsMs: Record<string, number> = { model: modelMs, analyze: performance.now() - tRun, total: performance.now() - t0 };
  for (const [k, v] of Object.entries(report.timingsMs)) timingsMs["engine." + k] = v;
  const tokens = report.books.reduce((a, b) => a + b.tokens, 0);
  progress("done", 1, "Done");
  post({
    type: "result",
    bundle: {
      reports: { [report.variant]: report },
      defaultRanking: report.variant === "hybrid" ? "fingerprint" : report.variant,
      tokens,
      timingsMs: Object.fromEntries(Object.entries(timingsMs).map(([k, v]) => [k, Math.round(v)])),
    },
  });
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  const task = m.type === "run" ? run(m.texts, m.modelUrl) : loadModel(m.modelUrl).then(() => post({ type: "ready" }));
  task.catch((err: unknown) => post({ type: "error", message: err instanceof Error ? err.message : String(err) }));
};
