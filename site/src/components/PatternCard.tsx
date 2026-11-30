import { useState } from "preact/hooks";
import { type AuthorResult, POOLING_NOTE, pooled, bookTitle, formatLift, type Fragment, type Pattern } from "../lib/model.ts";
import { Rendering } from "./Rendering.tsx";

const FAMILY: Record<string, string> = {
  W: "word",
  L: "phrase",
  A: "construction",
  G: "gapped template",
  S: "sentence length",
  X: "extended template",
  D: "character voice / dialect",
  T: "dialogue tags",
  O: "spelling preference",
};

export function familyLabel(f: string | null): string {
  if (!f) return "";
  return FAMILY[f] ?? f;
}

function FragmentText({ f }: { f: Fragment }) {
  const parts = [];
  let pos = 0;
  for (const [a, b] of [...f.highlights].sort((x, y) => x[0] - y[0])) {
    if (a < pos) continue;
    parts.push(f.text.slice(pos, a));
    parts.push(<mark>{f.text.slice(a, b)}</mark>);
    pos = b;
  }
  parts.push(f.text.slice(pos));
  return <>{parts}</>;
}

// Fragments containing an ethnic slur are not shown as examples on a page meant for a general
// audience; the pattern itself and its counts are unaffected. A small explicit list, whole words.
const HIDDEN = [
  /\bnigg(?:er|ers|ah|a|as|ahs)\b/i,
  /\bjaps?\b/i,
  /\bgreasers?\b/i,
  /\b(?:wop|dago|kike|spic|gook|redskin)s?\b/i,
  /\bdark(?:ie|ies|y|eys?)\b/i,
  /\bChinks?\b/, // capitalised only: "a chink in the wall" is ordinary
];
const hidden = (t: string) => HIDDEN.some((re) => re.test(t));

/** Notes and fragment order for single entries that need context. */
const ENTRY_NOTES: { author: string; rendering: string; note: string; demote?: RegExp }[] = [
  {
    author: "robert-e-howard",
    rendering: "the black",
    note: "Much of this is pulp-era racial description of characters (the black man, the black people), alongside colour words; shown as found.",
    demote: /\bthe black (?:jailers?|queen|king|chief|man|men|people|woman|women|girls?|slaves?|warriors?|villages?|savages?|giants?|ones?)\b/i,
  },
];
const entryNote = (r: AuthorResult, p: Pattern) => ENTRY_NOTES.find((n) => n.author === r.slug && n.rendering === p.rendering);

/** Fragments ordered so consecutive ones come from different books. */
function spread(all: Fragment[], demote?: RegExp): Fragment[] {
  const ex = all.filter((f) => !hidden(f.text));
  const by = new Map<string, Fragment[]>();
  for (const f of ex) by.set(f.book, [...(by.get(f.book) ?? []), f]);
  const out: Fragment[] = [];
  for (let r = 0; out.length < ex.length; r++) for (const list of by.values()) if (list[r]) out.push(list[r]);
  return demote ? [...out.filter((f) => !demote.test(f.text)), ...out.filter((f) => demote.test(f.text))] : out;
}

function BookStrip({ p, r }: { p: Pattern; r: AuthorResult }) {
  if (!p.perBook || p.perBook.length < 2) return null;
  const vals = p.perBook.map((v) => (v === null ? 0 : v));
  const maxLog = Math.max(1, ...vals.map((v) => Math.log2(1 + v)));
  return (
    <span class="strip" role="img" aria-label={`rate ratio per book: ${vals.map((v) => formatLift(v)).join(", ")}`}>
      {vals.map((v, i) => {
        const h = v > 0 ? 3 + (Math.log2(1 + v) / maxLog) * 15 : 1;
        const t = r.books[i] ? `${r.books[i].title}: ${v > 0 ? formatLift(v) : "absent"}` : formatLift(v);
        return <span class={v >= 1 ? "bar up" : v > 0 ? "bar" : "bar zero"} style={{ height: `${h}px` }} title={t} />;
      })}
    </span>
  );
}

/** The ×N badge: engine 0.3's typical-book lift; older data fall back to robust, then pooled lift. */
export function shownLift(p: Pattern): number | null {
  return p.typicalLift ?? p.robustLift ?? p.lift;
}

function liftTitle(p: Pattern): string {
  const parts: string[] = [];
  if (p.typicalLift !== null) parts.push(`in a typical book, ${formatLift(p.typicalLift)} as often as in the background`);
  if (p.robustLift !== null) parts.push(`robust: about 80% of the books reach ${formatLift(p.robustLift)}`);
  if (p.lift !== null) parts.push(`pooled over all books: ${formatLift(p.lift)}`);
  if (p.authorPerMillion !== null && p.backgroundPerMillion !== null) parts.push(`${p.authorPerMillion} per million tokens here vs ${p.backgroundPerMillion} in the background`);
  if (p.liftIsLowerBound) parts.push("the background count is only bounded, so this is a lower bound");
  return parts.join("; ");
}

function SpeechBadge({ share }: { share: number | null }) {
  if (share === null) return null;
  const label = share >= 0.75 ? "mostly in dialogue" : share <= 0.25 ? "narration" : null;
  if (!label) return null;
  return <span class={`badge speech ${share >= 0.75 ? "dlg" : "nar"}`} title={`${Math.round(share * 100)}% of the matches are inside quoted dialogue`}>{label}</span>;
}

const isGroup = (family: string | null | undefined) => family === "D" || family === "T" || family === "O";

