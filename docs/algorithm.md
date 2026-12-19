# Algorithm

This is the method of engine 0.6 (tokenizer version 5) with the background models `background-v4`
(classic) and `background-mid-v1` (mid-century). The code is in `engine/src/core`; file names below
are relative to it.

Notation: the author's books (or text units, §6) are b = 1..n, with count x_b of a pattern and
exposure E_b (real tokens) in book b. The background has N tokens, and the pattern occurs C times
in it.

## 1. Tokens

`tokenize.ts`, `lexicon.ts`. Texts are tagged with wink-nlp and `wink-eng-lite-web-model` (sentence
boundaries and UPOS). Normalisation uses same-length replacements only, so every token keeps its
character offsets into the raw file.

- **Typography.** Text is lower-cased. `--`, `—` and `–` become `—`. All quotation marks (single or
  double, curly or straight) become one symbol, and adjacent quotes (nested quotations) become one
  token. `...` and `…` become `...`. `_italics_`, `[12]` and `{12}` footnote marks and `*` ornaments
  are removed.
- **Stage directions.** Bracketed spans such as `[Sits down.]` (up to 400 characters, no blank line)
  are blanked.
- **Spaced compounds.** `any one`, `some one`, `every one` (not before *of*) and `to-day`,
  `to-morrow`, `to-night` are joined, so edition spelling does not create habits. (Wilde's *one
  should* was partly *any one should*.)
- **Elisions.** A single quote glued to a word is part of it when the form is elided: a lexicon
  (*'tis, 'twas, 'em, o', an', th'*…) plus h-dropping and g-dropping checked against the text itself
  (*'im* when the book has *him* but no bare *im*; *ridin'* when it has *riding*).
- **Dialogue tags.** No sentence starts between `?"`/`!"` and a lower-case word, so
  `"Who are you?" asked the Cat` is one sentence.
- **Speech.** Tokens inside quoted dialogue are flagged by paragraph quote parity.

Each token has a literal form, a UPOS tag, flags (punctuation, function word, proper noun,
capitalised mid-sentence, in speech) and an **abstract form**: the literal for about 230 fixed
function words and punctuation marks, the UPOS tag otherwise. A sentence-start marker precedes every
sentence (rendered as `[sentence start]`).

## 2. Pattern lattice

`lattice.ts`. Every sentence emits patterns from five families:

| family | definition |
|---|---|
| W | a literal word or punctuation mark; proper-noun tokens excluded |
| L | literal 2–4-grams without a proper noun; may start with the sentence marker |
| A | abstract 2–5-grams with at least one POS slot (`not ADJ , but ADJ`) |
| G | `X … Y`: X and Y literal 1–2-grams of function words or punctuation, \|X\|+\|Y\| ≤ 3, a gap of 1–4 tokens inside the sentence, counted once per X position |
| S | sentence length bin (1–3, 4–7, 8–12, 13–20, 21–30, 31–45, 46–70, 71+ words) |

That is about 9.5 emissions per token. A pattern is identified by two 32-bit hashes. Gapped
templates with POS anchors were tried and dropped: they flooded the lists with unreadable items
such as `the … ADV.`.

## 3. Background models

`background.ts`. A model is built from the background books of a train split with the same
tokenizer and lattice.

1. **Pass 1** counts every emission in a count-min sketch (2 rows × 2²⁷ saturating bytes).
2. **Pass 2** keeps exact statistics for the patterns whose sketch count reaches the family
   threshold: W 5, L 8, A 12, G 12, S 1. That is about 0.3–0.7 per million tokens, a slightly
   relaxed version of Blatt's "at least once per million in the reference corpus".

Stored per pattern:

- **C**, the total count, so the background rate is μ = C / N;
- **D_b**, the number of background books containing it, and **D_c**, the number of full
  2000-token chunks containing it;
- **k_b**, the negative-binomial shape of the between-book rate, by the method of moments over all
  books including zeros. With r_b = c_b / E_b, s² = var(r_b) and τ² = s² − r̄ · mean(1/E_b), the shape
  is k_b = r̄² / τ², or ∞ (Poisson) when τ² ≤ 0. A background book of length E then has count
  Y ~ NB(mean μE, shape k_b). A small k_b means the pattern is bursty: concentrated in a few books;
- **k_c**, the NB shape of the per-chunk counts, k_c = m² / (v − m) over full chunks.

The shapes take one byte each on a log grid. The file is a JSON header (lattice configuration,
thresholds, book exposures, tokenizer version) followed by delta-encoded hash columns and varint
counts, gzipped.

