// Build the site's gallery folder (site/public/gallery) from per-author engine output.
//
//   node site/scripts/gallery.ts --from <dir>[,<dir>...] [--out site/public/gallery] [--books corpus/books.csv]
//       [--extras corpus/extras.csv] [--mid-books corpus/mid_books.csv] [--licensed corpus/licensed.csv] [--top 40]
//
// Authors of corpus/mid_books.csv (role "target") get `era: "mid"` on their cards: the site shows
// them in the mid-century section (compared with background-mid).
//
// corpus/licensed.csv lists the books of authors whose texts are licensed, not public (titles
// only; the texts never enter the repository). An author listed there is compared with the
// background its `background` column names (mid: the mid-century section) and may mix licensed and
// public-domain books (`source`). The published fragments of such an author are cut down to
// MAX_FRAGMENTS per pattern, each FRAGMENT_WORDS words around the match.
//
// Each <dir> holds `<author_slug>.json` files for the target authors of corpus/books.csv or the
// extra gallery authors of corpus/extras.csv (role "extra": shown on the site, not part of
// training or eval) or corpus/licensed.csv. The files are either
//  - full engine Reports (v1 `reports/`): compacted into a stand-in gallery file, or
//  - compact gallery files (engine v2 `gallery/`): copied as they are (minified).
// Every file is checked with the site's normaliser, then `index.json` (cards) and `books.json`
// (book titles) are written. Files of authors not in the input are removed from <out>.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { normalizeResult, previewPatterns, type TitleMap } from "../src/lib/model.ts";

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ""), process.argv[i + 1]);
const here = new URL(".", import.meta.url).pathname;
const from = args.get("from");
if (!from) {
  console.error("usage: node site/scripts/gallery.ts --from <dir>[,<dir>...] [--out dir] [--books corpus/books.csv] [--extras corpus/extras.csv] [--mid-books corpus/mid_books.csv] [--licensed corpus/licensed.csv] [--top 40]");
  process.exit(2);
}
const out = resolve(args.get("out") ?? join(here, "../public/gallery"));
const booksCsv = resolve(args.get("books") ?? join(here, "../../corpus/books.csv"));
const extrasCsv = resolve(args.get("extras") ?? join(here, "../../corpus/extras.csv"));
const midCsv = resolve(args.get("mid-books") ?? join(here, "../../corpus/mid_books.csv"));
const licensedCsv = resolve(args.get("licensed") ?? join(here, "../../corpus/licensed.csv"));
const TOP = +(args.get("top") ?? 40);

// ---- corpus metadata --------------------------------------------------------------------------
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.length > 1);
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

const extras = existsSync(extrasCsv) ? parseCsv(readFileSync(extrasCsv, "utf8")).filter((r) => r.role === "extra") : [];
const midBooks = existsSync(midCsv) ? parseCsv(readFileSync(midCsv, "utf8")).filter((r) => r.role === "target") : [];
const licensedBooks = existsSync(licensedCsv) ? parseCsv(readFileSync(licensedCsv, "utf8")) : [];
const licensedAuthors = new Set(licensedBooks.filter((b) => b.source === "licensed").map((b) => b.author_slug));
const midAuthors = new Set([...midBooks, ...licensedBooks.filter((b) => b.background === "mid")].map((b) => b.author_slug));
const books = [
  ...parseCsv(readFileSync(booksCsv, "utf8")).filter((r) => r.role === "target"),
  ...extras.filter((b) => !midAuthors.has(b.author_slug)),
  ...midBooks.filter((b) => !licensedBooks.some((l) => l.author_slug === b.author_slug)),
  ...licensedBooks,
];
const authors = new Map<string, string>();
const titles: TitleMap = {};
for (const b of books) {
  authors.set(b.author_slug, b.author);
  titles[`${b.author_slug}/${b.book_slug}`] = { title: b.title, year: b.year, series: b.series || undefined };
}

// ---- compaction of a full v1 Report -----------------------------------------------------------
type Obj = Record<string, any>;
const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x);

