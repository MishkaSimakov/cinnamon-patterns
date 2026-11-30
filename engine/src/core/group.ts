// Display grouping for the cinnamon list: one entry per habit.
//  - variants of one word or phrase (trail / trails / trail. / the trail; discern / discerned)
//    share a stem signature;
//  - families of templates matching the same text spans within ±2 tokens (Baum's inverted
//    dialogue tags: declared the / asked the / , " remarked / , " VERB the NOUN);
//  - an author's eye-dialect (≥ 90 % inside quoted speech, elided or non-standard spellings)
//    becomes one "dialect" entry.
import { FUNCTION_WORDS } from "./lexicon.js";
import { symbols } from "./symbols.js";
import type { Slot, TOcc } from "./extend.js";
import { BOUNDARY, type Doc, F_ALPHA, F_BOUND, F_SPEECH } from "./tokenize.js";

/** Crude English stemmer for grouping display variants (not for counting). */
export function stem(w: string): string {
  let s = w.toLowerCase().replace(/[’']s$/, "");
  if (s.length > 4 && s.endsWith("ies")) s = s.slice(0, -3) + "y";
  else if (s.length > 5 && s.endsWith("ing")) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith("ed")) s = s.slice(0, -2);
  else if (s.length > 4 && /(s|x|z|ch|sh)es$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
  if (s.length > 3 && s.endsWith("e")) s = s.slice(0, -1);
  return s;
}

/**
 * Grouping signature: the stems of the template's content words (literal, non-function,
 * alphabetic), in order; templates without one fall back to all non-punctuation slots.
 */
export function signature(slots: Slot[]): string {
  const content: string[] = [], all: string[] = [];
  for (const s of slots) {
    if (s.k === "gap") { all.push("…"); continue; }
    const t = symbols.str[s.sym];
    if (t === BOUNDARY || !/[\p{L}\p{N}]/u.test(t)) continue;
    all.push(s.k === "abs" ? t : t.toLowerCase());
    if (s.k === "lit" && /\p{L}/u.test(t) && !FUNCTION_WORDS.has(t)) content.push(stem(t));
  }
  return content.length ? "c:" + content.join(" ") : "a:" + all.join(" ");
}

/**
 * Share of occurrences whose words are inside quoted speech: the first token that is neither the
 * sentence marker nor a quotation mark decides, so a dialogue tag ("…," said he) is narration.
 */
export function speechShare(docs: Doc[], occ: TOcc[]): number {
  if (!occ.length) return 0;
  let s = 0, n = 0;
  for (const o of occ) {
    const t = firstWord(docs[o.doc], o.start, o.end);
    if (t < 0) continue; // a punctuation-only pattern: undefined
    n++;
    if (docs[o.doc].flags[t] & F_SPEECH) s++;
  }
  return n ? s / n : 0;
}

/** First alphabetic token of a match (−1 if none): punctuation and quote marks belong to both sides. */
export function firstWord(d: Doc, start: number, end: number): number {
  for (let t = start; t < end; t++) if (d.flags[t] & F_ALPHA) return t;
  return -1;
}

/** Share of a's occurrences within ±slack tokens of an occurrence of b. */
export function nearOverlap(a: TOcc[], b: TOcc[], slack = 2): number {
  if (!a.length || !b.length) return 0;
  const byDoc = new Map<number, number[][]>();
  for (const o of b) {
    if (!byDoc.has(o.doc)) byDoc.set(o.doc, []);
    byDoc.get(o.doc)!.push([o.start - slack, o.end + slack]);
  }
  for (const l of byDoc.values()) l.sort((x, y) => x[0] - y[0]);
  let hit = 0;
  for (const o of a) {
    const l = byDoc.get(o.doc);
    if (!l) continue;
    let lo = 0, hi = l.length - 1, k = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (l[m][0] < o.end) { k = m; lo = m + 1; } else hi = m - 1;
    }
    for (let j = k; j >= 0 && j > k - 12; j--) if (l[j][1] > o.start) { hit++; break; }
  }
  return hit / a.length;
}

export interface GroupItem {
  slots: Slot[] | null;
  occ: TOcc[];
  score: number;
  topic: number;
  dialect: boolean; // speech ≥ 0.9 and an elided / non-standard spelling
  tag?: boolean; // an inverted dialogue tag (closing quote + verb: , " remarked / " declared the)
}

/** Union-find grouping; returns arrays of item indices, best group first is not implied. */
/** Chance that a random position lies within ±2 tokens of one of the occurrences. */
function chance(occ: TOcc[], totalTokens: number): number {
  let w = 0;
  for (const o of occ) w += o.end - o.start + 4;
  return Math.min(1, w / Math.max(1, totalTokens));
}

export function groupItems(items: GroupItem[], totalTokens: number, overlap = 0.5): number[][] {
  const n = items.length;
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const join = (a: number, b: number) => { const x = find(a), y = find(b); if (x !== y) parent[Math.max(x, y)] = Math.min(x, y); };
  const sig = items.map((it) => (it.slots ? signature(it.slots) : null));
  const firstDialect = items.findIndex((it) => it.dialect);
  const firstTag = items.findIndex((it) => it.tag);
  for (let i = 0; i < n; i++) {
    if (items[i].dialect && firstDialect >= 0) join(firstDialect, i);
    if (items[i].tag && !items[i].dialect && firstTag >= 0 && !items[firstTag].dialect) join(firstTag, i);
    for (let j = 0; j < i; j++) {
      if (sig[i] && sig[i] === sig[j] && sig[i]!.startsWith("c:")) { join(i, j); continue; }
      const small = items[i].occ.length <= items[j].occ.length ? i : j;
      const big = small === i ? j : i;
      // the smaller one's matches sit on the bigger one's, far more often than chance would put
      // them there (a frequent pattern is near everything)
      if (!items[i].slots || !items[j].slots) continue; // sentence-length patterns cover everything
      const ch = chance(items[big].occ, totalTokens);
      if (ch > 0.15) continue;
      const o = nearOverlap(items[small].occ, items[big].occ);
      if (o >= overlap && o >= 4 * ch) join(i, j);
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(i);
  }
  return [...groups.values()];
}

// ---------------------------------------------------------------------------------------------
// v4 grouping: greedy and non-transitive. Each entry is compared with the *head* of existing
// groups only, so near-by but distinct habits never chain.

const DETERMINERS = new Set(["the", "a", "an"]);

/**
 * Variant signature: the slots without punctuation, sentence marker and gaps, without leading or
 * trailing articles, content words stemmed. "trail." = "the trails" = "trail"; "came upon" ≠
 * "came into"; "discern" = "discerned".
 */
export function variantSignature(slots: Slot[]): string | null {
  const t: string[] = [];
  for (const s of slots) {
    if (s.k === "gap") continue;
    const w = symbols.str[s.sym];
    if (w === BOUNDARY || !/[\p{L}\p{N}]/u.test(w)) continue;
    if (s.k === "abs") { t.push(w); continue; }
    t.push(FUNCTION_WORDS.has(w) ? w : stem(w));
  }
  while (t.length && DETERMINERS.has(t[0])) t.shift();
  while (t.length && DETERMINERS.has(t[t.length - 1])) t.pop();
  if (!t.length || t.every((x) => FUNCTION_WORDS.has(x) || /^[A-Z]+$/.test(x))) return null; // no lexical head
  return t.join(" ");
}

export type GroupKind = "habit" | "dialect" | "tags" | "orthography" | "subject";

/** Kinds collected as one family entry (all members of the kind join its first entry). */
export const isFamilyKind = (k: GroupKind): boolean => k === "dialect" || k === "tags" || k === "orthography";

export interface GreedyItem {
  sig: string | null;
  kind: GroupKind;
  occ: TOcc[];
}

/**
 * Greedy grouping of items already sorted best first. An item joins the first group whose head
 * has the same kind for a family kind (dialect, tags, orthography), or, for habits, the same
 * variant signature or a strict mutual overlap (≥ 50 % of each one's matches within ±2 tokens of
 * the other's: two renderings of the same text). Returns index lists, head first.
 */
export function groupGreedy(items: GreedyItem[], overlap = 0.5): number[][] {
  const groups: number[][] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    let target: number[] | undefined;
    for (const g of groups) {
      const h = items[g[0]];
      if (it.kind !== h.kind) continue;
      if (isFamilyKind(it.kind)) { target = g; break; }
      if (it.sig && it.sig === h.sig) { target = g; break; }
      if (nearOverlap(it.occ, h.occ) >= overlap && nearOverlap(h.occ, it.occ) >= overlap) { target = g; break; }
    }
    if (target) target.push(i);
    else groups.push([i]);
  }
  return groups;
}

/** Union of matches (overlapping matches counted once), sorted. */
export function unionOccurrences(lists: TOcc[][]): TOcc[] {
  const all = lists.flat().sort((a, b) => a.doc - b.doc || a.start - b.start || b.end - a.end);
  const out: TOcc[] = [];
  for (const o of all) {
    const last = out[out.length - 1];
    if (last && last.doc === o.doc && o.start < last.end) continue;
    out.push(o);
  }
  return out;
}
