# The neural experiment

**Question.** Can a transformer trained to recognise authors, and prevented from recognising books,
point at cinnamon expressions the statistical engine misses?

**Answer.** Partly. With content masking plus a book adversary it becomes a good cross-series
author model, and its attributions are recognisably stylistic. But it proposes almost no
expressions that the statistical engine does not already rank. It stays a documented experiment,
not part of the site.

Code: `cinnamon/neural/` (data, training, attribution, spans, report) and the Kaggle kernels
`kaggle/neural-data`, `kaggle/neural-train` and `kaggle/neural-attr`. Measured results are wrapped
in HTML comment markers named `num` in the source.

## Setup

**Data** (`kaggle/neural-data`, CPU):

- Texts are cut into non-overlapping 300-word chunks, about 400 RoBERTa subwords.
- **Train**: up to 480 chunks per author, spread evenly over that author's train books. That gives
  <!-- num -->10,503<!-- /num --> target chunks plus <!-- num -->972<!-- /num --> background chunks
  (6 per background train book).
- **Probe**: <!-- num -->2,836<!-- /num --> held-out chunks of the train books, never trained on.
- **Test**: <!-- num -->2,766<!-- /num --> chunks from the test books of `corpus/split.csv` (40 per
  book) and <!-- num -->544<!-- /num --> background chunks from 68 books by unseen authors.
- **Series transfer**: four series authors train on one series only. Burroughs trains on Barsoom,
  Baum on Oz, Doyle on Holmes and Trollope on Barsetshire. Their other train-split books (16 books,
  <!-- num -->640<!-- /num --> chunks) form the transfer set.

**Typography normalisation.** Gutenberg editions differ in quotes, dashes (`--` or `—`),
`_italics_`, `[1]` footnote marks, `* * *` breaks and line wraps. Of the 463 books, 290 use `--`,
187 use `—` and 136 use underscores: an edition shortcut, the Fremen case in typography.
`textnorm.py` normalises all of these and keeps a map back to raw character offsets. The
statistical engine adopted the same normalisation.

**Labels.** One 23-way softmax: 22 target authors plus "background". The background class makes
"author vs general English" part of the decision, and one shared model is much cheaper than 22
binary ones.

**Model.** `FacebookAI/roberta-base`, mean-pooled, fp16 on a T4 GPU. Its byte-level BPE keeps case,
punctuation and whitespace, which punctuation habits need. 3 epochs, batch 16, learning rate 3e-5
(heads 1e-3), class-weighted cross-entropy.

**Variants.**

| variant | what |
|---|---|
| `plain` | the classifier alone |
| `adv` | plus a gradient-reversal (DANN) head that predicts the book *among the true author's train books*. It removes within-author book identity, not author identity; λ ramps to 1 |
| `mask` | content masking without the adversary: proper nouns become `PROPN`, words outside the 2000 most frequent background words become their UPOS tag, numbers become `NUM` (<!-- num -->15.9 %<!-- /num --> of tokens) |
| `adv_mask` | adversary on masked text |

**Book-ID probe.** A logistic regression with 5-fold cross-validation on frozen pooled features,
within each author, books balanced. It runs on probe chunks of train books (chance 15.8 %) and on
test-book chunks (chance 32.6 %). The untrained RoBERTa is the reference.

**Attribution.** Integrated Gradients on the word embeddings: `<pad>` baseline, 40 steps, target
log p(true author), subwords summed to words. Attention weights are not attributions, so they are
not used. Faithfulness check: masking the top 10 % attributed words costs
<!-- num -->1.4–1.8<!-- /num --> nats of log p(author), against <!-- num -->0.3–0.5<!-- /num --> for
10 % random words on the masked models.

**Leakage.** A word is "Fremen" when it is a proper noun or concentrated in one book or series of
the author: its largest per-book (or per-series) share of the rate is above 0.5 + 0.5/n, with at
least 10 occurrences. Leakage is the share of each chunk's top 10 attributed words that are Fremen
*and visible to the model* (a masked name is visible only as `PROPN`).

## Results (seed 13, test books)

Accuracy in %. Book-level accuracy averages chunk log-probabilities over a book.

