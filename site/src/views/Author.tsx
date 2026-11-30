import { useEffect, useState } from "preact/hooks";
import { ResultView } from "../components/ResultView.tsx";
import { type GalleryCard, loadAuthor, loadIndex } from "../lib/gallery.ts";
import type { AuthorResult } from "../lib/model.ts";
import { backgroundOf } from "../lib/backgrounds.ts";

export function Author({ slug }: { slug: string }) {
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
    if (r) document.title = `${r.name} · Cinnamon expressions`;
  }, [r]);
  if (err) return <p class="error">Could not load this author: {err}. <a href="#/">Back to the gallery</a></p>;
  if (!r) return <p class="note">Loading…</p>;
  const tokens = r.books.reduce((a, b) => a + (b.tokens ?? 0), 0);
  return (
    <article class="author">
      <p class="crumb"><a href={card?.era === "mid" ? "#/mid" : "#/"}>← All {card?.era === "mid" ? "mid-century " : ""}authors</a></p>
      <h1>{r.name}</h1>
      {card?.label && <p class="clabel">{card.label}</p>}
      {card?.note && <p class="caveat">{card.note}</p>}
      {card && <p class="note bgline">Compared with {backgroundOf(card.era).about}.</p>}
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
      <ResultView r={r} />
    </article>
  );
}
