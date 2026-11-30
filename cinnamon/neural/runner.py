"""Run train.py jobs on Kaggle, one queue per GPU (used by kaggle/neural-train and -attr).

runs.json (bundled next to the sources) = {"queues": [[run, ...], [run, ...]]}; queue i runs
on GPU i, its runs one after another. A run is
  {"name": "...", "variant": "plain|adv|adv_mask|mask", "args": [...],
   "init_from": "<run name>"}            # optional: load <run name>/ckpt.pt from /kaggle/input
and writes to /kaggle/working/<name>/ (see train.py).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path


def find_ckpt(run_name: str) -> str:
    for p in Path("/kaggle/input").rglob("ckpt.pt"):
        if p.parent.name == run_name:
            return str(p)
    raise FileNotFoundError(f"no {run_name}/ckpt.pt under /kaggle/input")


def main() -> None:
    src = os.environ["CINNAMON_SRC"]
    runs = json.loads(Path(src, "runs.json").read_text())
    data_dir = next(Path("/kaggle/input").rglob("chunks.jsonl.gz")).parent
    print("data", data_dir, flush=True)
    t0 = time.time()

    def queue(gpu: int, items: list[dict]) -> None:
        for r in items:
            out = Path("/kaggle/working", r["name"])
            out.mkdir(parents=True, exist_ok=True)
            cmd = [sys.executable, "-m", "cinnamon.neural.train", "--data", str(data_dir),
                   "--out", str(out), "--variant", r["variant"], *r.get("args", [])]
            if r.get("init_from"):
                cmd += ["--init-ckpt", find_ckpt(r["init_from"])]
            env = dict(os.environ, CUDA_VISIBLE_DEVICES=str(gpu), TOKENIZERS_PARALLELISM="false")
            print(f"[gpu{gpu} +{time.time() - t0:.0f}s] start {r['name']}: {' '.join(cmd)}",
                  flush=True)
            with open(out / "stdout.txt", "w") as f:
                p = subprocess.Popen(cmd, env=env, stdout=subprocess.PIPE,
                                     stderr=subprocess.STDOUT, text=True)
                for line in p.stdout:
                    f.write(line)
                    if "Warning" not in line:
                        print(f"[{r['name']}] {line}", end="", flush=True)
                p.wait()
            print(f"[gpu{gpu} +{time.time() - t0:.0f}s] done {r['name']} rc={p.returncode}",
                  flush=True)

    threads = [threading.Thread(target=queue, args=(i, q)) for i, q in enumerate(runs["queues"])]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    print(f"all done in {time.time() - t0:.0f}s", flush=True)
