"""Kernel cinnamon-neural-train (2x T4): train the variants of runs.json, one queue per GPU.

Bundle and run:
  python -m cinnamon.neural.bundle kaggle/neural-train
  scripts/kaggle_run.sh kaggle/neural-train <out_dir> --pattern '^(?!.*ckpt)'
Checkpoints stay in the kernel output for kaggle/neural-attr.
"""

from cinnamon.neural import runner

runner.main()
