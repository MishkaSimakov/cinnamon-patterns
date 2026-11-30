# cinnamon-patterns

**Trollope's favourite expression is *at the present moment*.** It appears in all 11 of his books
in the corpus, and in at least 80 % of them it is <!-- num -->×11.8<!-- /num --> as frequent as
in a background of 162 other Gutenberg books (<!-- num -->×25.7<!-- /num --> pooled over all his
books):

> At the present moment he had something under thirty shillings in his pocket. (*Can You Forgive Her?*)

**H. G. Wells writes *ever and again*** in 10 of 11 books, pooled at least <!-- num -->×181<!-- /num -->
the background rate: "Ever and again some novel shape in vivid colour obtruded." (*The First Men in
the Moon*). Edgar Rice Burroughs never spends the rest of the day. He spends *the balance of* it
(<!-- num -->×41.7<!-- /num --> pooled, 14/14 books): "Thus passed the balance of the afternoon."

These are **cinnamon expressions**: words, phrases, gapped templates and punctuation habits that an
author uses far more than general English does, in every book rather than in one series.

- **Gallery:** precomputed lists, with example fragments, for 22 classic authors:
  https://mishkasimakov.github.io/cinnamon-patterns/
- **Analyse your own books** in the browser (nothing is uploaded; 12 Conan Doyle novels take
  about <!-- num -->25 s<!-- /num -->): https://mishkasimakov.github.io/cinnamon-patterns/#/analyze
- **Method in detail:** [docs/algorithm.md](docs/algorithm.md). **Neural experiment:**
  [docs/neural.md](docs/neural.md).

## The idea

