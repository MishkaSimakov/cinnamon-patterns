import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type AuthorResult, POOLING_NOTE, pooled, bookTitle, formatLift, type Fragment, type Pattern, surname } from "../lib/model.ts";
import { familyForms } from "../lib/render.ts";
import { Rendering } from "./Rendering.tsx";

const FAMILY: Record<string, string> = {
  W: "word",
  L: "phrase",
  A: "construction",
  G: "gapped template",
  S: "sentence length",
  X: "extended template",
  D: "character voice / dialect",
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

function BookStrip({ p }: { p: Pattern }) {
  if (!p.perBook || p.perBook.length < 2) return null;
  const vals = p.perBook.map((v) => (v === null ? 0 : v));
  const maxLog = Math.max(1, ...vals.map((v) => Math.log2(1 + v)));
  return (
    <span class="strip" aria-hidden="true">
      {vals.map((v) => {
        const h = v > 0 ? 3 + (Math.log2(1 + v) / maxLog) * 15 : 1;
        return <span class={v >= 1 ? "bar up" : v > 0 ? "bar" : "bar zero"} style={{ height: `${h}px` }} />;
      })}
    </span>
  );
}

/** The ×N badge: engine 0.3's typical-book lift; older data fall back to robust, then pooled lift. */
export function shownLift(p: Pattern): number | null {
  return p.typicalLift ?? p.robustLift ?? p.lift;
}

/** "about N times": whole numbers from 3 up, tens from 100 up. */
function about(x: number): string {
  if (x >= 100) return String(Math.round(x / 10) * 10);
  if (x >= 2.95) return String(Math.round(x));
  return x.toFixed(1).replace(/\.0$/, "");
}

/** The tooltip's one plain sentence: how much more often, and in how many books. */
function TipSentence({ p, r }: { p: Pattern; r: AuthorResult }) {
  const local = r.source === "local";
  const unit = local || pooled(r) ? "text" : "book";
  const who = surname(r.name);
  const writers = r.era === "mid" ? "other writers of mid-century fiction" : "other writers of classic fiction";
  const K = p.booksWith, M = p.nBooks;
  const has = K !== null && M !== null && M > 0;
  const lift = shownLift(p);
  if (p.bgRare) {
    const where = !has ? null : local
      ? (K === M ? <>in <b>all {M}</b> of your texts</> : <>in <b>{K} of your {M}</b> texts</>)
      : (K === M ? <>in <b>all {M}</b> {who} {unit}s</> : <>in <b>{K} of the {M}</b> {who} {unit}s</>);
    return <p>Other writers of {r.era === "mid" ? "mid-century" : "classic"} fiction <b>almost never use this</b>{where && <>, while it shows up {where}</>}.</p>;
  }
  const where = !has ? null : local
    ? (K === M ? <>in <b>all {M}</b> of your texts</> : <>in <b>{K} of your {M}</b> texts</>)
    : (K === M ? <>in <b>all {M}</b> {unit}s</> : <>in <b>{K} of the {M}</b> {unit}s</>);
  if (lift === null) return where ? <p>It shows up {where}.</p> : null;
  const typical = local ? "In a typical one of your texts" : `In a typical ${who} ${unit}`;
  const n = about(lift);
  return (
    <p>
      {typical} this comes up <b>{n === "1" ? "about as often" : `about ${n} times as often`}</b> as in {writers}
      {where && <>, and it shows up {where}</>}.
    </p>
  );
}

function TipRows({ p, r }: { p: Pattern; r: AuthorResult }) {
  if (!p.perBook || p.perBook.length < 2 || r.books.length !== p.perBook.length) return null;
  const vals = p.perBook.map((v) => (v === null ? 0 : v));
  const max = Math.max(1.25, ...vals);
  const counts = p.bgRare ? p.perBookCount : null;
  return (
    <>
      <div class="tbars">
        {vals.map((v, i) => {
          const title = r.books[i].title;
          const value = counts ? (counts[i] === null ? "–" : String(counts[i])) : v > 0 ? formatLift(v) : "×0";
          return (
            <>
              <span class="tbook" title={title}>{title}</span>
              <span class="track" aria-hidden="true">
                <span class="fill" style={{ width: `${(100 * v) / max}%` }} />
                {!counts && <span class="one" style={{ left: `${100 / max}%` }} />}
              </span>
              <span class="val">{value}</span>
            </>
          );
        })}
      </div>
      {counts
        ? <div class="legend">times it occurs in each {r.source === "local" || pooled(r) ? "text" : "book"}</div>
        : <div class="legend"><i aria-hidden="true" /> how often other writers use it</div>}
    </>
  );
}

const OPEN_DELAY = 1000, CLOSE_DELAY = 200;

/**
 * The ×N badge and the per-book strip as one trigger for a popover over the content: opens on
 * hover (after a second), keyboard focus and tap; stays while the pointer is on the trigger or the
 * popover; closes on leave, blur, Escape or a tap outside. Clamped to the viewport.
 */
function LiftTip({ p, r, children }: { p: Pattern; r: AuthorResult; children: ComponentChildren }) {
  const [open, setOpenState] = useState(false);
  const [pos, setPos] = useState<{ dx: number; above: boolean; arrow: number; maxH?: number } | null>(null);
  const openRef = useRef(false);
  const wrap = useRef<HTMLSpanElement>(null), btn = useRef<HTMLButtonElement>(null), tip = useRef<HTMLDivElement>(null);
  const tOpen = useRef<number>(0), tClose = useRef<number>(0), fromPointer = useRef(false);
  const id = useId();
  const setOpen = (v: boolean) => { openRef.current = v; setOpenState(v); if (!v) setPos(null); };
  const clear = () => { clearTimeout(tOpen.current); clearTimeout(tClose.current); };
  const leave = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    clear();
    tClose.current = window.setTimeout(() => setOpen(false), CLOSE_DELAY);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { clear(); if (openRef.current) setOpen(false); } };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); clear(); };
  }, []);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) { clear(); setOpen(false); } };
    const resize = () => setOpen(false);
    document.addEventListener("pointerdown", down);
    window.addEventListener("resize", resize);
    return () => { document.removeEventListener("pointerdown", down); window.removeEventListener("resize", resize); };
  }, [open]);
  useLayoutEffect(() => {
    if (!open || pos || !tip.current || !btn.current) return;
    const t = tip.current.getBoundingClientRect(), b = btn.current.getBoundingClientRect();
    const vw = document.documentElement.clientWidth, vh = window.innerHeight, m = 8;
    let dx = 0;
    if (t.right > vw - m) dx = vw - m - t.right;
    if (t.left + dx < m) dx = m - t.left;
    // below if it fits, else above if that fits, else the roomier side with a capped height
    const below = vh - m - (b.bottom + 12), over = b.top - 12 - m;
    const above = t.height > below && (t.height <= over || over > below);
    const room = above ? over : below;
    const maxH = t.height > room ? Math.max(120, room) : undefined;
    const badge = (btn.current.firstElementChild ?? btn.current).getBoundingClientRect();
    const arrow = Math.min(Math.max(badge.left + badge.width / 2 - (t.left + dx), 16), t.width - 16);
    setPos({ dx, above, arrow, maxH });
  }, [open, pos]);
  return (
    <span class="lifttip" ref={wrap}>
      <button
        type="button" class="stats" ref={btn} aria-expanded={open} aria-controls={id} aria-describedby={open ? id : undefined}
        onPointerEnter={(e) => {
          if (e.pointerType !== "mouse") return;
          clearTimeout(tClose.current);
          if (!openRef.current) { clearTimeout(tOpen.current); tOpen.current = window.setTimeout(() => setOpen(true), OPEN_DELAY); }
        }}
        onPointerLeave={leave}
        onPointerDown={() => { fromPointer.current = true; }}
        onFocus={() => { if (fromPointer.current) { fromPointer.current = false; return; } clear(); setOpen(true); }}
        onBlur={() => { fromPointer.current = false; if (!wrap.current?.matches(":hover")) setOpen(false); }}
        onClick={() => { clear(); fromPointer.current = false; setOpen(!openRef.current); }}
      >
        {children}
      </button>
      {open && (
        <div
          class={pos?.above ? "tip above" : "tip"} id={id} role="tooltip" ref={tip}
          style={{
            transform: `translateX(${pos?.dx ?? 0}px)`, visibility: pos ? "visible" : "hidden", "--arrow": `${pos?.arrow ?? 24}px`,
          }}
          onPointerEnter={() => clearTimeout(tClose.current)}
          onPointerLeave={leave}
        >
          <div class="tipbody" style={pos?.maxH ? { maxHeight: `${pos.maxH - 26}px`, overflowY: "auto" } : undefined}>
            <h4>{r.source === "local" ? "Your texts" : surname(r.name)}, book by book</h4>
            <TipSentence p={p} r={r} />
            <TipRows p={p} r={r} />
          </div>
        </div>
      )}
    </span>
  );
}