| variant | target chunk | macro-F1 | target book | background chunk | transfer chunk | transfer book | unseen-series books |
|---|---|---|---|---|---|---|---|
| plain | <!-- num -->63.1<!-- /num --> | <!-- num -->66.8<!-- /num --> | <!-- num -->78.6<!-- /num --> | <!-- num -->64.3<!-- /num --> | <!-- num -->44.1<!-- /num --> | <!-- num -->62.5<!-- /num --> | <!-- num -->63.3<!-- /num --> |
| adv | <!-- num -->59.5<!-- /num --> | <!-- num -->61.2<!-- /num --> | <!-- num -->77.1<!-- /num --> | <!-- num -->53.7<!-- /num --> | <!-- num -->29.2<!-- /num --> | <!-- num -->56.2<!-- /num --> | <!-- num -->63.3<!-- /num --> |
| mask | <!-- num -->75.4<!-- /num --> | <!-- num -->71.9<!-- /num --> | <!-- num -->94.3<!-- /num --> | <!-- num -->36.2<!-- /num --> | <!-- num -->75.8<!-- /num --> | <!-- num -->93.8<!-- /num --> | <!-- num -->86.7<!-- /num --> |
| **adv_mask** | **<!-- num -->75.3<!-- /num -->** | <!-- num -->70.8<!-- /num --> | **<!-- num -->97.1<!-- /num -->** | <!-- num -->32.0<!-- /num --> | **<!-- num -->79.8<!-- /num -->** | **<!-- num -->100.0<!-- /num -->** | **<!-- num -->96.7<!-- /num -->** |

Series transfer per author, chunk accuracy after training on one series:

| author (train series) | plain | adv | mask | adv_mask |
|---|---|---|---|---|
| Burroughs (Barsoom) | <!-- num -->31<!-- /num --> | <!-- num -->14<!-- /num --> | <!-- num -->59<!-- /num --> | **<!-- num -->68<!-- /num -->** |
| Doyle (Holmes) | <!-- num -->31<!-- /num --> | <!-- num -->12<!-- /num --> | <!-- num -->62<!-- /num --> | **<!-- num -->75<!-- /num -->** |
| Baum (Oz) | <!-- num -->42<!-- /num --> | <!-- num -->31<!-- /num --> | **<!-- num -->93<!-- /num -->** | <!-- num -->91<!-- /num --> |
| Trollope (Barsetshire) | <!-- num -->87<!-- /num --> | <!-- num -->73<!-- /num --> | **<!-- num -->99<!-- /num -->** | <!-- num -->92<!-- /num --> |

### Book-ID probe

| features | train-book probe (chance 15.8) | kappa | test-book probe (chance 32.6) | kappa |
|---|---|---|---|---|
| untrained roberta-base | <!-- num -->69.5<!-- /num --> | <!-- num -->0.64<!-- /num --> | <!-- num -->87.2<!-- /num --> | <!-- num -->0.81<!-- /num --> |
| plain | <!-- num -->82.8<!-- /num --> | <!-- num -->0.80<!-- /num --> | <!-- num -->92.4<!-- /num --> | <!-- num -->0.89<!-- /num --> |
| adv | <!-- num -->71.5<!-- /num --> | <!-- num -->0.66<!-- /num --> | <!-- num -->86.9<!-- /num --> | <!-- num -->0.81<!-- /num --> |
| mask | <!-- num -->60.7<!-- /num --> | <!-- num -->0.53<!-- /num --> | <!-- num -->80.4<!-- /num --> | <!-- num -->0.71<!-- /num --> |
| **adv_mask** | **<!-- num -->46.1<!-- /num -->** | **<!-- num -->0.36<!-- /num -->** | **<!-- num -->71.9<!-- /num -->** | **<!-- num -->0.58<!-- /num -->** |

Kappa = (accuracy − chance) / (1 − chance).

### Leakage

Share of the top 10 attributed words per chunk (<!-- num -->1,716<!-- /num --> test and transfer
chunks per variant):

| variant | Fremen visible to the model | of which proper nouns | base rate among all words | punctuation share |
|---|---|---|---|---|
| plain | **<!-- num -->27.1 %<!-- /num -->** | <!-- num -->24.1 %<!-- /num --> | <!-- num -->5.7 %<!-- /num --> | <!-- num -->21.8 %<!-- /num --> |
| adv | **<!-- num -->33.2 %<!-- /num -->** | <!-- num -->30.3 %<!-- /num --> | <!-- num -->5.7 %<!-- /num --> | <!-- num -->19.7 %<!-- /num --> |
| mask | <!-- num -->0.9 %<!-- /num --> | (masked) | <!-- num -->0.4 %<!-- /num --> | <!-- num -->28.3 %<!-- /num --> |
| adv_mask | <!-- num -->0.8 %<!-- /num --> | (masked) | <!-- num -->0.4 %<!-- /num --> | <!-- num -->30.4 %<!-- /num --> |

Over all <!-- num -->6,242<!-- /num --> held-out chunks, adv_mask stays at
<!-- num -->0.8 %<!-- /num --> (transfer chunks <!-- num -->1.2 %<!-- /num -->).

