# Algorithm

This is the method behind engine 0.2 (tokenizer version 3, background model `background-v2`). The
code is in `engine/src/core`. File names below are relative to it. Method constants are written
plainly. Measured results are wrapped in HTML comment markers named `num` in the source, so they can be
updated after a new run.

Notation: the author's books are b = 1..n, with count x_b of a pattern and exposure E_b (real tokens)
in book b. The background has N tokens, and the pattern occurs C times in it.

## 1. Tokens

`tokenize.ts`, `lexicon.ts`. Texts are tagged with wink-nlp and `wink-eng-lite-web-model` (sentence
boundaries and UPOS). Normalisation uses same-length replacements only, so every token keeps its
character offsets into the raw file. Each token has:

- a **literal form**: lower-cased, with typographic variants unified. `--`, `—` and `–` become
  `—`. All quotation marks (single or double, curly or straight) become one symbol, and adjacent
  quotes (nested quotations) become one token. `...` and `…` become `...`. Gutenberg conventions are
  removed: `_italics_`, `[12]` footnote marks, `*` ornaments, and `to-day`/`to-morrow`/`to-night`;
- its **UPOS** tag and flags: punctuation, function word, proper noun, capitalised mid-sentence;
- an **abstract form**: the literal for about 230 fixed function words and punctuation marks, the
  UPOS tag otherwise.

A sentence-start marker precedes every sentence (rendered as `[sentence start]`).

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

## 3. Background model

`background.ts`. The model is built from the 162 background books of the train split
(<!-- num -->18,300,972<!-- /num --> tokens) with the same tokenizer and lattice.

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
  Y ~ NB(mean μE, shape k_b);
- **k_c**, the NB shape of the per-chunk counts, k_c = m² / (v − m) over full chunks.

The shapes are stored as one byte each on a log grid. The file is a JSON header (lattice
configuration, thresholds, book exposures, tokenizer version) followed by delta-encoded hash columns
and varint counts, gzipped. `background-v2` holds <!-- num -->1,187,888<!-- /num --> patterns
(W <!-- num -->33,417<!-- /num -->, L <!-- num -->500,063<!-- /num -->, A <!-- num -->357,603<!-- /num -->,
G <!-- num -->296,797<!-- /num -->, S 8): <!-- num -->9.72 MB<!-- /num --> raw and
<!-- num -->7.90 MB<!-- /num --> gzipped.

**How good is the approximation.** An exact recount of 3000 listed patterns over the background
books reproduces C and D_b exactly. The NB model of a book's count, compared with the empirical
distribution of background book rates, is off by a mean |ΔF| of <!-- num -->0.018<!-- /num -->
(90th percentile <!-- num -->0.041<!-- /num -->). The chunk model is off by a mean of
<!-- num -->0.0008<!-- /num -->.

**Absent patterns.** A pattern below the threshold is not in the table; its background count is
only known to be under the threshold. Such patterns (coinages, names, dialect) are not ranked,
because any ratio would be an artefact of the threshold. Templates grown beyond the lattice (§6)
get an upper bound instead.

## 4. Candidates

`mine.ts`. The engine needs at least 2 texts (3 or more recommended).

1. **Count** every background-table pattern per book.
2. **Generate candidates**: total count ≥ 5, present in ≥ 2 books, pooled ratio ≥ 1.2.
3. **Exclude names**: a pattern with a proper-noun slot, or a W/L pattern capitalised
   mid-sentence in more than half of its occurrences.
4. **Closed-pattern rule**: a pattern P is *explained* by a sub-pattern S (a contiguous sub-n-gram,
   or an anchor of a gapped template) when log ratio(P) − log ratio(S) < log 1.25. Explained
   patterns are not ranked; they are shown as members of S's cluster.
5. **Pool** up to 20,000 candidates from the cheap book-level rankings, count their occurrences in
   the author's chunks, and collect their matches for clustering and fragments.

## 5. Scores

### 5.1 Cinnamon (display ranking)

`cinnamon.ts`. The question is: which habit would a reader notice in every book?

- **Cautious background rate.** μ⁺ = (C + 1 + 1.2816 · √(C + 1)) / N, about the 90 % upper value of
  the background rate. A rare background pattern cannot get a huge lift by luck.
- **Per-book log lift.** ℓ_b = log((x_b + ½) / (μ⁺ · E_b + ½)). The pseudo-count ½ on both sides
  shrinks small counts towards a lift of 1.