| model | built from | tokens | patterns | gzipped |
|---|---|---|---|---|
| `background-v4` (classic) | 162 books by 134 authors born 1752–1892 | 18,278,690 | 1,188,028 | 7,904,999 B |
| `background-mid-v1` (mid-century) | 526 texts by 312 authors born 1893–1940, mostly 1925–1970 magazine fiction; science fiction is about two-thirds of the texts but a third of the words | 17,704,588 | 1,080,954 | 7,160,145 B |

**How good is the approximation.** An exact recount of 3000 listed patterns over the background
books reproduces C and D_b exactly. The NB model of a book's count differs from the empirical
distribution of background book rates by a mean |ΔF| of 0.018.

**Absent patterns.** A pattern below the threshold is not in the table; its background count is
only known to be under the threshold. Such patterns (coinages, names) are not ranked, because any
ratio would be an artefact of the threshold. Templates grown beyond the lattice (§7) get an upper
bound instead.

## 4. Candidates

`mine.ts`. The engine needs at least 2 texts (3 or more recommended).

1. **Count** every background-table pattern per text.
2. **Generate candidates**: total count ≥ 5, present in ≥ 2 texts, pooled ratio ≥ 1.2.
3. **Exclude names**: a pattern with a proper-noun slot, or a W/L pattern capitalised
   mid-sentence in more than half of its occurrences.
4. **Closed-pattern rule**: a pattern P is *explained* by a sub-pattern S (a contiguous sub-n-gram,
   or an anchor of a gapped template) when log ratio(P) − log ratio(S) < log 1.25. Explained
   patterns are not ranked; they are shown as members of S's cluster.
5. **Pool** up to 20,000 candidates, count their occurrences in the author's 2000-token chunks, and
   collect their matches for grouping and fragments.

## 5. Scores

### 5.1 Cinnamon score (the habits list)

`cinnamon.ts`. The question: which habit would a reader notice in every book?

- **Cautious background rate.** μ⁺ = (C + 1 + 1.2816 · √(C + 1)) / N, about the 90 % upper value of
  the background rate, so a rare background pattern cannot get a huge lift by luck.
- **Per-book log lift.** ℓ_b = log((x_b + ½) / (μ⁺ · E_b + ½)). The pseudo-count ½ on both sides
  shrinks small counts towards a lift of 1.
- **Robust lift.** R = the 20th percentile of ℓ_1..ℓ_n (linear interpolation): a lift that holds in
  about 80 % of the books. A pattern concentrated in one series has a low ℓ_b in the other books,
  so R stays low. This is the ranking basis.
- **Floors.** Present in at least 75 % of the books (of the text units, for short stories, §6); median per-book rate at least 2.5 · 10⁻⁵ per
  token (about 3 per 100k words). Punctuation-only patterns also need a background rate of at least
  50 per million (this removes bracket and nested-quote artefacts but keeps `;` and `—`). Bare
  numbers never qualify.
- **Within-author penalty.** ε²_KW is the Kruskal–Wallis effect size of the pattern's chunk rates
  grouped by book: ε² = H / (m − 1), with H the tie-corrected statistic over m chunks, clipped to
  [0, 1]. It is 0 when this pattern cannot tell the books apart and 1 when it separates them
  perfectly. This is the second side of the membership-inference criterion.
- **Topic penalty.** Scene vocabulary clumps. In the author's own books it occurs in fewer chunks
  than its per-book rate predicts. Let P = (chunks containing it + 5) / (Σ_chunks (1 − e^(−r_b·e_j)) + 5),
  with r_b the book's own rate and e_j the chunk length. Then

  topic = 4 · max(0, −log(P / 0.85)) · min(1, 2 · (1 − speech share)) + 0.8 · max(0, log(0.25 / k_b)).

  The first (scene) term applies only to patterns with a content noun, and fades for dialogue,
  which clumps in dialogue scenes. The second (background) term applies to a pattern's content
  nouns that are bursty in the background (k_b < 0.25, at least 25 background hits), such as the
  vocabulary of westerns or sea novels. Abstract nouns and rare synonyms (§8) are spared both terms:
  *edifice*, *attachment*, *sensibility*.
- **Readability penalty.** 0.3 per unfilled gap, plus 0.2 when a gap borders only punctuation.
- **Score.** cinnamon = R − 1.0 · ε²_KW − topic − readability, or −∞ when a floor fails.

### 5.2 Display number: typical lift

