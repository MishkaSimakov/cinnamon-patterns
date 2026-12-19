// What the pattern page lists under "Matches", and the one line about it. Plain erasable TS,
// unit-tested.
//
//  - uploads: every match the engine kept (`PatternReport.matches`, worker option `matches`);
//  - public-domain gallery authors: the sample in `gallery/matches/<slug>.json`
//    ({ version: 1, patterns: { <key>: Fragment[] } }, fetched when a pattern page opens);
//  - licensed gallery authors: only the card's examples (no matches file exists);
//  - anything else (no file, no entry, older reports): the examples, without a note.
import { hidden, spread } from "./fragments.ts";
import { type AuthorResult, type Fragment, type Pattern, surname } from "./model.ts";

/**
 * Gallery authors with licensed books (corpus/licensed.csv, source=licensed; a test keeps the two
 * in step): "all" when every book is licensed, "some" when public-domain books are mixed in.
 */
export const LICENSED: Record<string, "all" | "some"> = {
  "dan-simmons": "all",
  "frank-herbert": "some",
};

/** The id a pattern has in routes and in the matches file: its engine key, else its rendering. */
export const patternId = (p: Pattern): string => p.key ?? p.rendering;

/** The pattern a route names: in its list ("subject" or a ranking id), else in any list. */
export function findPattern(r: AuthorResult, list: string, id: string): Pattern | null {
  const lists = [list === "subject" ? r.subject : r.rankings.find((x) => x.id === list)?.patterns ?? [], ...r.rankings.map((x) => x.patterns), r.subject];
  for (const ps of lists) {
    const p = ps.find((q) => patternId(q) === id);
    if (p) return p;
  }
  return null;
}

/** All matches of a pattern:the sum of its per-book counts (null when the data has none). */
export function totalMatches(p: Pattern): number | null {
  if (!p.perBookCount) return null;
  const c = p.perBookCount.filter((x): x is number => x !== null);
  return c.length ? c.reduce((a, b) => a + b, 0) : null;
}

/** "Simmons'", "Herbert's". */
export const possessive = (name: string): string => {
  const s = surname(name);
  return s.endsWith("s") ? `${s}'` : `${s}'s`;
};

export interface MatchView {
  fragments: Fragment[];
  /** all matches of the pattern, when known */
  total: number | null;
  /** the line under the list, or null */
  note: string | null;
}

const n = (x: number) => x.toLocaleString("en");

/**
 * The fragments for the page. `sample` is the pattern's entry in the gallery matches file:
 * undefined when not fetched (uploads, licensed authors) or null when the file or entry is missing.
 */
export function pickMatches(p: Pattern, r: AuthorResult, sample: Fragment[] | null | undefined, demote?: RegExp): MatchView {
  const total = totalMatches(p);
  const examples = spread(p.examples, demote);
  if (r.source === "local") {
    return { fragments: p.matches ? p.matches.filter((f) => !hidden(f.text)) : examples, total, note: null };
  }
  const lic = LICENSED[r.slug];
  if (lic) {
    const k = examples.length;
    if (total !== null && k >= total) return { fragments: examples, total, note: null };
    const who = `${lic === "some" ? "Some of " : ""}${possessive(r.name)} books are under copyright`;
    const shown = total === null ? `only ${n(k)} ${k === 1 ? "match" : "matches"}` : `${n(k)} of the ${n(total)} matches`;
    return { fragments: examples, total, note: `${who}, so the site shows ${shown}.` };
  }
  if (sample && sample.length) {
    const all = sample.filter((f) => !hidden(f.text));
    const fragments = demote ? [...all.filter((f) => !demote.test(f.text)), ...all.filter((f) => demote.test(f.text))] : all;
    const note = total !== null && fragments.length < total ? `Showing ${n(fragments.length)} of ${n(total)} matches.` : null;
    return { fragments, total, note };
  }
  return { fragments: examples, total, note: null };
}

/** Books for the filter: those with at least one match, in book order (ids). */
export function booksWithMatches(p: Pattern, r: AuthorResult, fragments: Fragment[]): string[] {
  if (p.perBookCount && p.perBookCount.length === r.books.length) {
    return r.books.filter((_, i) => (p.perBookCount![i] ?? 0) > 0).map((b) => b.id);
  }
  const ids = new Set(fragments.map((f) => f.book));
  return r.books.filter((b) => ids.has(b.id)).map((b) => b.id);
}
