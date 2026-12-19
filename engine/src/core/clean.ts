// Input hygiene shared by the site's upload path and the Node CLI: junk entries of zips and
// folders, Project Gutenberg boilerplate, repeated page-header lines, and duplicate copies of one
// book. Browser-safe: no Node imports.

/**
 * A zip entry or file that is not a text to analyse: macOS resource forks (`__MACOSX/`, AppleDouble
 * `._name`), Finder and Windows metadata, hidden files, anything not ending in `.txt`.
 */
export function isJunkEntry(path: string): boolean {
  const parts = path.split(/[/\\]/).filter(Boolean);
  const base = parts[parts.length - 1] ?? "";
  if (parts.some((p) => p === "__MACOSX" || p.startsWith("."))) return true; // ._x, .DS_Store, .git/…
  if (/^(?:thumbs\.db|desktop\.ini|icon\r?)$/i.test(base)) return true;
  return !/\.txt$/i.test(base);
}

const GUTENBERG_START = /\*{3}\s*START OF (?:THE |THIS )?PROJECT GUTENBERG[^\n]*\n/i;
const GUTENBERG_END = /\n[^\n]*\*{3}\s*END OF (?:THE |THIS )?PROJECT GUTENBERG|\nEnd of (?:the )?Project Gutenberg'?s?/i;

/** Cut the Project Gutenberg header and licence (identical in every book, so it would pass as a habit). */
export function stripGutenberg(t: string): { text: string; stripped: boolean } {
  let text = t.replace(/^﻿/, "");
  let stripped = false;
  const s = GUTENBERG_START.exec(text);
  if (s) { text = text.slice(s.index + s[0].length); stripped = true; }
  const e = GUTENBERG_END.exec(text);
  if (e) { text = text.slice(0, e.index); stripped = true; }
  return { text, stripped };
}

/** A line with its numbers masked, so "Page 12" and "Page 13" are the same header. */
const headerKey = (line: string) => line.trim().replace(/\d+/g, "#").replace(/\s+/g, " ");

/**
 * Remove page headers and footers: non-empty lines that repeat verbatim, or with only numbers
 * changing, at least max(minRepeats, words / wordsPerRepeat) times. A page header comes once a page
 * (every 250–400 words), so the floor is one per 1,000 words; chapter headings ("Chapter 12") and short speech lines ("No.") come far
 * less often or are too short to count. Lines shorter than 12 characters count only when they hold a
 * number or are all capitals (bare page numbers, running titles).
 */
export function stripPageHeaders(text: string, opts: { minRepeats?: number; wordsPerRepeat?: number } = {}): { text: string; removed: number } {
  const minRepeats = opts.minRepeats ?? 8, wordsPerRepeat = opts.wordsPerRepeat ?? 1000;
  const lines = text.split(/\r?\n/);
  const counts = new Map<string, number>();
  for (const l of lines) {
    const k = headerKey(l);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const words = text.split(/\s+/).length;
  const need = Math.max(minRepeats, words / wordsPerRepeat);
  const drop = new Set<string>();
  for (const [k, n] of counts) {
    if (n < need) continue;
    const letters = k.replace(/[^\p{L}]/gu, "");
    if (k.length >= 12 || k.includes("#") || (letters.length >= 3 && letters === letters.toUpperCase())) drop.add(k);
  }
  if (!drop.size) return { text, removed: 0 };
  let removed = 0;
  const kept = lines.filter((l) => {
    const d = drop.has(headerKey(l));
    if (d) removed++;
    return !d;
  });
  return { text: kept.join("\n"), removed };
}

/** Everything one text needs before tokenising: BOM, Gutenberg boilerplate, page headers. */
export function cleanText(raw: string): { text: string; strippedGutenberg: boolean; headerLines: number } {
  const g = stripGutenberg(raw);
  const h = stripPageHeaders(g.text);
  return { text: h.text, strippedGutenberg: g.stripped, headerLines: h.removed };
}

/** FNV-1a over a string. */
function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/**
 * Sampled word shingles of a text: 8-word windows over lower-case letter-only words (layout, line
 * wrapping, quote styles and punctuation do not matter), kept when their hash is 0 mod 16.
 */
export function shingles(text: string, k = 8, mod = 16): Set<number> {
  const w = text.toLowerCase().replace(/[’']/g, "").match(/\p{L}+/gu) ?? [];
  const out = new Set<number>();
  for (let i = 0; i + k <= w.length; i++) {
    const h = fnv(w.slice(i, i + k).join(" "));
    if (h % mod === 0) out.add(h);
  }
  return out;
}

export interface Duplicate<T> { text: T; sameAs: T; overlap: number }

/**
 * Drop copies of the same book: two texts are one book when at least `threshold` of the smaller
 * one's sampled shingles occur in the other. The copy with more words is kept (the earlier one on a tie).
 * Returns the kept texts in input order and, for each dropped copy, the text it duplicates.
 */
export function dedupeTexts<T extends { name: string; text: string }>(texts: T[], threshold = 0.5): { kept: T[]; dropped: Duplicate<T>[] } {
  const sh = texts.map((t) => shingles(t.text));
  const len = texts.map((t) => (t.text.match(/\p{L}+/gu) ?? []).length); // words
  const gone = new Set<number>();
  const dropped: Duplicate<T>[] = [];
  for (let i = 0; i < texts.length; i++) {
    if (gone.has(i)) continue;
    for (let j = i + 1; j < texts.length; j++) {
      if (gone.has(j) || gone.has(i)) continue;
      const [a, b] = sh[i].size <= sh[j].size ? [sh[i], sh[j]] : [sh[j], sh[i]];
      if (a.size < 20) continue; // too short to tell
      let hit = 0;
      for (const h of a) if (b.has(h)) hit++;
      const overlap = hit / a.size;
      if (overlap < threshold) continue;
      const [keep, drop] = len[j] > len[i] ? [j, i] : [i, j];
      gone.add(drop);
      dropped.push({ text: texts[drop], sameAs: texts[keep], overlap });
    }
  }
  return { kept: texts.filter((_, i) => !gone.has(i)), dropped };
}