function compactPattern(p: Obj, bookIds: string[]): Obj {
  const out: Obj = {
    key: p.key,
    rendering: p.rendering,
    family: p.family,
    lift: r2(p.ratio),
    booksWith: p.booksWith,
    nBooks: p.nBooks,
    authorPerMillion: r2(p.authorPerMillion),
    backgroundPerMillion: r2(p.backgroundPerMillion),
    perBookRatio: bookIds.map((id) => {
      const e = p.perBook.find((x: Obj) => x.book === id);
      return e ? r2(e.ratio) : null;
    }),
    members: p.members.slice(0, 6),
    examples: p.examples.map((f: Obj) => ({ book: f.book, text: f.text, highlights: f.highlights })),
  };
  // engine 0.2 fields
  if (p.fillers?.length) out.fillers = p.fillers.map((f: Obj) => ({ slot: f.slot, distinct: f.distinct, top: f.top.slice(0, 12) }));
  if (p.cinnamon?.robustLift !== undefined) out.robustLift = r2(p.cinnamon.robustLift);
  if (p.ratioIsLowerBound || p.cinnamon?.backgroundExact === false) out.liftIsLowerBound = true;
  return out;
}

function compactReport(rep: Obj, slug: string): Obj {
  const bookIds: string[] = rep.books.map((b: Obj) => b.name);
  const rankings: Obj = { [rep.variant === "hybrid" ? "fingerprint" : rep.variant]: rep.patterns.slice(0, TOP).map((p: Obj) => compactPattern(p, bookIds)) };
  if (Array.isArray(rep.fingerprint) && !rankings.fingerprint) rankings.fingerprint = rep.fingerprint.slice(0, TOP).map((p: Obj) => compactPattern(p, bookIds));
  return {
    format: "cinnamon-gallery-compact/1",
    source: `full engine report (${rep.engine}), compacted by site/scripts/gallery.ts`,
    engine: rep.engine,
    slug,
    name: authors.get(slug),
    books: rep.books.map((b: Obj) => ({ id: b.name, tokens: b.tokens })),
    background: rep.background,
    rankings,
    ...(Array.isArray(rep.subject) ? { subject: rep.subject.slice(0, TOP).map((p: Obj) => compactPattern(p, bookIds)) } : {}),
    absent: rep.unattested.map((u: Obj) => ({ word: u.word, count: u.count, booksWith: u.booksWith })),
  };
}

// ---- fragments of licensed texts ------------------------------------------------------------
export const MAX_FRAGMENTS = 3, FRAGMENT_WORDS = 20;

/**
 * A fragment cut to `words` words around its first highlight (the whole highlight when it is
 * longer), "…" marking each cut; highlights are moved to the new offsets, those outside dropped.
 */
export function trimFragment(e: { text: string; highlights?: [number, number][] }, words = FRAGMENT_WORDS) {
  const spans = [...e.text.matchAll(/\S+/g)].map((m) => [m.index!, m.index! + m[0].length]);
  if (spans.length <= words) return e;
  const [h0, h1] = e.highlights?.[0] ?? [0, 0];
  let a = spans.findIndex(([, end]) => end > h0), b = spans.findIndex(([start]) => start >= h1);
  if (a < 0) a = 0;
  if (b < 0) b = spans.length;
  const extra = Math.max(0, words - (b - a));
  a = Math.max(0, a - Math.floor(extra / 2));
  b = Math.min(spans.length, Math.max(b, a + Math.max(words, b - a)));
  a = Math.max(0, Math.min(a, b - words));
  const from = spans[a][0], to = spans[b - 1][1];
  const pre = a > 0 ? "… " : "", post = b < spans.length ? " …" : "";
  const shift = pre.length - from;
  const highlights = (e.highlights ?? [])
    .filter(([s, t]) => s < to && t > from)
    .map(([s, t]) => [Math.max(s, from) + shift, Math.min(t, to) + shift] as [number, number]);
  return { ...e, text: pre + e.text.slice(from, to) + post, highlights };
}

