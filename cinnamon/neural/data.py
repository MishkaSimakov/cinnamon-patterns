"""Build the chunk dataset for the neural branch (runs as the CPU kernel kaggle/neural-data).

Output (in --out):
  chunks.jsonl.gz   one chunk per line:
      id, path, author, book, series, role, set, char_start, char_end (raw file offsets),
      text (normalised, see textnorm), toks = [[s, e, raw_s, raw_e, upos, keep], ...]
      s/e index `text`; raw_s/raw_e index the raw file; keep = 0 when the masked variant
      replaces the token by its UPOS tag.
  meta.json         config, label list, train books per author, masking vocabulary size
  concentration.json  per target author: words concentrated in one book or series (leakage)

Sets: train (target train books), probe (held-out chunks of the same train books, for the
book-ID probe), test (target test books from corpus/split.csv), transfer (train-split books
of four series authors that are kept out of training: series-transfer test), bg_train, bg_test.
"""

from __future__ import annotations

import argparse
import collections
import csv
import gzip
import json
import random
import re
from pathlib import Path

from .textnorm import chunk_spans, normalize, raw_span

# Series authors trained on one series only; their other train-split books become `transfer`.
RESTRICT_TRAIN_SERIES = {
    "edgar-rice-burroughs": "Barsoom",
    "l-frank-baum": "Oz",
    "arthur-conan-doyle": "Sherlock Holmes",
    "anthony-trollope": "Barsetshire",
}

_ALPHA = re.compile(r"[a-z]+")


def find_corpus(manifest: str | None) -> tuple[Path, Path]:
    """Return (manifest.csv, base dir that the manifest `path` column is relative to)."""
    if manifest:
        m = Path(manifest)
    else:
        m = next(Path("/kaggle/input").rglob("manifest.csv"))
    for base in (m.parent / "corpus", m.parent):
        if (base / "raw").is_dir():
            return m, base
    raise FileNotFoundError(f"no raw/ next to {m}")


def evenly(items: list, k: int) -> list:
    if len(items) <= k:
        return list(items)
    step = len(items) / k
    return [items[int(i * step)] for i in range(k)]


