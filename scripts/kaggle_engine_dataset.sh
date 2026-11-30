#!/usr/bin/env bash
# Stage the bundled engine as the private Kaggle dataset <user>/cinnamon-engine and wait until
# Kaggle has processed it. The kernel kaggle/engine runs the steps of the given config.
#
# Usage:
#   scripts/kaggle_engine_dataset.sh <engine-config.json> [--user mishasimakov] [--message "..."]
#                                    [--extra FILE]...   (more inputs, e.g. neural spans)
#
# Contents: engine/dist/cinnamon.mjs (rebuilt here), corpus/split.csv, engine-config.json.
# Staged under runs/kaggle-engine-ds/ (git-ignored). Uploads go direct, without the proxy.
set -euo pipefail

[[ $# -ge 1 ]] || { sed -n '2,10p' "$0"; exit 2; }
CONFIG=$1; shift
USER_=mishasimakov; MSG="engine update"; EXTRA=()
while [[ $# -gt 0 ]]; do
  case $1 in
    --user) USER_=$2; shift 2 ;;
    --message) MSG=$2; shift 2 ;;
    --extra) EXTRA+=("$2"); shift 2 ;;
    *) sed -n '2,10p' "$0"; exit 2 ;;
  esac
done

ROOT=$(cd "$(dirname "$0")/.." && pwd)
STAGE=$ROOT/runs/kaggle-engine-ds
rm -rf "$STAGE"; mkdir -p "$STAGE"
node "$ROOT/engine/scripts/bundle.mjs"
cp "$ROOT/engine/dist/cinnamon.mjs" "$ROOT/corpus/split.csv" "$STAGE/"
cp "$CONFIG" "$STAGE/engine-config.json"
for f in "${EXTRA[@]}"; do cp "$f" "$STAGE/"; done
cat > "$STAGE/dataset-metadata.json" <<EOF
{"title": "cinnamon-engine", "id": "$USER_/cinnamon-engine", "licenses": [{"name": "MIT"}]}
EOF
unset HTTPS_PROXY HTTP_PROXY https_proxy http_proxy
kg() { (cd "$ROOT" && uv run --quiet kaggle "$@"); }
if kg datasets status "$USER_/cinnamon-engine" >/dev/null 2>&1; then
  kg datasets version -p "$STAGE" -m "$MSG" -q
else
  kg datasets create -p "$STAGE" -q
fi
for _ in $(seq 1 60); do
  st=$(kg datasets status "$USER_/cinnamon-engine" 2>&1 || true)
  echo "status: $st"
  [[ $st == *ready* ]] && exit 0
  sleep 10
done
echo "dataset not ready after 10 min" >&2
exit 1
