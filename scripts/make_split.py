"""Deterministic train/test split of the corpus, written to corpus/split.csv.

Target authors: about 30% of each author's books (at least 2) go to test, chosen so that
series and non-series books are spread over both sides. Background: 30% of background
*authors* go to test, so test background authors are unseen during mining.

Usage: python scripts/make_split.py [data/manifest.csv] [corpus/split.csv]
The mid-century corpus uses the same rules:
       python scripts/make_split.py data/mid/manifest.csv corpus/mid_split.csv
"""

import csv
import hashlib
import sys
from collections import defaultdict


def h(s: str) -> str:
    return hashlib.sha1(s.encode()).hexdigest()


def main(manifest="data/manifest.csv", out="corpus/split.csv"):
    rows = list(csv.DictReader(open(manifest, encoding="utf-8")))
    split = {}
    by_author = defaultdict(list)
    for r in rows:
        if r["role"] == "target":
            by_author[r["author_slug"]].append(r)
    for books in by_author.values():
        n_test = max(2, round(0.3 * len(books)))
        # round-robin over series groups (hash-ordered) so test mixes series
        groups = defaultdict(list)
        for b in sorted(books, key=lambda b: h(b["book_slug"])):
            groups[b["series"]].append(b)
        order = []
        keys = sorted(groups, key=h)
        while any(groups.values()):
            for k in keys:
                if groups[k]:
                    order.append(groups[k].pop(0))
        for i, b in enumerate(order):
            split[b["path"]] = "test" if i < n_test else "train"
    bg_authors = sorted({r["author_slug"] for r in rows if r["role"] == "background"}, key=h)
    test_bg = set(bg_authors[: round(0.3 * len(bg_authors))])
    for r in rows:
        if r["role"] == "background":
            split[r["path"]] = "test" if r["author_slug"] in test_bg else "train"
    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["path", "author_slug", "book_slug", "role", "series", "split"])
        for r in rows:
            w.writerow([r["path"], r["author_slug"], r["book_slug"], r["role"], r["series"], split[r["path"]]])


if __name__ == "__main__":
    main(*sys.argv[1:])
