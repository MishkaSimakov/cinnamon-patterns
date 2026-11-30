// Messages between the page and the analysis worker.
import type { Report } from "@engine/index.ts";

export interface TextItem {
  name: string;
  text: string;
}

export type ToWorker =
  | { type: "run"; texts: TextItem[]; modelUrl: string }
  | { type: "preload"; modelUrl: string };

export type Stage = "download" | "decode" | "tokenize" | "mine" | "report" | "done";

export interface Progress {
  type: "progress";
  stage: Stage;
  /** fraction of this stage done, 0..1 (null = unknown) */
  fraction: number | null;
  detail: string;
  /** expected duration of a blocking stage in ms (the page animates it) */
  estimateMs?: number;
}

export interface ResultBundle {
  /** one engine Report per ranking, keyed by ranking id ("cinnamon", "fingerprint") */
  reports: Record<string, Report>;
  defaultRanking: string;
  tokens: number;
  timingsMs: Record<string, number>;
}

export type FromWorker =
  | Progress
  | { type: "result"; bundle: ResultBundle }
  | { type: "ready" }
  | { type: "error"; message: string };