`cinnamon.ts: typicalLift`, `report.ts: bgIsRare`. The robust lift is conservative and shrunk for
short books. The number shown is the **typical lift**: the median over books of (x_b / E_b) ÷
((C + ½) / N). "In a typical book, N times as often as in the background." Conrad's *immobility*
has robust ×5.7 but typical ×144.

When the background evidence is thin, the multiplier rests on the pseudo-count. If the background
has fewer than 10 hits, or the typical lift is ×100 or more on fewer than 25 hits (`bgRare`), the
site writes "almost absent in the background (n hits)" instead of a number. Templates whose
background count is only an upper bound (§7) show "≥".

### 5.3 Display floors and weaker entries

`mine.ts`. A list shows entries with robust lift ≥ ×2 and typical lift ≥ ×4. When fewer than 10
entries pass, weaker ones with robust lift ≥ ×1.5 and typical lift ≥ ×2.5 fill the list up to 10,
after the strong ones, marked `weak` ("weaker" on the site). Fritz Leiber's list is all weaker
entries; Poul Anderson has one strong entry and nine weaker ones. Every classic author has at least
14 strong entries.

### 5.4 Fingerprint (attribution ranking)

`scoring.ts`. The question: which patterns let an attacker tell an unseen passage of this author
from the background (standing in for the general English of its period), while telling the author's books apart as badly as possible? The background
distributions are the NB models of §3.

- `chunkauc`: for each book, the mean over its chunks of F_bg(y), where F_bg is a hurdle model of a
  background chunk count: P(0) = 1 − D_c / N_c, and the positive part is a zero-truncated
  NB(μL, k_c). The books are combined by a soft minimum, softmin_τ(a) = −τ · log mean exp(−a_b / τ)
  with τ = 0.05.
- `bookauc`: a_b = P(Y < x_b) + ½ · P(Y = x_b), with Y ~ NB(μE_b, k_b), book b's percentile among
  background books of the same length, combined by the same soft minimum.
- `margin`: g_b = log((x_b + ½) / (Q₀.₉₅[NB(μE_b, k_b)] + ½)), summarised as mean(g) −
  t₀.₉₅,ₙ₋₁ · s_g · √(1 + 1/n).
- `mia` = 2 · (chunkauc − ½) − 0.5 · ε²_KW; `miab` = bookauc − 0.5 · ε²_KW + 0.05 · tanh(margin).
- **fingerprint** (`hybrid` in the code): patterns with a background rate of at least 100 per
  million are ranked by `mia`, rarer ones by `miab`, and the two rankings are interleaved 1:1.

### 5.5 Baselines

