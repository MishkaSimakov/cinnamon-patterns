"""Resolve the mid-century corpus against the Gutenberg catalog and write corpus/mid_books.csv.

A second corpus next to the classic one (corpus/books.csv): mostly magazine fiction of 1925-1970
whose US copyright was not renewed. It gives a mid-century background model, so that "we're",
"someone" or "around the" stop looking like an author's habit, and a few famous target authors.

Inputs (committed):
  corpus/mid_targets.csv  target authors' books, same columns as corpus/targets.csv; every row
                          names its Gutenberg id
  corpus/targets.csv      classic targets: excluded from the background too
Catalog (not committed): data/catalog/pg_catalog.csv

Background = single-author English fiction (LoC PR/PS/PZ) by authors born --born-from..--born-to
(default 1893-1940), excluding both corpora's target authors, translations, anthologies,
periodicals, poetry, drama and non-fiction. Each author contributes at most --per-author texts
(default 3) and at most one juvenile book, chosen to mix genres: the author's genres are taken
in turn, non-SF first, and a seeded shuffle orders texts within a genre. --max-authors (default 500, 0 = all) caps the
number of background authors: a seeded sample that takes authors with any non-SF text first,
because SF dominates the pool. Each row carries a coarse `genre` from the catalog's subjects,
bookshelves and LoCC. Years are left blank; scripts/fetch_corpus.py --year-from-note fills them.

Usage:
  uv run python scripts/build_mid_book_list.py [--catalog data/catalog/pg_catalog.csv]
      [--per-author 3] [--born-from 1893] [--born-to 1940] [--max-authors 500] [--seed 13]
"""

from __future__ import annotations

import argparse
import csv
import random
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_book_list import (  # noqa: E402
    BAD_TITLE,
    CORPUS,
    ROOT,
    background_row,
    birth_year,
    load_catalog,
    primary_authors,
    resolve_targets,
    single_author,
)

# Genre from Subjects + Bookshelves (+ LoCC PZ for juvenile), first match wins.
GENRES = (
    ("sf", r"science fiction|science-fiction|space opera|life on other planets|"
           r"interplanetary|extraterrestrial|time travel|robots"),
    ("juvenile", r"juvenile fiction|children & young adult"),
    ("mystery", r"detective|mystery|crime|murder|thrillers|spy stories|police"),
    ("western", r"western stories|\bwestern\b|cowboys|ranch life|frontier and pioneer"),
    ("horror-fantasy", r"horror|ghost stories|supernatural|fantasy fiction|occult"),
    ("romance", r"love stories|romance|man-woman relationships|courtship"),
    ("war", r"war stories|world war|military"),
    ("historical", r"historical fiction|historical novels"),
    ("adventure", r"adventure stories|sea stories|category: adventure"),
    ("humour", r"humorous|humour|humor"),
)
FICTION_RE = re.compile(
    r"fiction|short stories|\bstories\b|\btales\b|romances|novels|Category: Novels|"
    r"Category: Short Stories|Science-Fiction",
    re.IGNORECASE,
)
NOT_FICTION_RE = re.compile(
    r"periodicals|poetry|poems|drama|plays|essays|criticism|biography|bibliography|"
    r"translations into english|Category: Plays|Category: Poetry|Category: Biographies|"
    r"zines|anthologies",
    re.IGNORECASE,
)
BAD_MID_TITLE = re.compile(r"\b(magazine|stories,? (vol|no)|issue|omnibus|futuria)\b", re.IGNORECASE)
# Texts found unusable after fetching; dropped after the seeded pick so other picks stay put.
BAD_IDS = {
    1249: "Anthem: the file is a word diff of two editions ([-old-] {+new+})",
}


def genre(r: dict) -> str:
    hay = f"{r.get('Subjects', '')}; {r.get('Bookshelves', '')}"
    for name, rx in GENRES:
        if re.search(rx, hay, re.IGNORECASE):
            return name
        if name == "juvenile" and r.get("LoCC", "").startswith("PZ"):
            return name
    return "general"


def eligible(r: dict) -> bool:
    hay = f"{r.get('Subjects', '')}; {r.get('Bookshelves', '')}"
    return (
        single_author(r)
        and re.match(r"P[RSZ]", r.get("LoCC", "")) is not None
        and FICTION_RE.search(hay) is not None
        and NOT_FICTION_RE.search(hay) is None
        and not BAD_TITLE.search(r["Title"])
        and not BAD_MID_TITLE.search(r["Title"])
    )