- **Robust lift.** R = the 20th percentile of ℓ_1..ℓ_n, with linear interpolation: a lift that holds
  in about 80 % of the books. A pattern concentrated in one series has low ℓ_b in the other books,
  so R stays low. This is the "×N" the site shows.
- **Floors.** The pattern must occur in at least 75 % of the books, and the median per-book rate
  must be at least 2.5 · 10⁻⁵ per token (about 3 per 100k words). Punctuation-only patterns also
  need a background rate of at least 50 per million, which removes bracket and nested-quote
  artefacts but keeps `;`, `—` and `, —`. Names are excluded.
- **Within-author penalty.** ε²_KW is the Kruskal–Wallis effect size of the pattern's chunk rates
  grouped by book: ε² = H / (m − 1), with H the tie-corrected Kruskal–Wallis statistic over m
  chunks, clipped to [0, 1]. It is 0 when the books cannot be told apart by this pattern and 1 when
  they separate perfectly. This is the second side of the membership-inference criterion.
- **Score.** cinnamon = R − 1.0 · ε²_KW − readability penalty, or −∞ when a floor fails. The
  readability penalty is 0.3 per unfilled gap, plus 0.2 when a gap borders only punctuation.

Function words lose naturally: their lift is ×1.3–2.5. Over the 22 authors' top 30, single function
words and punctuation make up <!-- num -->0.2 %<!-- /num --> of entries, the median pooled ratio
is <!-- num -->×8.8<!-- /num -->, and <!-- num -->82 %<!-- /num --> of entries are at least ×5. For the
fingerprint ranking as measured in engine v1, the same figures are <!-- num -->18.5 %<!-- /num -->,
<!-- num -->×2.7<!-- /num --> and <!-- num -->22 %<!-- /num -->.

### 5.2 Fingerprint (attribution ranking)

`scoring.ts`. The question is: which patterns let an attacker tell an unseen passage of this
author from general English, while telling the author's books apart as badly as possible? The
background distributions are the NB models of §3.

- `chunkauc`: for each book, the mean over its chunks of F_bg(y), where F_bg is a hurdle model of a
  background chunk count: P(0) = 1 − D_c / N_c, and the positive part is a zero-truncated
  NB(μL, k_c). The books are combined by a soft minimum, softmin_τ(a) = −τ · log mean exp(−a_b / τ)
  with τ = 0.05. This is the AUC of a one-pattern attacker on chunks, for the author's worst books.
- `bookauc`: a_b = P(Y < x_b) + ½ · P(Y = x_b), with Y ~ NB(μE_b, k_b). This is book b's percentile
  among background books of the same length, combined by the same soft minimum.
- `margin`: g_b = log((x_b + ½) / (Q₀.₉₅[NB(μE_b, k_b)] + ½)), summarised as mean(g) −
  t₀.₉₅,ₙ₋₁ · s_g · √(1 + 1/n). It measures how far a new book is expected to clear a threshold set
  at the background's 95th percentile.
- `mia` = 2 · (chunkauc − ½) − 0.5 · ε²_KW.
- `miab` = bookauc − 0.5 · ε²_KW + 0.05 · tanh(margin).
- **fingerprint** (called `hybrid` in the code): patterns with a background rate of at least 100
  per million, which a 1–2k chunk usually contains, are ranked by `mia`; rarer ones by `miab`; the
  two rankings are interleaved 1:1.

### 5.3 Baselines

