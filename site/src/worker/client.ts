// Page side of the analysis worker: one long-lived worker, so the model is downloaded once.
import type { FromWorker, Progress, ResultBundle, TextItem, ToWorker } from "./protocol.ts";

export const MODEL_URL = new URL(`${import.meta.env.BASE_URL}background.bin.gz`, location.href).href;

let worker: Worker | null = null;

function getWorker(): Worker {
  worker ??= new Worker(new URL("./analyze.worker.ts", import.meta.url), { type: "module" });
  return worker;
}

export function analyzeInWorker(texts: TextItem[], onProgress: (p: Progress) => void): Promise<ResultBundle> {
  const w = getWorker();
  return new Promise((resolve, reject) => {
    w.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === "progress") onProgress(m);
      else if (m.type === "result") resolve(m.bundle);
      else if (m.type === "error") reject(new Error(m.message));
    };
    w.onerror = (e) => reject(new Error(e.message || "the analysis worker failed"));
    w.postMessage({ type: "run", texts, modelUrl: MODEL_URL } satisfies ToWorker);
  });
}

/** Abort a running analysis: the worker is blocked inside the engine, so it is terminated. */
export function cancelAnalysis() {
  worker?.terminate();
  worker = null;
}