def pick_for_author(texts: list[dict], k: int, rng: random.Random,
                    max_juvenile: int = 1) -> list[dict]:
    """Up to k texts with distinct titles, cycling through the author's genres (non-SF first).

    At most `max_juvenile` juvenile series books per author: they are long and numerous.
    """
    by_genre = defaultdict(list)
    seen = set()
    shuffled = list(texts)
    rng.shuffle(shuffled)
    for r in shuffled:
        if r["ntitle"] in seen:
            continue
        seen.add(r["ntitle"])
        by_genre[r["genre"]].append(r)
    del by_genre["juvenile"][max_juvenile:]
    order = sorted(by_genre, key=lambda g: (g == "sf", rng.random()))
    picked = []
    while len(picked) < k and any(by_genre.values()):
        for g in order:
            if by_genre[g] and len(picked) < k:
                picked.append(by_genre[g].pop(0))
    return picked


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--catalog", type=Path, default=ROOT / "data/catalog/pg_catalog.csv")
    ap.add_argument("--targets", type=Path, default=CORPUS / "mid_targets.csv")
    ap.add_argument("--per-author", type=int, default=3)
    ap.add_argument("--born-from", type=int, default=1893)
    ap.add_argument("--born-to", type=int, default=1940)
    ap.add_argument("--max-authors", type=int, default=500, help="0 = all eligible authors")
    ap.add_argument("--seed", type=int, default=13)
    ap.add_argument("--out", type=Path, default=CORPUS / "mid_books.csv")
    args = ap.parse_args()

    catalog = load_catalog(args.catalog)
    by_id = {r["id"]: r for r in catalog}
    targets, missing = resolve_targets(catalog, args.targets)
    for t in targets:
        t["genre"] = genre(by_id[int(str(t["gutenberg_id"]).split("+")[0])])
        t["author_birth"] = ""

    excluded_names = set()
    for spec in (args.targets, CORPUS / "targets.csv"):
        with spec.open(newline="") as f:
            excluded_names |= {s["catalog_author"] for s in csv.DictReader(f)}
    target_ids = {int(x) for t in targets for x in str(t["gutenberg_id"]).split("+")}

    by_name = defaultdict(list)
    for r in catalog:
        if r["id"] in target_ids or not eligible(r):
            continue
        name, dates, _ = primary_authors(r)[0]
        b = birth_year(dates)
        if b is None or not args.born_from <= b <= args.born_to:
            continue
        if any(name.startswith(x) for x in excluded_names):
            continue
        r["genre"] = genre(r)
        by_name[name].append(r)

    rng = random.Random(args.seed)
    names = sorted(by_name)
    rng.shuffle(names)
    if args.max_authors:  # keep authors with some non-SF text first: SF dominates the pool
        names.sort(key=lambda n: all(r["genre"] == "sf" for r in by_name[n]))
        names = names[: args.max_authors]
    background = []
    for name in sorted(names):
        for r in pick_for_author(by_name[name], args.per_author, rng):
            if r["id"] in BAD_IDS:
                continue
            row = background_row(r, "fiction")
            row["genre"] = r["genre"]
            background.append(row)

    seen = set()
    for r in targets + background:
        key = (r["author_slug"], r["book_slug"])
        if key in seen:
            r["book_slug"] = f"{r['book_slug']}-{r['gutenberg_id']}"
        seen.add((r["author_slug"], r["book_slug"]))

    cols = ["author", "author_slug", "title", "book_slug", "gutenberg_id", "year", "series",
            "role", "kind", "author_birth", "genre", "catalog_title"]
    with args.out.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        for r in targets + background:
            w.writerow({c: r.get(c, "") for c in cols})

    n_t = Counter(r["author"] for r in targets)
    print(f"targets: {len(targets)} books, {len(n_t)} authors", file=sys.stderr)
    for a, n in n_t.items():
        print(f"  {a}: {n}", file=sys.stderr)
    print(f"background: {len(background)} texts, {len({r['author'] for r in background})} authors",
          file=sys.stderr)
    for g, n in Counter(r["genre"] for r in background).most_common():
        print(f"  {g}: {n}", file=sys.stderr)
    for m in missing:
        print(f"  target not found: {m}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
