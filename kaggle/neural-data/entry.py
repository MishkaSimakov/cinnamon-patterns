"""Kernel cinnamon-neural-data (CPU): chunk, normalise, POS-tag and mask the corpus.

Bundle and run:
  python -m cinnamon.neural.bundle kaggle/neural-data
  scripts/kaggle_run.sh kaggle/neural-data <out_dir>
Outputs in /kaggle/working: chunks.jsonl.gz, meta.json, concentration.json.
"""

import os
import subprocess
import sys

SPACY_MODEL = ("https://github.com/explosion/spacy-models/releases/download/"
               "en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl")

try:
    import en_core_web_sm  # noqa: F401
except ImportError:
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "spacy>=3.8", SPACY_MODEL],
                   check=True)

from cinnamon.neural import data  # noqa: E402

src = os.environ["CINNAMON_SRC"]
data.main(["--split", os.path.join(src, "corpus/split.csv"), "--out", "/kaggle/working",
           "--n-process", str(os.cpu_count() or 4)])