- `ratio`: log((Σx + ½) / (μ · ΣE + ½)), the pooled ratio with no consistency rule.
- `blatt`: the same ratio, kept only if present in at least half of the books, at an author rate of
  at least 1 per 100k, with μ ≥ 10⁻⁶, and not a name (Blatt's four rules). `blattW` is the same
  for single words only.
- `zeta`: the share of the author's 2000-token chunks that contain the pattern, minus D_c / N_c
  (Burrows' Zeta).

## 6. Redundancy, maximal templates and fillers

`mine.ts`, `extend.ts`.

**Clustering.** The engine walks greedily down the ranking (at least 6·K patterns, until K clusters):

1. *Subsumption.* A pattern joins the cluster keyed by its most general anchor, a W/L sub-pattern
   with ratio ≥ 2 (`upon` ⊂ `of NOUN upon` ⊂ `NOUN upon the NOUN.`).
2. *Overlap.* Otherwise, it joins a cluster when at least 50 % of its occurrences intersect the
   cluster's occurrences and it touches at least 10 % of the head's. Sentence-length patterns never
   cluster by overlap.
3. Explained patterns (§4) join their root's cluster.

**Maximal templates.** Each cluster head is grown greedily into its most specific readable form.
One step can:

- add a neighbouring token, literal or POS class (a class at an edge must raise the score by at
  least 0.05);
- add a literal plus a class on either side;
- fill a gap with its literal or POS content;
- specialise a class slot to a literal.

A step must keep at least 40 % of the matches and keep the floors. It must not lower the score: a
drop of 0.1 is allowed for a continuation that keeps at least 80 % of the matches, and the total
drop from the seed is capped at 0.15. Clusters whose templates overlap by at least 50 % merge, and
the best-scoring member becomes the head. So `rate`, `at any` and `at any … not` show as *at any
rate*, and `present moment` as *at the present moment*. Other growths: `with reference` → *with
reference to*, `though he were` → *as though he were*, `may be VERB that` → *it may be VERB that*.

**Background bound for grown templates.** A template longer than the lattice (family `X`) has no
exact background count. Its count is bounded from above by the smallest count among the lattice
sub-windows that generalise it, or by the family threshold − 1 when no such window is stored. Its
ratio is then a lower bound, marked "≥" (`ratioIsLowerBound`). In the v2 run,
<!-- num -->5 %<!-- /num --> of the top 30 were grown beyond the lattice.

**Fillers.** Every POS slot and gap reports its 5 most frequent fillers with counts: Trollope's
`it may be VERB that` → said 23, presumed 19, imagined 12, remembered 12, supposed 8.
<!-- num -->20 %<!-- /num --> of top-30 entries carry fillers.

**Words absent from the background** obey the same coverage rule and name filter, so book-specific
coinages do not reach that list either.

## 7. Fragments

`report.ts`. Each reported cluster carries its scores, the per-million rates of author and
background, per-book counts, ε²_KW, its members, fillers and fragments. Fragments are taken from
the books round-robin (most occurrences first), with a golden-ratio stride inside a book. Each is
the sentence around the match, cut to ±110 characters, with the matched ranges highlighted (both
anchors of a gapped template) and raw character offsets.
`session.patternsInRange(doc, charStart, charEnd)` maps any character span back to the lattice
patterns that match inside it; the neural experiment uses it.

## 8. Evaluation protocol

`engine/src/cli/eval.ts`. The split is fixed in `corpus/split.csv`. About 30 % of each target
author's books (at least 2) go to test, spread over series. 30 % of the background *authors* go to
test, so the negative background books are by authors never seen when mining.

- **Detector.** Each ranking's top-K cluster heads score a text with no training: the mean over
  patterns of clip((x − μE) / √(μE + (μE)² / k_b + 1), −5, 5), an NB z-score with equal weights.
- **Held-out.** Mine each target author's train books. Positives are that author's test books.
  Negatives are the 68 background test books plus the other target authors' test books. The AUC is
  computed per book, on 5000-token chunks and on 1000-token chunks. "Worst" is the minimum over
  positive books of that book's chunk AUC. Book-level AUC saturates (0.99 and above), so
  **1000-token chunks at K = 30 are the headline metric**.
- **Series transfer.** Mine on all books of one series, test on the author's other books: Barsoom
  (Burroughs), Oz (Baum), Holmes (Doyle), Barsetshire (Trollope), Cthulhu (Lovecraft) and Tom
  Sawyer (Twain).
- **Leakage of the top 30.** A pattern leaks when it has a proper-noun slot or is mostly
  capitalised, or when more than 50 % of the author's occurrences are in one book, or more than
  50 % of its rate mass is in one series or book group. Rate mass is normalised by length, so a big
  series is not penalised for its size.
- **Unit tests** (vitest) include a synthetic injection test. A template injected into all 6 books
  of an author ranks first for every variant. An equally frequent template injected into one book
  stays outside the top 10 for every membership-inference variant, while the raw ratio ranks it.

## 9. Results (engine v2)

Means over the 22 held-out runs and the 6 series runs, K = 30, AUC on 1000-token chunks unless
noted.

| ranking | held-out | worst book | 5000-token chunks | leakage | series | series worst | series leakage | K = 100 held-out / series |
|---|---|---|---|---|---|---|---|---|
| ratio | <!-- num -->0.758<!-- /num --> | <!-- num -->0.675<!-- /num --> | <!-- num -->0.906<!-- /num --> | <!-- num -->0.706<!-- /num --> | <!-- num -->0.725<!-- /num --> | <!-- num -->0.626<!-- /num --> | <!-- num -->0.539<!-- /num --> | <!-- num -->0.859 / 0.832<!-- /num --> |
| blatt | <!-- num -->0.807<!-- /num --> | <!-- num -->0.727<!-- /num --> | <!-- num -->0.937<!-- /num --> | <!-- num -->0.477<!-- /num --> | <!-- num -->0.783<!-- /num --> | <!-- num -->0.678<!-- /num --> | <!-- num -->0.383<!-- /num --> | <!-- num -->0.891 / 0.862<!-- /num --> |
| zeta | **<!-- num -->0.908<!-- /num -->** | <!-- num -->0.858<!-- /num --> | <!-- num -->0.966<!-- /num --> | <!-- num -->0.100<!-- /num --> | <!-- num -->0.879<!-- /num --> | <!-- num -->0.819<!-- /num --> | <!-- num -->0.294<!-- /num --> | <!-- num -->0.922 / 0.897<!-- /num --> |
| bookauc | <!-- num -->0.881<!-- /num --> | <!-- num -->0.834<!-- /num --> | <!-- num -->0.968<!-- /num --> | <!-- num -->0.014<!-- /num --> | <!-- num -->0.877<!-- /num --> | <!-- num -->0.820<!-- /num --> | <!-- num -->0.078<!-- /num --> | <!-- num -->0.922 / 0.913<!-- /num --> |
| mia | <!-- num -->0.904<!-- /num --> | <!-- num -->0.850<!-- /num --> | <!-- num -->0.965<!-- /num --> | <!-- num -->0.000<!-- /num --> | <!-- num -->0.875<!-- /num --> | <!-- num -->0.805<!-- /num --> | <!-- num -->0.089<!-- /num --> | <!-- num -->0.930 / 0.882<!-- /num --> |
| fingerprint | <!-- num -->0.900<!-- /num --> | <!-- num -->0.843<!-- /num --> | <!-- num -->0.966<!-- /num --> | <!-- num -->0.006<!-- /num --> | **<!-- num -->0.885<!-- /num -->** | <!-- num -->0.812<!-- /num --> | <!-- num -->0.072<!-- /num --> | <!-- num -->0.922 / 0.882<!-- /num --> |
| **cinnamon** | <!-- num -->0.897<!-- /num --> | **<!-- num -->0.853<!-- /num -->** | **<!-- num -->0.980<!-- /num -->** | <!-- num -->0.024<!-- /num --> | <!-- num -->0.853<!-- /num --> | <!-- num -->0.780<!-- /num --> | <!-- num -->0.089<!-- /num --> | **<!-- num -->0.941 / 0.905<!-- /num -->** |

Leakage is the share of the top 30.

**The trade-off.** As a detector at K = 30, cinnamon gives up <!-- num -->0.003<!-- /num --> on
held-out chunks, gains on the worst book and on 5000-token chunks, and loses
<!-- num -->0.032<!-- /num --> on series transfer. The loss comes from lexical habits that are series
vocabulary when only one series is mined: Barsoom gives *warriors, sword, craft, palace* (transfer
still <!-- num -->0.931<!-- /num -->), Holmes gives *my companion, facts, clue, cab*
(<!-- num -->0.766<!-- /num --> against <!-- num -->0.843<!-- /num --> for the fingerprint). With
all of an author's books, as in the gallery, coverage across series removes most of this.

**Tom Sawyer** is the failure for every method: cinnamon <!-- num -->0.626<!-- /num -->,
fingerprint <!-- num -->0.728<!-- /num -->, Zeta <!-- num -->0.584<!-- /num -->. The series is
narrated in Huck's dialect (*reckon, knowed, we was*), so the "series" is a register. The
within-author penalty cannot see it, because all mining books share the register.

**Per author**, held-out, Zeta / fingerprint / cinnamon:

| author | Zeta | fingerprint | cinnamon |
|---|---|---|---|
| Burroughs | <!-- num -->0.979<!-- /num --> | <!-- num -->0.919<!-- /num --> | <!-- num -->0.974<!-- /num --> |
| Baum | <!-- num -->0.966<!-- /num --> | <!-- num -->0.979<!-- /num --> | <!-- num -->0.965<!-- /num --> |
| Doyle | <!-- num -->0.935<!-- /num --> | <!-- num -->0.904<!-- /num --> | <!-- num -->0.936<!-- /num --> |
| Dickens | <!-- num -->0.883<!-- /num --> | <!-- num -->0.857<!-- /num --> | <!-- num -->0.871<!-- /num --> |
| Austen | <!-- num -->0.976<!-- /num --> | <!-- num -->0.974<!-- /num --> | <!-- num -->0.957<!-- /num --> |
| Twain | <!-- num -->0.924<!-- /num --> | <!-- num -->0.908<!-- /num --> | <!-- num -->0.868<!-- /num --> |
| James | <!-- num -->0.913<!-- /num --> | <!-- num -->0.871<!-- /num --> | <!-- num -->0.865<!-- /num --> |
| London | <!-- num -->0.779<!-- /num --> | <!-- num -->0.842<!-- /num --> | <!-- num -->0.816<!-- /num --> |
| Hardy | <!-- num -->0.808<!-- /num --> | <!-- num -->0.875<!-- /num --> | <!-- num -->0.806<!-- /num --> |
| Conrad | <!-- num -->0.917<!-- /num --> | <!-- num -->0.952<!-- /num --> | <!-- num -->0.858<!-- /num --> |
| Wells | <!-- num -->0.819<!-- /num --> | <!-- num -->0.911<!-- /num --> | <!-- num -->0.900<!-- /num --> |
| Stevenson | <!-- num -->0.969<!-- /num --> | <!-- num -->0.947<!-- /num --> | <!-- num -->0.934<!-- /num --> |
| Melville | <!-- num -->0.974<!-- /num --> | <!-- num -->0.886<!-- /num --> | <!-- num -->0.892<!-- /num --> |
| Hawthorne | <!-- num -->0.941<!-- /num --> | <!-- num -->0.909<!-- /num --> | <!-- num -->0.860<!-- /num --> |
| Kipling | <!-- num -->0.749<!-- /num --> | <!-- num -->0.739<!-- /num --> | <!-- num -->0.888<!-- /num --> |
| Wharton | <!-- num -->0.948<!-- /num --> | <!-- num -->0.861<!-- /num --> | <!-- num -->0.919<!-- /num --> |
| Eliot | <!-- num -->0.913<!-- /num --> | <!-- num -->0.850<!-- /num --> | <!-- num -->0.830<!-- /num --> |
| Trollope | <!-- num -->0.990<!-- /num --> | <!-- num -->0.938<!-- /num --> | <!-- num -->0.954<!-- /num --> |
| Wodehouse | <!-- num -->0.781<!-- /num --> | <!-- num -->0.890<!-- /num --> | <!-- num -->0.854<!-- /num --> |
| Lovecraft | <!-- num -->0.923<!-- /num --> | <!-- num -->0.920<!-- /num --> | <!-- num -->0.966<!-- /num --> |
| Zane Grey | <!-- num -->0.965<!-- /num --> | <!-- num -->0.959<!-- /num --> | <!-- num -->0.902<!-- /num --> |
| Wilde | <!-- num -->0.926<!-- /num --> | <!-- num -->0.900<!-- /num --> | <!-- num -->0.911<!-- /num --> |

Zane Grey shows that a high detection AUC does not mean a good list: his cinnamon list is almost all
western vocabulary (see the README's audit).

## 10. Runtime

In the browser (headless Chromium, through the live site), 12 Conan Doyle novels
(<!-- num -->1,377,436<!-- /num --> tokens) take <!-- num -->25.3 s<!-- /num -->, about
<!-- num -->18 s<!-- /num --> per million tokens. Most of it is counting, the pre-filter and the
report step, which includes template growth and fillers.

## 11. Known weaknesses

- **Topic or genre used in every book passes** (Zane Grey *trail, tracks, ridges*; Melville *the
  deck, forecastle, sailor*). Book consistency cannot separate "always writes westerns" from style.
  A genre-matched background, or a penalty for words that are bursty in the background, would.
- **Extension is greedy.** It needs 40 % of the matches to continue one way, so habits with varied
  continuations stay short (`be … should` rather than *it would be better that he should*); fillers
  make up for some of it.
- **Bounded templates understate their lift**, since the bound comes from the shortest generalising
  window.
- **Robust lift depends on book length.** The ½ pseudo-count shrinks short books more: Lovecraft's
  *nameless* is <!-- num -->×4.3<!-- /num --> robust and <!-- num -->×47<!-- /num --> pooled.
- **Tokenisation.** Elision apostrophes (*'tis*, *'im*) become quotation marks; wink ends a sentence
  at `?"`, so a following dialogue tag counts as a sentence start; POS tagging errors leak into A
  patterns.
- **Spelling and edition effects** pass as style (Burroughs *toward*, Baum *center*).
- **The background** is 162 Gutenberg books by authors born 1740–1899. Contemporaries of the later
  authors (Wodehouse, Lovecraft) are scarce, and period words (*upon*, *whilst*) stay visible.
