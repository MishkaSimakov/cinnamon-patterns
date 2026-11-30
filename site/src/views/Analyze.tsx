import { useEffect, useRef, useState } from "preact/hooks";
import { ResultView } from "../components/ResultView.tsx";
import { type AuthorResult, normalizeResult, type TitleMap } from "../lib/model.ts";
import { type InputText, makeText, readFiles } from "../lib/prep.ts";
import { analyzeInWorker, cancelAnalysis } from "../worker/client.ts";
import type { Progress, ResultBundle } from "../worker/protocol.ts";

const MIN_TEXTS = 3;
const SHORT = 10_000;

const STAGE_SPAN: Record<string, [number, number]> = {
  download: [0, 0.2], decode: [0.2, 0.25], tokenize: [0.25, 0.45], mine: [0.45, 0.85], report: [0.85, 1], done: [1, 1],
};

function useProgressBar(p: Progress | null): number {
  // blocking stages report an estimate; animate towards the end of the stage meanwhile
  const [t, setT] = useState(0);
  const since = useRef(0);
  useEffect(() => {
    since.current = performance.now();
    setT(0);
    if (!p?.estimateMs) return;
    const id = setInterval(() => setT(performance.now() - since.current), 200);
    return () => clearInterval(id);
  }, [p?.stage, p?.detail]);
  if (!p) return 0;
  const [a, b] = STAGE_SPAN[p.stage] ?? [0, 1];
  let f = p.fraction ?? 0;
  if (p.estimateMs) f = Math.max(f, 1 - Math.exp((-2.3 * t) / p.estimateMs)); // 90% at the estimate, never 100%
  return a + (b - a) * Math.min(1, f);
}

function toResult(bundle: ResultBundle, texts: InputText[]): AuthorResult {
  const titles: TitleMap = Object.fromEntries(texts.map((t) => [t.name, { title: t.name }]));
  const r = normalizeResult({ reports: bundle.reports }, { slug: "", name: "Your texts", titles });
  r.source = "local";
  return r;
}

export function Analyze() {
  const [texts, setTexts] = useState<InputText[]>([]);
  const [paste, setPaste] = useState("");
  const [pasteName, setPasteName] = useState("");
  const [skipped, setSkipped] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<ResultBundle | null>(null);
  const [result, setResult] = useState<AuthorResult | null>(null);
  const [drag, setDrag] = useState(false);
  const bar = useProgressBar(progress);
  const fileRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [result]);

  const addFiles = async (files: File[]) => {
    setError(null);
    try {
      const { texts: got, skipped: sk } = await readFiles(files);
      setTexts((old) => [...old, ...got]);
      setSkipped(sk);
    } catch (e) {
      setError(`Could not read the files: ${e instanceof Error ? e.message : e}`);
    }
  };
  const addPaste = () => {
    if (!paste.trim()) return;
    setTexts((old) => [...old, makeText(pasteName.trim() || `Pasted text ${old.length + 1}`, paste)]);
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
      const b = await analyzeInWorker(texts.map((t) => ({ name: t.name, text: t.text })), setProgress);
      console.info("cinnamon timings (ms)", JSON.stringify({ tokens: b.tokens, ...b.timingsMs }));
      setBundle(b);
      setResult(toResult(b, texts));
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
    <article class="analyze">
      <h1>Find the cinnamon expressions in your own books</h1>
      <p class="privacy">
        <strong>Nothing is uploaded.</strong> The page downloads one file, an 8 MB model of general English, and then works offline:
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

      {texts.length > 0 && (
        <div class="texts">
          <h2>{texts.length} {texts.length === 1 ? "text" : "texts"} · {words.toLocaleString("en")} words</h2>
          <ul>
            {texts.map((t) => (
              <li>
                <span class="tname">{t.name}</span>
                <span class="twords">{t.words.toLocaleString("en")} words</span>
                {t.strippedGutenberg && <span class="tag">Gutenberg boilerplate removed</span>}
                {t.words > 0 && t.words < SHORT && <span class="tag warn">short</span>}
                {dupes.includes(t.name) && <span class="tag warn">duplicate name</span>}
                <button class="x" aria-label={`Remove ${t.name}`} onClick={() => setTexts(texts.filter((x) => x.id !== t.id))} disabled={running}>×</button>
              </li>
            ))}
          </ul>
          {texts.length < MIN_TEXTS && <p class="warn">Add at least {MIN_TEXTS - texts.length} more {MIN_TEXTS - texts.length === 1 ? "text" : "texts"}.</p>}
          {words > 4_000_000 && <p class="warn">That is a lot of text; the analysis may take a few minutes and over a gigabyte of memory.</p>}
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
            {result.books.length} texts · {bundle.tokens.toLocaleString("en")} tokens · analysed in {(bundle.timingsMs.total / 1000).toFixed(1)} s
            {bundle.timingsMs.model ? ` (model download and unpacking ${(bundle.timingsMs.model / 1000).toFixed(1)} s)` : ""} ·{" "}
            <button class="linkish" onClick={download}>download the full report (JSON)</button>
          </p>
          <ResultView r={result} initialRanking={bundle.defaultRanking} />
        </section>
      )}
    </article>
  );
}
