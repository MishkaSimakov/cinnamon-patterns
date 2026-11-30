"""Turn word attributions (attr.jsonl.gz from train.py) into spans, aggregates and leakage.

Pure Python (no torch): runs locally on downloaded kernel outputs.

Usage:
  python -m cinnamon.neural.spans --runs DIR [DIR ...] --data DATA_DIR --raw RAW_BASE --out OUT
    DIR       a run directory with attr.jsonl.gz and metrics.json (its name labels the model)
    DATA_DIR  output of the neural-data kernel (concentration.json)
    RAW_BASE  directory the manifest `path` column is relative to (data/ of the main checkout)

Writes into OUT: spans.jsonl, aggregates.json, leakage.json. Every attr*.jsonl.gz of a run
directory is read (shards of one model).

Aggregates per author: top_words (count of chunks' top-10 attributed words, distinct books),
top_words_by_rate (count / occurrences in the attributed chunks), top_words_distinct (that rate
over the mean rate of the same word for the other authors, +0.02 smoothing), span bigrams,
trigrams and whole-span templates in the model-visible form (masked words as UPOS tags).

Spans: within each chunk, words whose attribution is positive and in the chunk's top TOP_Q
share are selected; runs of selected words (bridging one non-negative word) form a span, cut
to the best window of at most MAX_WORDS words. Score = summed attribution (log-prob units).
"""

from __future__ import annotations

import argparse
import collections
import gzip
import json
from pathlib import Path

TOP_Q = 0.08
MAX_WORDS = 8
SPANS_PER_CHUNK = 3
TOP_K_WORDS = 10
MASKED_VARIANTS = {"adv_mask", "mask"}  # must match train.VARIANTS


def extract_spans(attr: list[float], top_q: float = TOP_Q, max_words: int = MAX_WORDS,
                  per_chunk: int = SPANS_PER_CHUNK) -> list[tuple[int, int, float]]:
    """Return [(first_word, last_word_exclusive, score)], best first."""
    n = len(attr)
    if n == 0:
        return []
    k = max(1, int(round(top_q * n)))
    thr = sorted(attr, reverse=True)[k - 1]
    sel = [a >= thr and a > 0 for a in attr]
    # bridge single non-negative gaps
    for i in range(1, n - 1):
        if not sel[i] and sel[i - 1] and sel[i + 1] and attr[i] >= 0:
            sel[i] = True
    runs, i = [], 0
    while i < n:
        if sel[i]:
            j = i
            while j < n and sel[j]:
                j += 1
            runs.append((i, j))
            i = j
        else:
            i += 1
    spans = []
    for a, b in runs:
        if b - a > max_words:
            best = max(range(a, b - max_words + 1), key=lambda s: sum(attr[s: s + max_words]))
            a, b = best, best + max_words
        spans.append((a, b, sum(attr[a:b])))
    spans.sort(key=lambda s: -s[2])
    return spans[:per_chunk]


def read_attr(path: Path):
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            yield json.loads(line)


class Raw:
    def __init__(self, base: Path | None):
        self.base, self.cache = base, {}

    def get(self, path: str) -> str | None:
        if self.base is None:
            return None
        if path not in self.cache:
            self.cache[path] = (self.base / path).read_text(encoding="utf-8")
        return self.cache[path]


def is_word(form: str) -> bool:
    return any(ch.isalpha() for ch in form)


