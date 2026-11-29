"""Smoke kernel: GPU, library versions and the attached cinnamon corpus."""

import json
import os
import subprocess
import sys
from pathlib import Path

print("python", sys.version)
print(subprocess.run(["nvidia-smi"], capture_output=True, text=True).stdout or "no nvidia-smi")

import torch  # noqa: E402
import transformers  # noqa: E402

print("torch", torch.__version__, "cuda", torch.cuda.is_available(),
      torch.cuda.get_device_name(0) if torch.cuda.is_available() else "-")
print("transformers", transformers.__version__)

root = Path("/kaggle/input")
files = [p for p in root.rglob("*") if p.is_file()]
txt = [p for p in files if p.suffix == ".txt"]
manifest = next((p for p in files if p.name == "manifest.csv"), None)
print("input files", len(files), "txt files", len(txt), "manifest", manifest)
for d in sorted({p.parent for p in txt})[:3]:
    print("  e.g.", d)

out = {
    "cuda": torch.cuda.is_available(),
    "device": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None,
    "torch": torch.__version__,
    "transformers": transformers.__version__,
    "n_files": len(files),
    "n_txt": len(txt),
    "manifest": str(manifest),
    "cpu_count": os.cpu_count(),
}
Path("/kaggle/working/smoke.json").write_text(json.dumps(out, indent=2))
print(json.dumps(out, indent=2))