Ben Blatt's *Nabokov's Favorite Word Is Mauve* (2017) calls an author's statistically favourite
words "cinnamon words": words the author uses much more often than the language on average
(Nabokov's *mauve*). Reading an author, you often feel that something keeps coming back without
being able to say what. A list of single words rarely captures that feeling. A construction such as
*not X, but Y*, *it may be VERB that* or an inverted dialogue tag (*declared the Glass Cat*) often
does. So this project generalises cinnamon words to **cinnamon expressions**: any countable
construction, including discontinuous ones and ones with a part-of-speech slot. Each expression
comes with fragments from the books, so you can see what repeats.

**The Fremen case.** "Fremen" is very frequent in Frank Herbert, but only because of the Dune
books. A word that is frequent because of one book or one series is that book's vocabulary, not the
author's habit, and it should not count. A plain frequency ratio fails here. Mined on the Barsoom
books alone, its top ten for Burroughs is the series: *tars, sword, pits, red men, plaza, hordes,
warriors…*

**Membership inference.** The criterion is easiest to state as a membership-inference attack.
Imagine an attacker who sees an unseen passage and must say whether it was written by this author
or comes from general English. A good feature makes that attack succeed. The same attack should
also fail at telling the author's own books apart, because a feature that identifies *which* book a
passage comes from is a Fremen feature. The scores below implement both sides: a lift that must
hold in nearly every book, and a penalty for features that separate the author's books.

## How it works

The engine is one TypeScript implementation, used by the Node CLI, the Kaggle experiments and the
browser.

1. **Pattern families.** Each text is tokenised and POS-tagged with
   [wink-nlp](https://github.com/winkjs/wink-nlp). From each sentence the engine emits five
   families of patterns:
   - **W**: single words and punctuation marks (*immobility*, `;`);
   - **L**: literal 2- to 4-grams (*at the present moment*);
   - **A**: abstract 2- to 5-grams, where content words become their POS tag (`it may be VERB that`);
   - **G**: gapped templates `X … Y` with function-word anchors and a gap of 1–4 tokens (*not … but*,
     *as … as*);
   - **S**: sentence-length bins.

   Proper names are excluded.
2. **Background model.** The same lattice is counted over 162 background novels by other authors
   (<!-- num -->18.3M<!-- /num --> tokens). The model stores, per pattern, its total count, the
   number of books and of 2000-token chunks that contain it, and negative-binomial shapes for its
   variation between books and chunks: <!-- num -->1,187,888<!-- /num --> patterns,
   <!-- num -->7.90 MB<!-- /num --> gzipped. The browser loads the same file.
3. **Cinnamon score** (the display ranking). For each pattern and each of the author's books b, the
   engine computes a per-book log lift against a cautious (90 % upper) estimate of the background
   rate, with a pseudo-count of ½ on both sides. The score is the **20th percentile of the per-book
   lifts**, so it is the lift that about 80 % of the books reach, minus a penalty for how well the
   pattern separates the author's books (Kruskal–Wallis ε² over chunks). **Floors:** the pattern
   must occur in at least 75 % of the books, and its median per-book rate must be at least 3 per
   100k words. A series word usually fails the floor, the percentile or both.
4. **Fingerprint score** (the attribution ranking). A membership-inference score in the strict
   sense: how well the pattern's counts separate the author's chunks and books from background
   ones, using the background's negative-binomial distribution, minus the same
   within-author penalty. It favours frequent function-word habits, which detect an author well but
   look dull in a list, so the site shows it as a toggle.
5. **Redundancy and maximal templates.** Patterns that are explained by a sub-pattern, or whose
   matches overlap, are merged into one cluster. The cluster head is then grown greedily into its
   most specific template that keeps most of the matches and does not lower the score: `rate`,
   `at any` and `at any … not` all show up as *at the present moment* or *at any rate*. Each slot
   and gap lists its most frequent fillers: Trollope's `it may be VERB that` is filled by
   *said, presumed, imagined, remembered, supposed*.
6. **Fragments.** Each expression comes with example sentences drawn round-robin from the books,
   with the match highlighted.

## Results

The corpus is 463 Project Gutenberg books: 233 by 22 target authors and 230 by other authors as
background. A fixed split (`corpus/split.csv`) holds out about 30 % of each target author's books,
and 30 % of the background authors.

### Evaluation

Each ranking's top 30 patterns are used as an untrained detector: an unseen passage scores the mean
negative-binomial z-score of those patterns' counts. The table gives the AUC on 1000-token chunks
of the author's unseen books against background and other authors' unseen books.

- **Held-out**: mined on the author's train books, tested on their test books.
- **Series transfer**: mined on one series (Barsoom, Oz, Holmes, Barsetshire, Cthulhu, Tom Sawyer),
  tested on the author's other books.
- **Leakage**: share of the top 30 that is a name, has more than half its occurrences in one book,
  or more than half its rate mass in one series.

| ranking | held-out AUC | worst book | 5000-token chunks | leakage | series AUC | series leakage |
|---|---|---|---|---|---|---|
| raw ratio | <!-- num -->0.758<!-- /num --> | <!-- num -->0.675<!-- /num --> | <!-- num -->0.906<!-- /num --> | <!-- num -->70.6 %<!-- /num --> | <!-- num -->0.725<!-- /num --> | <!-- num -->53.9 %<!-- /num --> |
| Blatt's rules | <!-- num -->0.807<!-- /num --> | <!-- num -->0.727<!-- /num --> | <!-- num -->0.937<!-- /num --> | <!-- num -->47.7 %<!-- /num --> | <!-- num -->0.783<!-- /num --> | <!-- num -->38.3 %<!-- /num --> |
| Zeta (Burrows/Craig) | **<!-- num -->0.908<!-- /num -->** | <!-- num -->0.858<!-- /num --> | <!-- num -->0.966<!-- /num --> | <!-- num -->10.0 %<!-- /num --> | <!-- num -->0.879<!-- /num --> | <!-- num -->29.4 %<!-- /num --> |
| fingerprint | <!-- num -->0.900<!-- /num --> | <!-- num -->0.843<!-- /num --> | <!-- num -->0.966<!-- /num --> | <!-- num -->0.6 %<!-- /num --> | **<!-- num -->0.885<!-- /num -->** | <!-- num -->7.2 %<!-- /num --> |
| **cinnamon** | <!-- num -->0.897<!-- /num --> | <!-- num -->0.853<!-- /num --> | **<!-- num -->0.980<!-- /num -->** | <!-- num -->2.4 %<!-- /num --> | <!-- num -->0.853<!-- /num --> | <!-- num -->8.9 %<!-- /num --> |

With the top 100 instead of the top 30, cinnamon is the best detector: <!-- num -->0.941<!-- /num -->
held-out and <!-- num -->0.905<!-- /num --> on series transfer (Zeta <!-- num -->0.922<!-- /num -->
and <!-- num -->0.897<!-- /num -->).

What the table says:

- Zeta is a strong detector, but <!-- num -->29 %<!-- /num --> of its series-mined top 30 is names
  and one-book items. The raw ratio and Blatt's rules are 10–15 AUC points worse, and <!-- num -->38–71 %<!-- /num --> of their top 30 leaks.
- Cinnamon detects about as well as Zeta while leaking far less, and it is readable:
  <!-- num -->82 %<!-- /num --> of its top 30 are at least ×5 above the background, against
  <!-- num -->22 %<!-- /num --> for the fingerprint (measured in engine v1), whose lists are dominated by *be*, *that* and
  *to*.
- Its weak spot is series transfer (<!-- num -->0.853<!-- /num --> vs <!-- num -->0.885<!-- /num -->).
  Mined on one series only, it keeps that series' lexical habits: Barsoom gives *warriors, sword*,
  Holmes gives *my companion, clue, cab*. Mined on all of an author's books, as in the gallery,
  coverage across series removes most of them.

Full method and protocol: [docs/algorithm.md](docs/algorithm.md).

### Audit of the lists

A separate read-through classified every entry of the 22 cinnamon top-20 lists (440 entries):

| class | share |
|---|---|
| genuine habit of the author | <!-- num -->77.7 %<!-- /num --> |
| topic or genre vocabulary used in every book | <!-- num -->7.7 %<!-- /num --> |
| generic, real but unremarkable (*the fact that*) | <!-- num -->5.9 %<!-- /num --> |
| opaque template (`ADJ NOUN of ADJ`) | <!-- num -->4.5 %<!-- /num --> |
| characters' dialect or spelling | <!-- num -->3.9 %<!-- /num --> |
| transcription artefact | <!-- num -->0.2 %<!-- /num --> |
| series vocabulary (Fremen) | <!-- num -->0 %<!-- /num --> |

- **Fremen stress test: passed.** Series names and coinages of nine series authors (Barsoom, Oz,
  Holmes, Barsetshire, Cthulhu, Huck and Tom, Psmith, the Jungle Books, Wessex) appear nowhere in
  their top 40.
- **Blind test on W. W. Jacobs**, who is in neither the corpus nor the background (7 books): *said
  the other*, "he said, slowly.", *the indignant*, *regarding him*. A Jacobs reader would recognise
  them. His Cockney dialect also shows, but as many badly rendered entries.
- Best lists: Trollope, James and Hawthorne (20 of 20 habits), Austen and Eliot (19). Weakest:
  Kipling, Wodehouse and Twain, whose lifts sit at ×2–4 against this background, and Zane Grey.

### A few findings

Lift = the robust lift (reached by about 80 % of the books); pooled = author rate over background
rate. "≥" marks a lower bound.

| author | expression | lift | pooled | books |
|---|---|---|---|---|
| Trollope | *at the present moment*; *might probably* | <!-- num -->×11.8<!-- /num -->; <!-- num -->×9.5<!-- /num --> | <!-- num -->×25.7<!-- /num -->; <!-- num -->×69.4<!-- /num --> | 11/11; 10/11 |
| George Eliot | *a sense that* (Henry James too) | <!-- num -->×15.0<!-- /num --> | <!-- num -->×39.4<!-- /num --> | 8/8 |
| L. Frank Baum | *declared the* (inverted tag: "declared the Glass Cat") | <!-- num -->×15.9<!-- /num --> | <!-- num -->×105.5<!-- /num --> | 14/14 |
| Jane Austen | *her being* (gerund with possessive), *attachment* | <!-- num -->×10.1<!-- /num -->, <!-- num -->×11.1<!-- /num --> | <!-- num -->×24.8<!-- /num -->, <!-- num -->×21.2<!-- /num --> | 7/7 |
| Hawthorne | *likewise* | <!-- num -->×9.0<!-- /num --> | <!-- num -->×17.7<!-- /num --> | 9/9 |
| Jack London | sentence-initial *Also,* | <!-- num -->×8.4<!-- /num --> | <!-- num -->×26.1<!-- /num --> | 10/10 |
| Conan Doyle | *"…," said he.* (in all 12 books, Holmes or not) | <!-- num -->×8.3<!-- /num --> | <!-- num -->≥×28.6<!-- /num --> | 12/12 |
| H. G. Wells | *ever and again* | <!-- num -->×8.3<!-- /num --> | <!-- num -->≥×181<!-- /num --> | 10/11 |
| Henry James | *she presently* | <!-- num -->×6.3<!-- /num --> | <!-- num -->×40.8<!-- /num --> | 10/10 |
| Joseph Conrad | *immobility* | <!-- num -->×5.7<!-- /num --> | <!-- num -->×144.3<!-- /num --> | 10/10 |
| Lovecraft | *nameless* | <!-- num -->×4.3<!-- /num --> | <!-- num -->×47.1<!-- /num --> | 13/13 |
| Edith Wharton | *their eyes met* | <!-- num -->×4.2<!-- /num --> | <!-- num -->×14.8<!-- /num --> | 9/9 |
| Stevenson | *had scarce* | <!-- num -->×3.6<!-- /num --> | <!-- num -->×39.1<!-- /num --> | 10/10 |
| Oscar Wilde | *one should* ("One should always be in love.") | <!-- num -->×3.2<!-- /num --> | <!-- num -->×19.3<!-- /num --> | 9/10 |

Robust lifts depend on book length: the ½ pseudo-count shrinks short books more, so Lovecraft's
short stories read lower than Trollope's long novels. Don't rank authors by them. All lifts are
against a 162-book Gutenberg background (British and American fiction and some essays by authors
born 1740–1899), not against all of English.

## What didn't work

- **The neural branch.** A RoBERTa classifier (22 authors plus background) was trained with an
  adversary that tries to recognise the book within the author, and its attributions were meant to
  propose new patterns.
  - **The book adversary alone backfires.** Names and series words rise from
    <!-- num -->27–28 %<!-- /num --> to <!-- num -->32–33 %<!-- /num --> of the top attributed words,
    and series transfer does not improve. Inside one series, what all the books share *is* the
    series vocabulary.
  - **Masking plus adversary works for attribution.** With names and rare words replaced by their
    POS tag, series transfer reaches <!-- num -->79.8 %<!-- /num --> of chunks and
    <!-- num -->100 %<!-- /num --> of books, and leakage falls to <!-- num -->0.8 %<!-- /num -->.
  - **But it proposes almost no new cinnamon patterns.** Of <!-- num -->880<!-- /num --> proposals,
    <!-- num -->94<!-- /num --> pass the statistical check, and all of them are function-word
    habits the fingerprint already ranks. Masking hides exactly the rare words cinnamon lists are
    made of. Details in [docs/neural.md](docs/neural.md).
- **Tom Sawyer.** Mined on the Tom Sawyer books, every method transfers badly to Twain's other books
  (cinnamon <!-- num -->0.626<!-- /num -->, fingerprint <!-- num -->0.728<!-- /num -->, Zeta
  <!-- num -->0.584<!-- /num -->). The series is narrated in Huck's dialect (*reckon, knowed, we
  was*). This "series" is a register, not a topic, and nothing inside it shows that.
- **Zane Grey.** Only <!-- num -->1<!-- /num --> of his top 20 is a habit (*halted*). The rest is
  western landscape (*trail, tracks, ridges, horses*) and dialect (*thet, mebbe*), used in every
  book. Book consistency cannot tell "always writes westerns" from style. A genre-matched
  background could.

Other known issues: elision apostrophes (*'tis*, *'im*) are read as quotation marks; a dialogue tag
after `?"` counts as a sentence start; one habit can take several slots (Baum's dialogue tags take
11 of 20); spelling and edition effects pass as style (Burroughs *toward*, Baum *center*); the
75 % floor misses strong habits that skip a book or two (Wodehouse *blighter*, Lovecraft
*eldritch*). The background also contains a few authors a user might upload (Chesterton, Bennett,
Cather), which dilutes their habits.

## Related work

The idea is **Blatt's cinnamon words generalised to constructions, with a principled Fremen
guard**. Every ingredient exists; the combination does not seem to.

- **Blatt (2017)**: ratio against COHA, with "in half the books" and "not a proper noun" rules.
  Single words; the half-the-books rule is a weak guard ([review](https://themillions.com/2017/05/mixed-methodology-on-nabokovs-favorite-word-is-mauve-by-ben-blatt.html)).
- **Zeta and Eta** (Burrows 2007, Craig & Kinney 2009, [Du, Dudar & Schöch 2022](https://tuprints.ulb.tu-darmstadt.de/23252/)):
  dispersion-based keyness over segments; segments are pooled across books, so a dominant series
  dominates Zeta. Used here as the main baseline.
- **Dispersion and keyness**: Gries' DP, Egbert & Biber's text dispersion keyness, Scott's key key
  words.
- **Mahlberg's Dickens clusters and [CLiC](https://clic.bham.ac.uk/)**: key 5-word clusters with
  concordances, the closest precedent for "expressions with fragments"; contiguous only.
- **Lexical frames and sequential patterns with gaps**: Biber's frames,
  [EREMOS](https://dhq-static.digitalhumanities.org/pdf/000295.pdf) (gapped lemma/POS patterns with
  examples, but one novel per author, so book and author are confounded).
- **Content masking** ([Stamatatos 2017](https://aclanthology.org/E17-1107/)) and
  **[LambdaG](https://arxiv.org/abs/2403.08462)** (grammar models of masked text).
- **LLM slop detection** ([Antislop](https://arxiv.org/abs/2510.15061),
  [slop-score](https://github.com/sam-paech/slop-score)): over-represented words and hand-written
  regexes for *not X, but Y*, in the browser with wink. This project mines such templates
  automatically, for any construction.

New here, as far as the survey found: ranking gapped and POS-abstracted templates by consistency
across an author's books, the two-sided membership-inference objective, and series as negative
controls. It is not a new attribution method: Zeta remains as good a detector.

## Repository

| path | what |
|---|---|
| `engine/` | TypeScript engine: browser-safe core (`src/core`) and Node CLI (`src/cli`) |
| `site/` | static Vite + Preact site; imports `engine/src/core` directly |
| `site/public/gallery/` | precomputed gallery for the 22 authors |
| `corpus/` | book list, target authors, background authors and the train/test split |
| `cinnamon/` | Python: Gutenberg download and cleaning, neural branch (`cinnamon/neural`) |
| `scripts/` | corpus fetching, split, Kaggle staging and run helpers |
| `kaggle/` | Kaggle kernels: `engine` (CPU runs, configs `v1`–`v6`), `neural-data`, `neural-train`, `neural-attr`, `smoke` |
| `tests/` | Python tests; the engine's tests are in `engine/test` |

## Reproduce

Requirements: Node 24 with pnpm (the site's scripts run TypeScript directly), Python 3.11+ with [uv](https://docs.astral.sh/uv/), and the
GitHub CLI for the prebuilt model.

**Fetch the corpus.** `corpus/books.csv` and `corpus/split.csv` are committed. The texts are not:
download and clean them into `data/` (git-ignored).

```sh
uv sync
uv run python scripts/fetch_corpus.py          # → data/raw/<author>/<book>.txt, data/manifest.csv
# scripts/build_book_list.py rebuilds books.csv from the Gutenberg catalog; scripts/make_split.py the split
```

**Build the engine and the background model.**

```sh
cd engine && pnpm install && pnpm test
node scripts/bundle.mjs                        # → dist/cinnamon.mjs
node dist/cinnamon.mjs build-background --data ../data --split ../corpus/split.csv --out bg.bin.gz
# or take the prebuilt model the site uses:
gh release download background-v3 --pattern background.bin.gz --output bg.bin.gz
```

**Analyse your own texts.** Put one `.txt` file per book in a folder (at least 2 books, 3 or more
recommended) and run:

```sh
node dist/cinnamon.mjs analyze path/to/books/ --model bg.bin.gz --out report.json
```

This writes `report.json` and a readable `report.md`. Use `--variant fingerprint` for the
attribution ranking and `--topk N` for a longer list. The library API is `analyze(texts,
background, options)` from `engine/src/core`, with `decodeModel(bytes)` for the gunzipped model.

**Evaluate.**

```sh
node dist/cinnamon.mjs eval --data ../data --split ../corpus/split.csv --model bg.bin.gz --out ev/
node dist/cinnamon.mjs eval --reports-only --data ../data --split ../corpus/split.csv \
  --model bg.bin.gz --out reports/            # per-author reports on all books, plus gallery/
```

**Kaggle runs.** Full-size runs and the neural branch ran as Kaggle kernels. They read two private
datasets of the kernel owner, so set your own user name in the scripts and in
`kaggle/*/kernel-metadata.json`. The `kaggle` CLI comes with `uv sync`.

```sh
scripts/kaggle_upload_corpus.sh --user <you>                      # data/ → <you>/cinnamon-corpus
scripts/kaggle_engine_dataset.sh kaggle/engine/configs/v6.json --user <you>
scripts/kaggle_run.sh kaggle/engine runs/engine-v6                # build, eval, reports
```

The neural kernels are bundled first; the commands are in [docs/neural.md](docs/neural.md).

**Site.**

```sh
cd engine && pnpm install                      # the site compiles the engine sources
cd ../site && pnpm install
gh release download background-v3 --pattern background.bin.gz --dir public   # model, not committed
pnpm dev                                       # http://localhost:5173/cinnamon-patterns/
pnpm build                                     # → dist/
node scripts/gallery.ts --from <dir>           # rebuild public/gallery from per-author JSON
```

`--from` takes a folder of `<author_slug>.json` files: full engine reports or the compact gallery
export written by `eval --reports-only`. Pushing to `main` deploys the site through
`.github/workflows/pages.yml`, which downloads the background model from the release named in
`BACKGROUND_TAG`. The site refuses a model built with a different tokenizer version.

## Licence

Code: MIT, see [LICENSE](LICENSE). The books are public-domain texts from
[Project Gutenberg](https://www.gutenberg.org/); they are downloaded by the script, not stored here.
The gallery quotes short fragments from them.