def process_run(run_dir: Path, conc: dict, raw: Raw, model_name: str, spans_out):
    words_top = collections.defaultdict(lambda: collections.defaultdict(lambda: [0, set()]))
    words_occ = collections.defaultdict(collections.Counter)
    ngrams = {n: collections.defaultdict(lambda: collections.defaultdict(lambda: [0, set()]))
              for n in (2, 3)}
    templates = collections.defaultdict(lambda: collections.defaultdict(lambda: [0, set(), []]))
    leak = collections.Counter()
    n_chunks = collections.Counter()
    variant = json.loads((run_dir / "metrics.json").read_text())["variant"]
    masked = variant in MASKED_VARIANTS
    attr_files = sorted(run_dir.glob("attr*.jsonl.gz"))
    for c in (c for p in attr_files for c in read_attr(p)):
        a = c["author"]
        text = raw.get(c["path"])
        cw = conc.get(a, {}).get("words", {})
        ws = c["words"]  # [raw_s, raw_e, form, upos, keep, attr]
        attr = [w[5] for w in ws]
        n_chunks[a] += 1
        info = []
        for rs, re_, form, upos, keep, _ in ws:
            rawform = text[rs:re_].replace("_", "") if text else form
            low = rawform.lower()
            propn = upos == "PROPN"
            concd = is_word(low) and low.replace("’", "'") in cw
            visible = not masked or keep == 1
            info.append((propn, concd, visible))
            leak["all"] += 1
            leak["all_propn"] += propn
            leak["all_fremen"] += propn or concd
            leak["all_fremen_visible"] += (propn or concd) and visible
            words_occ[a][form.lower()] += 1
        order = sorted(range(len(ws)), key=lambda i: -attr[i])
        top = [i for i in order[:TOP_K_WORDS] if attr[i] > 0]
        for i in top:
            propn, concd, visible = info[i]
            leak["top"] += 1
            leak["top_propn"] += propn
            leak["top_fremen"] += propn or concd
            leak["top_fremen_visible"] += (propn or concd) and visible
            leak["top_punct"] += not is_word(ws[i][2])
            leak["top_placeholder"] += not visible
            rec = words_top[a][ws[i][2].lower()]
            rec[0] += 1
            rec[1].add(c["book"])
        for s, e, score in extract_spans(attr):
            vis = " ".join(w[2] for w in ws[s:e])
            for i in range(s, e):
                propn, concd, visible = info[i]
                leak["span_words"] += 1
                leak["span_fremen_visible"] += (propn or concd) and visible
            for n_ in (2, 3):
                for i in range(s, e - n_ + 1):
                    r = ngrams[n_][a][" ".join(w[2].lower() for w in ws[i: i + n_])]
                    r[0] += 1
                    r[1].add(c["book"])
            t = templates[a][vis.lower()]
            t[0] += 1
            t[1].add(c["book"])
            cs, ce = ws[s][0], ws[e - 1][1]
            span_text = text[cs:ce] if text else vis
            if len(t[2]) < 3:
                t[2].append(span_text)
            spans_out.write(json.dumps({
                "author_slug": a, "book_path": c["path"], "char_start": cs, "char_end": ce,
                "text": span_text, "score": round(score, 5), "model": model_name,
                "model_text": vis, "n_words": e - s, "chunk_id": c["id"], "set": c["set"],
                "pred_correct": c["pred"] == a,
                "chunk_logp_gain": round(c["logp_x"] - c["logp_base"], 4),
            }, ensure_ascii=False) + "\n")

    def table(d, occ=None, limit=40):
        rows = []
        for k, v in d.items():
            r = {"text": k, "count": v[0], "n_books": len(v[1])}
            if occ is not None:
                r["occurrences"] = occ[k]
                r["top_rate"] = round(v[0] / max(occ[k], 1), 3)
            if len(v) > 2:
                r["examples"] = v[2]
            rows.append(r)
        by_count = sorted(rows, key=lambda r: (-r["count"], -r["n_books"]))
        return [r for r in by_count if r["n_books"] >= 2][:limit]

    def rate(a, k):
        return words_top[a][k][0] / words_occ[a][k] if words_occ[a][k] else 0.0

    agg = {}
    for a in sorted(n_chunks):
        nb = len({b for r in words_top[a].values() for b in r[1]})
        min_books = min(3, nb)
        lift = []
        for k, v in words_top[a].items():
            occ = words_occ[a][k]
            if occ >= 10 and len(v[1]) >= min_books:
                others = [rate(b, k) for b in n_chunks if b != a and words_occ[b][k] >= 10]
                ro = sum(others) / len(others) if others else 0.0
                lift.append({"text": k, "count": v[0], "n_books": len(v[1]), "occurrences": occ,
                             "top_rate": round(v[0] / occ, 3), "top_rate_others": round(ro, 3),
                             "distinct": round((v[0] / occ) / (ro + 0.02), 2)})
        lift.sort(key=lambda r: -r["top_rate"])
        distinct = sorted((r for r in lift if r["count"] >= 5), key=lambda r: -r["distinct"])
        agg[a] = {
            "n_chunks": n_chunks[a],
            "n_books": nb,
            "top_words": table(words_top[a], words_occ[a]),
            "top_words_by_rate": lift[:40],
            "top_words_distinct": distinct[:40],
            "span_bigrams": table(ngrams[2][a]),
            "span_trigrams": table(ngrams[3][a]),
            "span_templates": table(templates[a], limit=30),
        }
    rates = {
        "top_propn": leak["top_propn"] / max(leak["top"], 1),
        "top_fremen": leak["top_fremen"] / max(leak["top"], 1),
        "top_fremen_visible": leak["top_fremen_visible"] / max(leak["top"], 1),
        "top_punct": leak["top_punct"] / max(leak["top"], 1),
        "top_placeholder": leak["top_placeholder"] / max(leak["top"], 1),
        "span_fremen_visible": leak["span_fremen_visible"] / max(leak["span_words"], 1),
        "base_propn": leak["all_propn"] / max(leak["all"], 1),
        "base_fremen": leak["all_fremen"] / max(leak["all"], 1),
        "base_fremen_visible": leak["all_fremen_visible"] / max(leak["all"], 1),
        "n_chunks": sum(n_chunks.values()), "n_top_words": leak["top"],
    }
    return agg, {k: round(v, 4) if isinstance(v, float) else v for k, v in rates.items()}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--runs", nargs="+", required=True)
    ap.add_argument("--data", required=True)
    ap.add_argument("--raw")
    ap.add_argument("--out", required=True)
    ap.add_argument("--base-model", default="roberta-base")
    args = ap.parse_args(argv)
    conc = json.loads((Path(args.data) / "concentration.json").read_text())
    raw = Raw(Path(args.raw) if args.raw else None)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    aggs, leaks = {}, {}
    with open(out / "spans.jsonl", "w", encoding="utf-8") as f:
        for d in args.runs:
            d = Path(d)
            name = f"{args.base_model}:{d.name}"
            aggs[d.name], leaks[d.name] = process_run(d, conc, raw, name, f)
            print(d.name, json.dumps(leaks[d.name]))
    (out / "aggregates.json").write_text(json.dumps(aggs, indent=1, ensure_ascii=False))
    (out / "leakage.json").write_text(json.dumps(leaks, indent=1))


if __name__ == "__main__":
    main()
