// Clean a folder (or a .zip) of book .txt files into a cleaned copy, for texts that do not come
// from Project Gutenberg: ebook and scan conversions carry page headers, front and back matter,
// page numbers and scanner artefacts that would otherwise rank as an author's "habits".
//
//   node scripts/clean_texts.ts --in <dir|zip>[,<dir|zip>...] --out <dir> [--spec spec.json]
//       [--report report.json] [--trace trace.tsv]
//
// The input is never changed. Without a spec every .txt file is cleaned as a whole. A spec (JSON)
// says per input file (path relative to the input root, e.g. "Author/Book.txt") which parts to
// keep, as one or more output texts:
//
//   { "Author/Book.txt": [{ "out": "Author/book.txt", "from": "^PROLOGUE\\s*$", "to": "^ABOUT THE AUTHOR" }],
//     "Author/Copy.txt": { "drop": "duplicate", "duplicateOf": "Author/Book.txt" } }
//
// `from` is the first kept line (default: the first line), `to` the first dropped line after it
// (default: end of file); both are regular expressions tested on each line. The spec carries the
// per-book decisions (where a novel starts and ends) and stays next to the data; everything below
// is generic and counted per output text in the report:
//  - junk entries: __MACOSX, ._* resource forks, .DS_Store, non-.txt files (isJunkEntry);
//  - encoding: UTF-8, UTF-16 or Windows-1252 (site/src/lib/prep.ts decodeText), CR/CRLF line ends,
//    soft hyphens, zero-width and format characters;
//  - paragraphs: rebuilt from blank lines, indentation, one-paragraph-per-line or hard-wrapped
//    lines (whichever the file uses), written one per line with a blank line between them;
//  - shared upload cleaning (engine/src/core/clean.ts, as the site and `analyze --clean` use it):
//    Gutenberg boilerplate, page headers repeated once a page, junk entries, duplicate detection;
//  - lines removed: URLs and file paths (page headers of PDF/HTML printouts), lines repeated
//    ≥ 5 times that are not sentences (running heads, digits ignored), page numbers, chapter/part
//    headings, all-capital lines (titles, running heads, epigraph sources), epigraph attributions
//    ("— Name, Source"), separator lines without letters, and short letter debris from scans;
//  - scanner fixes: "|" read for "I"; words split by a hyphen at a line end or by a stray
//    hyphen from reflowed print ("writ-ing") are joined when the joined word is common in the
//    same author's texts and the hyphenated form is not;
//  - duplicates: texts of the same author that share most of their 8-word shingles are reported;
//    a spec entry with `duplicateOf` is checked against its original by content.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { createRequire, registerHooks } from "node:module";
import { cleanText, dedupeTexts, isJunkEntry, shingles } from "../engine/src/core/clean.ts";

// The site's text decoding (site/src/lib/prep.ts) imports the engine as "@engine/…", the alias Vite
// and tsconfig resolve; Node gets the same mapping here. fflate is a dependency of the site.
registerHooks({
  resolve: (spec, ctx, next) => next(spec.startsWith("@engine/") ? new URL(`../engine/src/core/${spec.slice(8)}`, import.meta.url).href : spec, ctx),
});
const { decodeText } = await import("../site/src/lib/prep.ts");
const { unzipSync } = createRequire(new URL("../site/package.json", import.meta.url))("fflate") as typeof import("fflate");

export interface Part { out: string; from?: string; to?: string }
export type SpecEntry = Part[] | { drop: string; duplicateOf?: string };
export type Spec = Record<string, SpecEntry>;

export type Counts = Record<string, number>;

/** Every removed line and joined word, when set (`--trace`): for checking a run by eye. */
let trace: string[] | null = null;

// invisible characters, built from code points so that no editor or tool can swallow them
const ch = (...codes: number[]) => String.fromCharCode(...codes);
const BOM = new RegExp("^" + ch(0xfeff));
const SOFT_HYPHEN = new RegExp(ch(0xad), "g");
const FORMAT = new RegExp("[" + ch(0x200b) + "-" + ch(0x200d, 0x2060, 0xfeff) + "]", "g");
const BREAKS = new RegExp("[" + ch(0x0c, 0x0b, 0x2028, 0x2029, 0x85) + "]", "g");

