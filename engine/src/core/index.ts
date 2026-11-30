// Public, browser-safe API of the cinnamon engine.
import type { BackgroundModel } from "./background.js";
import { type AnalyzeOptions, mineDocs, type Session, type TextInput, tokenizeAll } from "./mine.js";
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
export { symbols } from "./symbols.js";

/** Tokenise, mine and report in one call. Needs ≥ 2 texts (3+ recommended). */
export function analyze(texts: TextInput[], background: BackgroundModel, options: Partial<AnalyzeOptions> = {}): Report {
  return analyzeSession(texts, background, options).report;
}

/** Same as analyze, but also returns the session (for span mapping and further queries). */
export function analyzeSession(texts: TextInput[], background: BackgroundModel, options: Partial<AnalyzeOptions> = {}): { report: Report; session: Session } {
  const t0 = performance.now();
  const docs = tokenizeAll(texts);
  const tTok = performance.now() - t0;
  const session = mineDocs(docs, background, options);
  session.timings.tokenize = tTok;
  const report = buildReport(session);
  report.timingsMs.tokenize = Math.round(tTok);
  return { report, session };
}
