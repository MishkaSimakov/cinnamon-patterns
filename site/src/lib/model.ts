// Display model shared by the gallery and the in-browser analysis, plus a tolerant normaliser.
//
// Inputs it accepts (all optional fields are guessed defensively):
//  - an engine `Report` (v1: `patterns` + `variant`; v2 may add more rankings),
//  - a bundle of several reports `{ reports: { cinnamon: Report, fingerprint: Report } }`,
//  - the compact gallery files (`rankings: { name: Pattern[] }`), both the v1 stand-in written by
//    `scripts/gallery.ts` and the engine v2 gallery export.
// Plain erasable TypeScript only: Node runs this file directly for the gallery scripts.

export interface Fragment {
  book: string; // book id as in `AuthorResult.books`
  text: string;
  highlights: [number, number][];
}

export interface FillerGroup {
  slot: string | null;
  items: { text: string; count: number | null }[];
  /** distinct fillers seen in this slot (engine `Fillers.distinct`), when the data has it */
  distinct: number | null;
}

export interface Pattern {
  rendering: string;
  key: string | null;
  family: string | null;
  lift: number | null;
  /** the background count is only bounded, so the lift is a lower bound */
  liftIsLowerBound: boolean;
  /** engine 0.2 cinnamon ranking: lift held by most of the books */
  robustLift: number | null;
  /** engine 0.3 display number: median over books of the book's rate ÷ background rate */
  typicalLift: number | null;
  /** engine 0.3: share of the matches inside quoted dialogue (0–1) */
  speechShare: number | null;
  /** engine 0.4: background hits behind the lift; bgRare = too few (< 10, or < 25 behind a ×100+ lift) to quote a number */
  bgHits: number | null;
  bgRare: boolean;
  /** engine 0.6: below the display floors, shown to fill a short list */
  weak: boolean;
  /** engine 0.4: habit | dialect | orthography ("tags" until 0.6 is read as a habit) */
  kind: string | null;
  booksWith: number | null;
  nBooks: number | null;
  authorPerMillion: number | null;
  backgroundPerMillion: number | null;
  perBook: (number | null)[] | null; // rate ratio per book, aligned with AuthorResult.books
  /** occurrences per book, aligned with AuthorResult.books, when the data has them */
  perBookCount: (number | null)[] | null;
  fillers: FillerGroup[];
  members: string[];
  examples: Fragment[];
  /** every match (up to the engine's `matches` cap) for uploads; null when the report has none */
  matches: Fragment[] | null;
  /** offline neural check (engine gallery export), null when absent */
  attention: { enrichment: number; inChunks: number } | null;
}

export interface Ranking {
  id: string; // "cinnamon" | "fingerprint" | other engine variant
  label: string;
  patterns: Pattern[];
}

export interface BookInfo {
  id: string;
  title: string;
  year: string | null;
  series: string | null;
  tokens: number | null;
}

export interface AbsentWord {
  word: string;
  count: number;
  booksWith: number | null;
}

export interface AuthorResult {
  slug: string;
  name: string;
  books: BookInfo[];
  rankings: Ranking[];
  /** the background compared with (texts, tokens), when the data says */
  background: { books: number | null; tokens: number | null } | null;
  /** engine 0.5: recurring subject matter, kept apart from the habits (cinnamon list) */
  subject: Pattern[];
  absent: AbsentWord[];
  engine: string | null;
  source: string | null;
  /** the background era compared with: classic (default) or mid */
  era: string | null;
}

export type TitleMap = Record<string, { title: string; year?: string; series?: string }>;

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : typeof x === "string" && x.trim() !== "" && Number.isFinite(+x) ? +x : null);
const str = (x: unknown): string | null => (typeof x === "string" ? x : typeof x === "number" ? String(x) : null);
const first = (o: Obj, ...keys: string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};

export const RANKING_LABELS: Record<string, string> = {
  cinnamon: "Cinnamon",
  fingerprint: "Fingerprint",
  hybrid: "Fingerprint",
};

