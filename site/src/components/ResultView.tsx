import { useMemo, useState } from "preact/hooks";
import { type AuthorResult, POOLING_NOTE, pooled, RANKING_HELP, SUBJECT_HELP } from "../lib/model.ts";
import { patternId } from "../lib/matches.ts";
import { patternHash } from "../lib/routes.ts";
import { familyLabel, PatternCard } from "./PatternCard.tsx";
import { Popover } from "./Popover.tsx";

const plural = (label: string) => (label.endsWith("s") ? label : label.endsWith("dialect") ? label : label + "s");

/** `slug`: the gallery author whose pattern pages the cards link to; null for the analysis in this tab. */
export function ResultView({ r, initialRanking, slug }: { r: AuthorResult; initialRanking?: string; slug: string | null }) {
  const [rid, setRid] = useState(initialRanking && r.rankings.some((x) => x.id === initialRanking) ? initialRanking : r.rankings[0]?.id);
  const [fam, setFam] = useState<string>("all");
  const [limit, setLimit] = useState(20);
  const ranking = r.rankings.find((x) => x.id === rid) ?? r.rankings[0];
  const families = useMemo(() => [...new Set((ranking?.patterns ?? []).map((p) => p.family).filter((f): f is string => !!f))], [ranking]);
  const list = useMemo(() => {
    if (!ranking) return [];
    return ranking.patterns.map((p, i) => ({ p, rank: i + 1 })).filter(({ p }) => fam === "all" || p.family === fam);
  }, [ranking, fam]);
  if (!ranking) return <p class="note">No patterns in this report.</p>;
  return (
    <section class="result">
      <div class="controls">
        {r.rankings.length > 1 && (
          <div class="seg" role="radiogroup" aria-label="Ranking">
            {r.rankings.map((x) => (
              <button role="radio" aria-checked={x.id === ranking.id} class={x.id === ranking.id ? "on" : ""} onClick={() => { setRid(x.id); setLimit(20); }}>
                {x.label}
              </button>
            ))}
          </div>
        )}
        {families.length > 1 && (
          <label class="ctl">
            Show{" "}
            <span class="sel">
              <select value={fam} onChange={(e) => setFam((e.target as HTMLSelectElement).value)}>
                <option value="all">all kinds</option>
                {families.map((f) => <option value={f}>{plural(familyLabel(f))}</option>)}
              </select>
            </span>
          </label>
        )}
        {RANKING_HELP[ranking.id] && (
          <Popover class="info" wrapClass="infotip" popClass="infopop" label={`What the ${ranking.label} list shows`} trigger="i">
            <p><b>{ranking.label}.</b> {RANKING_HELP[ranking.id]}</p>
            {ranking.id === "cinnamon" && r.subject.length > 0 && <p><b>Recurring subject matter.</b> {SUBJECT_HELP}</p>}
            {ranking.id === "cinnamon" && pooled(r) && <p class="muted">{POOLING_NOTE}</p>}
          </Popover>
        )}
      </div>
      {ranking.id === "cinnamon" && r.subject.length > 0 && <h2 class="section">Habits</h2>}
      <ol class="patterns">
        {list.slice(0, limit).map(({ p, rank }) => <PatternCard key={`${ranking.id}-${rank}`} p={p} rank={rank} r={r} href={patternHash(slug, ranking.id, patternId(p))} />)}
      </ol>
      {list.length > limit && (
        <button class="showall" onClick={() => setLimit(list.length)}>Show all {list.length}</button>
      )}
      {ranking.id === "cinnamon" && r.subject.length > 0 && (
        <details class="subject">
          <summary><h3>Recurring subject matter <span class="count">{r.subject.length}</span></h3></summary>
          <ol class="patterns">
            {r.subject.map((p, i) => <PatternCard key={`subject-${i}`} p={p} rank={i + 1} r={r} href={patternHash(slug, "subject", patternId(p))} />)}
          </ol>
        </details>
      )}
      {r.absent.length > 0 && (
        <div class="absent">
          <h3>Words absent from the background</h3>
          <p class="note">
            Used in several {r.source === "local" ? "texts" : "books"} but too rare in the background to estimate a rate, so they are listed, not ranked: coinages, names, dialect.
          </p>
          <p class="words">
            {r.absent.map((a) => (
              <span class="aw" title={`${a.count} times${a.booksWith !== null ? `, in ${a.booksWith} ${r.source === "local" ? "texts" : "books"}` : ""}`}>{a.word}</span>
            ))}
          </p>
        </div>
      )}
    </section>
  );
}
