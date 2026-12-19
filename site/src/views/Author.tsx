import { useEffect, useState } from "preact/hooks";
import { ResultView } from "../components/ResultView.tsx";
import { type GalleryCard, loadAuthor, loadIndex } from "../lib/gallery.ts";
import type { AuthorResult } from "../lib/model.ts";
import { PatternPage } from "./PatternPage.tsx";

/**
 * An author's lists; with `pattern`, that pattern's page, the lists kept mounted but hidden so going
 * back finds them as they were (ranking, filter, expanded cards).
 */
export function Author({ slug, pattern }: { slug: string; pattern?: { list: string; key: string } }) {
  const [r, setR] = useState<AuthorResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [card, setCard] = useState<GalleryCard | null>(null);
  useEffect(() => {
    setCard(null);
    loadIndex().then((ix) => setCard(ix.authors.find((a) => a.slug === slug) ?? null), () => {});
  }, [slug]);
  useEffect(() => {
    setR(null);
    setErr(null);
    loadAuthor(slug).then(setR, (e) => setErr(String(e)));
  }, [slug]);
  useEffect(() => {
    if (r && !pattern) document.title = `${r.name} · Cinnamon expressions`;
  }, [r, !pattern]);
  if (err) return <p class="error">Could not load this author: {err}. <a href="#/">Back to the gallery</a></p>;
  if (!r) return <p class="note">Loading…</p>;
  const tokens = r.books.reduce((a, b) => a + (b.tokens ?? 0), 0);
  return (
    <>
    <article class="author" hidden={!!pattern}>
      <p class="crumb"><a href={card?.era === "mid" ? "#/mid" : "#/"}>← All {card?.era === "mid" ? "mid-century and later " : ""}authors</a></p>
      <h1>{r.name}</h1>
      <details class="books">
        <summary>
          {r.books.length} books{tokens ? ` · ${(tokens / 1e6).toFixed(2)} million tokens` : ""}
        </summary>
        <ul>
          {r.books.map((b) => (
            <li>
              <cite>{b.title}</cite>
              {b.year && <span class="yr"> ({b.year})</span>}
              {b.series && <span class="series"> · {b.series}</span>}
            </li>
          ))}
        </ul>
      </details>
      <ResultView r={r} slug={slug} />
    </article>
    {pattern && <PatternPage r={r} slug={slug} list={pattern.list} pkey={pattern.key} />}
    </>
  );
}
