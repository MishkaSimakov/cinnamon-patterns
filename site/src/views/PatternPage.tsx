// One pattern's own page: the book-by-book numbers, what fills its gaps, where it turns up and
// its matches with a book filter. Gallery authors and the analysis in this tab share it.
import { useEffect, useMemo, useState } from "preact/hooks";
import { about, BookStrip, FragmentText, isGroup, PatternHead, shownLift, variantForms } from "../components/PatternCard.tsx";
import { Rendering } from "../components/Rendering.tsx";
import { entryNote } from "../lib/fragments.ts";
import { loadMatches } from "../lib/gallery.ts";
import { backToList } from "../lib/history.ts";
import { booksWithMatches, findPattern, LICENSED, pickMatches, totalMatches } from "../lib/matches.ts";
import { type AuthorResult, bookTitle, type FillerGroup, formatLift, type Fragment, type Pattern, pooled, surname } from "../lib/model.ts";
import { familyForms, readableText } from "../lib/render.ts";
import { listHash } from "../lib/routes.ts";

/** Matches listed at a time; "Show more" adds as many again. */
const PAGE = 50;
/** Fillers listed per slot. */
const FILLERS = 8;

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n.toLocaleString("en")} times`);

/** "In a typical Simmons book this comes up about 9 times as often as in other writers of mid-century fiction: 56 times in 4 of the 5 books." */
function Sentence({ p, r }: { p: Pattern; r: AuthorResult }) {
  const local = r.source === "local";
  const unit = local || pooled(r) ? "text" : "book";
  const who = surname(r.name);
  const era = r.era === "mid" ? "mid-century" : "classic";
  const total = totalMatches(p);
  const K = p.booksWith, B = p.nBooks;
  const own = p.bgRare && !local ? `${who} ${unit}s` : `${unit}s`;
  const where = K === null || B === null || B === 0 ? null
    : local ? (K === B ? `in all ${B} of your texts` : `in ${K} of your ${B} texts`)
    : K === B ? `in all ${B} ${own}` : `in ${K} of the ${B} ${own}`;
  const how = [total !== null ? times(total) : null, where].filter(Boolean).join(" ");
  if (p.bgRare) {
    return <p class="say">Other writers of {era} fiction <b>almost never use this</b>{how && <>, while it shows up <b>{how}</b></>}.</p>;
  }
  const lift = shownLift(p);
  if (lift === null) return how ? <p class="say">It shows up <b>{how}</b>.</p> : null;
  const n = about(lift);
  return (
    <p class="say">
      {local ? "In a typical one of your texts" : `In a typical ${who} ${unit}`} this comes up{" "}
      <b>{n === "1" ? "about as often" : `about ${n} times as often`}</b> as in other writers of {era} fiction{how ? <>: <b>{how}</b>.</> : "."}
    </p>
  );
}

/** Every book: full title and year, a bar with the "other writers" mark, ×value and matches. */
function BookByBook({ p, r }: { p: Pattern; r: AuthorResult }) {
  const nb = r.books.length;
  const counts = p.perBookCount && p.perBookCount.length === nb ? p.perBookCount : null;
  const ratios = p.perBook && p.perBook.length === nb ? p.perBook : null;
  // entries almost absent in the background: occurrence counts, not ×values (as in the card's tooltip)
  const rare = p.bgRare && counts !== null;
  if (nb < 2 || (!rare && !ratios)) return null;
  const vals = r.books.map((_, i) => (rare ? counts![i] : ratios![i]) ?? 0);
  const max = rare ? Math.max(1, ...vals) : Math.max(1.25, ...vals);
  const unit = r.source === "local" || pooled(r) ? "text" : "book";
  return (
    <section class="psec">
      <h2 class="lbl">{unit === "text" ? "Text by text" : "Book by book"}</h2>
      <div class={rare ? "pbooks rare" : "pbooks"}>
        {r.books.map((b, i) => {
          const v = vals[i], c = counts?.[i] ?? null;
          return (
            <>
              <span class="name">{b.title}{b.year && <span class="yr">{b.year}</span>}</span>
              <span class="ptrack" aria-hidden="true">
                <span class="pfill" style={{ width: `${(100 * v) / max}%` }} />
                {!rare && <span class="one" style={{ left: `${100 / max}%` }} />}
              </span>
              <span class="num">{rare ? String(v) : v > 0 ? formatLift(v) : "—"}</span>
              <span class="cnt">{!rare && c !== null ? `${c.toLocaleString("en")} ${c === 1 ? "match" : "matches"}` : ""}</span>
            </>
          );
        })}
      </div>
      {rare
        ? <div class="plegend">times it occurs in each {unit}</div>
        : <div class="plegend"><i aria-hidden="true" /> how often other writers use it</div>}
    </section>
  );
}

const SLOT_LABEL: Record<string, string> = {
  NOUN: "noun", VERB: "verb", ADJ: "adjective", ADV: "adverb", PRON: "pronoun", PROPN: "name", NUM: "number", AUX: "auxiliary",
  DET: "determiner", ADP: "preposition", CCONJ: "conjunction", SCONJ: "conjunction", INTJ: "interjection", PART: "particle",
};

const article = (w: string) => (/^[aeiou]/.test(w) ? `an ${w}` : `a ${w}`);
const plural = (w: string) => (w.endsWith("y") ? w.slice(0, -1) + "ies" : w + "s");

/** Heading and "and N other …" wording of one slot. */
function slotWords(slot: string | null): { chip: string | null; label: string; one: string } {
  if (slot === "variant") return { chip: null, label: "Forms", one: "form" };
  if (slot === "…") return { chip: "…", label: "the gap", one: "filler" };
  if (!slot || slot === "___") return { chip: null, label: "Fillers", one: "filler" };
  const w = SLOT_LABEL[slot] ?? slot.toLowerCase();
  return { chip: slot, label: article(w), one: w };
}

function Fillers({ p }: { p: Pattern }) {
  const groups = p.fillers.filter((g) => g.items.length > 0);
  if (!groups.length) return null;
  return (
    <section class="psec">
      <h2 class="lbl">What fills the gaps</h2>
      <div class="gaps">{groups.map((g) => <Slot g={g} />)}</div>
    </section>
  );
}

function Slot({ g }: { g: FillerGroup }) {
  const w = slotWords(g.slot);
  const items = g.items.slice(0, FILLERS);
  const top = Math.max(1, ...items.map((it) => it.count ?? 0));
  const rest = g.distinct !== null ? g.distinct - items.length : g.items.length - items.length;
  return (
    <div class="gap">
      <h3>{w.chip && <><Rendering text={w.chip} />{" "}</>}{w.label}</h3>
      <div class="fl">
        {items.map((it) => (
          <>
            <span class="w">{g.slot === "variant" ? <Rendering text={it.text.split(" — ")[0]} /> : it.text}</span>
            <span class="ptrack" aria-hidden="true">{it.count !== null && <span class="pfill" style={{ width: `${(100 * it.count) / top}%` }} />}</span>
            <span class="num">{it.count ?? ""}</span>
          </>
        ))}
        {rest > 0 && <span class="rest">and {rest.toLocaleString("en")} other {rest === 1 ? w.one : plural(w.one)}</span>}
      </div>
    </div>
  );
}

function Where({ p }: { p: Pattern }) {
  if (p.speechShare === null) return null;
  const d = Math.round(p.speechShare * 100), n = 100 - d;
  return (
    <section class="psec">
      <h2 class="lbl">Where it turns up</h2>
      <p class="facts">
        {n >= d ? <><b>{n}%</b> in narration, {d}% in dialogue</> : <><b>{d}%</b> in dialogue, {n}% in narration</>}
      </p>
    </section>
  );
}

function Matches({ p, r, slug }: { p: Pattern; r: AuthorResult; slug: string | null }) {
  const id = p.key ?? p.rendering;
  const fetches = slug !== null && !LICENSED[slug];
  // undefined: not fetched (yet); null: no file or no entry for this pattern
  const [sample, setSample] = useState<Fragment[] | null | undefined>(undefined);
  const [book, setBook] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => {
    setSample(undefined);
    setBook(null);
    setLimit(PAGE);
    if (!fetches) return;
    let live = true;
    loadMatches(slug, id, r.books).then((m) => { if (live) setSample(m); });
    return () => { live = false; };
  }, [slug, id, r]);
  const view = useMemo(() => pickMatches(p, r, sample, entryNote(r, p)?.demote), [p, r, sample]);
  const books = useMemo(() => booksWithMatches(p, r, view.fragments), [p, r, view]);
  const unit = r.source === "local" || pooled(r) ? "text" : "book";
  const rows = book === null ? view.fragments : view.fragments.filter((f) => f.book === book);
  const pick = (b: string | null) => { setBook(b); setLimit(PAGE); };
  return (
    <section class="psec">
      <h2 class="lbl">Matches</h2>
      {fetches && sample === undefined ? <p class="note">Loading…</p> : (
        <>
          {books.length > 1 && (
            <div class="pills" role="group" aria-label={`Filter by ${unit}`}>
              <button type="button" aria-pressed={book === null} onClick={() => pick(null)}>All {unit}s</button>
              {books.map((b) => <button type="button" aria-pressed={book === b} onClick={() => pick(b)}>{bookTitle(r, b)}</button>)}
            </div>
          )}
          <div class="occs" aria-live="polite">
            {rows.length === 0
              ? <p class="occ none">{r.source === "local" ? `No match from this ${unit} is listed.` : `No published fragment from this ${unit}.`}</p>
              : rows.slice(0, limit).map((f) => (
                <div class="occ">
                  <p class="frag"><FragmentText f={f} /></p>
                  {f.book && <p class="src">{bookTitle(r, f.book)}</p>}
                </div>
              ))}
          </div>
          {rows.length > limit && (
            <button type="button" class="showall" onClick={() => setLimit(limit + PAGE)}>
              Show {Math.min(PAGE, rows.length - limit)} more
            </button>
          )}
          {view.note && <p class="lic">{view.note}</p>}
        </>
      )}
    </section>
  );
}

/** `slug`: the gallery author; null for the analysis in this tab (`r` null when it is gone). */
export function PatternPage({ r, slug, list, pkey }: { r: AuthorResult | null; slug: string | null; list: string; pkey: string }) {
  const p = r ? findPattern(r, list, pkey) : null;
  const back = listHash(slug);
  useEffect(() => {
    if (p && r) document.title = `${readableText(p.rendering, p.speechShare)} · ${slug ? r.name : "Your texts"} · Cinnamon expressions`;
  }, [p, r]);
  if (!r) {
    return (
      <article class="ppage">
        <p class="crumb"><a href={back}>← Your books</a></p>
        <p class="note">This analysis is no longer here: it lives only in the browser tab that ran it. Analyse your texts again to see this pattern.</p>
      </article>
    );
  }
  const backLink = <p class="crumb"><a href={back} onClick={backToList}>← {slug ? r.name : "Your texts"}</a></p>;
  if (!p) {
    return (
      <article class="ppage">
        {backLink}
        <p class="note">This pattern is not in the list any more.</p>
      </article>
    );
  }
  const group = isGroup(p.family);
  const forms = group ? [...new Set([...familyForms(p.rendering), ...variantForms(p)])] : undefined;
  const lift = shownLift(p);
  const note = entryNote(r, p);
  return (
    <article class="ppage">
      {backLink}
      <h1 class="ptitle">
        <PatternHead rendering={p.rendering} family={p.family} speechShare={p.speechShare} forms={forms} maxForms={9} kind={false} />
      </h1>
      <div class="plead">
        {p.bgRare ? <span class="badge lift rare">almost absent in the background</span>
          : lift !== null && <span class="badge lift">{formatLift(lift)}</span>}
        <BookStrip p={p} />
      </div>
      <Sentence p={p} r={r} />
      {note && <p class="entry-note">{note.note}</p>}
      <BookByBook p={p} r={r} />
      <Fillers p={p} />
      <Where p={p} />
      <Matches p={p} r={r} slug={slug} />
    </article>
  );
}
