import { useState } from "preact/hooks";
import { type AuthorResult, bookTitle, formatLift, type Fragment, type Pattern } from "../lib/model.ts";
import { Rendering } from "./Rendering.tsx";

const FAMILY: Record<string, string> = {
  W: "word",
  L: "phrase",
  A: "construction",
  G: "gapped template",
  S: "sentence length",
  X: "extended template",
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

// Racial slurs from 19th-century texts are not shown as examples on a page meant for a general
// audience; the pattern itself and its counts are unaffected.
const HIDDEN = /\bnigg(?:er|ers|ah|a|as)\b/i;

/** Fragments ordered so consecutive ones come from different books. */
function spread(all: Fragment[]): Fragment[] {
  const ex = all.filter((f) => !HIDDEN.test(f.text));
  const by = new Map<string, Fragment[]>();
  for (const f of ex) by.set(f.book, [...(by.get(f.book) ?? []), f]);
  const out: Fragment[] = [];
  for (let r = 0; out.length < ex.length; r++) for (const list of by.values()) if (list[r]) out.push(list[r]);
  return out;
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

/** Cinnamon lists show the robust lift (reached by ~80 % of the books), others the pooled one. */
export function shownLift(p: Pattern): number | null {
  return p.robustLift ?? p.lift;
}

function liftTitle(p: Pattern): string {
  const parts: string[] = [];
  if (p.robustLift !== null) parts.push(`about 80% of the books use it at least ${formatLift(p.robustLift)} as often as the background`);
  if (p.lift !== null) parts.push(`pooled over all books: ${formatLift(p.lift)}`);
  if (p.authorPerMillion !== null && p.backgroundPerMillion !== null) parts.push(`${p.authorPerMillion} per million tokens here vs ${p.backgroundPerMillion} in the background`);
  if (p.liftIsLowerBound) parts.push("the background count is only bounded, so this is a lower bound");
  return parts.join("; ");
}

const SLOT_LABEL: Record<string, string> = {
  NOUN: "noun", VERB: "verb", ADJ: "adjective", ADV: "adverb", PRON: "pronoun", NUM: "number", AUX: "auxiliary", DET: "determiner",
  ADP: "preposition", CCONJ: "conjunction", SCONJ: "conjunction", INTJ: "interjection", PART: "particle", "…": "gap", ___: "slot",
};

export function PatternCard({ p, rank, r }: { p: Pattern; rank: number; r: AuthorResult }) {
  const [open, setOpen] = useState(false);
  const examples = spread(p.examples);
  const shown = open ? examples : examples.slice(0, 1);
  const coverage = p.booksWith !== null && p.nBooks !== null ? `in ${p.booksWith}/${p.nBooks} ${r.source === "local" ? "texts" : "books"}` : null;
  return (
    <li class="pattern">
      <div class="phead">
        <span class="rank">{rank}</span>
        <Rendering text={p.rendering} />
      </div>
      <div class="meta">
        {shownLift(p) !== null && (
          <span class="badge lift" title={liftTitle(p)}>
            {p.liftIsLowerBound ? "≥" : ""}{formatLift(shownLift(p))}
          </span>
        )}
        {coverage && <span class={p.booksWith === p.nBooks ? "badge cov full" : "badge cov"}>{coverage}</span>}
        <BookStrip p={p} r={r} />
        {p.family && <span class="fam">{familyLabel(p.family)}</span>}
      </div>
      {p.fillers.length > 0 && (
        <div class="fillers">
          {p.fillers.map((g) => (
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
      {(examples.length > 1 || p.members.length > 0) && (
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
