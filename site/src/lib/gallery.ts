// Gallery data: index of authors, per-author files and the book-title table, all static JSON.
import { LICENSED } from "./matches.ts";
import { type AuthorResult, type BookInfo, type Fragment, normalizeResult, normFragments, type TitleMap } from "./model.ts";

const BASE = import.meta.env.BASE_URL;

export interface GalleryCard {
  slug: string;
  name: string;
  nBooks: number;
  tokens: number | null;
  rankings: string[];
  preview: { rendering: string; family?: string | null; lift: number | null; lowerBound?: boolean; rare?: boolean; booksWith: number | null; nBooks: number | null }[];
  /** Background and gallery section: classic (default) or mid (the mid-century background). */
  era?: "classic" | "mid";
}

export interface GalleryIndex {
  source: string;
  generated: string;
  authors: GalleryCard[];
}

const cache = new Map<string, Promise<unknown>>();

function getJson<T>(path: string): Promise<T> {
  if (!cache.has(path)) {
    cache.set(path, fetch(`${BASE}${path}`).then((r) => {
      if (!r.ok) throw new Error(`${path}: ${r.status}`);
      return r.json();
    }).catch((e) => { cache.delete(path); throw e; }));
  }
  return cache.get(path) as Promise<T>;
}

export const loadIndex = () => getJson<GalleryIndex>("gallery/index.json");
export const loadTitles = () => getJson<TitleMap>("gallery/books.json").catch(() => ({}) as TitleMap);

export async function loadAuthor(slug: string): Promise<AuthorResult> {
  if (!/^[a-z0-9-]+$/.test(slug)) throw new Error("unknown author");
  const [raw, titles, index] = await Promise.all([getJson<unknown>(`gallery/${slug}.json`), loadTitles(), loadIndex().catch(() => null)]);
  const card = index?.authors.find((a) => a.slug === slug);
  const r = normalizeResult(raw, { slug, name: card?.name, titles });
  r.era = card?.era ?? r.era ?? "classic";
  return r;
}

/**
 * The published matches of one pattern (`gallery/matches/<slug>.json`), fetched when its page
 * opens. Null when there is no file (licensed authors never have one, so it is not requested), the
 * file does not list the pattern, or it cannot be read: the page then shows the examples.
 */
export async function loadMatches(slug: string, key: string, books: BookInfo[]): Promise<Fragment[] | null> {
  if (LICENSED[slug] || !/^[a-z0-9-]+$/.test(slug)) return null;
  try {
    const raw = await getJson<{ version?: number; patterns?: Record<string, unknown> }>(`gallery/matches/${slug}.json`);
    const list = raw && typeof raw.patterns === "object" && raw.patterns !== null && Object.hasOwn(raw.patterns, key) ? raw.patterns[key] : undefined;
    return Array.isArray(list) ? normFragments(list, books) : null;
  } catch {
    return null;
  }
}
