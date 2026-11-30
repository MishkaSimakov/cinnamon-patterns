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
        The cinnamon ranking leans more on rare words, so mined on one series alone it keeps some of that series' vocabulary
        (<em>warriors, sword</em> on Barsoom; <em>my companion, clue, cab</em> on Holmes). The lists on this site are mined on
        all of an author's books, and a pattern must occur in at least three quarters of them, which removes most of it.
      </p>
      <p>
        Two more guards: names never count (words tagged as proper nouns, or capitalised in mid-sentence more than half the time), and
        words too rare in the background to estimate are listed separately as “absent from the background” instead of being ranked.
        That list is where coinages and dialect end up.
      </p>
      <p>
        The guard has limits. Mark Twain's Tom Sawyer books are narrated in Huck's dialect, so mining them yields <em>reckon</em> and
        <em> if you was</em>, which do not carry over to Twain's other books: a narrator's register looks like style to any statistic
        that only sees books in that register. Genre topics used consistently also pass, such as Zane Grey's <em>trail</em> in
        westerns, and so do spelling conventions, such as Baum's American <em>center</em> against a mostly British background.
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
        <strong>Cinnamon</strong>, the default, is the list for readers. For each book the miner computes the pattern's lift over a
        cautious (high) estimate of its background rate, then takes the value that about 80% of the books reach: that is the ×N on
        each pattern. A pattern must occur in at least three quarters of the books and about 3 times per 100,000 words, and it is
        penalised when its rate differs a lot between the books. Single function words lose naturally: their lift is ×1.3 to ×2.5,
        against ×5 to ×150 for the habits worth reading about.
      </p>
      <p>
        <strong>Fingerprint</strong> is the list an attribution attack relies on: frequent patterns ranked by how well they
        recognise short passages of the author, rarer ones by how well they recognise whole books, interleaved. It is dominated by
        small words and punctuation, used a little more often than usual but very reliably; its ×N is the plain pooled lift.
      </p>

      <h2>The background</h2>
      <p>
        “General English” here is 162 Project Gutenberg books by other authors (18.3 million tokens). The site ships it as a model of
        1.19 million patterns with their counts and how they vary between books (7.90 MB gzipped). Your texts and the background go
        through the same tokenizer and part-of-speech tagger (<a href="https://winkjs.org/wink-nlp/">wink-nlp</a>), which is why the
        whole analysis can run in the browser. The tagger is right about 95% of the time, and its mistakes can leak into the
        constructions. The background is 19th- and early 20th-century fiction, so period words like <em>upon</em> and <em>whilst</em> are
        judged against that period, and later authors such as Wodehouse and Lovecraft have few contemporaries in it.
      </p>

      <h2>Does it work?</h2>
      <p>
        Mined on some of an author's books and tested on held-out ones, the top 30 patterns recognise 1000-token passages of the
        author with an average AUC over the 22 authors of 0.897 for the cinnamon ranking and 0.900 for the fingerprint, against 0.758
        for a plain frequency ratio. Of those top-30 patterns, 2.4% (cinnamon) and 0.6% (fingerprint) are names or concentrated in
        one book, against 70.6% for the frequency ratio. 82% of the cinnamon top 30 have a lift of ×5 or more, against 22% of the
        fingerprint's. Mined on one series and tested on the author's other books, the cinnamon lists reach 0.853 on average and the
        fingerprint 0.885; Tom Sawyer is the failure for every method (cinnamon 0.626, fingerprint 0.728).
      </p>

      <p>
        Code, evaluation and data pipeline: <a href={REPO}>{REPO.replace("https://", "")}</a>.
      </p>
    </article>
  );
}
