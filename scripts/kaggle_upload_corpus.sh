#!/usr/bin/env bash
# Upload <data>/raw + <data>/manifest.csv as the private Kaggle dataset <user>/<slug>.
#
# Usage:
#   scripts/kaggle_upload_corpus.sh [--user mishasimakov] [--slug cinnamon-corpus]
#       [--data data] [--books corpus/books.csv] [--subtitle "..."] [--message "version note"]
# The mid-century corpus is its own dataset:
#   scripts/kaggle_upload_corpus.sh --slug cinnamon-corpus-mid --data data/mid \
#       --books corpus/mid_books.csv --subtitle "Cleaned Project Gutenberg mid-century fiction"
#
# Creates the dataset on first run, adds a new version afterwards. Stages corpus.zip (raw/),
# manifest.csv and books.csv in <data>/kaggle_dataset/ (git-ignored). Kaggle unpacks the zip into
# a folder named after it. Kernels that attach the dataset see (checked 2026-11-29)
#   /kaggle/input/datasets/<user>/<slug>/manifest.csv and books.csv
#   /kaggle/input/datasets/<user>/<slug>/corpus/raw/<author_slug>/<book_slug>.txt
# Older images mounted /kaggle/input/<slug>/: locate manifest.csv with
# Path("/kaggle/input").rglob("manifest.csv") instead of hard-coding the path.
# The manifest's `path` column (raw/...) is relative to the `corpus/` folder next to it.
# Uploads go direct, without the corporate proxy (large uploads through it break).
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
USER_=mishasimakov; SLUG=cinnamon-corpus; MSG="corpus update"
DATA=$ROOT/data; BOOKS=$ROOT/corpus/books.csv
SUBTITLE="Cleaned Project Gutenberg novels: target authors and general-English background"
while [[ $# -gt 0 ]]; do
  case $1 in
    --user) USER_=$2; shift 2 ;;
    --slug) SLUG=$2; shift 2 ;;
    --data) DATA=$(cd "$2" && pwd); shift 2 ;;
    --books) BOOKS=$(cd "$(dirname "$2")" && pwd)/$(basename "$2"); shift 2 ;;
    --subtitle) SUBTITLE=$2; shift 2 ;;
    --message) MSG=$2; shift 2 ;;
    *) sed -n '2,20p' "$0"; exit 2 ;;
  esac
done

STAGE=$DATA/kaggle_dataset
rm -rf "$STAGE"; mkdir -p "$STAGE"
python3 - "$DATA" "$STAGE/corpus.zip" <<'PY'
import sys, zipfile
from pathlib import Path
data, out = Path(sys.argv[1]), sys.argv[2]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for p in sorted((data / "raw").rglob("*.txt")):
        z.write(p, p.relative_to(data).as_posix())
PY
cp "$DATA/manifest.csv" "$STAGE/manifest.csv"
cp "$BOOKS" "$STAGE/books.csv"
cat > "$STAGE/dataset-metadata.json" <<EOF
{
  "title": "$SLUG",
  "id": "$USER_/$SLUG",
  "licenses": [{"name": "other"}],
  "subtitle": "$SUBTITLE",
  "description": "Project Gutenberg texts (public domain in the US) with licence headers, front matter and tables of contents removed. corpus.zip holds raw/<author_slug>/<book_slug>.txt and manifest.csv. Built by scripts/fetch_corpus.py in https://github.com/MishkaSimakov/cinnamon-patterns."
}
EOF
ls -la "$STAGE"

unset HTTPS_PROXY HTTP_PROXY https_proxy http_proxy
cd "$ROOT"
# `datasets status` answers 403 while a new dataset is processing; `datasets files` does not
if uv run --quiet kaggle datasets files "$USER_/$SLUG" >/dev/null 2>&1; then
  uv run --quiet kaggle datasets version -p "$STAGE" -m "$MSG"
else
  uv run --quiet kaggle datasets create -p "$STAGE"
fi
uv run --quiet kaggle datasets status "$USER_/$SLUG" || true
