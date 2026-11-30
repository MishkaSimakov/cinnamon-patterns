import { useMemo, useState } from "preact/hooks";
import { type AuthorResult, RANKING_HELP } from "../lib/model.ts";
import { familyLabel, PatternCard } from "./PatternCard.tsx";

type Sort = "rank" | "lift";

export function ResultView({ r, initialRanking }: { r: AuthorResult; initialRanking?: string }) {
  const [rid, setRid] = useState(initialRanking && r.rankings.some((x) => x.id === initialRanking) ? initialRanking : r.rankings[0]?.id);
  const [sort, setSort] = useState<Sort>("rank");
  const [fam, setFam] = useState<string>("all");
  const [limit, setLimit] = useState(20);
  const ranking = r.rankings.find((x) => x.id === rid) ?? r.rankings[0];
  const families = useMemo(() => [...new Set((ranking?.patterns ?? []).map((p) => p.family).filter((f): f is string => !!f))], [ranking]);
  const list = useMemo(() => {
    if (!ranking) return [];
    const ps = ranking.patterns.map((p, i) => ({ p, rank: i + 1 })).filter(({ p }) => fam === "all" || p.family === fam);
    if (sort === "lift") ps.sort((a, b) => (b.p.lift ?? 0) - (a.p.lift ?? 0));
    return ps;
  }, [ranking, sort, fam]);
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
        <label class="ctl">
          Sort{" "}
          <select value={sort} onChange={(e) => setSort((e.target as HTMLSelectElement).value as Sort)}>
            <option value="rank">by rank</option>
            <option value="lift">by lift</option>
          </select>
        </label>
        {families.length > 1 && (
          <label class="ctl">
            Show{" "}
            <select value={fam} onChange={(e) => setFam((e.target as HTMLSelectElement).value)}>
              <option value="all">all kinds</option>
              {families.map((f) => <option value={f}>{familyLabel(f)}s</option>)}
            </select>
          </label>
        )}
      </div>
      {RANKING_HELP[ranking.id] && (
        <p class="rhelp">
          <strong>{ranking.label}.</strong> {RANKING_HELP[ranking.id]}
          {r.rankings.length === 1 && ranking.id === "fingerprint" && r.source !== "local" && " Sort by lift to see the rarer, more noticeable habits first."}
        </p>
      )}
      <ol class="patterns">
        {list.slice(0, limit).map(({ p, rank }) => <PatternCard key={`${ranking.id}-${rank}`} p={p} rank={rank} r={r} />)}
      </ol>
      {list.length > limit && (
        <button class="showall" onClick={() => setLimit(list.length)}>Show all {list.length}</button>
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
