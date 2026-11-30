"""Resolve the corpus spec against the Gutenberg catalog and write corpus/books.csv.

Inputs (committed):
  corpus/targets.csv             target authors' books: author, catalog_author, title, year, series,
                                 ids (optional: "2833+2834" for a book split into volumes)
  corpus/background_authors.csv  curated background authors: catalog_author, n_books, kind
Catalog (not committed): data/catalog/pg_catalog.csv, from
  https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv (or a mirror of it).

Background = the curated authors' earliest-numbered English fiction (or essays), plus a seeded
random sample of other single-author English fiction (LoC PR/PS/PZ, authors born 1760-1895),
excluding target authors, translations, anthologies and multi-volume splits.

Usage:
  uv run python scripts/build_book_list.py [--catalog data/catalog/pg_catalog.csv]
      [--n-random 90] [--seed 13]
"""

from __future__ import annotations

import argparse
import csv
import random
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CORPUS = ROOT / "corpus"

BAD_TITLE = re.compile(
    r"\b(vol\.?|volume|part [ivx\d]+|complete|works|index|poems|poetical|poetry|letters|"
    r"biography|life of|memoir|selections|anthology|collected|illustrated edition|"
    r"bibliography|dictionary|journal of|diary|correspondence|sonnets|ballads|verses)\b",
    re.IGNORECASE,
)
BAD_ROLE = re.compile(r"\[(Translator|Editor|Compiler|Contributor|Adapter|Abridger)\]")


def slugify(s: str, maxlen: int = 60) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    s = re.sub(r"[^a-zA-Z0-9]+", "-", s.lower()).strip("-")
    return s[:maxlen].rstrip("-")