/** Text normalisation that keeps every character a reader sees. */
export function normalize(t: string, c: Counts = {}): string {
  const bump = (k: string, n: number) => { if (n) c[k] = (c[k] ?? 0) + n; };
  t = t.replace(BOM, "").replace(/\r\n?/g, "\n").normalize("NFC");
  bump("soft hyphens", (t.match(SOFT_HYPHEN) ?? []).length);
  t = t.replace(SOFT_HYPHEN, "");
  bump("format characters", (t.match(FORMAT) ?? []).length);
  t = t.replace(FORMAT, "").replace(BREAKS, "\n");
  return t;
}

/** The kept part of a text by spec markers; the markers' own lines stay with `from`, not `to`. */
export function cut(lines: string[], from?: string, to?: string): { lines: string[]; head: number; tail: number } {
  let a = 0, b = lines.length;
  if (from) {
    const re = new RegExp(from, "u");
    a = lines.findIndex((l) => re.test(l));
    if (a < 0) throw new Error(`start marker not found: ${from}`);
  }
  if (to) {
    const re = new RegExp(to, "u");
    const j = lines.slice(a + 1).findIndex((l) => re.test(l));
    if (j < 0) throw new Error(`end marker not found: ${to}`);
    b = a + 1 + j;
  }
  return { lines: lines.slice(a, b), head: a, tail: lines.length - b };
}

