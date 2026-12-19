# cinnamon-patterns

**H. G. Wells writes *ever and again*** (every now and then) in 10 of his 11 books. In 162 other
Gutenberg books it occurs 7 times:

> Ever and again some novel shape in vivid colour obtruded. (*The First Men in the Moon*)

**Edgar Rice Burroughs never spends the rest of the day; he spends *the balance of* it**, in all 14
books, 40 times as often as the background: "during the balance of the trip" (*The Return of
Tarzan*). **Trollope** writes *might probably* in 10 of 11 books, a phrase almost absent in the
background (8 hits in 162 books): "no conduct which he might probably have to forget" (*Barchester Towers*).

These are **cinnamon expressions**: words, phrases, gapped templates and punctuation habits that an
author uses far more often than a background corpus does, in nearly every book rather than in one
series. The background is a few hundred Gutenberg books by other authors of the same era (162 novels
and essays for the classic authors, 526 magazine stories for the mid-century ones). It stands in
for the general English of the period; it is not all of English.

- **Gallery:** lists with example fragments for 22 classic authors
  (https://mishkasimakov.github.io/cinnamon-patterns/) and 11 compared with mid-century fiction,
  from Robert E. Howard to Dan Simmons (https://mishkasimakov.github.io/cinnamon-patterns/#/mid).
- **Analyse your own books** in the browser, against either background. Nothing is uploaded:
  https://mishkasimakov.github.io/cinnamon-patterns/#/analyze
- **Details:** [docs/algorithm.md](docs/algorithm.md) (method, formulas, evaluation) and
  [docs/neural.md](docs/neural.md) (the transformer experiment).

## The idea

Ben Blatt's *Nabokov's Favorite Word Is Mauve* (2017) calls an author's statistically favourite
words "cinnamon words": words the author uses far more often than the language does on average
(Nabokov's *mauve*). Reading an author, you often feel that something keeps coming back without
being able to say what. A single word rarely explains that feeling. A construction often does:
*not X, but Y*, *it may be VERB that*, an inverted dialogue tag (*"…," was the reply.*). So this
project generalises cinnamon words to **cinnamon expressions**: any countable construction,
including discontinuous ones and ones with a part-of-speech slot. Every expression comes with
fragments from the books, so you can see what repeats.

**The Fremen case.** "Fremen" is very frequent in Frank Herbert, but only because of the Dune
books. A word that is frequent because of one book or one series is that book's vocabulary, not the
author's habit, and it should not count. Herbert's gallery list, with Dune, Dune Messiah and part
of Children of Dune among his 14 texts, has no *Fremen*, *spice* or *Arrakis*. A plain frequency
ratio fails here: mined on the Barsoom
books alone, its top ten for Burroughs is the series (*tars, sword, pits, red men, plaza, hordes,
warriors…*).

**Membership inference.** The criterion is easiest to state as a membership-inference attack. An
attacker sees an unseen passage and must say whether this author wrote it or it comes from general
English. A good feature makes that attack succeed. The same attack should fail at telling the
author's own books apart, because a feature that identifies *which* book a passage comes from is a
Fremen feature. The score implements both sides: a lift that must hold in nearly every book, and a
penalty for features that separate the author's books.

## How it works

One TypeScript engine (`engine/`) serves the Node CLI, the Kaggle experiments and the browser.

1. **Patterns.** Texts are tokenised and POS-tagged with
   [wink-nlp](https://github.com/winkjs/wink-nlp), after normalising Gutenberg typography (quotes,
   dashes, italics, footnote marks, elisions such as *'tis*, and bracketed stage directions). Each
   sentence emits single words (*immobility*), literal 2–4-grams (*at the present moment*), 2–5-grams
   with POS slots (`in an NOUN to VERB`), gapped templates with function-word anchors (*not … but*)
   and sentence-length bins. Proper names are excluded.
2. **Background.** The same patterns are counted over a background corpus, either 162 classic
   books or 526 mid-century magazine stories (see [Eras and backgrounds](#eras-and-backgrounds)).
   The model stores counts, how many books and chunks contain each pattern, and how bursty it is.
3. **Score.** For each of the author's books the engine computes a log lift against a cautious
   (90 % upper) estimate of the background rate. The score is the **20th percentile over books**,
   so the lift must hold in about 80 % of them. It is reduced by how well the pattern separates the
   author's books (Kruskal–Wallis effect size), and by a penalty for words that clump into scenes.
   **Floors:** present in at least 75 % of the books, with a median rate of at least 3 per 100k
   words.
4. **Short stories** under about 20,000 tokens are pooled, in order, into units of about 20,000
   tokens before these per-book statistics, including the 75 % coverage test, because a
   3,000-word story cannot show a habit used once per 20,000 words. The site still reports coverage
   per text, so Howard's *bestial* passes the floor on units yet shows "in 21/33 books".
5. **Display number.** "×N" is the **typical lift**: the author's rate in a typical (median) book
   divided by the background rate. When the background has fewer than 10 hits, or a ×100+ lift rests
   on fewer than 25, the site writes **"almost absent in the background (n hits)"** instead of a
   number. A list shows entries with a typical lift of at least ×4 and a robust lift of at least ×2.
   When fewer than 10 entries pass, weaker ones (robust ×1.5, typical ×2.5) fill it and are marked
   **"weaker"**.
6. **Two lists.** **Habits** are the cinnamon expressions. **Recurring subject matter** holds
   single concrete words that are consistent across the books but name things, places, creatures or
   people, according to their main WordNet sense (Zane Grey: *trail, tracks, ridge, hoofs*). A rare
   synonym of a common word stays a habit, because using it is a choice of word (*edifice* for
   *building*).
7. **Grouping.** Variants of one word or phrase merge (*trail · trails · trail.*), as do templates
   matching the same spans. Two kinds become one entry each: **dialect** (elided spellings, or
   spellings used mostly in speech that are rare in the background and missing from a standard
   English word list: *thet, mebbe*, not *anymore* or *slew*) and **spelling preferences**
   (*toward* over *towards*, *gray* over *grey*). Dialogue tags (*"…," declared the*) are ordinary habits. Each
   entry shows its **speech share**, the share of matches inside quoted dialogue, so a character's
   voice is not mistaken for the narrator's.
8. **Templates and fragments.** Each entry is grown into its most specific readable template
   (*rate* → *at any rate*), its slots list their fillers (`in an NOUN to VERB` → *effort 43, attempt
   24, endeavor 8*), and it comes with example sentences drawn round-robin from the books.

A second ranking, the **fingerprint**, is the membership-inference score in the strict sense (chunk
and book AUC against the background's negative-binomial model). It detects authors well, but its
lists are dominated by *be*, *that* and *to*, so the site shows it as a toggle.

## Eras and backgrounds

"Far more often than the background" depends on which background. There are two:

| background | texts | era | use it for |
|---|---|---|---|
| **classic** (`background-v4`) | 162 Gutenberg books (18.3M tokens) by 134 authors born 1752–1892 | roughly 1800–1930 novels | 19th- and early 20th-century prose |
| **mid-century** (`background-mid-v1`) | 526 texts by 312 authors (17.7M tokens) born 1893–1940, mostly magazine fiction; science fiction is about two-thirds of the texts but a third of the words | roughly 1925–1970 | pulp and mid-century fiction, early science fiction |

Pick the background of the author's era. Against the wrong one, the list fills with era vocabulary.
Frank Herbert's five public-domain stories against the classic background show *we've* (first, ×12),
*onto*, *someone*, *they'd* and *around the*. Against the mid-century background all but a weak
*we've* disappear, and what stays is his: sentence-initial *Presently,* (×71) and *he glanced at*
(×15).

**Contemporary texts have no matching background yet.** There is no cleanly licensed source of
recent fiction with author structure. Modern prose analysed against the mid-century background will
show some era words.

Blatt's namesake finding was Ray Bradbury's *cinnamon*. The 12 public-domain Bradbury stories here
(70,166 words of early pulp from the 1940s and 50s) contain the word zero times.

## Results

The classic corpus has 463 Project Gutenberg books: 233 by 22 target authors, plus 230 background
books. The mid-century corpus has 192 texts by 10 target authors and 750 background texts by 446
authors. Fixed splits (`corpus/split.csv`, `corpus/mid_split.csv`) hold out about 30 % of each
target author's books and 30 % of the background authors.

### Evaluation

Each list's top 30 entries serve as an untrained detector: an unseen passage scores the mean
negative-binomial z-score of their counts. The tables give the AUC on 1000-token chunks of the
author's unseen books against unseen background books and other authors' unseen books.

- **Held-out**: mined on the author's train books, tested on their test books.
- **Series transfer**: mined on one series only, tested on the author's other books. Classic:
  Barsoom, Oz, Holmes, Barsetshire, Cthulhu and Tom Sawyer. Mid-century: Conan, Lensman and
  Terro-Human.
- **Leakage**: share of the top 30 that is a name, has more than half its occurrences in one book,
  or more than half its rate mass in one series.

**Classic authors** (engine 0.6, background-v4):

| list | held-out AUC | worst book | leakage | series AUC | series leakage | top 100: held-out / series |
|---|---|---|---|---|---|---|
| raw ratio | 0.753 | 0.669 | 70.9 % | 0.729 | 52.8 % | 0.858 / 0.832 |
| Blatt's rules | 0.807 | 0.730 | 47.9 % | 0.783 | 37.8 % | 0.891 / 0.862 |
| Zeta (Burrows/Craig) | **0.911** | **0.864** | 10.0 % | 0.875 | 30.6 % | 0.922 / 0.897 |
| fingerprint | 0.903 | 0.850 | **0.6 %** | **0.881** | **7.2 %** | 0.926 / 0.879 |
| **habits** | 0.891 | 0.850 | 1.8 % | 0.864 | 7.8 % | **0.938 / 0.906** |
| subject matter | 0.712 | 0.655 | 22.2 % | 0.698 | 22.3 % | 0.720 / 0.737 |

**Mid-century authors** (engine 0.6, background-mid-v1):

| list | held-out AUC | without Herbert | leakage | without Herbert | series AUC | series leakage |
|---|---|---|---|---|---|---|
| raw ratio | 0.820 | 0.803 | 74.0 % | 71.1 % | 0.773 | 33.3 % |
| Blatt's rules | 0.891 | 0.885 | 28.3 % | 20.4 % | 0.790 | 10.0 % |
| Zeta | **0.928** | **0.924** | 25.7 % | 17.4 % | **0.934** | 11.1 % |
| fingerprint | 0.886 | 0.881 | 19.0 % | 10.4 % | 0.919 | **0 %** |
| **habits** | 0.878 | 0.878 | **15.7 %** | **7.0 %** | 0.901 | **0 %** |
| subject matter | 0.747 | 0.774 | 39.5 % | 32.8 % | 0.835 | 5.6 % |

Herbert has only 5 stories, so his held-out run mines 2–3 of them and every pattern is concentrated
in one: 93–100 % leakage for every list. The other columns leave him out.

What the tables say:

- **Zeta is the strongest detector**, but it leaks: 31 % of its series-mined classic top 30 is
  names and one-book items. On classic authors the raw ratio and Blatt's rules are 10–16 AUC points
  worse, and 38–71 % of their top 30 leaks. On the mid-century authors Blatt's rules come closer
  (0.891 held-out, level with the fingerprint) but still leak 28 % and transfer worse across series
  (0.790).
- **Habits detect almost as well as Zeta, leak far less, and are readable.** With the top 100 they
  are the best detector of all on classic authors. They lose a little on classic series transfer:
  mined on one series only, a few of that series' words survive. Mined on all of an author's books,
  as in the gallery, coverage across series removes them.
- **The Fremen guard holds on mid-century series.** Mined on the Conan stories only, Howard's habits
  transfer to his other stories at 0.901 with no leakage. Lensman reaches 0.898 and Terro-Human 0.905.
  No *Conan*, *Cimmerian*, *Hyborian*, *Lensman*, *Arisia* or *Boskone* appears in the habits or
  the subject matter.
- **Subject matter is a poor detector and leaky**, which is why it is kept out of the habits.

### Audit of the lists

An LLM-assisted classification sorted every entry of the 22 classic top-20 lists into the classes
below, and its calls were spot-checked with per-book grep counts against the raw texts. It had one
annotator and no agreement measure. On engine 0.3 (435 entries):

| class | share |
|---|---|
| genuine habit of the author | 82.3 % |
| generic, real but unremarkable (*the fact that*) | 5.1 % |
| opaque template (`ADJ NOUN of ADJ`) | 6.7 % |
| characters' dialect or spelling | 3.2 % |
| topic or genre vocabulary used in every book | 2.5 % |
| transcription artefact | 0.2 % |
| series vocabulary (Fremen) | 0 % |

- **Fremen stress test: passed.** Series names and coinages of nine series authors (Barsoom, Oz,
  Holmes, Barsetshire, Cthulhu, Huck and Tom, Psmith, the Jungle Books, Wessex) appear in no list.
- **Blind test on W. W. Jacobs**, who is in neither corpus (7 books): the list leads with his comic
  dialogue tags (*"…," said the other*, *he said, slowly.*), *regarding him* and one entry for his
  Cockney dialect. A Jacobs reader would recognise it.
- Later releases fixed what the audit found: over-merged entries, stage directions, compound
  spellings (*any one should* counted as *one should*), and topic words. Splitting off the subject
  matter cut concrete topic words in the 22 top-20 habit lists from 12 to 3.

### Findings

×N = typical lift: in a typical book of the author, N times as often as in the background. "Almost
absent" means fewer than 10 hits in the background. All quotes were checked verbatim against the
texts.

**Classic authors** (against the classic background):

| author | expression | ×N | books | quote |
|---|---|---|---|---|
| H. G. Wells | *ever and again* | almost absent (7 hits) | 10/11 | "Ever and again I found her hazel eyes upon me." (*In the Days of the Comet*) |
| Anthony Trollope | *might probably* | almost absent (8 hits) | 10/11 | "no conduct which he might probably have to forget" (*Barchester Towers*) |
| Anthony Trollope | *and … also that* | ×25 | 11/11 | "and she knew also that it would not come now" (*Orley Farm*) |
| Joseph Conrad | *immobility* | almost absent (13 hits) | 10/10 | "this immobility of his surroundings seemed to him a cold rebuke" (*An Outcast of the Islands*) |
| George Eliot | *sense that* (also *the / a sense that*) | ×42 | 8/8 | "with a sense that words were scantier than thoughts" (*Middlemarch*) |
| Edgar Rice Burroughs | *the balance of* (= the rest of) | ×40 | 14/14 | "The balance of the night the apes sat huddled close to one another for warmth" (*The Beasts of Tarzan*) |
| Edgar Rice Burroughs | `in an NOUN to VERB` (effort, attempt) | ×33 | 13/14 | "who had died in an effort to save her" (*The Mucker*) |
| Henry James | *she presently / he presently* | ×34 / ×28 | 10/10 | "Yes," she presently said, "I think it's a great deal." (*The Golden Bowl*) |
| P. G. Wodehouse | *it's no good* | ≥×47 | 13/14 | "It's no good your jumping on me," he added. (*The Gold Bat*) |
| Jane Austen | *her being* (gerund with possessive) | ×25 | 7/7 | "astonishment at her being so thin and so small" (*Pride and Prejudice*) |
| Arthur Conan Doyle | *I trust that* (92 % in dialogue) | ×24 | 11/12 | "I trust that you have had no hurt or scath?" (*The White Company*, not a Holmes book) |
| Oscar Wilde | *tedious* | ×20 | 10/10 | "Wonder why it is one's people are always so tedious?" (*Lady Windermere's Fan*) |
| L. Frank Baum | *"…," was the reply.* | ≥×19 | 12/14 | "It is a form of mirage," was the reply. (*The Sea Fairies*) |

**Mid-century authors** (against the mid-century background):

| author | expression | ×N | books | quote |
|---|---|---|---|---|
| Robert E. Howard | *bestial* | ×46 | 21/33¹ | "it sounded like some bestial creature speaking with human words" (*Black Hound of Death*, not a Conan story) |
| Robert E. Howard | *grim* | ×9 | 30/33 | "set high amid the grim black crags of the fetish hills" (*The Moon of Skulls*) |
| Philip K. Dick | *murmured.* (a sentence ending on it) | ×18 | 10/11 | "It looks real," he murmured. (*The Defenders*) |
| Philip K. Dick | *There was silence.* | ≥×90 | 10/11 | "There was silence." (*Second Variety*) |
| E. E. "Doc" Smith | *instantaneously* | ×53 | 17/18 | "The projection vanished instantaneously" (*The Skylark of Valeron*) |
| Frank Herbert | sentence-initial *Presently,* | ×31 | 13/14 | "Presently, the door opened." (*Try to Remember!*) |

¹ Howard's 33 texts are mostly short stories. For the coverage test they are pooled into units of
about 20,000 tokens, and *bestial* is present in at least 75 % of the units; the column counts
texts.

Howard's list has no Conan vocabulary, although 11 of his 33 texts are Conan stories: *the black*
(pulp-era racial description, shown as found), *bestial*, *grim*, *slew · slay*, *writhing*. In
Herbert's five public-domain stories *Presently,* is ×40 against the classic background and ×71
against his own era: it is his, not his period's.

Typical lifts are not comparable across authors: they depend on book length and on the background.
They are measured against a corpus of Gutenberg fiction of one era, not against all of English.

## Limitations

- **Register shifts.** Mined on the Tom Sawyer books, every method transfers badly to Twain's other
  books (habits 0.622, Zeta 0.579). Those books are narrated in Huck's
  dialect (*reckon, knowed, we was*), so the "series" is a register, not a topic, and nothing inside
  it shows that.
- **Printers' spelling and punctuation.** Gutenberg texts follow their editions. Trollope's
  *"Well;"* (11/11 books, almost absent elsewhere) may partly be his compositors'. Spelling
  preferences (*toward*, *gray*, *center*) are often the publisher's, so they are collapsed into one
  entry, labelled, and ranked below the first ten.
- **Weak lists.** Some authors are close to their background. Fritz Leiber's list is all "weaker"
  entries, and Poul Anderson has one strong entry (*tonelessly*, ×26) plus nine weaker ones. Classic
  Kipling, Wodehouse and Twain sit at ×2–4 against the classic background, which is mostly literary
  narration.
- **The subject-matter classifier misfires.** It goes by a word's main WordNet sense, so homographs
  slip through (Jacobs' *cos* is read as the lettuce), group nouns in constructions count as subject
  (*rows of*, *band of*), and Burroughs' *beasts* and *prey* stay habits. The rare-synonym rule moves
  some concrete words into the habits (*rill*, *hovel*, *shack*).
- **The background era.** The classic background is mostly 19th-century narration, so later
  writers' era words can look like habits (Lovecraft's *glimpsed*). A habit is "far more than this
  background", not "unlike anyone else": a few background authors match some findings (Hornung's
  *"…," said he.* rivals Doyle's). The background also contains a few authors a user might upload
  (Chesterton, Bennett, Cather), which dilutes their habits.
- **The 75 % floor** drops strong habits that skip a book or two (Wodehouse *blighter*, Lovecraft
  *eldritch*, Jacobs *ses*). That is the price of the Fremen guarantee.
- **Dialect is a character's voice.** It is kept, as one entry, because an author's rendering of
  speech is consistent, but the speech share shows it is the characters talking.

## What didn't work: the neural branch

A RoBERTa classifier (22 classic authors plus background) was trained with an adversary that tries
to recognise the book within the author, and its attributions were meant to propose new patterns.

- **The book adversary alone backfires.** Names and series words rise from 27–28 % to 32–33 % of the
  top attributed words, and series transfer does not improve. Within one series, what all its books
  share *is* the series vocabulary.
- **Masking plus adversary works for attribution.** With names and rare words replaced by their POS
  tag, series transfer reaches 79.8 % of chunks and 100 % of books, and leakage falls to 0.8 %.
- **But it proposes almost no new cinnamon expressions.** 94 of 880 proposals pass the statistical
  check, and they are frequent function-word habits the fingerprint already ranks. Masking hides
  exactly the rare words cinnamon lists are made of. Details: [docs/neural.md](docs/neural.md).

## Related work

The project is **Blatt's cinnamon words generalised to constructions, with a Fremen guard**. Every
ingredient exists; the combination does not seem to. The closest precedent is Egbert & Biber's
text-dispersion keyness (2019), which requires a keyword to be key across many texts rather than in
the pooled corpus.

- **Blatt (2017)**: ratio against COHA, with "in half the books" and "not a proper noun" rules.
  Single words; the half-the-books rule is a weak guard ([review](https://themillions.com/2017/05/mixed-methodology-on-nabokovs-favorite-word-is-mauve-by-ben-blatt.html)).
- **Zeta and Eta** (Burrows 2007, Craig & Kinney 2009, [Du, Dudar & Schöch 2022](https://tuprints.ulb.tu-darmstadt.de/23252/)):
  dispersion-based keyness over segments. Segments are pooled across books, so a dominant series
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

So is this keyness plus a dispersion filter? Largely, yes. What it adds: the units are gapped and
POS-abstracted constructions, shown with fragments, not only words and n-grams; the dispersion test
is a per-book robust lift (the lift reached in about 80 % of the books) with a penalty for patterns
that tell the author's books apart, tested against held-out series; and consistent subject matter
is split from the habits. It is not a new attribution method: Zeta remains as good a detector.

## Repository

| path | what |
|---|---|
| `engine/` | TypeScript engine: browser-safe core (`src/core`), Node CLI (`src/cli`), WordNet class builder (`scripts/build-lexclass.py`) |
| `site/` | static Vite + Preact site; imports `engine/src/core` directly |
| `site/public/gallery/` | precomputed gallery |
| `corpus/` | book lists, target authors and train/test splits: classic (`books.csv`, `split.csv`), mid-century (`mid_*.csv`), extras, titles of licensed books (`licensed.csv`) |
| `cinnamon/` | Python: Gutenberg download and cleaning, neural branch (`cinnamon/neural`) |
| `scripts/` | corpus building and fetching, splits, Kaggle staging and run helpers |
| `kaggle/` | Kaggle kernels: `engine` (CPU runs, configs `v1`–`v15`, `mid1`), `neural-data`, `neural-train`, `neural-attr`, `smoke` |
| `tests/` | Python tests; the engine's tests are in `engine/test` |

## Reproduce

Requirements: Node 24 with pnpm (the site's scripts run TypeScript directly), Python 3.11+ with
[uv](https://docs.astral.sh/uv/), and the GitHub CLI for the prebuilt models.

**Fetch the corpora.** The book lists and splits are committed; the texts are not. They are
downloaded and cleaned into the git-ignored `data/`.

```sh
uv sync
uv run python scripts/fetch_corpus.py          # classic → data/raw/<author>/<book>.txt, data/manifest.csv
uv run python scripts/fetch_corpus.py --books corpus/mid_books.csv --data data/mid \
    --cache data/cache/gutenberg --magazine --min-words 3000 --min-target-words 2500 \
    --year-from-note --background-years 1923-1975          # mid-century → data/mid/
# scripts/build_book_list.py and build_mid_book_list.py rebuild the lists from the Gutenberg catalog;
# scripts/make_split.py the splits
```

**Build the engine and the background models.**

```sh
cd engine && pnpm install && pnpm test
node scripts/bundle.mjs                        # → dist/cinnamon.mjs
node dist/cinnamon.mjs build-background --data ../data --split ../corpus/split.csv --out bg.bin.gz
node dist/cinnamon.mjs build-background --data ../data/mid --split ../corpus/mid_split.csv --out bg-mid.bin.gz
# or take the prebuilt models the site uses (no login needed):
curl -L -o bg.bin.gz https://github.com/MishkaSimakov/cinnamon-patterns/releases/download/background-v4/background.bin.gz
curl -L -o bg-mid.bin.gz https://github.com/MishkaSimakov/cinnamon-patterns/releases/download/background-mid-v1/background-mid.bin.gz
# alternative, with an authenticated GitHub CLI:
gh release download background-v4 --repo MishkaSimakov/cinnamon-patterns --pattern background.bin.gz --output bg.bin.gz
gh release download background-mid-v1 --repo MishkaSimakov/cinnamon-patterns --pattern background-mid.bin.gz --output bg-mid.bin.gz
```

**Analyse your own texts.** Put one `.txt` file per book or story in a folder (at least 2, 3 or
more recommended) and pick the background of their era:

```sh
node dist/cinnamon.mjs analyze path/to/books/ --model bg.bin.gz --out report.json
```

This writes `report.json` and a readable `report.md` with the habits, the subject matter and the
fingerprint. `--variant fingerprint` ranks by the fingerprint, `--topk N` sets the list length, and
`--gallery out.json --author slug` also writes the site's compact gallery format, and `--matches N`
adds up to N matches per pattern (taken from the books in turn). Three short
stories take a couple of seconds. The library API is `analyze(texts, background, options)` from
`engine/src/core`, with `decodeModel(bytes)` for a gunzipped model.

**Evaluate.**

```sh
node dist/cinnamon.mjs eval --data ../data --split ../corpus/split.csv --model bg.bin.gz --out ev/ \
  --variants zeta,hybrid,cinnamon,habits,subject
node dist/cinnamon.mjs eval --data ../data/mid --split ../corpus/mid_split.csv --model bg-mid.bin.gz \
  --out ev-mid/ --series robert-e-howard:Conan,e-e-smith:Lensman,h-beam-piper:Terro-Human
node dist/cinnamon.mjs eval --reports-only --data ../data --split ../corpus/split.csv \
  --model bg.bin.gz --out reports/ --matches 40   # per-author reports on all books, plus gallery/
```

`hybrid` is the fingerprint; `ratio`, `blatt` and `blattW` are also available as variants.

**Kaggle runs.** The full-size runs and the neural branch ran as Kaggle kernels. They read private
datasets of the kernel owner, so set your own user name in the scripts and in
`kaggle/*/kernel-metadata.json`. The `kaggle` CLI comes with `uv sync`.

```sh
scripts/kaggle_upload_corpus.sh --user <you>                      # data/ → <you>/cinnamon-corpus
scripts/kaggle_upload_corpus.sh --user <you> --slug cinnamon-corpus-mid --data data/mid \
    --books corpus/mid_books.csv --subtitle "Cleaned Project Gutenberg mid-century fiction"
scripts/kaggle_engine_dataset.sh kaggle/engine/configs/v13.json --user <you>
scripts/kaggle_run.sh kaggle/engine runs/engine-v13               # evals and reports, both eras
```

`kaggle/engine/configs/mid1.json` builds the mid-century background. A config names its extra
inputs as `{file:NAME}` (for v13: the two background models, `corpus/mid_split.csv` and the neural
spans); stage them with `--extra FILE`. The neural kernels are bundled first; their commands are in
[docs/neural.md](docs/neural.md).

**Site.**

```sh
cd engine && pnpm install                      # the site compiles the engine sources
cd ../site && pnpm install
curl -L -o public/background.bin.gz https://github.com/MishkaSimakov/cinnamon-patterns/releases/download/background-v4/background.bin.gz              # models, not committed
curl -L -o public/background-mid.bin.gz https://github.com/MishkaSimakov/cinnamon-patterns/releases/download/background-mid-v1/background-mid.bin.gz
# or: gh release download background-v4 --repo MishkaSimakov/cinnamon-patterns --pattern background.bin.gz --dir public (same for background-mid-v1)
pnpm dev                                       # http://localhost:5173/cinnamon-patterns/
pnpm build                                     # → dist/
node scripts/gallery.ts --from <dir>           # rebuild public/gallery (and its matches/) from per-author JSON
```

Pushing to `main` deploys the site through `.github/workflows/pages.yml`, which downloads the models
from the releases named in `BACKGROUND_TAG` and `BACKGROUND_MID_TAG`. The site refuses a model built
with a different tokenizer version.

## Licence

Code: MIT, see [LICENSE](LICENSE). The word classes come from WordNet 3.0, whose licence is in
[engine/LICENSE-WORDNET](engine/LICENSE-WORDNET); the standard English word list comes from SCOWL,
licence in [engine/LICENSE-SCOWL](engine/LICENSE-SCOWL). The corpus books are public-domain texts
from [Project Gutenberg](https://www.gutenberg.org/); they are downloaded by the scripts, not
stored here. Frank Herbert's novels and Dan Simmons' books in the gallery are licensed copies: they were
processed locally and are not distributed. The gallery quotes short fragments from the books (for
the licensed ones at most three per pattern, about 20 words each).
