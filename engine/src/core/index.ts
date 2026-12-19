// Public, browser-safe API of the cinnamon engine.
import type { BackgroundModel } from "./background.js";
import { type AnalyzeOptions, mineDocs, type Session, type TextInput } from "./mine.js";
import { tokenize } from "./tokenize.js";
import { buildReport, type Report } from "./report.js";

export * from "./background.js";
export * from "./lattice.js";
export * from "./mine.js";
export * from "./report.js";
export * from "./scoring.js";
export * from "./stats.js";
export * from "./tokenize.js";
export * from "./cinnamon.js";
export * from "./extend.js";
export * from "./group.js";
export * from "./spelling.js";
export * from "./lexclass.js";
export * from "./wordlist.js";
export * from "./clean.js";
export { symbols } from "./symbols.js";

/**
 * Tokenise, mine and report in one call. Needs ≥ 2 texts (3+ recommended). The default report
 * is the cinnamon list with the fingerprint list in `report.fingerprint` (both rankings in one
 * Report). `options.onProgress(stage, fraction)` is called with stages tokenize, count,
 * prefilter, chunks, score, report.
 */
export function analyze(texts: TextInput[], background: BackgroundModel, options: Partial<AnalyzeOptions> = {}): Report {
  return analyzeSession(texts, background, options).report;
}

/** Same as analyze, but also returns the session (for span mapping and further queries). */
export function analyzeSession(texts: TextInput[], background: BackgroundModel, options: Partial<AnalyzeOptions> = {}): { report: Report; session: Session } {
  const t0 = performance.now();
  const docs = texts.map((t, i) => {
    options.onProgress?.("tokenize", i / texts.length);
    return tokenize(t.name, t.text);
  });
  options.onProgress?.("tokenize", 1);
  const tTok = performance.now() - t0;
  const session = mineDocs(docs, background, options);
  session.timings.tokenize = tTok;
  session.progress("score", 1);
  session.progress("report", 0);
  const report = buildReport(session);
  session.progress("report", 1);
  report.timingsMs.tokenize = Math.round(tTok);
  return { report, session };
}
