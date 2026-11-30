"""Kernel cinnamon-neural-attr (2x T4): attribute a trained checkpoint, sharded over GPUs.

Bundle and run:
  python -m cinnamon.neural.bundle kaggle/neural-attr
  scripts/kaggle_run.sh kaggle/neural-attr <out_dir> --pattern '^(?!.*ckpt)'
Reads ckpt.pt from the cinnamon-neural-train output (kernel_sources).
"""

from cinnamon.neural import runner

runner.main()
