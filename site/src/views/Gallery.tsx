import { useEffect, useState } from "preact/hooks";
import { PatternHead } from "../components/PatternCard.tsx";
import { type GalleryCard, type GalleryIndex, loadIndex } from "../lib/gallery.ts";
import { formatLift, legacyTags } from "../lib/model.ts";
import { BACKGROUNDS } from "../lib/backgrounds.ts";

function Cards({ authors }: { authors: GalleryCard[] }) {
  return (
    <ul class="cards">
      {authors.map((a) => (
        <li>
          <a class={a.extra ? "card extra" : "card"} href={`#/author/${a.slug}`}>
            <span class="cname">{a.name}</span>
            <span class="cbooks">{a.label ?? `${a.nBooks} books`}</span>
            <ul class="cprev">
              {a.preview.map((p) => {
                const h = legacyTags(p.rendering, p.family ?? null);
                return (
                  <li>
                    <PatternHead rendering={h.rendering} family={h.family} maxForms={1} />
                    {p.rare ? <span class="badge lift rare">almost absent</span> : p.lift !== null && <span class="badge lift">{formatLift(p.lift)}</span>}
                  </li>
                );
              })}
            </ul>
            {a.note && <span class="cnote">Small corpus: less reliable.</span>}
          </a>
        </li>
      ))}
    </ul>
  );
}

export function Gallery({ era = "classic" }: { era?: "classic" | "mid" }) {
  const [index, setIndex] = useState<GalleryIndex | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    loadIndex().then(setIndex, (e) => setErr(String(e)));
  }, []);
  const classic = index?.authors.filter((a) => !a.extra && (a.era ?? "classic") === "classic") ?? [];
  const extra = index?.authors.filter((a) => a.extra && (a.era ?? "classic") === "classic") ?? [];
  const mid = index?.authors.filter((a) => a.era === "mid") ?? [];
  return (
    <>
      <section class="hero">
        <h1>The habits an author repeats in every book</h1>
        <p class="lede">
          Ray Bradbury's favourite word was <em>cinnamon</em>; Ben Blatt counted words like it in <cite>Nabokov's Favorite Word Is Mauve</cite>.
          This project casts a wider net: words, phrases, constructions such as <span class="inline-pat">not … but</span>, even sentence
          lengths. It keeps only what an author uses more than other writers of the time do <em>and</em> in all their different books, so the
          vocabulary of one series, like <em>Fremen</em> or <em>Barsoom</em>, does not count.
        </p>
        <p class="lede-links">
          <a class="button" href="#/analyze">Analyse your own books</a>
          <a href="#/how">How it works</a>
        </p>
      </section>
      <nav class="seg eras" role="tablist" aria-label="Era">
        <a role="tab" href="#/" class={era === "classic" ? "on" : ""} aria-selected={era === "classic"}>Classic (1810s–1930s books)</a>
        <a role="tab" href="#/mid" class={era === "mid" ? "on" : ""} aria-selected={era === "mid"}>Mid-century (1925–1965 magazine fiction)</a>
      </nav>
      {era === "mid" ? (
        <section class="gallery">
          <h2>{index ? mid.length : 10} mid-century authors</h2>
          <p class="note">
            Each list compares the author's stories and novels in the corpus with {BACKGROUNDS[1].about}. Most of these texts are magazine
            stories of 3–15 thousand words, so short texts are pooled into units of about 17,000 words before the "in every book" test.{" "}
            <span class="key"><span class="badge lift">×12</span> = in a typical text of the author, 12 times as often as in mid-century fiction</span>.
          </p>
          {err && <p class="error">Could not load the gallery: {err}</p>}
          {!index && !err && <p class="note">Loading…</p>}
          {index && <Cards authors={mid} />}
        </section>
      ) : (<>
      <section class="gallery">
        <h2>{index ? classic.length : 22} classic authors</h2>
        <p class="note">
          Each list compares all of the author's books in the corpus with 162 Project Gutenberg books by other authors. <span class="key"><span class="badge lift">×12</span> = in a typical book of the author, 12 times as often as in the background</span>.
        </p>
        {err && <p class="error">Could not load the gallery: {err}</p>}
        {!index && !err && <p class="note">Loading…</p>}
        {index && <Cards authors={classic} />}
      </section>
      {extra.length > 0 && (
        <section class="gallery">
          <h2>Also in the gallery</h2>
          <p class="note">
            Authors outside the corpus, mined the same way against the same background, with whatever of theirs is in the public domain.
            They took no part in building or testing the method.
          </p>
          <Cards authors={extra} />
        </section>
      )}
      </>)}
    </>
  );
}
