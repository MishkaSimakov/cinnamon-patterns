import { useEffect, useRef, useState } from "preact/hooks";
import { BACKGROUNDS, backgroundOf } from "../lib/backgrounds.ts";
import { ResultView } from "../components/ResultView.tsx";
import { type AuthorResult, cleanTitle, normalizeResult, type TitleMap } from "../lib/model.ts";
import { addTexts, type InputText, makeText, readFiles } from "../lib/prep.ts";
import { analyzeInWorker, cancelAnalysis } from "../worker/client.ts";
import type { Progress, ResultBundle } from "../worker/protocol.ts";
import { PatternPage } from "./PatternPage.tsx";

const MIN_TEXTS = 3;
const SHORT = 10_000;

// Share of the bar per stage, from a 1.4M-token run in Chromium (download/decode first time only).
const STAGE_WEIGHT: [string, number][] = [
  ["download", 1.6], ["decode", 0.4], ["tokenize", 3.0], ["count", 4.3], ["prefilter", 4.7], ["chunks", 3.1], ["score", 1.9], ["report", 3.7],
];
const TOTAL_WEIGHT = STAGE_WEIGHT.reduce((a, [, w]) => a + w, 0);

function barFraction(p: Progress | null): number {
  if (!p) return 0;
  if (p.stage === "done") return 1;
  let before = 0;
  for (const [s, w] of STAGE_WEIGHT) {
    if (s === p.stage) return (before + w * (p.fraction ?? 0)) / TOTAL_WEIGHT;
    before += w;
  }
  return 0;
}

function toResult(bundle: ResultBundle, texts: InputText[], era: string): AuthorResult {
  const titles: TitleMap = Object.fromEntries(texts.map((t) => [t.name, { title: cleanTitle(t.name) }]));
  const r = normalizeResult({ reports: bundle.reports }, { slug: "", name: "Your texts", titles });
  r.source = "local";
  r.era = era;
  return r;
}

