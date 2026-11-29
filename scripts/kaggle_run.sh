#!/usr/bin/env bash
# Push a Kaggle kernel directory, wait for the run to finish, download its outputs.
#
# Usage:
#   scripts/kaggle_run.sh <kernel_dir> <out_dir> [--accelerator NvidiaTeslaT4] [--timeout SEC]
#                         [--poll SEC] [--no-push] [--pattern REGEX]
#
#   <kernel_dir>  directory with kernel-metadata.json and the code file (e.g. kaggle/smoke)
#   <out_dir>     local directory for the outputs and the run log; keep it outside the repo
#                 or under runs/ (git-ignored). Test-run outputs are never committed.
#   --accelerator override machine_shape (NvidiaTeslaT4 = 2x T4; P100 is retired on Kaggle)
#   --timeout     limit the kernel run time in seconds (Kaggle's own cap still applies)
#   --poll        seconds between status checks (default 30)
#   --no-push     skip the push; only wait for the latest version and download its outputs
#   --pattern     download only output files whose name matches REGEX (kaggle --file-pattern),
#                 e.g. '^(?!.*ckpt)' to skip model checkpoints
#
# Example:
#   scripts/kaggle_run.sh kaggle/smoke /tmp/kaggle-smoke-out
#
# Kaggle facts (checked 2026-11-29 with kaggle CLI 2.2.5):
#   - machine_shape "NvidiaTeslaT4" gives 2x Tesla T4 (15 GB each); P100 is retired and falls
#     back to T4. Image: Python 3.13, torch 2.11 (CUDA 13), transformers 5.20, 4 CPUs.
#   - enable_internet false is fine for corpus work; set it true to pip install or download
#     models from the Hub.
#   - attached datasets mount at /kaggle/input/datasets/<owner>/<slug>/; outputs are whatever
#     the kernel writes to /kaggle/working/.
#   - GPU quota is 30 h/week, resetting Saturdays 00:00 UTC: check with `uv run kaggle quota`.
#     Kaggle documents a 12 h cap per session (not tested here); pass --timeout for less.
#   - "kernels status" prints 'has status "KernelWorkerStatus.COMPLETE"' (or ERROR/CANCEL...).
#
# Auth: the kaggle CLI (uv dev dependency) reads ~/.kaggle/access_token. Calls go through the
# corporate proxy first; set KAGGLE_DIRECT=1 to strip the proxy variables for this script
# (use it if a call hangs: large pushes through the proxy break).
# Exit status: 0 when the kernel completed, 1 on error/cancel, 2 on usage errors.
set -euo pipefail

usage() { sed -n '2,35p' "$0"; exit 2; }
[[ $# -ge 2 ]] || usage
KDIR=$1; OUT=$2; shift 2
ACC=""; TIMEOUT=""; POLL=30; PUSH=1; PAT=""
while [[ $# -gt 0 ]]; do
  case $1 in
    --accelerator) ACC=$2; shift 2 ;;
    --timeout) TIMEOUT=$2; shift 2 ;;
    --poll) POLL=$2; shift 2 ;;
    --no-push) PUSH=0; shift ;;
    --pattern) PAT=$2; shift 2 ;;
    *) usage ;;
  esac
done
[[ -f $KDIR/kernel-metadata.json ]] || { echo "no kernel-metadata.json in $KDIR" >&2; exit 2; }

ROOT=$(cd "$(dirname "$0")/.." && pwd)
if [[ ${KAGGLE_DIRECT:-0} == 1 ]]; then
  unset HTTPS_PROXY HTTP_PROXY https_proxy http_proxy
fi
kg() { (cd "$ROOT" && uv run --quiet kaggle "$@"); }

SLUG=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$KDIR/kernel-metadata.json")
mkdir -p "$OUT"
KDIR_ABS=$(cd "$KDIR" && pwd)
OUT_ABS=$(cd "$OUT" && pwd)

if [[ $PUSH == 1 ]]; then
  args=(kernels push -p "$KDIR_ABS")
  [[ -n $ACC ]] && args+=(--accelerator "$ACC")
  [[ -n $TIMEOUT ]] && args+=(--timeout "$TIMEOUT")
  echo "[$(date +%T)] pushing $SLUG"
  kg "${args[@]}"
  sleep 10
fi

start=$(date +%s)
while true; do
  st=$(kg kernels status "$SLUG" 2>&1 || true)
  el=$(( $(date +%s) - start ))
  echo "[$(date +%T)] +${el}s $st"
  # e.g. 'owner/slug has status "KernelWorkerStatus.COMPLETE"'; other text = transient failure
  if [[ $st == *"has status"* ]]; then
    s=$(tr '[:lower:]' '[:upper:]' <<<"${st##*has status}")
    case $s in
      *COMPLETE*) status=complete; break ;;
      *ERROR*|*CANCEL*|*FAIL*) status=error; break ;;
    esac
  fi
  sleep "$POLL"
done

echo "[$(date +%T)] downloading outputs to $OUT_ABS"
kg kernels output "$SLUG" -p "$OUT_ABS" -o ${PAT:+--file-pattern "$PAT"} || echo "output download failed" >&2
ls -la "$OUT_ABS"
log=$(ls "$OUT_ABS"/*.log 2>/dev/null | head -1 || true)
if [[ -n $log ]]; then
  echo "--- tail of $log"
  python3 - "$log" <<'EOF'
import json, sys
raw = open(sys.argv[1]).read()
try:
    lines = "".join(e.get("data", "") for e in json.loads(raw)).splitlines()
except Exception:
    lines = raw.splitlines()
print("\n".join(lines[-40:]))
EOF
fi
[[ $status == complete ]]