/** A pattern's head; dialect (D) and dialogue-tag (T) entries get a kind label before their forms. */
export function PatternHead({ rendering, family, maxForms = 3 }: { rendering: string; family?: string | null; maxForms?: number }) {
  if (!isGroup(family)) return <Rendering text={rendering} />;
  const m = /^([^:]+):\s*(.*)$/.exec(rendering);
  const forms = (m ? m[2] : rendering).split(" · ").filter(Boolean).slice(0, maxForms);
  return (
    <span class="grouphead">
      <span class="kind">{familyLabel(family ?? null)}</span>{" "}
      {forms.map((f, i) => <>{i > 0 && <span class="sep"> · </span>}<Rendering text={f} /></>)}
    </span>
  );
}

const SLOT_LABEL: Record<string, string> = {
  NOUN: "noun", VERB: "verb", ADJ: "adjective", ADV: "adverb", PRON: "pronoun", NUM: "number", AUX: "auxiliary", DET: "determiner",
  ADP: "preposition", CCONJ: "conjunction", SCONJ: "conjunction", INTJ: "interjection", PART: "particle", "…": "gap", ___: "slot",
};

export function PatternCard({ p, rank, r }: { p: Pattern; rank: number; r: AuthorResult }) {
  const [open, setOpen] = useState(false);
  const note = entryNote(r, p);
  const examples = spread(p.examples, note?.demote);
  const shown = open ? examples : examples.slice(0, 1);
  const coverage = p.booksWith !== null && p.nBooks !== null ? `in ${p.booksWith}/${p.nBooks} ${r.source === "local" || pooled(r) ? "texts" : "books"}` : null;
  return (
    <li class="pattern">
      <div class="phead">
        <span class="rank">{rank}</span>
        <PatternHead rendering={p.rendering} family={p.family} />
      </div>
      <div class="meta">
        {p.bgRare ? (
          <span class="badge lift rare" title={`${p.bgHits ?? 0} hits in ${r?.background?.books ?? 162} background texts: too few to quote a ratio. ${liftTitle(p)}`}>
            almost absent in the background
          </span>
        ) : shownLift(p) !== null && (
          <span class="badge lift" title={liftTitle(p)}>
            {p.liftIsLowerBound ? "≥" : ""}{formatLift(shownLift(p))}
          </span>
        )}
        {p.weak && (
          <span class="badge weak" title="Below the usual floors (×2 in about 80% of the texts and ×4 in a typical one). Shown because this author has few stronger habits against this background.">
            weaker
          </span>
        )}
        {(p.kind === "orthography" || p.family === "O") && (
          <span class="badge ortho" title="Both spellings are common in the background; the choice is often the publisher's house style, not the author's.">
            spelling, often the publisher's
          </span>
        )}
        {coverage && <span class={p.booksWith === p.nBooks ? "badge cov full" : "badge cov"}>{coverage}</span>}
        {coverage && p.booksWith !== null && p.nBooks !== null && p.booksWith < 0.75 * p.nBooks && pooled(r) && (
          <span class="fam pooled" title={POOLING_NOTE}>short texts pooled</span>
        )}
        <SpeechBadge share={p.speechShare} />
        <BookStrip p={p} r={r} />
        {p.family && !isGroup(p.family) && <span class="fam">{familyLabel(p.family)}</span>}
      </div>
      {note && <p class="entry-note">{note.note}</p>}
      {p.fillers.length > 0 && (
        <div class="fillers">
          {p.fillers.map((g) =>
            g.slot === "variant" ? (
              <div class="variants">
                <span class="flabel">variants:</span>{" "}
                {g.items.slice(0, open ? 30 : 6).map((it, i) => (
                  <>{i > 0 && <span class="sep"> · </span>}<span class="variant"><Rendering text={it.text} />{it.count !== null && <small> {it.count}</small>}</span></>
                ))}
                {!open && g.items.length > 6 && <span class="sep"> · …</span>}
              </div>
            ) : (
              <div>
                <span class="flabel">{g.slot ? `${SLOT_LABEL[g.slot] ?? g.slot}:` : "fillers:"}</span>{" "}
                {g.items.slice(0, 12).map((it) => (
                  <span class="filler">{it.text}{it.count !== null && <small> {it.count}</small>}</span>
                ))}
              </div>
            ))}
        </div>
      )}
      {shown.length > 0 && (
        <ul class="frags">
          {shown.map((f) => (
            <li>
              <q><FragmentText f={f} /></q>
              {f.book && <cite>{bookTitle(r, f.book)}</cite>}
            </li>
          ))}
        </ul>
      )}
      {(examples.length > 1 || p.members.length > 0 || p.fillers.some((g) => g.slot === "variant" && g.items.length > 6)) && (
        <button class="more" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Show less" : examples.length > 1 ? `${examples.length - 1} more ${examples.length === 2 ? "example" : "examples"}` : "Details"}
        </button>
      )}
      {open && p.attention && p.attention.inChunks >= 10 && (
        <p class="attn">
          Offline neural check: passages a classifier relied on overlap this pattern {p.attention.enrichment.toFixed(1)}× as often as
          chance ({p.attention.inChunks} occurrences checked).
        </p>
      )}
      {open && p.members.length > 0 && (
        <p class="members">
          <span class="flabel">Also covers</span>{" "}
          {p.members.slice(0, 8).map((m, i) => <>{i > 0 && " · "}<Rendering text={m} /></>)}
        </p>
      )}
    </li>
  );
}