/** The analyser; with `pattern`, that pattern's page over the hidden (still mounted) analyser. */
export function Analyze({ pattern }: { pattern?: { list: string; key: string } }) {
  const [texts, setTexts] = useState<InputText[]>([]);
  const [paste, setPaste] = useState("");
  const [pasteName, setPasteName] = useState("");
  const [skipped, setSkipped] = useState<string[]>([]);
  const [notices, setNotices] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<ResultBundle | null>(null);
  const [result, setResult] = useState<AuthorResult | null>(null);
  const [drag, setDrag] = useState(false);
  const [bgId, setBgId] = useState<string>(() => localStorage.getItem("cinnamon.background") ?? "classic");
  const [usedBg, setUsedBg] = useState<string>("classic");
  const bar = barFraction(progress);
  const fileRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [result]);

  const addFiles = async (files: File[]) => {
    setError(null);
    try {
      const { texts: got, skipped: sk } = await readFiles(files);
      const merged = addTexts(texts, got);
      setTexts(merged.texts);
      setSkipped(sk);
      setNotices(merged.notices);
    } catch (e) {
      setError(`Could not read the files: ${e instanceof Error ? e.message : e}`);
    }
  };
  const addPaste = () => {
    if (!paste.trim()) return;
    const merged = addTexts(texts, [makeText(pasteName.trim() || `Pasted text ${texts.length + 1}`, paste)]);
    setTexts(merged.texts);
    setNotices(merged.notices);
    setPaste("");
    setPasteName("");
  };
  const run = async () => {
    setRunning(true);
    setError(null);
    setResult(null);
    setBundle(null);
    setProgress({ type: "progress", stage: "download", fraction: 0, detail: "Starting the analysis worker" });
    try {
      const b = await analyzeInWorker(texts.map((t) => ({ name: t.name, text: t.text })), bgId, setProgress);
      setUsedBg(bgId);
      console.info("cinnamon timings (ms)", JSON.stringify({ tokens: b.tokens, ...b.timingsMs }));
      setBundle(b);
      setResult(toResult(b, texts, bgId));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };
  const cancel = () => {
    cancelAnalysis();
    setRunning(false);
    setProgress(null);
  };
  const download = () => {
    if (!bundle) return;
    const blob = new Blob([JSON.stringify(bundle.reports, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "cinnamon-report.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const words = texts.reduce((a, t) => a + t.words, 0);
  const names = texts.map((t) => t.name);
  const dupes = names.filter((n, i) => names.indexOf(n) !== i);
  const ready = texts.length >= MIN_TEXTS && !running && dupes.length === 0 && texts.every((t) => t.words > 0);

  return (
    <>
    <article class="analyze" hidden={!!pattern}>
      <h1>Find the cinnamon expressions in your own books</h1>
      <p class="privacy">
        <strong>Nothing is uploaded.</strong> The page downloads one file, an 8 MB background model (pattern counts from other authors' books), and then works offline:
        your texts are read, tagged and mined in a Web Worker inside this browser tab. There are no cookies and no analytics.
      </p>
      <div class="why">
        <h2>Why at least three texts?</h2>
        <p>
          A cinnamon expression must hold in <em>every</em> book, not just be frequent overall. With several different books (not
          chapters of one book) the miner can tell an author's habits from the vocabulary of one plot or one series: a word that fills
          one book and is rare in the others (<em>Fremen</em>, <em>Barsoom</em>, a character's name) does not make the list. Three books is the
          minimum for that test; more books and longer ones give steadier lists. Each text should be a whole book or a long story by the
          same author.
        </p>
      </div>

      <div
        class={drag ? "drop on" : "drop"}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          addFiles([...(e.dataTransfer?.files ?? [])]);
        }}
      >
        <p>
          Drop <strong>.txt files</strong> (one per book) or <strong>one .zip</strong> of them here, or{" "}
          <button class="linkish" onClick={() => fileRef.current?.click()}>choose files</button>.
        </p>
        <p class="note">Plain text, UTF-8 or Latin-1. Project Gutenberg headers and licence text are removed automatically.</p>
        <input ref={fileRef} type="file" multiple accept=".txt,.zip,text/plain,application/zip" hidden onChange={(e) => {
          const el = e.target as HTMLInputElement;
          addFiles([...(el.files ?? [])]);
          el.value = "";
        }} />
      </div>

      <details class="paste">
        <summary>Or paste a text</summary>
        <input type="text" placeholder="Title (optional)" value={pasteName} onInput={(e) => setPasteName((e.target as HTMLInputElement).value)} />
        <textarea rows={8} placeholder="Paste one whole book or story here, then add it; repeat for each book." value={paste} onInput={(e) => setPaste((e.target as HTMLTextAreaElement).value)} />
        <button onClick={addPaste} disabled={!paste.trim()}>Add this text</button>
      </details>

      {skipped.length > 0 && <p class="warn">Skipped (not .txt or .zip): {skipped.join(", ")}</p>}
      {notices.map((n) => <p class="warn notice">{n}</p>)}

      {texts.length > 0 && (
        <div class="texts">
          <h2>{texts.length} {texts.length === 1 ? "text" : "texts"} · {words.toLocaleString("en")} words</h2>
          <ul>
            {texts.map((t) => (
              <li>
                <span class="tname">{t.name}</span>
                <span class="twords">{t.words.toLocaleString("en")} words</span>
                {t.strippedGutenberg && <span class="tag">Gutenberg boilerplate removed</span>}
                {t.headerLines > 0 && <span class="tag">{t.headerLines} page-header lines removed</span>}
                {t.words > 0 && t.words < SHORT && <span class="tag warn">short</span>}
                {dupes.includes(t.name) && <span class="tag warn">duplicate name</span>}
                <button class="x" aria-label={`Remove ${t.name}`} onClick={() => setTexts(texts.filter((x) => x.id !== t.id))} disabled={running}>×</button>
              </li>
            ))}
          </ul>
          {texts.length < MIN_TEXTS && <p class="warn">Add at least {MIN_TEXTS - texts.length} more {MIN_TEXTS - texts.length === 1 ? "text" : "texts"}.</p>}
          {words > 4_000_000 && <p class="warn">That is a lot of text; the analysis may take a few minutes and over a gigabyte of memory.</p>}
          <fieldset class="bgpick">
            <legend>Compare with</legend>
            {BACKGROUNDS.map((b) => (
              <label>
                <input type="radio" name="background" value={b.id} checked={bgId === b.id} disabled={running}
                  onChange={() => { setBgId(b.id); localStorage.setItem("cinnamon.background", b.id); }} />
                {b.label}
              </label>
            ))}
            <p class="note">Pick the background closest to your texts' era; for contemporary texts mid-century is closer but still imperfect.</p>
          </fieldset>
          <div class="runrow">
            <button class="button" onClick={run} disabled={!ready}>{running ? "Analysing…" : "Analyse"}</button>
            {running && <button onClick={cancel}>Cancel</button>}
            {!running && <button onClick={() => { setTexts([]); setResult(null); setBundle(null); }}>Clear</button>}
          </div>
        </div>
      )}

      {progress && (
        <div class="progress" role="status" aria-live="polite">
          <div class="pbar"><div style={{ width: `${(bar * 100).toFixed(1)}%` }} /></div>
          <p class="note">{progress.detail}</p>
        </div>
      )}
      {error && <p class="error">{error}</p>}

      {result && bundle && (
        <section class="yours" ref={resultRef}>
          <h2>Your cinnamon expressions</h2>
          <p class="note">
            {result.books.length} texts · {bundle.tokens.toLocaleString("en")} tokens · against {backgroundOf(usedBg).title.toLowerCase()} fiction · analysed in {(bundle.timingsMs.total / 1000).toFixed(1)} s
            {bundle.timingsMs.model ? ` (model download and unpacking ${(bundle.timingsMs.model / 1000).toFixed(1)} s)` : ""} ·{" "}
            <button class="linkish" onClick={download}>download the full report (JSON)</button>
          </p>
          <ResultView r={result} initialRanking={bundle.defaultRanking} slug={null} />
        </section>
      )}
    </article>
    {pattern && <PatternPage r={result} slug={null} list={pattern.list} pkey={pattern.key} />}
    </>
  );
}