/** Paragraphs (arrays of trimmed lines) by the convention the file uses. */
export function paragraphs(lines: string[]): { mode: string; paras: string[][] } {
  const nonblank = lines.filter((l) => l.trim());
  const n = Math.max(1, nonblank.length);
  const blank = lines.length - nonblank.length;
  const indented = nonblank.filter((l) => /^[ \t]/.test(l)).length / n;
  const lens = nonblank.map((l) => l.trim().length).sort((x, y) => x - y);
  const p90 = lens[Math.floor(lens.length * 0.9)] ?? 0;
  const mean = lens.reduce((x, y) => x + y, 0) / n;
  // hard-wrapped prose ends most lines mid-sentence; one paragraph per line ends most at a stop
  const stops = nonblank.filter((l) => /[.!?:"”’'…]\s*$/.test(l)).length / n;
  let mode: string;
  const paras: string[][] = [];
  let cur: string[] = [];
  const flush = () => { if (cur.length) paras.push(cur); cur = []; };
  if (blank / n >= 0.25) mode = "blank lines";
  else if (mean > 120 || p90 > 250 || stops >= 0.6) mode = "one per line";
  else if (indented >= 0.1 && indented <= 0.9) mode = "indentation";
  else mode = "wrapped";
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) { flush(); continue; }
    if (mode === "one per line") { flush(); cur.push(l); continue; }
    if (mode === "indentation" && /^[ \t]/.test(raw)) flush();
    cur.push(l);
    if (mode === "wrapped" && /[.!?:"”’'…]$/.test(l) && l.length < 0.8 * p90) flush();
  }
  flush();
  return { mode, paras };
}

const ROMAN = /^(?=[ivxlcdm]{2,7}$)m*(c[md]|d?c{0,3})(x[cl]|l?x{0,3})(i[xv]|v?i{0,3})$/i;
const SENTENCE_END = /[.!?…"”’'):;,]$/;

const CAPS = (l: string) => /\p{Lu}.*\p{Lu}/u.test(l) && !/\p{Ll}/u.test(l) && !/^["“‘'«]/.test(l);
const NUMBER_WORD = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty";
const HEADING = new RegExp(`^(?:chapter|part|book|section|volume)\\s+(?:\\d+|[ivxlcdm]+|(?:${NUMBER_WORD})(?:[- ](?:${NUMBER_WORD}))?)\\.?$`, "i");

/** Where a line sits in its paragraph. */
export interface LinePos {
  /** the whole paragraph */
  alone: boolean;
  /** the paragraph's first line */
  first: boolean;
  /** the paragraph's last line */
  last: boolean;
  /** in the run of all-capital lines that ends the paragraph (titles, epigraph sources) */
  capsTail: boolean;
}

/** Why a line is not part of the prose, or null. `rep` counts lines with digits as "#". */
export function lineJunk(l: string, rep: Map<string, number>, pos: LinePos): string | null {
  if (/\b(?:file|https?):\/\/|\bwww\.\w|^[A-Za-z]:[\\/|]/.test(l)) return "URLs and file paths";
  if (/^\d{1,4}$/.test(l) || ROMAN.test(l)) return "page numbers";
  if (!/[\p{L}\p{N}]/u.test(l)) return "separators";
  const quoted = /^["“‘'«]/.test(l);
  const words = l.split(/\s+/).length;
  if (!quoted && words <= 12 && !SENTENCE_END.test(l) && (rep.get(l.replace(/\d+/g, "#")) ?? 0) >= 5) return "repeated lines";
  if ((pos.alone || pos.first) && HEADING.test(l)) return "headings";
  if (pos.capsTail && CAPS(l) && !/[.!?]["”’]?$/.test(l)) return "all-capital lines";
  if (pos.last && /^(?:—|–|--|-)\s*["“\p{Lu}]/u.test(l) && words <= 10 && !/[.!?]["”’]?$/.test(l)) return "attributions";
  if (pos.alone && !/[.!?"“”]/.test(l) && (l.match(/\p{L}+/gu) ?? []).every((w) => w.length <= 2)) return "scan debris";
  return null;
}

/** Lines that are not prose, removed; paragraphs left empty disappear. */
export function dropJunk(paras: string[][], c: Counts): string[][] {
  const rep = new Map<string, number>();
  for (const p of paras) for (const l of p) { const k = l.replace(/\d+/g, "#"); rep.set(k, (rep.get(k) ?? 0) + 1); }
  const out: string[][] = [];
  for (const p of paras) {
    let tail = p.length;
    while (tail > 0 && CAPS(p[tail - 1])) tail--;
    const kept = p.filter((l, i) => {
      const why = lineJunk(l, rep, { alone: p.length === 1, first: i === 0, last: i === p.length - 1, capsTail: i >= tail });
      if (why) { c[why] = (c[why] ?? 0) + 1; trace?.push(`${why}\t${l}`); }
      return !why;
    });
    if (kept.length) out.push(kept);
  }
  return out;
}

/** "|" scanned for the pronoun "I". */
export function fixPipes(s: string, c: Counts): string {
  const bump = () => { c["| read as I"] = (c["| read as I"] ?? 0) + 1; };
  return s
    .replace(/\bI\||\|I\b/g, () => { bump(); return "I"; }) // both readings kept side by side
    .replace(/(^|[\s"“‘(—-])\|(?=[\s’'.,;:!?—-]|$)/g, (_m, pre: string) => { bump(); return pre + "I"; });
}

export type Vocab = Map<string, number>;

/** Word counts (lower case; hyphenated words counted as wholes). */
export function vocabOf(texts: string[], v: Vocab = new Map()): Vocab {
  for (const t of texts) for (const w of t.toLowerCase().match(/\p{L}+(?:-\p{L}+)*/gu) ?? []) v.set(w, (v.get(w) ?? 0) + 1);
  return v;
}

/** Join a hyphen split when the joined word is common and the hyphenated form is rare. */
function joinable(a: string, b: string, v: Vocab, minJoined: number, maxHyph: number): boolean {
  if (a.length < 2 || b.length < 2 || b.toLowerCase().startsWith(a.toLowerCase())) return false; // stammers: b-b-but, m-m, oh-h
  const joined = (a + b).toLowerCase(), hyph = `${a}-${b}`.toLowerCase();
  return (v.get(joined) ?? 0) >= minJoined && (v.get(hyph) ?? 0) <= maxHyph;
}

const MID_HYPHEN = /(?<![\p{L}-])(\p{L}+)-(\p{Ll}+)(?![\p{L}-])/gu;

/**
 * Hyphens left inside words by reflowed print ("writ-ing", "hap-pened"), per 10,000 words:
 * splits whose second half is not a word of its own. Ordinary texts have almost none; a text
 * with many gets every rare-hyphen split joined, others only those with a non-word second half
 * (so compounds such as "drop-ship" or "time-line" stay as the author wrote them).
 */
export function strayHyphenRate(text: string, v: Vocab): number {
  let k = 0;
  for (const m of text.matchAll(MID_HYPHEN)) if (joinable(m[1], m[2], v, 3, 2) && !v.get(m[2].toLowerCase())) k++;
  return (k / Math.max(1, (text.match(/\S+/g) ?? []).length)) * 10000;
}

/** A paragraph's lines as one line, joining words split at line ends and stray print hyphens. */
export function joinLines(lines: string[], v: Vocab, c: Counts, loose = false): string {
  let s = "";
  for (const l of lines) {
    const m = /(\p{L}+)-$/u.exec(s), n = /^(\p{Ll}+)/u.exec(l);
    if (m && n) {
      if (joinable(m[1], n[1], v, 1, 0)) {
        s = s.slice(0, -1) + l;
        c["line-end hyphens joined"] = (c["line-end hyphens joined"] ?? 0) + 1;
        trace?.push(`line-end hyphens joined\t${m[1]}-${n[1]}`);
      } else s += l;
    } else s += (s ? " " : "") + l;
  }
  return s.replace(MID_HYPHEN, (w, a: string, b: string) => {
    if (!joinable(a, b, v, 3, 2) || (!loose && v.get(b.toLowerCase()))) return w;
    c["split words joined"] = (c["split words joined"] ?? 0) + 1;
    trace?.push(`split words joined\t${w}`);
    return a + b;
  });
}

/** Share of the smaller text's sampled 8-word shingles (engine `shingles`) that the other has too. */
export function overlap(x: string, y: string): number {
  const a = shingles(x), b = shingles(y);
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  let k = 0;
  for (const g of small) if (big.has(g)) k++;
  return small.size ? k / small.size : 0;
}

/** Input files (relative path → bytes) and the junk entries skipped. */
export function readInput(path: string): { files: Map<string, Uint8Array>; junk: string[] } {
  const files = new Map<string, Uint8Array>(), junk: string[] = [];
  const take = (rel: string, bytes: () => Uint8Array) => {
    if (isJunkEntry(rel)) junk.push(rel);
    else files.set(rel, bytes());
  };
  if (statSync(path).isDirectory()) {
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true }).sort((p, q) => p.name.localeCompare(q.name))) {
        const p = join(d, e.name);
        if (e.isDirectory()) { if (isJunkEntry(relative(path, p) + "/x.txt")) junk.push(relative(path, p) + "/"); else walk(p); }
        else take(relative(path, p), () => new Uint8Array(readFileSync(p)));
      }
    };
    walk(path);
  } else {
    const entries = unzipSync(new Uint8Array(readFileSync(path)));
    for (const name of Object.keys(entries).sort()) if (!name.endsWith("/")) take(name, () => entries[name]);
  }
  return { files, junk };
}

export interface TextReport { source: string; out: string; mode: string; wordsIn: number; wordsOut: number; linesCutHead: number; linesCutTail: number; removed: Counts }

const words = (t: string) => (t.match(/\S+/g) ?? []).length;

/** Clean every input file by the spec; returns the cleaned texts and a report. */
export function cleanAll(files: Map<string, Uint8Array>, spec: Spec = {}) {
  const decoded = new Map<string, { text: string; c: Counts }>();
  for (const [rel, bytes] of files) {
    const c: Counts = {};
    const shared = cleanText(normalize(decodeText(bytes), c));
    if (shared.strippedGutenberg) c["Gutenberg boilerplate"] = 1;
    if (shared.headerLines) c["page headers"] = shared.headerLines;
    decoded.set(rel, { text: shared.text, c });
  }
  const dropped: { source: string; reason: string; duplicateOf?: string; overlap?: number }[] = [];
  const staged: { source: string; out: string; mode: string; paras: string[][]; c: Counts; wordsIn: number; head: number; tail: number }[] = [];
  for (const [rel, { text, c: c0 }] of decoded) {
    const entry = spec[rel];
    if (entry && !Array.isArray(entry)) { dropped.push({ source: rel, reason: entry.drop, duplicateOf: entry.duplicateOf }); continue; }
    const parts: Part[] = entry ?? [{ out: rel }];
    const lines = text.split("\n");
    for (const part of parts) {
      const c: Counts = { ...c0 };
      trace?.push(`## ${part.out}`);
      const k = cut(lines, part.from, part.to);
      const { mode, paras } = paragraphs(k.lines.map((l) => fixPipes(l, c)));
      staged.push({ source: rel, out: part.out, mode, paras: dropJunk(paras, c), c, wordsIn: words(text), head: k.head, tail: k.tail });
    }
  }
  for (const rel of Object.keys(spec)) if (!files.has(rel)) throw new Error(`spec names a missing file: ${rel}`);
  // vocabulary per author folder (the first path component) for the hyphen decisions
  const author = (p: string) => p.split("/")[0];
  const vocab = new Map<string, Vocab>();
  for (const s of staged) {
    const v = vocab.get(author(s.out)) ?? new Map();
    vocabOf(s.paras.map((p) => p.join(" ")), v);
    vocab.set(author(s.out), v);
  }
  const out = new Map<string, string>();
  const report: TextReport[] = [];
  for (const s of staged) {
    trace?.push(`## ${s.out} (joins)`);
    const v = vocab.get(author(s.out))!;
    const loose = strayHyphenRate(s.paras.map((p) => p.join(" ")).join("\n"), v) >= 5;
    if (loose) s.c["reflowed print (all rare hyphen splits joined)"] = 1;
    const text = s.paras.map((p) => joinLines(p, v, s.c, loose).replace(/[ \t]+/g, " ")).join("\n\n") + "\n";
    out.set(s.out, text);
    report.push({ source: s.source, out: s.out, mode: s.mode, wordsIn: s.wordsIn, wordsOut: words(text), linesCutHead: s.head, linesCutTail: s.tail, removed: s.c });
  }
  // duplicates: declared ones are checked by content, undeclared ones are reported
  const clean = (rel: string) => fixPipes(decoded.get(rel)!.text, {});
  for (const d of dropped) if (d.duplicateOf) {
    d.overlap = overlap(clean(d.source), clean(d.duplicateOf));
    if (d.overlap < 0.5) throw new Error(`${d.source} is not a duplicate of ${d.duplicateOf} (overlap ${d.overlap.toFixed(2)})`);
  }
  const suspects: { a: string; b: string; overlap: number }[] = [];
  for (const a of new Set([...out.keys()].map(author))) {
    const texts = [...out].filter(([k]) => author(k) === a).map(([name, text]) => ({ name, text }));
    for (const d of dedupeTexts(texts, 0.3).dropped) suspects.push({ a: d.sameAs.name, b: d.text.name, overlap: d.overlap });
  }
  return { out, report, dropped, suspects };
}

function main() {
  const args = new Map<string, string>();
  for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ""), process.argv[i + 1]);
  const input = args.get("in"), outDir = args.get("out");
  if (!input || !outDir) {
    console.error("usage: node scripts/clean_texts.ts --in <dir|zip>[,<dir|zip>...] --out <dir> [--spec spec.json] [--report report.json]");
    process.exit(2);
  }
  const spec: Spec = args.get("spec") ? JSON.parse(readFileSync(args.get("spec")!, "utf8")) : {};
  const files = new Map<string, Uint8Array>(), junk: string[] = [];
  for (const p of input.split(",")) {
    const r = readInput(resolve(p));
    for (const [k, v] of r.files) { if (files.has(k)) throw new Error(`${k} given twice`); files.set(k, v); }
    junk.push(...r.junk.map((j) => `${basename(p)}: ${j}`));
  }
  if (args.get("trace")) trace = [];
  const res = cleanAll(files, spec);
  for (const [rel, text] of res.out) {
    const f = join(outDir, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, text);
  }
  const summary = { junkSkipped: junk, dropped: res.dropped, duplicateSuspects: res.suspects, texts: res.report };
  if (args.get("report")) writeFileSync(args.get("report")!, JSON.stringify(summary, null, 1));
  if (trace) writeFileSync(args.get("trace")!, trace.join("\n") + "\n");
  console.log(`junk entries skipped: ${junk.length}`);
  for (const d of res.dropped) console.log(`dropped ${d.source}: ${d.reason}${d.duplicateOf ? ` of ${d.duplicateOf} (shingle overlap ${(d.overlap! * 100).toFixed(0)} %)` : ""}`);
  for (const s of res.suspects) console.log(`possible duplicate: ${s.a} ~ ${s.b} (${(s.overlap * 100).toFixed(0)} %)`);
  for (const r of res.report) {
    console.log(`${r.out} ← ${r.source} [${r.mode}]: ${r.wordsIn} → ${r.wordsOut} words; cut ${r.linesCutHead} lines before, ${r.linesCutTail} after; ${Object.entries(r.removed).map(([k, n]) => `${k} ${n}`).join(", ") || "nothing else"}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) main();
