// Closed-class vocabulary kept literal in the abstract ("text distortion") view of a token.
// Everything else is replaced by its UPOS tag. The list is fixed (not tagger-dependent) so that
// an upload and the background model always agree on which slots are literal.

const WORDS = `
a an the this that these those some any no every each either neither all both half several such
what which whose whichever whatever another other others
i me my mine myself we us our ours ourselves you your yours yourself yourselves thou thee thy thine
he him his himself she her hers herself it its itself they them their theirs themselves one oneself
who whom whoever whomever
be am is are was were been being 's 're 'm
have has had having 've 'd
do does did doing done
will would shall should can could may might must ought 'll ca wo sha
not n't never no nor
and or but yet so for
if unless because since though although while whilst whereas whether lest till until than as
when whenever where wherever why how however
of in on at by to from with without within into onto upon off out over under above below
between among amongst through throughout across along around about against toward towards
before after behind beyond beside besides near during except despite via per like unlike
up down
there here now then thus hence therefore
very too quite rather somewhat almost nearly just only even also still again ever already
perhaps indeed really much more most less least many few little enough
well oh ah o yes
`;

const PUNCT = [".", ",", ";", ":", "!", "?", "—", "-", "(", ")", "[", "]", '"', "'", "...", "*", "&"];

export const FUNCTION_WORDS: ReadonlySet<string> = new Set(
  WORDS.split(/\s+/).filter((w) => w.length > 0),
);

export const PUNCT_SYMBOLS: ReadonlySet<string> = new Set(PUNCT);

/** Canonical punctuation symbol for a raw token (edition-neutral), or null if not punctuation. */
export function canonicalPunct(raw: string): string | null {
  if (/^[-‐‑‒–—―]{2,}$/.test(raw) || raw === "—" || raw === "―" || raw === "–") return "—";
  if (raw === "-" || raw === "‐" || raw === "‑") return "-";
  // all quotation marks, double or single, curly or straight, are one symbol: editions differ
  if (/^[“”"«»„‘’'`]$/.test(raw) || raw === "``" || raw === "''") return '"';
  if (/^\.{2,}$/.test(raw) || raw === "…" || /^(\. ?){2,}\.$/.test(raw)) return "...";
  if (/^[.,;:!?()[\]*&]$/.test(raw)) return raw;
  if (/^[!?]{2,}$/.test(raw)) return raw[0];
  return null;
}

/** Normalise curly apostrophes inside a word token ("it’s" → "it's"). */
export function canonicalWord(raw: string): string {
  return raw.toLowerCase().replace(/[‘’`]/g, "'");
}
