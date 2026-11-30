import { REPO } from "../App.tsx";

export function How() {
  return (
    <article class="how prose">
      <h1>How it works</h1>

      <h2>From favourite words to habits</h2>
      <p>
        Ben Blatt found each author's favourite words by comparing how often they use a word with how often everyone else does.
        This project does the same for a wider set of patterns and asks one more thing of them: the habit has to be there in each of
        the author's books, not only on average.
      </p>

      <h2>An attacker's view</h2>
      <p>
        Picture an attacker who is handed a book and has to say whether our author wrote it, using one pattern only: they count how
        often it occurs and say “yes” above a threshold. This is a membership-inference attack. A pattern is a cinnamon expression
        when this attack works on <em>every</em> one of the author's books against books by other authors, and, at the same time,
        the same attack <em>fails</em> to tell the author's own books apart. The first condition asks for a real, reliable excess;
        the second asks that the excess belong to the author rather than to one of their books.
      </p>
      <p>
        In practice the miner scores each book separately against background books of the same length, takes a soft minimum over the
        author's books (so one weak book drags the score down, where an average would hide it), and subtracts a penalty when the
        pattern's rate differs strongly between the author's books.
      </p>

      <h2>The Fremen case</h2>
      <p>
        A plain frequency ratio mined on Burroughs's Barsoom novels returns the furniture of Mars: <em>tars, sword, pits, red men,
        plaza, hordes, warriors, silks</em>. That is the vocabulary of one series, and it does not carry over to the rest of his
        books. The book-robust fingerprint ranking on the same novels returns <em>upon, evidenced, trappings, toward, other
        than</em>, and these carry over to his other books. The same happens with Baum's Oz, Doyle's Holmes, Trollope's Barsetshire
        and Lovecraft's Cthulhu stories.
      </p>
      <p>
        The cinnamon ranking leans more on rare words, so it also needs a topic guard: words that clump in some scenes and are absent
        from the rest of the chapter (Zane Grey's <em>trail</em>, <em>valley</em>, <em>camp</em>; Melville's <em>forecastle</em>) are
        penalised, while habits spread evenly through the text (<em>no small</em>, <em>imputed</em>, <em>immobility</em>). With that
        penalty Melville's top 10 lost all five ship words it had.
      </p>
      <p>
        Two more guards: names never count (words tagged as proper nouns, or capitalised in mid-sentence more than half the time), and
        words too rare in the background to estimate are listed separately as “absent from the background” instead of being ranked.
        That list is where coinages and dialect end up.
      </p>
      <p>
        The guard has limits. Mark Twain's Tom Sawyer books are narrated in Huck's dialect, so mining them yields <em>reckon</em> and
        <em> if you was</em>, which do not carry over to Twain's other books: a narrator's register looks like style to any statistic
        that only sees books in that register. The topic guard is partial (Grey keeps <em>ridges</em>), and spelling conventions
        pass as habits, such as Burroughs's <em>toward</em> and Baum's American <em>center</em> against a mostly British background.
      </p>

      <h2>Dialogue and dialect</h2>
      <p>
        Every pattern carries the share of its matches that fall inside quoted dialogue, shown as “mostly in dialogue” or
        “narration” when it is clear-cut. Two kinds of habit are collected into a single entry. A <em>character voice / dialect</em>{" "}
        entry gathers elided and eye-dialect spellings (<em>'tis, knowed</em> in Hardy; <em>thet, hoss, goin'</em> in Zane Grey) that
        would otherwise fill the list one spelling at a time. A <em>dialogue tags</em> entry gathers an author's inverted speech
        tags: Baum's <em>“…,” declared the</em> and <em>“…?” asked the</em> are one habit, not eleven. The individual
        forms are listed under the entry as variants with their counts.
      </p>

      <h2>Pattern families</h2>
      <table class="fam-table">
        <thead><tr><th>family</th><th>what it counts</th><th>example</th></tr></thead>
        <tbody>
          <tr><td>word</td><td>one word or punctuation mark, names excluded</td><td><em>immobility</em>, <em>upon</em></td></tr>
          <tr><td>phrase</td><td>2 to 4 consecutive words, optionally at the start of a sentence</td><td><em>nothing further</em>, <em>declared to</em></td></tr>
          <tr><td>construction</td><td>2 to 5 tokens where content words are replaced by their word class (noun, verb, adjective…) and function words and punctuation stay literal</td><td><em>of <abbr class="chip chip-tag">noun</abbr> upon</em></td></tr>
          <tr><td>gapped template</td><td>two anchors of function words or punctuation with a gap of 1 to 4 tokens between them, inside one sentence</td><td><em>not … but</em>, <em>as … as</em>, <em>— … —</em></td></tr>
          <tr><td>sentence length</td><td>sentences in a length band, from 1–3 up to 71+ words</td><td><em>sentence of 46-70 words</em></td></tr>
        </tbody>
      </table>
      <p>
        Overlapping patterns are grouped under their most general distinctive part: Doyle's <em>upon</em> also covers
        <em> of <abbr class="chip chip-tag">noun</abbr> upon</em>, which is listed under it as “also covers”. In the cinnamon ranking a pattern is also grown by neighbouring words as
        long as it stays in enough books and its score does not drop, so <em>him … as though</em> surfaces as <em>him, as though he
        were</em>; the words that fill its word-class slots are listed with it. When a grown pattern is longer than anything the
        background model counts, its background count is only bounded, and its lift is shown as a lower bound (≥).
      </p>

      <h2>Two rankings</h2>
      <p>
        <strong>Cinnamon</strong>, the default, is the list for readers. It is ranked by a cautious lift: for each book, the
        pattern's rate over a high estimate of its background rate, taking the value that about 80% of the books reach. A pattern
        must occur in at least three quarters of the books and about 3 times per 100,000 words, it is penalised when its rate
        differs a lot between the books or clumps in scenes, and only patterns with a clear lift are shown. Single function words
        lose naturally. The ×N on each pattern is the <em>typical</em> lift: in the author's median book, how many times as often
        it occurs as in the background. Conrad's <em>immobility</em> is ×144 by that measure; the cautious ranking value (×5.7) and
        the lift pooled over all books are in the badge's tooltip.
      </p>
      <p>
        <strong>Fingerprint</strong> is the list an attribution attack relies on: frequent patterns ranked by how well they
        recognise short passages of the author, rarer ones by how well they recognise whole books, interleaved. It is dominated by
        small words and punctuation, used a little more often than usual but very reliably; its ×N is the plain pooled lift.
      </p>

      <h2>Habits and subject matter</h2>
      <p>
        Some words come back in every book of an author because of what the books are about: Zane Grey's <em>hoofs</em> and{" "}
        <em>tracks</em>, Melville's <em>sailor</em> and <em>ashore</em>, Baum's <em>palace</em> and <em>magic</em>. They are consistent,
        so they are not series vocabulary, but they are subject matter, not habits of language. A pattern goes to the collapsed{" "}
        <strong>Recurring subject matter</strong> section when its only content word is a thing, being, place or group in{" "}
        <a href="https://wordnet.princeton.edu/">WordNet</a>'s noun classes and the word alone is used at least three times as often as
        in the background. Abstract nouns (<em>misgiving</em>), rare synonyms of common words (<em>edifice</em> for building: a choice
        of words) and everyday person nouns (<em>girl</em>, <em>captain</em>) stay habits, and so do constructions around a noun
        (<em>hand upon</em>).
      </p>

      <h2>The background</h2>
      <p>
        The classic background is 162 Project Gutenberg books by other authors born before about 1900 (18.3 million tokens). Every ×N on the classic pages is measured against these books, not against all of English. The site ships it as a model of
        1.19 million patterns with their counts and how they vary between books (7.91 MB gzipped). Your texts and the background go
        through the same tokenizer and part-of-speech tagger (<a href="https://winkjs.org/wink-nlp/">wink-nlp</a>), which is why the
        whole analysis can run in the browser. The tagger is right about 95% of the time, and its mistakes can leak into the
        constructions. The background is 19th- and early 20th-century fiction, so period words like <em>upon</em> and <em>whilst</em> are
        judged against that period, and later authors such as Wodehouse and Lovecraft have few contemporaries in it.
      </p>

      <h2>Era and backgrounds</h2>
      <p>
        “More often than the background” depends on which background. Against the classic background, Frank Herbert's 1950s stories
        light up with <em>someone</em>, <em>onto</em>, <em>around</em> and <em>we've</em>: that is mid-century English, not Herbert. So there is a
        second background, 526 magazine stories and novels from 1925–1965 by 312 other authors, where about two-thirds of the
        texts but a third of the words are science fiction (17.7 million tokens, 7.2 MB). Against it those era words drop out and his own habits stay (short tags like <em>“…,” said Goré.</em>,
        sentences opening with <em>Presently,</em>). The gallery has a mid-century section of ten authors compared with it, and the
        analyzer lets you pick either: choose the one closest to your texts' era. Neither is contemporary English; for books
        written today the mid-century one is closer but still imperfect. Most mid-century texts are short stories, so texts under
        about 17,000 words are pooled into units of that size before the “in every book” test. Mined on one series and tested
        on the author's other stories, the habits recognise 1000-token passages with AUC 0.901 (Conan 0.901, Lensman 0.898,
        Terro-Human 0.905), and none of their top 30 patterns are series names or concentrated in one group of books.
      </p>

      <h2>Does it work?</h2>
      <p>
        Mined on some of an author's books and tested on held-out ones, the top 30 habits recognise 1000-token passages of the
        author with an average AUC over the 22 authors of 0.891 and the fingerprint 0.903; Zeta, a classic stylometry method,
        reaches 0.911. Of those top-30 patterns, 1.8% (habits) and 0.6% (fingerprint) are names or concentrated in one book,
        against 10% for Zeta; the subject-matter list alone is far leakier (22%), which is why it is kept apart. Mined on one
        series and tested on the author's other books, the habits reach 0.864 on average and the fingerprint 0.881 (Barsoom 0.957,
        Holmes 0.797 for the habits); Tom Sawyer, narrated in Huck's dialect, stays the failure (0.622). Against the mid-century background the ten mid-century authors reach 0.878 on held-out stories (Zeta 0.928). In a blind test on seven W. W. Jacobs books outside the corpus, the list opens
        with his mock-formal dialogue tags (<em>“…?” inquired the</em>), <em>, at last.</em> and the night-watchman's dialect
        (<em>'im, o', 'ad</em>).
      </p>

      <p>
        Code, evaluation and data pipeline: <a href={REPO}>{REPO.replace("https://", "")}</a>.
      </p>
    </article>
  );
}
