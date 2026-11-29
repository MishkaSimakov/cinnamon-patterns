"""Print markdown tables comparing neural runs (metrics.json, deletion.json, leakage.json).

Usage:
  python -m cinnamon.neural.report --runs DIR [DIR ...] [--leakage SPANS_OUT/leakage.json]
                                   [--aggregates SPANS_OUT/aggregates.json --top 12]
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path


def fmt(v, pct=True):
    if v is None:
        return "–"
    return f"{100 * v:.1f}" if pct else f"{v:.3f}"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--runs", nargs="+", required=True)
    ap.add_argument("--leakage")
    ap.add_argument("--aggregates")
    ap.add_argument("--top", type=int, default=12)
    args = ap.parse_args(argv)
    runs = [(Path(d).name, json.loads((Path(d) / "metrics.json").read_text())) for d in args.runs]

    cols = [("test_target_chunk_acc", "target chunk acc"), ("test_macro_f1", "macro-F1 (23)"),
            ("test_target_book_acc", "target book acc"), ("test_bg_chunk_acc", "bg chunk acc"),
            ("test_series_seen_chunk_acc", "seen-series chunk"),
            ("test_series_unseen_chunk_acc", "unseen-series chunk"),
            ("test_no_series_chunk_acc", "no-series chunk"),
            ("transfer_chunk_acc", "transfer chunk"), ("transfer_book_acc", "transfer book"),
            ("unseen_series_book_acc", "all unseen-series book")]
    print("| run | " + " | ".join(c[1] for c in cols) + " |")
    print("|---" * (len(cols) + 1) + "|")
    for name, m in runs:
        e = m["eval"]
        print(f"| {name} | " + " | ".join(fmt(e.get(k)) for k, _ in cols) + " |")
    print()
    print("| run | book probe acc (train books) | chance | kappa | book probe acc (test books) "
          "| chance | kappa | Δlogp top-10% | Δlogp random-10% | IG rel. err | train min |")
    print("|---" * 11 + "|")
    for name, m in runs:
        rows = [("base " + name, m["probe_base"])] if "probe_base" in m else []
        rows.append((name, m["probe"]))
        for label, p in rows:
            tr, te = p.get("probe", {}), p.get("test", {})
            d = m.get("deletion", {}) if not label.startswith("base") else {}
            print(f"| {label} | {fmt(tr.get('acc'))} | {fmt(tr.get('chance'))} | "
                  f"{fmt(tr.get('kappa'), False)} | {fmt(te.get('acc'))} | {fmt(te.get('chance'))} | "
                  f"{fmt(te.get('kappa'), False)} | {fmt(d.get('mean_dlogp_top'), False)} | "
                  f"{fmt(d.get('mean_dlogp_random'), False)} | "
                  f"{fmt(d.get('ig_completeness_median_rel_err'), False)} | "
                  f"{m['train']['train_sec'] / 60:.0f} |" if not label.startswith("base") else
                  f"| {label} | {fmt(tr.get('acc'))} | {fmt(tr.get('chance'))} | "
                  f"{fmt(tr.get('kappa'), False)} | {fmt(te.get('acc'))} | {fmt(te.get('chance'))} | "
                  f"{fmt(te.get('kappa'), False)} | | | | |")
    if args.leakage:
        leak = json.loads(Path(args.leakage).read_text())
        print()
        print("| run | top-10 PROPN | top-10 Fremen (raw word) | top-10 Fremen visible to model "
              "| base rate visible | span words Fremen visible | top-10 punctuation "
              "| top-10 placeholders |")
        print("|---" * 8 + "|")
        for name, v in leak.items():
            print(f"| {name} | {fmt(v['top_propn'])} | {fmt(v['top_fremen'])} | "
                  f"{fmt(v['top_fremen_visible'])} | {fmt(v['base_fremen_visible'])} | "
                  f"{fmt(v['span_fremen_visible'])} | {fmt(v['top_punct'])} | "
                  f"{fmt(v['top_placeholder'])} |")
    if args.aggregates:
        agg = json.loads(Path(args.aggregates).read_text())
        for run, authors in agg.items():
            print(f"\n### {run}\n")
            for a, v in authors.items():
                words = ", ".join(f"{r['text']} ({r['count']}/{r['n_books']}b)"
                                  for r in v["top_words"][: args.top])
                lift = ", ".join(f"{r['text']} ({r['top_rate']:.2f})"
                                 for r in v["top_words_by_rate"][: args.top])
                big = ", ".join(f"{r['text']} ({r['count']}/{r['n_books']}b)"
                                for r in v["span_bigrams"][: args.top])
                print(f"- **{a}** ({v['n_chunks']} chunks, {v['n_books']} books)\n"
                      f"  - top words: {words}\n  - by top-rate: {lift}\n  - span bigrams: {big}")


if __name__ == "__main__":
    main()
