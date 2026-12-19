// Gallery data: index of authors, per-author files and the book-title table, all static JSON.
import { type AuthorResult, normalizeResult, type TitleMap } from "./model.ts";

const BASE = import.meta.env.BASE_URL;

export interface GalleryCard {
  slug: string;
  name: string;
  nBooks: number;
  tokens: number | null;
  rankings: string[];
  preview: { rendering: string; family?: string | null; lift: number | null; lowerBound?: boolean; rare?: boolean; booksWith: number | null; nBooks: number | null }[];
  /** An extra author (corpus/extras.csv): shown on the site, not part of training or eval. */
  extra?: boolean;
  /** What the texts are, e.g. "5 public-domain short stories …". */
  label?: string;
  /** Caveat shown with the lists (small corpus, era). */
  note?: string;
  /** Background and gallery section: classic (default) or mid (1925–1965). */
  era?: "classic" | "mid";
  /** Licensed texts: results only, the books are not distributed. */
  licensed?: boolean;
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
  r.licensed = r.licensed || card?.licensed === true;
  return r;
}