/** At most MAX_FRAGMENTS fragments per pattern, from different books first, each trimmed. */
export function limitFragments(data: Obj): Obj {
  const pick = (ex: Obj[]) => {
    const seen = new Set<string>(), first: Obj[] = [], rest: Obj[] = [];
    for (const e of ex) {
      (seen.has(e.book) ? rest : first).push(e);
      seen.add(e.book);
    }
    return [...first, ...rest].slice(0, MAX_FRAGMENTS).map((e) => trimFragment(e as { text: string; highlights?: [number, number][] }));
  };
  const fix = (list: unknown) => (Array.isArray(list) ? list.map((p: Obj) => (Array.isArray(p.examples) ? { ...p, examples: pick(p.examples) } : p)) : list);
  const out: Obj = { ...data };
  for (const k of ["cinnamon", "fingerprint", "subject", "patterns"]) if (k in out) out[k] = fix(out[k]);
  if (out.rankings) out.rankings = Object.fromEntries(Object.entries(out.rankings).map(([k, v]) => [k, fix(v)]));
  return out;
}

// ---- main ------------------------------------------------------------------------------------
mkdirSync(out, { recursive: true });
const index: Obj[] = [];
let total = 0;
let source = "gallery";
const seen = new Set<string>();
const inputs = from.split(",").flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((file) => ({ dir, file })));
for (const { dir, file } of inputs) {
  const slug = file.slice(0, -5);
  if (!authors.has(slug)) continue;
  if (seen.has(slug)) throw new Error(`${file}: given in more than one --from dir`);
  const raw = JSON.parse(readFileSync(join(dir, file), "utf8"));
  const isFullReport = Array.isArray(raw.patterns) && raw.timingsMs && raw.patterns[0]?.perBook;
  const data = licensedAuthors.has(slug) ? limitFragments(isFullReport ? compactReport(raw, slug) : raw) : isFullReport ? compactReport(raw, slug) : raw;
  if (isFullReport) source = `compacted ${raw.engine}`;
  const norm = normalizeResult(data, { slug, name: authors.get(slug), titles });
  if (!norm.rankings.length) throw new Error(`${file}: no pattern lists recognised`);
  const json = JSON.stringify(data);
  writeFileSync(join(out, `${slug}.json`), json);
  total += json.length;
  seen.add(slug);
  index.push({
    slug,
    name: authors.get(slug),
    nBooks: norm.books.length || books.filter((b) => b.author_slug === slug).length,
    tokens: norm.books.reduce((a, b) => a + (b.tokens ?? 0), 0) || null,
    rankings: norm.rankings.map((r) => r.id),
    preview: previewPatterns(norm).map((p) => ({ rendering: p.rendering, family: p.family, lift: p.typicalLift ?? p.robustLift ?? p.lift, lowerBound: p.liftIsLowerBound, rare: p.bgRare, booksWith: p.booksWith, nBooks: p.nBooks })),
    ...(midAuthors.has(slug) ? { era: "mid" } : {}),
  });
  console.log(`${slug}${midAuthors.has(slug) ? " (mid)" : ""}${licensedAuthors.has(slug) ? " (licensed: fragments trimmed)" : ""}: ${norm.rankings.map((r) => `${r.id} ${r.patterns.length}`).join(", ")}, subject ${norm.subject.length}, ${(json.length / 1024).toFixed(0)} KB`);
}
for (const f of readdirSync(out)) {
  const slug = f.replace(/\.json$/, "");
  if (f.endsWith(".json") && authors.has(slug) && !seen.has(slug)) rmSync(join(out, f));
}
index.sort((a, b) => String(a.name).split(" ").at(-1)!.localeCompare(String(b.name).split(" ").at(-1)!));
const idx = JSON.stringify({ format: "cinnamon-gallery-index/1", source, generated: new Date().toISOString().slice(0, 10), authors: index });
writeFileSync(join(out, "index.json"), idx);
const titlesJson = JSON.stringify(titles);
writeFileSync(join(out, "books.json"), titlesJson);
total += idx.length + titlesJson.length;
console.log(`${index.length} authors → ${out} (${(total / 1024 / 1024).toFixed(2)} MB, source ${source})`);