def norm_title(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    s = s.replace("&", "and")
    s = re.split(r"[:;\n\r]|, or,? |\bor,\b", s)[0]
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    s = re.sub(r"^(the|a|an) ", "", s.strip())
    return " ".join(s.split())


def parse_authors(field: str) -> list[tuple[str, str, str]]:
    """'Doyle, Arthur Conan, 1859-1930; Paget, Sidney [Illustrator]' -> [(name, dates, role)]."""
    out = []
    for part in field.split(";"):
        part = part.strip()
        if not part:
            continue
        role = ""
        m = re.search(r"\[([^\]]+)\]\s*$", part)
        if m:
            role = m.group(1)
            part = part[: m.start()].strip()
        m = re.search(r",\s*(-?\d{3,4}\??(?:\s*BCE)?-(?:\d{3,4})?\??|\d{3,4}\??-)\s*$", part)
        dates = ""
        if m:
            dates = m.group(1)
            part = part[: m.start()].strip()
        out.append((part, dates, role))
    return out


def birth_year(dates: str) -> int | None:
    m = re.match(r"(\d{3,4})", dates)
    return int(m.group(1)) if m else None


def load_catalog(path: Path) -> list[dict]:
    with path.open(newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    out = []
    for r in rows:
        if r.get("Type") != "Text" or r.get("Language", "").strip() != "en":
            continue
        try:
            r["id"] = int(r["Text#"])
        except ValueError:
            continue
        r["authors"] = parse_authors(r.get("Authors", ""))
        r["ntitle"] = norm_title(r.get("Title", ""))
        out.append(r)
    out.sort(key=lambda r: r["id"])
    return out


def primary_authors(r: dict) -> list[tuple[str, str, str]]:
    return [a for a in r["authors"] if a[2] in ("", "Author")]


def by_author(r: dict, catalog_author: str) -> bool:
    return any(a[0].startswith(catalog_author) for a in primary_authors(r))


def single_author(r: dict) -> bool:
    if BAD_ROLE.search(r.get("Authors", "")):
        return False
    prim = primary_authors(r)
    if len(prim) != 1:
        return False
    return not re.match(r"(Anonymous|Various|Unknown)", prim[0][0])


def is_fiction(r: dict) -> bool:
    return "fiction" in r.get("Subjects", "").lower() or "Fiction" in r.get("Bookshelves", "")


def is_essays(r: dict) -> bool:
    return "essays" in (r.get("Subjects", "") + r.get("Bookshelves", "")).lower()


def resolve_targets(catalog: list[dict], spec_path: Path = CORPUS / "targets.csv"
                    ) -> tuple[list[dict], list[str]]:
    rows, missing = [], []
    with spec_path.open(newline="") as f:
        spec = list(csv.DictReader(f))
    for s in spec:
        want = norm_title(s["title"])
        cands = [
            r for r in catalog
            if by_author(r, s["catalog_author"]) and not BAD_ROLE.search(r["Authors"])
            and not re.search(r"\b(vol\.?|volume)\b", r["Title"], re.IGNORECASE)
        ]
        exact = [r for r in cands if r["ntitle"] == want]
        prefix = [r for r in cands if r["ntitle"].startswith(want + " ")]
        hit = (exact or prefix or [None])[0]
        gid = hit["id"] if hit else None
        if s.get("ids"):  # explicit ids, e.g. "2833+2834" for a book split into volumes
            gid = s["ids"]
            first = int(gid.split("+")[0])
            hit = next((r for r in catalog if r["id"] == first), None)
        if hit is None:
            missing.append(f"{s['author']} / {s['title']}")
            continue
        rows.append({
            "author": s["author"],
            "author_slug": slugify(s["author"]),
            "title": s["title"],
            "book_slug": slugify(s["title"]),
            "gutenberg_id": gid,
            "year": s["year"],
            "series": s["series"],
            "role": "target",
            "catalog_title": hit["Title"].replace("\n", " ").replace("\r", " "),
        })
    return rows, missing


def display_name(catalog_name: str) -> str:
    """'Doyle, Arthur Conan' -> 'Arthur Conan Doyle'; drops parenthesised expansions."""
    name = re.sub(r"\s*\([^)]*\)", "", catalog_name)
    if "," in name:
        last, first = name.split(",", 1)
        first = re.sub(r",.*", "", first).strip()
        last = last.strip()
        if first.endswith(last):  # "Lytton, Edward Bulwer Lytton, Baron"
            return first
        return f"{first} {last}".strip()
    return name.strip()


def background_row(r: dict, kind: str) -> dict:
    name, dates, _ = primary_authors(r)[0]
    author = display_name(name)
    title = re.split(r"[\n\r]", r["Title"])[0].strip()
    return {
        "author": author,
        "author_slug": slugify(author),
        "title": title,
        "book_slug": slugify(norm_title(title) or title),
        "gutenberg_id": r["id"],
        "year": "",
        "series": "",
        "role": "background",
        "catalog_title": title,
        "kind": kind,
        "author_birth": birth_year(dates) or "",
    }


def select_background(catalog: list[dict], target_authors: list[str], n_random: int,
                      seed: int) -> tuple[list[dict], list[str]]:
    rows, missing, used_authors = [], [], set()
    pool = [r for r in catalog if single_author(r) and not BAD_TITLE.search(r["Title"])]
    with (CORPUS / "background_authors.csv").open(newline="") as f:
        spec = list(csv.DictReader(f))
    for s in spec:
        want = int(s["n_books"])
        test = is_essays if s["kind"] == "essays" else is_fiction
        cands = [r for r in pool if by_author(r, s["catalog_author"]) and test(r)]
        seen_titles = set()
        picked = []
        for r in cands:
            if r["ntitle"] in seen_titles:
                continue
            seen_titles.add(r["ntitle"])
            picked.append(r)
            if len(picked) == want:
                break
        if not picked:
            missing.append(s["catalog_author"])
            continue
        for r in picked:
            rows.append(background_row(r, s["kind"]))
        used_authors.add(primary_authors(picked[0])[0][0])

    def excluded(name: str) -> bool:
        return name in used_authors or any(name.startswith(t) for t in target_authors)

    by_name = defaultdict(list)
    for r in pool:
        if not is_fiction(r) or not re.match(r"P[RSZ]", r.get("LoCC", "")):
            continue
        name, dates, _ = primary_authors(r)[0]
        b = birth_year(dates)
        if b is None or not 1760 <= b <= 1895 or excluded(name):
            continue
        by_name[name].append(r)
    rng = random.Random(seed)
    names = sorted(by_name)
    rng.shuffle(names)
    for name in names[:n_random]:
        rows.append(background_row(rng.choice(by_name[name]), "fiction-random"))
    return rows, missing


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--catalog", type=Path, default=ROOT / "data/catalog/pg_catalog.csv")
    ap.add_argument("--n-random", type=int, default=90)
    ap.add_argument("--seed", type=int, default=13)
    ap.add_argument("--out", type=Path, default=CORPUS / "books.csv")
    args = ap.parse_args()

    catalog = load_catalog(args.catalog)
    targets, miss_t = resolve_targets(catalog)
    target_authors = sorted({s for s in (r["author"] for r in targets)})
    with (CORPUS / "targets.csv").open(newline="") as f:
        target_catalog_names = sorted({s["catalog_author"] for s in csv.DictReader(f)})
    background, miss_b = select_background(catalog, target_catalog_names, args.n_random,
                                           args.seed)

    # unique book slugs per author
    seen = set()
    for r in targets + background:
        key = (r["author_slug"], r["book_slug"])
        if key in seen:
            r["book_slug"] = f"{r['book_slug']}-{r['gutenberg_id']}"
        seen.add((r["author_slug"], r["book_slug"]))

    cols = ["author", "author_slug", "title", "book_slug", "gutenberg_id", "year", "series",
            "role", "kind", "author_birth", "catalog_title"]
    with args.out.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        for r in targets + background:
            w.writerow({c: r.get(c, "") for c in cols})

    print(f"targets: {len(targets)} books, {len(target_authors)} authors", file=sys.stderr)
    print(f"background: {len(background)} books, "
          f"{len({r['author'] for r in background})} authors", file=sys.stderr)
    for m in miss_t:
        print(f"  target not found: {m}", file=sys.stderr)
    for m in miss_b:
        print(f"  background author not found: {m}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
