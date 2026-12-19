import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { entryNote, spread } from "../lib/fragments.ts";
import { totalMatches } from "../lib/matches.ts";
import { type AuthorResult, pooled, bookTitle, formatLift, type Fragment, type Pattern, surname } from "../lib/model.ts";
import { familyForms } from "../lib/render.ts";
import { countRange, liftRange, selectTipRows, tipSummary } from "../lib/tip.ts";
import { Popover, titleIfTruncated } from "./Popover.tsx";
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

export function FragmentText({ f }: { f: Fragment }) {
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

export function BookStrip({ p }: { p: Pattern }) {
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
export function about(x: number): string {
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
  const unit = r.source === "local" || pooled(r) ? "text" : "book";
  // entries almost absent in the background list occurrence counts, not ×values
  const counts = p.bgRare && p.perBookCount && p.perBookCount.length === p.perBook.length ? p.perBookCount : null;
  const sel = selectTipRows(counts ?? p.perBook);
  const max = counts ? Math.max(1, ...sel.shown.map((x) => x.v)) : Math.max(1.25, ...sel.shown.map((x) => x.v));
  const rest = tipSummary(sel, unit, counts ? countRange : liftRange(formatLift));
  return (
    <>
      {sel.shown.length > 0 && (
        <div class="tbars">
          {sel.shown.map(({ i, v }) => {
            const title = r.books[i].title;
            return (
              <>
                <span class="tbook" onPointerEnter={(e) => titleIfTruncated(e, title)}>{title}</span>
                <span class="track" aria-hidden="true">
                  <span class="fill" style={{ width: `${(100 * v) / max}%` }} />
                  {!counts && <span class="one" style={{ left: `${100 / max}%` }} />}
                </span>
                <span class="val">{counts ? String(v) : formatLift(v)}</span>
              </>
            );
          })}
        </div>
      )}
      {rest.length > 0 && <div class="trest">{rest.map((l) => <div>{l}</div>)}</div>}
      {counts
        ? <div class="legend">times it occurs in each {unit}</div>
        : <div class="legend"><i aria-hidden="true" /> how often other writers use it</div>}
    </>
  );
}

/** The ×N badge and the per-book strip: one trigger for the book-by-book popover. */
function LiftTip({ p, r, children }: { p: Pattern; r: AuthorResult; children: ComponentChildren }) {
  return (
    <Popover class="stats" wrapClass="lifttip" trigger={children}>
      <TipSentence p={p} r={r} />
      <TipRows p={p} r={r} />
    </Popover>
  );
}

/** Family entries (dialect, spelling) are one entry for several forms. */
export const isGroup = (family: string | null | undefined) => family === "D" || family === "O";

/** The forms of a variant group, without the spelling note ("gray — gray 120 vs grey 3 …"). */
export const variantForms = (p: Pattern): string[] =>
  p.fillers.filter((g) => g.slot === "variant").flatMap((g) => g.items.map((it) => it.text.split(" — ")[0]));

/**
 * A pattern's head. Dialect (D) and spelling (O) entries show their first form and the other forms
 * as soft pills, after a kind label unless `kind` is false (the pattern card shows none); `forms`
 * overrides the forms parsed from the rendering.
 */
export function PatternHead({ rendering, family, speechShare = null, maxForms = 3, forms, kind = true }: {
  rendering: string; family?: string | null; speechShare?: number | null; maxForms?: number; forms?: string[]; kind?: boolean;
}) {
  if (!isGroup(family)) return <Rendering text={rendering} speechShare={speechShare} />;
  const all = (forms ?? familyForms(rendering)).slice(0, maxForms);
  return (
    <span class="grouphead">
      {kind && <><span class="kind">{familyLabel(family ?? null)}</span>{" "}</>}
      <Rendering text={all[0] ?? rendering} />
      {all.length > 1 && (
        <span class="alts" aria-label="Other forms">
          {all.slice(1).map((f) => <span class="alt"><Rendering text={f} /></span>)}
        </span>
      )}
    </span>
  );
}

/** "All 56 matches and details →": N is the sum of the per-book counts. */
function detailsLabel(p: Pattern): string {
  const n = totalMatches(p);
  if (n === null) return "All matches and details →";
  return n === 1 ? "1 match and details →" : `All ${n.toLocaleString("en")} matches and details →`;
}

export function PatternCard({ p, rank, r, href }: { p: Pattern; rank: number; r: AuthorResult; href?: string }) {
  const [open, setOpen] = useState(false);
  const note = entryNote(r, p);
  const examples = spread(p.examples, note?.demote);
  const shown = open ? examples : examples.slice(0, 1);
  const group = isGroup(p.family);
  const headForms = familyForms(p.rendering);
  const groupForms = group ? [...new Set([...headForms, ...(open ? variantForms(p) : [])])] : [];
  // with a pattern page, a habit's variants live there; the card keeps the badge row and fragments
  const variants = href ? undefined : p.fillers.find((g) => g.slot === "variant");
  const moreForms = group ? variantForms(p).some((f) => !headForms.includes(f)) : (variants?.items.length ?? 0) > 6;
  const lift = shownLift(p);
  return (
    <li class="pattern">
      <div class="phead">
        <span class="rank">{rank}</span>
        {href
          ? <a class="phrase" href={href}><PatternHead rendering={p.rendering} family={p.family} speechShare={p.speechShare} forms={group ? groupForms : undefined} maxForms={open ? 9 : 3} kind={false} /></a>
          : <PatternHead rendering={p.rendering} family={p.family} speechShare={p.speechShare} forms={group ? groupForms : undefined} maxForms={open ? 9 : 3} kind={false} />}
      </div>
      <div class="meta">
        {(p.bgRare || lift !== null || (p.perBook && p.perBook.length > 1)) && (
          <LiftTip p={p} r={r}>
            {p.bgRare ? <span class="badge lift rare">almost absent in the background</span>
              : lift !== null && <span class="badge lift">{formatLift(lift)}</span>}
            <BookStrip p={p} />
          </LiftTip>
        )}
      </div>
      {note && <p class="entry-note">{note.note}</p>}
      {!group && variants && (
        <div class="fillers">
          <div class="variants">
            <span class="flabel">variants:</span>{" "}
            {variants.items.slice(0, open ? 30 : 6).map((it) => (
              <span class="alt"><Rendering text={it.text} />{it.count !== null && <small> {it.count}</small>}</span>
            ))}
          </div>
        </div>
      )}
      {shown.length > 0 && (
        <ul class="frags">
          {shown.map((f) => {
            const src = f.book ? bookTitle(r, f.book) : "";
            return (
              <li>
                <q><FragmentText f={f} /></q>
                {src && <cite onPointerEnter={(e) => titleIfTruncated(e, src)}>{src}</cite>}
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
      {href && <a class="details" href={href}>{detailsLabel(p)}</a>}
      {open && p.attention && p.attention.inChunks >= 10 && (
        <p class="attn">
          Offline neural check: passages a classifier relied on overlap this pattern {p.attention.enrichment.toFixed(1)}× as often as
          chance ({p.attention.inChunks} occurrences checked).
        </p>
      )}
    </li>
  );
}