function SpeechBadge({ share }: { share: number | null }) {
  if (share === null) return null;
  const label = share >= 0.75 ? "mostly in dialogue" : share <= 0.25 ? "narration" : null;
  if (!label) return null;
  return <span class={`badge speech ${share >= 0.75 ? "dlg" : "nar"}`} title={`${Math.round(share * 100)}% of the matches are inside quoted dialogue`}>{label}</span>;
}

/** Family entries (dialect, spelling) are one entry for several forms. */
const isGroup = (family: string | null | undefined) => family === "D" || family === "O";

/** The forms of a variant group, without the spelling note ("gray — gray 120 vs grey 3 …"). */
const variantForms = (p: Pattern): string[] =>
  p.fillers.filter((g) => g.slot === "variant").flatMap((g) => g.items.map((it) => it.text.split(" — ")[0]));

/**
 * A pattern's head. Dialect (D) and spelling (O) entries get a kind label, their first form and the
 * other forms as soft pills; `forms` overrides the forms parsed from the rendering.
 */
export function PatternHead({ rendering, family, speechShare = null, maxForms = 3, forms }: {
  rendering: string; family?: string | null; speechShare?: number | null; maxForms?: number; forms?: string[];
}) {
  if (!isGroup(family)) return <Rendering text={rendering} speechShare={speechShare} />;
  const all = (forms ?? familyForms(rendering)).slice(0, maxForms);
  return (
    <span class="grouphead">
      <span class="kind">{familyLabel(family ?? null)}</span>{" "}
      <Rendering text={all[0] ?? rendering} />
      {all.length > 1 && (
        <span class="alts" aria-label="Other forms">
          {all.slice(1).map((f) => <span class="alt"><Rendering text={f} /></span>)}
        </span>
      )}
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
  const group = isGroup(p.family);
  const headForms = familyForms(p.rendering);
  const groupForms = group ? [...new Set([...headForms, ...(open ? variantForms(p) : [])])] : [];
  const variants = p.fillers.find((g) => g.slot === "variant");
  const moreForms = group ? variantForms(p).some((f) => !headForms.includes(f)) : (variants?.items.length ?? 0) > 6;
  const lift = shownLift(p);
  return (
    <li class="pattern">
      <div class="phead">
        <span class="rank">{rank}</span>
        <PatternHead rendering={p.rendering} family={p.family} speechShare={p.speechShare} forms={group ? groupForms : undefined} maxForms={open ? 9 : 3} />
      </div>
      <div class="meta">
        {(p.bgRare || lift !== null || (p.perBook && p.perBook.length > 1)) && (
          <LiftTip p={p} r={r}>
            {p.bgRare ? <span class="badge lift rare">almost absent in the background</span>
              : lift !== null && <span class="badge lift">{formatLift(lift)}</span>}
            <BookStrip p={p} />
          </LiftTip>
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
        {p.booksWith !== null && p.nBooks !== null && p.booksWith < 0.75 * p.nBooks && pooled(r) && (
          <span class="fam pooled" title={POOLING_NOTE}>short texts pooled</span>
        )}
        <SpeechBadge share={p.speechShare} />
      </div>
      {note && <p class="entry-note">{note.note}</p>}
      {p.fillers.length > 0 && (
        <div class="fillers">
          {p.fillers.map((g) =>
            g.slot === "variant" ? (
              !group && (
                <div class="variants">
                  <span class="flabel">variants:</span>{" "}
                  {g.items.slice(0, open ? 30 : 6).map((it) => (
                    <span class="alt"><Rendering text={it.text} />{it.count !== null && <small> {it.count}</small>}</span>
                  ))}
                </div>
              )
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
          {shown.map((f) => {
            const src = f.book ? bookTitle(r, f.book) : "";
            return (
              <li>
                <q><FragmentText f={f} /></q>
                {src && <cite title={src}>{src}</cite>}
              </li>
            );
          })}
        </ul>
      )}
      {(examples.length > 1 || moreForms) && (
        <button class="more" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Show less" : examples.length > 1 ? `${examples.length - 1} more ${examples.length === 2 ? "example" : "examples"}` : "More forms"}
        </button>
      )}
      {open && p.attention && p.attention.inChunks >= 10 && (
        <p class="attn">
          Offline neural check: passages a classifier relied on overlap this pattern {p.attention.enrichment.toFixed(1)}× as often as
          chance ({p.attention.inChunks} occurrences checked).
        </p>
      )}
    </li>
  );
}
