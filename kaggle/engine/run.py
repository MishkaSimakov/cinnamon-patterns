"""Kaggle CPU kernel: run the bundled TypeScript engine (engine/dist/cinnamon.mjs) on the corpus.

Inputs (attached datasets, located by file name under /kaggle/input):
  manifest.csv + corpus/raw/...   dataset <user>/cinnamon-corpus
  cinnamon.mjs, split.csv,        dataset <user>/cinnamon-engine (staged by scripts/kaggle_engine_dataset.sh)
  engine-config.json              steps to run: {"steps": [{"name": ..., "args": [...]}, ...]}
Placeholders in args: {data} corpus root (dataset cinnamon-corpus), {data:NAME} corpus root of the
attached dataset NAME (e.g. cinnamon-corpus-mid), {split} split.csv, {out} /kaggle/working,
{tmp} scratch, {file:NAME} any attached input file by name (e.g. neural spans staged with the engine).
Node is downloaded from nodejs.org (enable_internet must be true).
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request
from pathlib import Path

NODE_VERSION = "v22.11.0"
W = Path("/kaggle/working")
TMP = Path("/kaggle/tmp")
TMP.mkdir(parents=True, exist_ok=True)
INP = Path("/kaggle/input")


def find(name):
    hits = sorted(INP.rglob(name))
    if not hits:
        sys.exit(f"missing input file {name}")
    return hits[0]


def corpus_root(name):
    """Directory holding manifest.csv inside the attached dataset `name`."""
    hits = sorted(p for p in INP.rglob("manifest.csv") if name in p.parts)
    if not hits:
        sys.exit(f"missing dataset {name}")
    return hits[0].parent


def node_binary():
    dest = TMP / "node"
    exe = dest / "bin" / "node"
    if exe.exists():
        return exe
    url = f"https://nodejs.org/dist/{NODE_VERSION}/node-{NODE_VERSION}-linux-x64.tar.xz"
    tar = TMP / "node.tar.xz"
    print("downloading", url, flush=True)
    urllib.request.urlretrieve(url, tar)
    with tarfile.open(tar) as t:
        t.extractall(TMP, filter="data")
    shutil.move(str(TMP / f"node-{NODE_VERSION}-linux-x64"), str(dest))
    return exe


def main():
    classic = sorted(p for p in INP.rglob("manifest.csv") if "cinnamon-corpus" in p.parts)
    manifest = classic[0] if classic else find("manifest.csv")
    bundle = find("cinnamon.mjs")
    split = find("split.csv")
    config = json.loads(find("engine-config.json").read_text())
    node = node_binary()
    print(subprocess.run([str(node), "--version"], capture_output=True, text=True).stdout, flush=True)
    subs = {"{data}": str(manifest.parent), "{split}": str(split), "{out}": str(W), "{tmp}": str(TMP)}
    t_all = time.time()
    status = {}
    for step in config["steps"]:
        args = [subs.get(a, a) for a in step["args"]]
        for k, v in subs.items():
            args = [a.replace(k, v) for a in args]
        args = [re.sub(r"\{data:([^}]+)\}", lambda m: str(corpus_root(m.group(1))), a) for a in args]
        # {file:NAME} → path of an attached input file called NAME
        args = [re.sub(r"\{file:([^}]+)\}", lambda m: str(find(m.group(1))), a) for a in args]
        heap = str(step.get("heap_mb", 20000))
        cmd = [str(node), f"--max-old-space-size={heap}", str(bundle), *args]
        print(f"\n=== {step['name']}: {' '.join(cmd)}", flush=True)
        t0 = time.time()
        log = open(W / f"{step['name']}.txt", "w")
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        for line in p.stdout:
            print(line, end="", flush=True)
            log.write(line)
        p.wait()
        log.close()
        status[step["name"]] = {"rc": p.returncode, "seconds": round(time.time() - t0, 1)}
        print(f"=== {step['name']} rc={p.returncode} in {time.time() - t0:.0f} s", flush=True)
        if p.returncode != 0 and step.get("required", True):
            break
    status["total_seconds"] = round(time.time() - t_all, 1)
    (W / "status.json").write_text(json.dumps(status, indent=2))
    print(json.dumps(status, indent=2))


if __name__ == "__main__":
    os.environ.setdefault("UV_THREADPOOL_SIZE", "4")
    main()