- `ratio`: log((Σx + ½) / (μ · ΣE + ½)), the pooled ratio with no consistency rule.
- `blatt`: the same ratio, kept only if present in at least half of the books, at an author rate of
  at least 1 per 100k, with μ ≥ 10⁻⁶, and not a name (Blatt's four rules). `blattW`: single words.
- `zeta`: the share of the author's 2000-token chunks that contain the pattern, minus D_c / N_c
  (Burrows' Zeta).

## 6. Short texts: text units

`cinnamon.ts: textUnits`. With 3–15k-word stories, per-book floors measure length, not habit: a
habit used once per 20k words is absent from most 3k-word stories, and the robust lift of tiny books
is about ×1. So texts are binned into **units** before every book-level statistic (coverage, robust
lift, median rate, typical lift). With U = min(20,000 tokens, author's tokens / 6):

- a text of at least U tokens is its own unit;
- shorter texts are pooled, in input order, into units of at least U tokens;
- a last, under-filled bin joins the previous bin of short texts.

Per-text counts and "in k/n books" are still reported per text, so an entry can pass the 75 %
coverage floor on units while showing less than 75 % of the texts: Howard's *bestial* is in 21 of
his 33 texts. Classic novels are unaffected.
Against the mid-century background, Robert E. Howard kept 3 entries above the floors without units
and more than 15 with them.

## 7. Templates, fillers and grouping

`mine.ts`, `extend.ts`, `group.ts`.

**Maximal templates.** Each cluster head is grown greedily into its most specific readable form
(at most 8 tokens). One step can add a neighbouring token (literal or POS class; a class at an edge
must raise the score by at least 0.05), add a literal plus a class on either side, fill a gap with
its literal or POS content, or specialise a class slot to a literal. A step must keep at least 40 %
of the matches and keep the floors. It must not lower the score: a drop of 0.1 is allowed for a
continuation that keeps at least 80 % of the matches, and the total drop from the seed is capped at
0.15. So `rate`, `at any` and `at any … not` show as *at any rate*, and `present moment` as *at the
present moment*.

**Background bound for grown templates.** A template longer than the lattice (family `X`) has no
exact background count. Its count is bounded from above by the smallest count among the stored
sub-windows that generalise it, or by the family threshold − 1. Its lift is then a lower bound,
shown with "≥".

**Fillers.** Every POS slot and gap reports its 5 most frequent fillers, skipping proper nouns:
Burroughs' `in an NOUN to VERB` → effort 43, attempt 24, endeavor 8.

**Grouping into entries.** Each entry joins a head greedily, against the head only (no chains):

- **Variants** share a signature: the stems of the content words after dropping punctuation and
  articles (*trail · trails · trail.*; *discern · discerned*).
- **Overlap**: at least 50 % of the matches overlap, both ways.
- **Families** by kind:
  - *dialect* (family D): elided spellings wherever they occur (a dialect narrator writes *'im*
    outside quotes too), and spellings rarer than 5 per million in the background that are used at
    least 75 % inside dialogue (*thet*, *mebbe*) and are not standard English word forms (0.8: the
    SCOWL size-60 en_US and en_GB lists with their inflections, `wordlist.ts`, built by
    `engine/scripts/build-wordlist.py`). A word rare only in the background's era or genre
    (Simmons' *anymore* and *shit*, Howard's *slew* and *slay*, against 1925–1965 fiction) is a
    standard word, so it stays a habit. Standard clitics (*'s*, *'ve*, *n't*) never count;
  - *spelling preferences* (family O, `spelling.ts`): US/UK and archaic pairs (*toward/towards,
    gray/grey, among/amongst, shew/show*, -our/-or, -re/-er, -ise/-ize, -ll-/-l-, -ence/-ense). A
    template counts when its word's alternative is common in the background (both at least 20 hits,
    the alternative at least 25 % of the pair) and the author prefers it at least 4:1. All of an
    author's spelling preferences form one entry, ranked below the first 10 entries unless its
    typical lift reaches ×50, because spelling often follows the publisher.

Every number of a merged entry (lifts, coverage, per-book counts, speech share, floors) comes from
the union of its members' matches. Its background count is the sum of the members' counts, each
weighted by the share of its matches not covered by earlier members. Habits are ranked by the union
score. Families are ranked by their best member, because weaker forms dilute the union lift.

**Speech share.** The share of an entry's matches whose first alphabetic token is inside quoted
dialogue. The leading comma or quote of `," said he` does not count, so tag families read as
narration (Doyle 44 %, Dickens 12 %). The site shows it, so a character's voice is not taken for the
narrator's.

## 8. Habits and recurring subject matter

`lexclass.ts`, data in `lexclass-data.ts`, built from WordNet 3.0 by `engine/scripts/build-lexclass.py`.

**Word classes.** For each noun lemma, the main sense (first in WordNet's frequency order) decides:

- **topical**: noun.animal, artifact, object, location, plant, body, food, substance, group or
  person, except everyday person nouns (at least 1000 background hits: *girl*, *stranger*, *captain*,
  *gentleman*), which are how narrators refer to characters;
- **abstract**: every other class (attribute, feeling, cognition, communication, state, act, event,
  time…);
- **rare synonym → abstract**: the word is compared with the most frequent plain lemma of its main
  synset, weighted by how often that lemma has this sense (the larger of its tagged share and 1 /
  number of senses). If that lemma is at least 3 times as frequent in the background, using the rare
  word is a choice: *edifice* (~ building), *visage* (~ countenance), *garb* (~ dress) are habits.
  *personage*, which has no plain synonym in WordNet, is listed by hand.

At run time a class applies only to words the author's texts tag as NOUN at least half the time,
which removes homographs (*shook*, *pursued*, *trailed*). A few words are topical whatever their tag
(*ashore, aboard, overboard, afloat, magic, magical, sorcery, witchcraft*). Word frequencies come
from the classic background for both eras.

**Subject-matter entries.** An entry is recurring subject matter when it has exactly one content
word, given literally (no class slot, no gap), that word is topical and not a name, and the word
alone is at least ×3 over the background (pooled). So the word carries the lift: *tracks of* is
subject matter, *hand upon* is not. Dialect, tag and spelling entries stay habits even when their
word is topical. Subject matter is ranked among itself by the cinnamon score without the topic
penalty, and a report holds up to 20 entries (`report.subject`). Everything else is a **habit**
(`report.patterns`).

Consistent subject matter across all books is not the Fremen case, and it is informative (Zane
Grey: *trail, tracks, ridge, hoofs*). But it is not a cinnamon expression, and the score cannot
separate it from habits without also killing words like *edifice*. So it gets its own collapsed
section on the site.

## 9. Fragments

`report.ts`. Each entry carries its scores, the per-million rates of author and background, per-book
counts, ε²_KW, speech share, members, fillers and fragments. Fragments are taken from the books
round-robin (most occurrences first), with a golden-ratio stride inside a book. Each is the sentence
around the match, cut to ±110 characters, with the matched ranges highlighted (both anchors of a
gapped template) and raw character offsets. `session.patternsInRange(doc, charStart, charEnd)` maps
any character span back to the lattice patterns that match inside it; the neural experiment uses
it.

## 10. Evaluation protocol

`engine/src/cli/eval.ts`. The splits are fixed in `corpus/split.csv` and `corpus/mid_split.csv`.
About 30 % of each target author's books (at least 2) go to test, spread over series. 30 % of the
background *authors* go to test, so the negative background books are by authors never seen when
mining.

| corpus | target authors | target train / test | background train / test |
|---|---|---|---|
| classic | 22 | 163 / 70 books | 162 / 68 books |
| mid-century | 10 | 133 / 59 texts | 526 / 224 texts |

- **Detector.** Each list's top-K entries score a text with no training: the mean over patterns of
  clip((x − μE) / √(μE + (μE)² / k_b + 1), −5, 5), an NB z-score with equal weights.
- **Held-out.** Mine each target author's train books. Positives are that author's test books.
  Negatives are the background test books plus the other target authors' test books. AUC is
  computed per book, on 5000-token chunks and on 1000-token chunks. "Worst" is the minimum over
  positive books of that book's chunk AUC. Book-level AUC saturates, so **1000-token chunks at K = 30
  are the headline metric**.
- **Series transfer.** Mine on all books of one series, test on the author's other books. Classic:
  Barsoom (Burroughs), Oz (Baum), Holmes (Doyle), Barsetshire (Trollope), Cthulhu (Lovecraft), Tom
  Sawyer (Twain). Mid-century: Conan (Howard), Lensman (Smith), Terro-Human (Piper).
- **Leakage of the top 30.** A pattern leaks when it has a proper-noun slot or is mostly
  capitalised, or when more than 50 % of the author's occurrences are in one book, or more than 50 %
  of its rate mass is in one series or book group (length-normalised).
- **Unit tests** (vitest) include a synthetic injection test. A template injected into all 6 books
  of an author ranks first for every variant. An equally frequent template injected into one book
  stays outside the top 10 for every membership-inference variant, while the raw ratio ranks it.

## 11. Results (engine 0.6)

Means over runs, K = 30, AUC on 1000-token chunks.

**Classic** (22 held-out runs, 6 series runs, `background-v4`):

| list | held-out | worst book | 5000-token chunks | leakage | series | series worst | series leakage | K = 100 held-out / series |
|---|---|---|---|---|---|---|---|---|
| ratio | 0.753 | 0.669 | 0.904 | 0.709 | 0.729 | 0.624 | 0.528 | 0.858 / 0.832 |
| blatt | 0.807 | 0.730 | 0.939 | 0.479 | 0.783 | 0.670 | 0.378 | 0.891 / 0.862 |
| zeta | **0.911** | **0.864** | 0.967 | 0.100 | 0.875 | **0.815** | 0.306 | 0.922 / 0.897 |
| fingerprint | 0.903 | 0.850 | 0.968 | **0.006** | **0.881** | 0.806 | **0.072** | 0.926 / 0.879 |
| **habits** | 0.891 | 0.850 | **0.979** | 0.018 | 0.864 | 0.771 | 0.078 | **0.938 / 0.906** |
| habits + subject | 0.894 | 0.850 | 0.980 | 0.024 | 0.855 | 0.755 | 0.083 | 0.939 / 0.907 |
| subject only | 0.712 | 0.655 | 0.834 | 0.222 | 0.698 | 0.610 | 0.223 | 0.720 / 0.737 |

Series habits per run (engine 0.5; Tom Sawyer is 0.622 on engine 0.6): Barsoom 0.958, Oz 0.949, Holmes 0.796, Barsetshire 0.894,
Cthulhu 0.969, Tom Sawyer 0.623. Engine 0.6 changed classic results only through the pooling of
Lovecraft's stories, which lowered the Cthulhu worst-book AUC from 0.961 to 0.789.

**Mid-century** (10 held-out runs, 3 series runs, `background-mid-v1`):

| list | held-out | worst book | 5000-token chunks | leakage | series | series worst | series leakage | K = 100 held-out / series |
|---|---|---|---|---|---|---|---|---|
| ratio | 0.820 | 0.645 | 0.947 | 0.740 | 0.773 | 0.482 | 0.333 | 0.915 / 0.864 |
| blatt | 0.891 | 0.779 | **0.978** | 0.283 | 0.790 | 0.581 | 0.100 | 0.935 / 0.878 |
| zeta | **0.928** | **0.854** | 0.974 | 0.257 | **0.934** | **0.768** | 0.111 | 0.945 / 0.940 |
| fingerprint | 0.886 | 0.788 | 0.968 | 0.190 | 0.919 | 0.737 | **0.000** | 0.916 / 0.935 |
| **habits** | 0.878 | 0.750 | 0.976 | **0.157** | 0.901 | 0.672 | **0.000** | 0.921 / 0.948 |
| habits + subject | 0.883 | 0.763 | **0.978** | 0.163 | 0.910 | 0.694 | 0.011 | 0.927 / **0.952** |
| subject only | 0.747 | 0.582 | 0.851 | 0.395 | 0.835 | 0.623 | 0.056 | 0.760 / 0.851 |

Without Frank Herbert (5 stories, so his held-out run mines 2–3 and every pattern sits in one of
them: 0.93 leakage for habits): held-out AUC / leakage is ratio 0.803 / 0.711, Blatt 0.885 / 0.204, Zeta 0.924 / 0.174, fingerprint
0.881 / 0.104, habits 0.878 / 0.070, subject 0.774 / 0.328.

Mid-century held-out per author (habits): Dick 0.938, Bradbury 0.927, Howard 0.960, Leiber 0.756,
Piper 0.919, Anderson 0.801, Silverberg 0.811, Smith 0.958, Harrison 0.832, Herbert 0.874. Series
transfer (habits): Conan 0.901, Lensman 0.898, Terro-Human 0.905, no leakage in any. Mined on the
Conan stories, Howard's top habits are *the black* (pulp-era racial description, shown as found),
*bestial*, *grim* and *writhing*.

**Reading the tables.** Zeta is the strongest raw detector in both eras, but a quarter to a third of
its top 30 leaks in some setting. The habits list is within 2–5 AUC points of it, leaks far less,
and with K = 100 is the best detector on the classic authors. Subject matter alone is a weak, leaky
detector, which is the reason to keep it out of the habits.

## 12. Runtime

In the browser (headless Chromium, through the live site, engine 0.3), 12 Conan Doyle novels
(1,376,824 tokens) take about 21 s, about 15 s per million tokens. Three short stories take
1.5–2 s, about half of it loading the model.

## 13. Known weaknesses

- **Register shifts.** Mined on the Tom Sawyer books, every method transfers badly (habits 0.622):
  the series is narrated in Huck's dialect, so it is a register rather than a topic, and the
  within-author penalty cannot see it because all mining books share it.
- **Edition effects.** Punctuation and spelling follow the edition. Spelling preferences are
  labelled, but punctuation habits (Trollope's *"Well;"*) cannot be told from the compositor's.
- **The subject-matter classifier** goes by the main WordNet sense: homographs slip through (*cos*
  as lettuce, *grotesque*), group nouns in constructions count as subject (*rows of*, *band of*,
  *tract of*), Burroughs' *beasts* (main sense: a cruel person) and *prey* (often tagged VERB) stay
  habits, and the rare-synonym rule moves about 500 forms to abstract, some of them concrete (*rill,
  hovel, vestibule, shack*).
- **Extension is greedy.** It needs 40 % of the matches to continue one way, so habits with varied
  continuations stay short (`be … should`); fillers make up for some of it.
- **Robust lift depends on book length**, through the ½ pseudo-count; the typical lift and text
  units side-step this for display, but the ranking still favours long books.
- **The 75 % floor** drops strong habits that skip a book or two (Wodehouse *blighter*, Lovecraft
  *eldritch*, Jacobs *ses*).
- **Opaque POS templates** (`ADJ NOUN of NOUN and`) remain.
- **Background era.** The classic background is mostly 19th-century narration, and contemporaries
  of the later classic authors are scarce, so period words (*upon*, *whilst*, Lovecraft's
  *glimpsed*) can rank. The mid-century word classes use the classic background's frequencies. There
  is no background for contemporary fiction.