def water_fill(sizes: list[int], budget: int) -> list[int]:
    """Split budget over books as equally as possible, given each book's available chunks."""
    quota = [0] * len(sizes)
    left = budget
    open_ = [i for i, s in enumerate(sizes) if s > 0]
    while left > 0 and open_:
        share = max(1, left // len(open_))
        nxt = []
        for i in open_:
            take = min(share, sizes[i] - quota[i], left)
            quota[i] += take
            left -= take
            if quota[i] < sizes[i]:
                nxt.append(i)
            if left == 0:
                break
        open_ = nxt
    return quota


def plan_chunks(rows, base: Path, args) -> list[dict]:
    rng = random.Random(args.seed)
    by_author = collections.defaultdict(list)
    for r in rows:
        by_author[(r["role"], r["author_slug"])].append(r)
    plan = []

    def spans_of(r):
        raw = (base / r["path"]).read_text(encoding="utf-8")
        return chunk_spans(raw, args.chunk_words)

    def add(r, spans, set_):
        for k, (a, b) in spans:
            plan.append({"id": f"{r['author_slug']}/{r['book_slug']}#{k}", "path": r["path"],
                         "author": r["author_slug"], "book": r["book_slug"],
                         "series": r["series"], "role": r["role"], "set": set_,
                         "char_start": a, "char_end": b})

    for (role, author), books in sorted(by_author.items()):
        if role == "target":
            restrict = RESTRICT_TRAIN_SERIES.get(author)
            train = []
            for r in books:
                sp = list(enumerate(spans_of(r)))
                if r["split"] == "test":
                    add(r, evenly(sp, args.test_per_book), "test")
                elif restrict and r["series"] != restrict:
                    add(r, evenly(sp, args.test_per_book), "transfer")
                else:
                    rng.shuffle(sp)
                    n_probe = min(args.probe_per_book, len(sp) // 4)
                    add(r, sorted(sp[:n_probe]), "probe")
                    train.append((r, sp[n_probe:]))
            quota = water_fill([len(sp) for _, sp in train], args.author_budget)
            for (r, sp), q in zip(train, quota):
                add(r, sorted(sp[:q]), "train")
        else:
            for r in books:
                sp = list(enumerate(spans_of(r)))
                if r["split"] == "test":
                    add(r, evenly(sp, args.bg_test_per_book), "bg_test")
                else:
                    rng.shuffle(sp)
                    add(r, sorted(sp[: args.bg_train_per_book]), "bg_train")
    return plan


def masking_vocab(rows, base: Path, k: int) -> set[str]:
    """Top-k lowercased alphabetic words of the background train books (general English)."""
    c = collections.Counter()
    for r in rows:
        if r["role"] == "background" and r["split"] == "train":
            raw = (base / r["path"]).read_text(encoding="utf-8").replace("_", "").lower()
            c.update(_ALPHA.findall(raw))
    return {w for w, _ in c.most_common(k)}


def concentration(rows, base: Path, min_count: int = 10) -> dict:
    """Per target author: words whose rate is concentrated in one book or one series.

    share_g = max over groups of rate_g / sum of rates (groups = series, or the book itself if
    it is not in a series); likewise share_b over books. A word is concentrated when either
    share exceeds 0.5 + 0.5 / n (n = number of groups or books), i.e. well above uniform.
    """
    by_author = collections.defaultdict(list)
    for r in rows:
        if r["role"] == "target":
            by_author[r["author_slug"]].append(r)
    out = {}
    for author, books in by_author.items():
        counts, lens, group = {}, {}, {}
        for r in books:
            raw = (base / r["path"]).read_text(encoding="utf-8").replace("_", "").lower()
            ws = _ALPHA.findall(raw)
            counts[r["book_slug"]] = collections.Counter(ws)
            lens[r["book_slug"]] = len(ws)
            group[r["book_slug"]] = r["series"] or r["book_slug"]
        total = collections.Counter()
        for c in counts.values():
            total.update(c)
        groups = sorted(set(group.values()))
        glen = collections.Counter()
        for b, g in group.items():
            glen[g] += lens[b]
        thr_b = 0.5 + 0.5 / len(books)
        thr_g = 0.5 + 0.5 / len(groups)
        words = {}
        for w, n in total.items():
            if n < min_count:
                continue
            rb = [counts[b][w] / lens[b] for b in counts]
            gc = collections.Counter()
            for b in counts:
                gc[group[b]] += counts[b][w]
            rg = [gc[g] / glen[g] for g in groups]
            sb, sg = max(rb) / sum(rb), max(rg) / sum(rg)
            if sb > thr_b or sg > thr_g:
                words[w] = {"n": n, "share_book": round(sb, 3), "share_group": round(sg, 3)}
        out[author] = {"n_books": len(books), "n_groups": len(groups), "words": words}
    return out


def load_spacy():
    import spacy

    return spacy.load("en_core_web_sm", exclude=["parser", "ner", "lemmatizer", "senter"])


def tag_chunks(plan: list[dict], base: Path, vocab: set[str], n_process: int) -> None:
    nlp = load_spacy()
    raws: dict[str, str] = {}
    norms = []
    for c in plan:
        if c["path"] not in raws:
            raws[c["path"]] = (base / c["path"]).read_text(encoding="utf-8")
        text, st, en = normalize(raws[c["path"]][c["char_start"]: c["char_end"]])
        norms.append((text, st, en))
    docs = nlp.pipe((t for t, _, _ in norms), batch_size=64, n_process=n_process)
    for c, (text, st, en), doc in zip(plan, norms, docs):
        toks = []
        for t in doc:
            if t.is_space:
                continue
            s, e = t.idx, t.idx + len(t.text)
            rs, re_ = raw_span(st, en, s, e)
            pos = t.pos_ or "X"
            if pos == "PROPN":
                keep = 0
            elif t.is_alpha:
                keep = int(t.lower_ in vocab)
            elif any(ch.isdigit() for ch in t.text):
                keep, pos = 0, "NUM"
            else:
                keep = 1
            toks.append([s, e, c["char_start"] + rs, c["char_start"] + re_, pos, keep])
        c["text"] = text
        c["toks"] = toks


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--manifest", help="manifest.csv (default: rglob under /kaggle/input)")
    ap.add_argument("--split", default="corpus/split.csv")
    ap.add_argument("--out", default="/kaggle/working")
    ap.add_argument("--chunk-words", type=int, default=300)
    ap.add_argument("--author-budget", type=int, default=480, help="train chunks per author")
    ap.add_argument("--probe-per-book", type=int, default=20)
    ap.add_argument("--test-per-book", type=int, default=40)
    ap.add_argument("--bg-train-per-book", type=int, default=6)
    ap.add_argument("--bg-test-per-book", type=int, default=8)
    ap.add_argument("--vocab-k", type=int, default=2000)
    ap.add_argument("--authors", type=int, default=0, help="smoke: keep only the first N targets")
    ap.add_argument("--bg-books", type=int, default=0, help="smoke: keep only N background books")
    ap.add_argument("--n-process", type=int, default=4)
    ap.add_argument("--seed", type=int, default=13)
    args = ap.parse_args(argv)

    manifest, base = find_corpus(args.manifest)
    split = {r["path"]: r for r in csv.DictReader(open(args.split, encoding="utf-8"))}
    rows = []
    for r in csv.DictReader(open(manifest, encoding="utf-8")):
        r["split"] = split[r["path"]]["split"]
        rows.append(r)
    if args.authors:
        keep = sorted({r["author_slug"] for r in rows if r["role"] == "target"})[: args.authors]
        bg = [r for r in rows if r["role"] == "background"][: args.bg_books or None]
        rows = [r for r in rows if r["author_slug"] in keep] + bg

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    plan = plan_chunks(rows, base, args)
    print("chunks per set", collections.Counter(c["set"] for c in plan), flush=True)
    vocab = masking_vocab(rows, base, args.vocab_k)
    conc = concentration(rows, base)
    (out / "concentration.json").write_text(json.dumps(conc))
    tag_chunks(plan, base, vocab, args.n_process)
    with gzip.open(out / "chunks.jsonl.gz", "wt", encoding="utf-8") as f:
        for c in plan:
            f.write(json.dumps(c, ensure_ascii=False) + "\n")

    authors = sorted({r["author_slug"] for r in rows if r["role"] == "target"})
    train_books = {a: sorted({c["book"] for c in plan if c["author"] == a and c["set"] == "train"})
                   for a in authors}
    n_tok = sum(len(c["toks"]) for c in plan)
    n_keep = sum(t[5] for c in plan for t in c["toks"])
    meta = {
        "config": vars(args),
        "restrict_train_series": RESTRICT_TRAIN_SERIES,
        "labels": authors + ["background"],
        "train_books": train_books,
        "sets": collections.Counter(c["set"] for c in plan),
        "vocab_size": len(vocab),
        "masked_share": round(1 - n_keep / max(n_tok, 1), 4),
    }
    (out / "meta.json").write_text(json.dumps(meta, indent=2))
    print(json.dumps(meta, indent=2, default=str))


if __name__ == "__main__":
    main()
