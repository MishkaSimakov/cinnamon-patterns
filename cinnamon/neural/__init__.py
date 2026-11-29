"""Neural branch: a book-adversarial author classifier whose attributions propose spans.

Pipeline (all GPU work runs as Kaggle kernels, see kaggle/neural-*/):
  data.py      chunk the corpus (300 words), normalise transcription conventions (textnorm.py),
               POS-tag with spaCy, mark content words for masking; CPU kernel neural-data
  train.py     fine-tune roberta-base on 22 target authors + background in four variants
               (plain, adv = gradient-reversal book head, adv_mask = adv on content-masked
               text, mask = masking only), evaluate on held-out books, probe book identity on
               frozen features, integrated gradients on held-out chunks; GPU kernel neural-train
  spans.py     local post-processing: spans with raw-file character offsets, per-author
               aggregates of top-attributed words/bigrams, Fremen leakage of attributions
  bundle.py    pack this package and a kernel's entry.py into one Kaggle script

torch, transformers, spaCy and scikit-learn come with the Kaggle image and are not project
dependencies; spans.py and textnorm.py need only the standard library.
"""