/** One line above the collapsed subject-matter section. */
export const SUBJECT_HELP = "Things, beings and places this author keeps writing about in every book (classes from WordNet). They are consistent, so they are not series vocabulary, but they are subject matter rather than language habits, so they are kept out of the list above.";

export const RANKING_HELP: Record<string, string> = {
  cinnamon: "Habits a reader would notice, found in at least three quarters of the books. ×N: in a typical book, N times as often as in the background.",
  fingerprint: "What an attribution attack relies on: mostly frequent function words and constructions, used a little more often than usual but very reliably.",
};

/** Texts under this many tokens are pooled into units of about this size (engine `unitTokens`). */
export const UNIT_TOKENS = 20000;
export const POOLING_NOTE =
  "Texts under about 20,000 tokens (~17,000 words) are first pooled into units of that size, and the three-quarters rule applies to those units, so a habit can appear in fewer than three quarters of the individual stories.";
/** True when some of the texts were short enough for the engine to pool them. */
export const pooled = (r: AuthorResult): boolean => r.books.some((b) => b.tokens !== null && b.tokens < UNIT_TOKENS);

/** Canonical ranking id: the engine's v1 "hybrid" ranking is the v2 "fingerprint". */
export function rankingId(name: string): string {
  return name === "hybrid" ? "fingerprint" : name;
}

const RANK_ORDER = ["cinnamon", "fingerprint"];