### Replication

A second seed (2) and a stronger adversary (λ = 3, seed 13):

| variant | target chunk | target book | transfer chunk | unseen-series books | probe kappa (train / test books) | Fremen visible |
|---|---|---|---|---|---|---|
| plain s13 / s2 | <!-- num -->63.1 / 59.5<!-- /num --> | <!-- num -->78.6 / 74.3<!-- /num --> | <!-- num -->44.1 / 33.9<!-- /num --> | <!-- num -->63.3 / 53.3<!-- /num --> | <!-- num -->0.80 / 0.89<!-- /num -->; <!-- num -->0.82 / 0.89<!-- /num --> | <!-- num -->27.1 / 27.9<!-- /num --> |
| adv s13 / s2 | <!-- num -->59.5 / 58.7<!-- /num --> | <!-- num -->77.1 / 82.9<!-- /num --> | <!-- num -->29.2 / 34.5<!-- /num --> | <!-- num -->63.3 / 73.3<!-- /num --> | <!-- num -->0.66 / 0.81<!-- /num -->; <!-- num -->0.73 / 0.81<!-- /num --> | <!-- num -->33.2 / 31.6<!-- /num --> |
| mask s13 / s2 | <!-- num -->75.4 / 75.8<!-- /num --> | <!-- num -->94.3 / 94.3<!-- /num --> | <!-- num -->75.8 / 77.8<!-- /num --> | <!-- num -->86.7 / 86.7<!-- /num --> | <!-- num -->0.53 / 0.71<!-- /num -->; <!-- num -->0.53 / 0.71<!-- /num --> | <!-- num -->0.9 / 0.8<!-- /num --> |
| adv_mask s13 / s2 | <!-- num -->75.3 / 74.7<!-- /num --> | <!-- num -->97.1 / 94.3<!-- /num --> | <!-- num -->79.8 / 81.6<!-- /num --> | <!-- num -->96.7 / 93.3<!-- /num --> | <!-- num -->0.36 / 0.58<!-- /num -->; <!-- num -->0.37 / 0.58<!-- /num --> | <!-- num -->0.8 / 0.8<!-- /num --> |
| adv λ = 3 | <!-- num -->62.1<!-- /num --> | <!-- num -->92.9<!-- /num --> | <!-- num -->34.1<!-- /num --> | <!-- num -->73.3<!-- /num --> | <!-- num -->0.71 / 0.77<!-- /num --> | <!-- num -->32.4<!-- /num --> |
| adv_mask λ = 3 | <!-- num -->71.9<!-- /num --> | <!-- num -->97.1<!-- /num --> | <!-- num -->71.2<!-- /num --> | <!-- num -->100.0<!-- /num --> | <!-- num -->0.38 / 0.55<!-- /num --> | <!-- num -->1.0<!-- /num --> |

In the probe column, the seed-13 pair comes first and the seed-2 pair second, each as train-book /
test-book kappa.

What replicates:

- Masking gains <!-- num -->12–16<!-- /num --> points of held-out chunk accuracy and
  <!-- num -->35–45<!-- /num --> points of series transfer.
- adv_mask has the lowest book-ID probe in both seeds, and beats mask on transfer in both seeds.
- The adversary *without* masking raises name reliance in every run.

What does not replicate: "the adversary alone hurts transfer" depends on the seed. Tripling λ
removes no more book identity and costs accuracy: the adversary saturates.

## What the numbers say

