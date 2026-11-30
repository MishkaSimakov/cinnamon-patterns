"""Download and clean the corpus listed in corpus/books.csv.

Writes
  data/cache/gutenberg/<id>.txt          raw downloads (reused on re-runs)
  data/raw/<author_slug>/<book_slug>.txt cleaned text: no licence, front matter, TOC, headings
  data/manifest.csv                      author, book, gutenberg_id, year, series, n_words, role, ...

A gutenberg_id like "2833+2834" names a book split into volumes; the cleaned volumes are
concatenated. Downloads try www.gutenberg.org/cache/epub/<id>/pg<id>.txt first, then mirrors (see
cinnamon/gutenberg.py), with a delay between requests. Background books shorter than
--min-words after cleaning are dropped from the manifest; target books are always kept.

Extra gallery authors (corpus/extras.csv, role "extra") are shown on the site only: they are not
part of training or eval, so they get their own manifest:
  uv run python scripts/fetch_corpus.py --books corpus/extras.csv --manifest data/manifest-extras.csv

Usage:
  uv run python scripts/fetch_corpus.py [--books corpus/books.csv] [--data data]
      [--workers 4] [--delay 1.0] [--min-words 15000] [--only-cached] [--manifest path]
Run downloads without the corporate proxy:
  env -u HTTPS_PROXY -u HTTP_PROXY -u https_proxy -u http_proxy uv run python scripts/fetch_corpus.py
"""

from __future__ import annotations

import argparse
import csv
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from cinnamon import gutenberg  # noqa: E402


def fetch_one(row: dict, cache: Path, delay: float, only_cached: bool) -> tuple[dict, str | None]:
    """Return (row, cleaned text); a book split into volumes ("2833+2834") is concatenated."""
    parts = []
    for bid in (int(x) for x in str(row["gutenberg_id"]).split("+")):
        path = cache / f"{bid}.txt"
        if path.exists():
            text = path.read_text(encoding="utf-8")
        elif only_cached:
            return row, None
        else:
            try:
                text, _url = gutenberg.download(bid, delay=delay)
            except RuntimeError as e:
                print(f"FAILED {bid} {row['author']} / {row['title']}: {e}", file=sys.stderr)
                return row, None
            path.write_text(text, encoding="utf-8")
        parts.append(gutenberg.clean(text, magazine=row["role"] == "extra"))
    return row, "\n".join(parts)


def main() -> int:
    ap = argparse.ArgumentParser(description="Download and clean the Gutenberg corpus.")
    ap.add_argument("--books", type=Path, default=ROOT / "corpus/books.csv")
    ap.add_argument("--data", type=Path, default=ROOT / "data")
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--delay", type=float, default=1.0, help="seconds to wait after a download")
    ap.add_argument("--min-words", type=int, default=15000)
    ap.add_argument("--only-cached", action="store_true", help="clean cached files, no network")
    ap.add_argument("--manifest", type=Path, help="manifest to write (default <data>/manifest.csv)")
    args = ap.parse_args()

    cache = args.data / "cache/gutenberg"
    raw = args.data / "raw"
    cache.mkdir(parents=True, exist_ok=True)
    raw.mkdir(parents=True, exist_ok=True)

    with args.books.open(newline="") as f:
        books = list(csv.DictReader(f))

    manifest, failed, short = [], [], []
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = [pool.submit(fetch_one, b, cache, args.delay, args.only_cached) for b in books]
        for i, fut in enumerate(as_completed(futs), 1):
            row, text = fut.result()
            if text is None:
                failed.append(row)
                continue
            body = text
            n_words = gutenberg.count_words(body)
            if row["role"] == "background" and n_words < args.min_words:
                short.append((row, n_words))
                continue
            out = raw / row["author_slug"] / f"{row['book_slug']}.txt"
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(body, encoding="utf-8")
            manifest.append({
                "author": row["author"],
                "author_slug": row["author_slug"],
                "book": row["title"],
                "book_slug": row["book_slug"],
                "gutenberg_id": row["gutenberg_id"],
                "year": row["year"],
                "series": row["series"],
                "n_words": n_words,
                "role": row["role"],
                "kind": row.get("kind", ""),
                "author_birth": row.get("author_birth", ""),
                "path": str(out.relative_to(args.data)),
            })
            if i % 25 == 0:
                print(f"{i}/{len(books)} done", file=sys.stderr)

    order = {(b["author_slug"], b["book_slug"]): i for i, b in enumerate(books)}
    manifest.sort(key=lambda m: order[(m["author_slug"], m["book_slug"])])
    with (args.manifest or args.data / "manifest.csv").open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(manifest[0]), lineterminator="\n")
        w.writeheader()
        w.writerows(manifest)

    tw = sum(m["n_words"] for m in manifest if m["role"] == "target")
    bw = sum(m["n_words"] for m in manifest if m["role"] == "background")
    print(f"manifest: {len(manifest)} books; target words {tw:,}, background words {bw:,}",
          file=sys.stderr)
    for r in failed:
        print(f"  failed: {r['gutenberg_id']} {r['author']} / {r['title']}", file=sys.stderr)
    for r, n in short:
        print(f"  dropped short ({n} words): {r['author']} / {r['title']}", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