/** Pretty title from a slug: "almayer-s-folly" → "Almayer's Folly". */
export function titleFromSlug(slug: string): string {
  const base = slug.includes("/") ? slug.slice(slug.lastIndexOf("/") + 1) : slug;
  const small = new Set(["a", "an", "the", "of", "and", "in", "on", "at", "to", "for", "or", "by", "with"]);
  return base
    .replace(/\.txt$/i, "")
    .replace(/-s-/g, "'s-")
    .replace(/-s$/g, "'s")
    .split(/[-_ ]+/)
    .filter(Boolean)
    .map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

const ARCHIVE_TAIL = /[\s_-]*[([]?\s*(?:z-lib(?:\.org)?|z-library|anna[’']?s archive|libgen(?:\.[a-z]+)?)\s*[)\]]?\s*$/i;

/**
 * Display title of an uploaded file or a book id: the extension and download-site tails cut
 * ("Hyperion -- Simmons, Dan -- Hyperion 1, 0 -- <hash> -- Anna's Archive.txt" → "Hyperion"),
 * slug-like names prettified ("the-master-of-ballantrae" → "The Master of Ballantrae").
 */
export function cleanTitle(name: string): string {
  let s = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  for (let i = 0; i < 2; i++) s = s.replace(/\.(?:txt|text|md|epub|fb2|html?|rtf)$/i, "");
  const cut = s.indexOf(" -- ");
  if (cut > 0) s = s.slice(0, cut);
  s = s.replace(ARCHIVE_TAIL, "").replace(/\s+/g, " ").trim();
  if (!s) return name;
  if (/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(s)) return titleFromSlug(s);
  return s;
}

/** Surname for running text: "Robert Louis Stevenson" → "Stevenson". */
export function surname(name: string): string {
  const w = name.trim().split(/\s+/);
  const last = w[w.length - 1] ?? name;
  return w.length > 2 && /^(?:le|la|de|du|van|von|der)$/i.test(w[w.length - 2]) ? `${w[w.length - 2]} ${last}` : last;
}

/**
 * Engine ≤ 0.6 collected inverted dialogue tags into one family entry ("dialogue tags: a · b",
 * family T, kind "tags"). The family is gone: such an entry reads as an ordinary habit, its first
 * form as the rendering.
 */
export function legacyTags(rendering: string, family: string | null): { rendering: string; family: string | null } {
  const m = /^dialogue tags:\s*(.*)$/.exec(rendering);
  if (!m && family !== "T") return { rendering, family };
  const head = (m ? m[1] : rendering).split(" · ")[0].trim();
  return { rendering: head, family: /\b[A-Z]{2,}\b/.test(head) ? "A" : "L" };
}

function normBooks(raw: unknown, titles: TitleMap, slug: string): BookInfo[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((b): BookInfo => {
    if (typeof b === "string") return bookInfo(b, null, titles, slug);
    if (!isObj(b)) return bookInfo(String(b), null, titles, slug);
    const id = str(first(b, "id", "name", "slug", "book")) ?? "?";
    const info = bookInfo(id, num(first(b, "tokens", "words", "exposure")), titles, slug);
    const t = str(b.title);
    if (t) info.title = t;
    info.year = str(b.year) ?? info.year;
    info.series = str(b.series) ?? info.series;
    return info;
  });
}

function bookInfo(id: string, tokens: number | null, titles: TitleMap, slug: string): BookInfo {
  // gallery v1 export drops the "<author>/" prefix of book ids
  const t = titles[id] ?? (slug && !id.includes("/") ? titles[`${slug}/${id}`] : undefined);
  return { id, title: t?.title ?? cleanTitle(id), year: t?.year || null, series: t?.series || null, tokens };
}

function normFragment(f: unknown, books: BookInfo[]): Fragment | null {
  if (typeof f === "string") return { book: "", text: f, highlights: [] };
  if (!isObj(f)) return null;
  const text = str(first(f, "text", "t", "fragment", "context"));
  if (text === null) return null;
  let book = first(f, "book", "b", "doc", "source");
  if (typeof book === "number" && books[book]) book = books[book].id;
  const hl = first(f, "highlights", "h", "hl", "spans", "match");
  const highlights: [number, number][] = [];
  if (Array.isArray(hl)) {
    if (hl.length === 2 && typeof hl[0] === "number" && typeof hl[1] === "number") highlights.push([hl[0], hl[1]]);
    else for (const r of hl) if (Array.isArray(r) && r.length >= 2) highlights.push([+r[0], +r[1]]);
      else if (isObj(r)) { const a = num(first(r, "start", "s", "from")), b = num(first(r, "end", "e", "to")); if (a !== null && b !== null) highlights.push([a, b]); }
  }
  return { book: str(book) ?? "", text, highlights: highlights.filter(([a, b]) => a >= 0 && b > a && a <= text.length) };
}

/** Fragments in any supported shape; anything unreadable is dropped. */
export function normFragments(x: unknown, books: BookInfo[]): Fragment[] {
  return Array.isArray(x) ? x.map((f) => normFragment(f, books)).filter((f): f is Fragment => f !== null) : [];
}

function normFillerItems(x: unknown): { text: string; count: number | null }[] {
  if (!Array.isArray(x)) {
    if (isObj(x) && !Array.isArray(x)) {
      // {"very": 12, "most": 7}
      const vals = Object.values(x);
      if (vals.length && vals.every((v) => typeof v === "number")) return Object.entries(x).map(([k, v]) => ({ text: k, count: v as number }));
    }
    return [];
  }
  const out: { text: string; count: number | null }[] = [];
  for (const it of x) {
    if (typeof it === "string") out.push({ text: it, count: null });
    else if (Array.isArray(it) && it.length) out.push({ text: String(it[0]), count: num(it[1]) });
    else if (isObj(it)) {
      const t = str(first(it, "text", "word", "form", "filler", "value", "w", "f"));
      if (t !== null) out.push({ text: t, count: num(first(it, "count", "n", "c", "freq")) });
    }
  }
  return out;
}

function normFillers(x: unknown): FillerGroup[] {
  if (x === undefined || x === null) return [];
  if (Array.isArray(x)) {
    // array of groups ({slot, values}) or a flat list of fillers
    if (x.length && x.every((g) => isObj(g) && Array.isArray(first(g, "values", "items", "top", "fillers")))) {
      return x.map((g) => {
        const o = g as Obj;
        return { slot: str(first(o, "slot", "name", "tag", "pos")), items: normFillerItems(first(o, "values", "items", "top", "fillers")), distinct: num(o.distinct) };
      }).filter((g) => g.items.length);
    }
    // array of arrays of fillers (one per slot)
    if (x.length && x.every((g) => Array.isArray(g) && g.length && typeof g[0] !== "string" && (Array.isArray(g[0]) || isObj(g[0])))) {
      return x.map((g) => ({ slot: null, items: normFillerItems(g), distinct: null })).filter((g) => g.items.length);
    }
    const items = normFillerItems(x);
    return items.length ? [{ slot: null, items, distinct: null }] : [];
  }
  if (isObj(x)) {
    const flat = normFillerItems(x);
    if (flat.length) return [{ slot: null, items: flat, distinct: null }];
    return Object.entries(x).map(([slot, v]) => ({ slot, items: normFillerItems(v), distinct: null })).filter((g) => g.items.length);
  }
  return [];
}

function normCoverage(p: Obj): [number | null, number | null] {
  let w = num(first(p, "booksWith", "books_with", "nBooksWith"));
  let n = num(first(p, "nBooks", "n_books", "booksTotal"));
  const cov = first(p, "coverage", "books", "inBooks");
  if ((w === null || n === null) && cov !== undefined) {
    if (typeof cov === "string" && /^\d+\s*\/\s*\d+$/.test(cov)) {
      const [a, b] = cov.split("/").map((s) => +s.trim());
      w ??= a; n ??= b;
    } else if (Array.isArray(cov) && cov.length === 2 && typeof cov[0] === "number") {
      w ??= cov[0] as number; n ??= cov[1] as number;
    } else if (isObj(cov)) {
      w ??= num(first(cov, "with", "books", "n")); n ??= num(first(cov, "of", "total", "of_books"));
    }
  }
  return [w, n];
}

/** Readable rendering of an engine key when no rendering is given ("A:not ADJ , but ADJ"). */
export function renderKeyLite(key: string): string {
  const fam = key.slice(0, 1);
  const body = key.length > 2 && key[1] === ":" ? key.slice(2) : key;
  if (fam === "S" && body.startsWith("len:")) return "sentence of " + body.slice(4) + " words";
  let out = "";
  for (const t0 of body.split(" ")) {
    const t = t0 === "<s>" ? "[sentence start]" : t0;
    if (out === "") out = t;
    else if (/^[.,;:!?)\]]$|^\.\.\.$|^'s$|^n't$|^'(re|ve|ll|d|m)$/.test(t)) out += t;
    else out += " " + t;
  }
  return out;
}

export function normPattern(p: unknown, books: BookInfo[], nBooksDefault: number | null): Pattern | null {
  if (typeof p === "string") p = { rendering: p };
  if (!isObj(p)) return null;
  const key = str(first(p, "key", "id", "pattern"));
  const rendering = str(first(p, "rendering", "render", "display", "label", "text")) ?? (key ? renderKeyLite(key) : null);
  if (!rendering) return null;
  const [booksWith, nBooks] = normCoverage(p);
  const exRaw = first(p, "examples", "fragments", "ex", "contexts");
  const examples = normFragments(exRaw, books);
  const matches = Array.isArray(p.matches) ? normFragments(p.matches, books) : null;
  const membersRaw = first(p, "members", "covers", "variants");
  const members = Array.isArray(membersRaw)
    ? membersRaw.map((m) => (typeof m === "string" ? m : isObj(m) ? str(first(m, "rendering", "key", "text")) : null)).filter((m): m is string => !!m)
    : [];
  let perBook: (number | null)[] | null = null;
  let perBookCount: (number | null)[] | null = null;
  const pb = first(p, "perBookRatio", "perBook", "bookRatios");
  if (Array.isArray(pb) && pb.length) {
    if (pb.every((v) => typeof v === "number" || v === null)) perBook = pb as (number | null)[];
    else if (pb.every(isObj)) {
      // engine Report: [{book, count, perMillion, ratio}] in book order
      const byId = new Map(pb.map((o) => [str((o as Obj).book), num((o as Obj).ratio)]));
      perBook = books.length ? books.map((b) => byId.get(b.id) ?? null) : pb.map((o) => num((o as Obj).ratio));
      const cnt = new Map(pb.map((o) => [str((o as Obj).book), num((o as Obj).count)]));
      perBookCount = books.length ? books.map((b) => cnt.get(b.id) ?? null) : pb.map((o) => num((o as Obj).count));
    } else if (pb.every((t) => Array.isArray(t) && t.length >= 3)) {
      // gallery export: [book, count, perMillion]; ratio = perMillion / background per million
      const bg = num(first(p, "backgroundPerMillion", "bgPerMillion"));
      const byId = new Map((pb as unknown[][]).map((t) => [String(t[0]), bg ? (num(t[2]) ?? 0) / bg : null]));
      perBook = books.length ? books.map((b) => byId.get(b.id) ?? null) : [...byId.values()];
      const cnt = new Map((pb as unknown[][]).map((t) => [String(t[0]), num(t[1])]));
      perBookCount = books.length ? books.map((b) => cnt.get(b.id) ?? null) : [...cnt.values()];
    }
  }
  const cin: Obj = isObj(p.cinnamon) ? p.cinnamon : {};
  let family = str(first(p, "family", "fam"));
  if (!family && key && key[1] === ":") family = key[0];
  const legacy = legacyTags(rendering, family);
  const kind = str(first(p, "kind"));
  return {
    rendering: legacy.rendering,
    key,
    family: legacy.family,
    lift: num(first(p, "lift", "ratio", "x")) ?? num(first(cin, "robustLift")),
    liftIsLowerBound: first(p, "ratioIsLowerBound", "liftIsLowerBound", "lowerBound") === true || first(cin, "backgroundExact") === false,
    robustLift: num(first(p, "robustLift")) ?? num(first(cin, "robustLift")),
    typicalLift: num(first(p, "typicalLift")) ?? num(first(cin, "typicalLift")),
    speechShare: num(first(p, "speechShare")) ?? num(first(cin, "speechShare")),
    bgHits: num(first(p, "bgHits")),
    bgRare: first(p, "bgRare") === true,
    weak: first(p, "weak") === true,
    kind: kind === "tags" ? "habit" : kind,
    booksWith,
    nBooks: nBooks ?? nBooksDefault,
    authorPerMillion: num(first(p, "authorPerMillion", "perMillion", "authorPm")),
    backgroundPerMillion: num(first(p, "backgroundPerMillion", "bgPerMillion", "backgroundPm")),
    perBook,
    perBookCount,
    fillers: normFillers(first(p, "fillers", "slotFillers", "slots")),
    members,
    examples,
    matches,
    attention: normAttention(p.attention),
  };
}

function normAttention(a: unknown): { enrichment: number; inChunks: number } | null {
  if (!isObj(a)) return null;
  const enrichment = num(a.enrichment), inChunks = num(a.inChunks);
  return enrichment !== null && inChunks !== null ? { enrichment, inChunks } : null;
}

function patternList(x: unknown): unknown[] | null {
  if (Array.isArray(x)) return x;
  if (isObj(x)) {
    const p = first(x, "patterns", "items", "list", "top");
    if (Array.isArray(p)) return p;
  }
  return null;
}

/** Collect named pattern lists from any of the supported shapes. */
function collectRankings(o: Obj): { id: string; list: unknown[] }[] {
  const out: { id: string; list: unknown[] }[] = [];
  const push = (name: string, x: unknown) => {
    const list = patternList(x);
    if (list && !out.some((r) => r.id === rankingId(name))) out.push({ id: rankingId(name), list });
  };
  const rk = first(o, "rankings", "lists", "variants");
  if (isObj(rk)) for (const [k, v] of Object.entries(rk)) push(k, v);
  else if (Array.isArray(rk)) for (const r of rk) if (isObj(r)) push(str(first(r, "id", "name", "variant", "ranking")) ?? "ranking", r);
  const reps = o.reports;
  if (isObj(reps)) {
    for (const [k, v] of Object.entries(reps)) {
      push(isObj(v) ? str(v.variant) ?? k : k, v);
      // engine 0.2 embeds the fingerprint list in a cinnamon report
      if (isObj(v)) for (const n of ["cinnamon", "fingerprint", "hybrid"]) if (Array.isArray(v[n])) push(n, v[n]);
    }
  }
  for (const k of ["cinnamon", "fingerprint", "hybrid"]) if (o[k] !== undefined && !(k === "cinnamon" && !patternList(o[k]))) push(k, o[k]);
  if (Array.isArray(o.patterns)) push(str(o.variant) ?? str(o.ranking) ?? "fingerprint", o.patterns);
  out.sort((a, b) => {
    const ia = RANK_ORDER.indexOf(a.id), ib = RANK_ORDER.indexOf(b.id);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return out;
}

/** Find the books array in a report-like object (or inside its first nested report). */
function findBooks(o: Obj): unknown {
  if (Array.isArray(o.books)) return o.books;
  const reps = o.reports;
  if (isObj(reps)) for (const v of Object.values(reps)) if (isObj(v) && Array.isArray(v.books)) return v.books;
  return undefined;
}

export function normalizeResult(raw: unknown, opts: { slug?: string; name?: string; titles?: TitleMap } = {}): AuthorResult {
  if (!isObj(raw)) throw new Error("not a report object");
  const titles = opts.titles ?? {};
  const rawSlug = str(first(raw, "slug", "author_slug", "authorSlug")) ?? (typeof raw.author === "string" && /^[a-z0-9-]+$/.test(raw.author) ? raw.author : null);
  const slug = opts.slug ?? rawSlug ?? "";
  const books = normBooks(findBooks(raw), titles, slug);
  const nBooksDefault = num(first(raw, "nBooks", "n_books")) ?? (books.length || null);
  const rankings: Ranking[] = collectRankings(raw).map(({ id, list }) => ({
    id,
    label: RANKING_LABELS[id] ?? id,
    patterns: list.map((p) => normPattern(p, books, nBooksDefault)).filter((p): p is Pattern => p !== null),
  })).filter((r) => r.patterns.length);
  let subjectRaw = patternList(raw.subject);
  if (!subjectRaw && isObj(raw.reports)) {
    for (const v of Object.values(raw.reports)) if (isObj(v) && Array.isArray(v.subject)) { subjectRaw = v.subject; break; }
  }
  const subject = (subjectRaw ?? []).map((p) => normPattern(p, books, nBooksDefault)).filter((p): p is Pattern => p !== null);
  let absentRaw = first(raw, "absent", "unattested", "absentWords");
  if (absentRaw === undefined && isObj(raw.reports)) {
    for (const v of Object.values(raw.reports)) if (isObj(v) && Array.isArray(v.unattested)) { absentRaw = v.unattested; break; }
  }
  const absent: AbsentWord[] = Array.isArray(absentRaw)
    ? absentRaw.map((a): AbsentWord | null => {
        if (typeof a === "string") return { word: a, count: 0, booksWith: null };
        if (!isObj(a)) return null;
        const w = str(first(a, "word", "text", "w"));
        return w ? { word: w, count: num(first(a, "count", "n")) ?? 0, booksWith: num(first(a, "booksWith", "books")) } : null;
      }).filter((a): a is AbsentWord => a !== null)
    : [];
  return {
    slug,
    name: opts.name ?? str(first(raw, "name", "authorName")) ?? (typeof raw.author === "string" && raw.author !== rawSlug ? raw.author : null) ?? (slug ? titleFromSlug(slug) : "Your texts"),
    books,
    rankings,
    background: isObj(raw.background) ? { books: num(raw.background.books), tokens: num(raw.background.tokens) } : null,
    subject,
    absent,
    engine: str(raw.engine),
    source: str(first(raw, "source", "format")),
    era: str(raw.era),
  };
}

/** Title for a book id, falling back to a prettified slug. */
export function bookTitle(r: AuthorResult, id: string): string {
  return r.books.find((b) => b.id === id)?.title ?? cleanTitle(id);
}

export function formatLift(x: number | null): string {
  if (x === null) return "";
  if (x >= 100) return "×" + Math.round(x);
  if (x >= 10) return "×" + x.toFixed(0);
  return "×" + x.toFixed(1);
}

/** The three patterns shown on a gallery card: the head of the default ranking. */
export function previewPatterns(r: AuthorResult, k = 3): Pattern[] {
  return (r.rankings[0]?.patterns ?? []).slice(0, k);
}