1. **Names are the shortcut, and they hurt generalisation.** The plain model's top attributions
   are <!-- num -->27 %<!-- /num --> names and series words (Tarzan, Dorothy, Cap'n Bill, Arkham),
   five times their base rate. Masking alone raises held-out book accuracy from
   <!-- num -->79 %<!-- /num --> to <!-- num -->94 %<!-- /num --> and series transfer from
   <!-- num -->44 %<!-- /num --> to <!-- num -->76 %<!-- /num -->. Names from the train books don't
   recur in new books, so a name-reliant model is just a worse author model.
2. **The book adversary alone does not fix the Fremen case.** It removes some book identity (probe
   kappa back to about the untrained level), but names and series words among the top attributions
   *rise* from <!-- num -->27–28 %<!-- /num --> to <!-- num -->32–33 %<!-- /num -->, and transfer
   does not improve. Within one training series, what all its books share *is* the series
   vocabulary, so invariance across the four Barsoom books keeps exactly the Fremen features. A
   series is a confounder above the book, which a book adversary cannot see. A series-level
   adversary would need several series per author in training, which most authors here lack.
3. **Adversary plus masking is the best combination**, with the lowest probe kappa and the best
   transfer. Book identity is still well above chance (<!-- num -->46 %<!-- /num --> against
   15.8 %): as Elazar & Goldberg (2018) found, the online adversary is fooled while a post-hoc
   probe still recovers the books.
4. **Cost.** Masked models call more unseen background books an author (background chunk accuracy
   <!-- num -->32–36 %<!-- /num --> against <!-- num -->64 %<!-- /num --> for plain). Without
   content words, "some other 19th-century novelist" looks like one of the 22.

What adv_mask attends to is recognisably stylistic and recurs across most of each author's books:
Melville's *thus*, *sometimes*, *nevertheless* and the parenthetical `, who ,`; James's semicolons,
*after all*, *somehow*; Twain's `says :` dialogue frame; Baum's `" replied the NOUN` tags; Hardy's
*'tis*; Conrad's ellipses and *as if*; Trollope's *therefore* and *till*. Genre vocabulary used in
every book survives masking (Zane Grey *trail, horses, valley*). Spans are short: median 3 words,
and <!-- num -->74 %<!-- /num --> have 1–3 words. Integrated Gradients over a pooled classifier
rewards dense local cues, not gapped templates.

## Verdict: verified against the statistical engine

The engine checked the model's attributions in two ways, using
<!-- num -->18,726<!-- /num --> attributed spans from adv_mask over all held-out chunks.

- **Attention support.** For each reported pattern, its occurrences inside attributed chunks are
  compared with the overlap expected for random placement. The median enrichment of the cinnamon
  top 30 is <!-- num -->0.25<!-- /num --> (0 for <!-- num -->19<!-- /num --> of 22 authors). For the
  fingerprint top 20 it is <!-- num -->0.97<!-- /num -->, about chance. Cinnamon expressions are
  mostly built on rare words, which the masked model sees only as `NOUN` or `ADJ`.
- **Proposals.** The 40 lattice patterns most enriched in spans per author (at least 8 hits in at
  least 3 books) were scored with the cinnamon floors and a robust lift of at least ×2.
  <!-- num -->94<!-- /num --> of <!-- num -->880<!-- /num --> pass. The failures are dialogue
  mechanics with a low lift (`, "`, `replied`). The ones that pass are frequent function-word and
  punctuation habits with ×2–5 lift that the fingerprint already ranks: Doyle and Burroughs
  *upon*, Conrad *as if*, Hawthorne `, indeed,`, Trollope `, — that`.

So the neural branch is an independent confirmation that *upon*, *as if*, `, indeed,` and
`, — that` are what a classifier uses. It is not a source of new expressions, because content
masking hides exactly the rare words cinnamon lists are made of. The site shows attention support
only as a muted note on expanded gallery patterns.

## Cost

About <!-- num -->3.5<!-- /num --> Kaggle GPU-hours on 2×T4 for everything: about 16 minutes of
training per variant, and 0.6 s per chunk for Integrated Gradients with 40 steps.

## Reproduce

The kernels read the corpus dataset uploaded by `scripts/kaggle_upload_corpus.sh` (see the main
README). Each kernel is bundled into one script first. `OUT` is a local directory outside the repo
(or under the git-ignored `runs/`).

```sh
uv run python -m cinnamon.neural.bundle kaggle/neural-data
scripts/kaggle_run.sh kaggle/neural-data OUT/data
uv run python -m cinnamon.neural.bundle kaggle/neural-train
scripts/kaggle_run.sh kaggle/neural-train OUT/full1 --pattern '^(?!.*ckpt)'
uv run python -m cinnamon.neural.bundle kaggle/neural-attr
scripts/kaggle_run.sh kaggle/neural-attr OUT/attr1 --pattern '^(?!.*ckpt)'
uv run python -m cinnamon.neural.bundle kaggle/neural-train --runs kaggle/neural-train/runs-seeds.json
scripts/kaggle_run.sh kaggle/neural-train OUT/seeds --pattern '^(?!.*ckpt)'
uv run python -m cinnamon.neural.spans --runs OUT/full1/{plain,adv,mask,adv_mask} --data OUT/data --raw data --out OUT/spans
uv run python -m cinnamon.neural.report --runs OUT/full1/{plain,adv,mask,adv_mask} --leakage OUT/spans/leakage.json
```

`neural-attr` reads `adv_mask/ckpt.pt` from the *latest* `neural-train` output. Run the seed
replication after the attribution kernel, or rerun the main training first.

The engine side (attention support and proposals) runs in the `reports` step of
`kaggle/engine/configs/v6.json`, which passes the spans and the chunk index with `--spans` and
`--chunk-index`.
