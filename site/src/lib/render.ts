// Readable renderings: an engine pattern ("" , \" VERB he.", "[sentence start] and with") as display
// pieces. Quote tokens become typographic quotes with "…" for the speech side, the sentence-start
// marker becomes a capital letter, word classes stay as chips. Plain TS, no JSX, so tests import it.

export const TAGS: Record<string, [string, string]> = {
  NOUN: ["noun", "any noun"],
  VERB: ["verb", "any verb"],
  ADJ: ["adj", "any adjective"],
  ADV: ["adv", "any adverb"],
  PRON: ["pron", "any pronoun"],
  PROPN: ["name", "any proper name"],
  NUM: ["num", "any number"],
  AUX: ["aux", "any auxiliary verb"],
  DET: ["det", "any determiner"],
  ADP: ["prep", "any preposition"],
  CCONJ: ["conj", "any coordinating conjunction"],
  SCONJ: ["conj", "any subordinating conjunction"],
  INTJ: ["interj", "any interjection"],
  PART: ["part", "any particle"],
  SYM: ["sym", "any symbol"],
  X: ["other", "any other word"],
};

/** word: literal text; tag: a word-class chip; gap: 1–4 words; slot: a filler slot; speech: the "…" standing for quoted speech. */
export type PieceKind = "word" | "tag" | "gap" | "slot" | "speech";
export interface Piece { kind: PieceKind; text: string; title?: string; sp?: boolean }

type Tok = { kind: PieceKind | "quote" | "start"; text: string; title?: string; sp: boolean; tag?: string };

const OPEN = "“", CLOSE = "”";

/** Split a rendering into raw tokens; `sp` = whitespace before it in the source. */
function lex(rendering: string): Tok[] {
  const out: Tok[] = [];
  const re = /\[sentence start\]|"|…|_{2,}|[^\s"…]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rendering))) {
    const t = m[0];
    const sp = m.index > 0 && /\s/.test(rendering[m.index - 1]);
    if (t === "[sentence start]") out.push({ kind: "start", text: "", sp });
    else if (t === '"') out.push({ kind: "quote", text: t, sp });
    else if (t === "…") out.push({ kind: "gap", text: "…", title: "a gap of 1–4 words inside the sentence", sp });
    else if (/^_{2,}$/.test(t)) out.push({ kind: "slot", text: "___", title: "a slot; see the fillers below", sp });
    else {
      const mm = /^([("'\[]*)([A-Z]+)(.*)$/.exec(t);
      if (mm && TAGS[mm[2]] && (mm[3] === "" || /^[^A-Za-z]|^'s$|^n't$/.test(mm[3]))) {
        if (mm[1]) out.push({ kind: "word", text: mm[1], sp });
        out.push({ kind: "tag", text: TAGS[mm[2]][0], title: TAGS[mm[2]][1], sp: mm[1] ? false : sp, tag: mm[2] });
        if (mm[3]) out.push({ kind: "word", text: mm[3], sp: false });
      } else out.push({ kind: "word", text: t, sp });
    }
  }
  return out;
}

const hasLetter = (t: Tok) => t.kind === "tag" || t.kind === "gap" || t.kind === "slot" || (t.kind === "word" && /[\p{L}\p{N}]/u.test(t.text));
const isPunct = (t: Tok | undefined) => !!t && t.kind === "word" && !/[\p{L}\p{N}]/u.test(t.text);
const bare = (t: Tok) => t.text.toLowerCase().replace(/[^\p{L}']/gu, "");

const SPEECH_VERB = /^(?:said|says|say|cried|cries|asked|asks|replied|replies|answered|answers|returned|continued|added|adds|began|exclaimed|whispered|muttered|called|shouted|went on|repeated|declared)$/;
/** Tokens that usually follow a closing quote: the narration of a dialogue tag. */
function narrationLike(t: Tok | undefined): boolean {
  if (!t) return false;
  if (t.kind === "tag") return t.tag === "VERB" || t.tag === "PROPN" || t.tag === "AUX";
  if (t.kind === "gap") return true;
  if (t.kind !== "word") return false;
  const w = bare(t);
  return /^(?:he|she|they|was|were|is)$/.test(w) || SPEECH_VERB.test(w) || /^[a-z]{3,}ed$/.test(w);
}

/** Without a speech share: is the first quote (index qi) a closing one? */
function firstQuoteCloses(toks: Tok[], qi: number): boolean {
  const prev = toks[qi - 1], next = toks[qi + 1];
  if (prev?.kind === "start") return false; // [sentence start] " well;
  if (!prev) return narrationLike(next); // " he cried.  vs  " ah
  if (prev.kind === "word" && prev.text.endsWith(":")) return false; // said: "
  if (prev.kind === "word" && /[,]$/.test(prev.text) && SPEECH_VERB.test(bare(prev)) && !narrationLike(next)) return false; // cried, "
  return true; // , " said he  /  well, "  /  NOUN, " VERB
}

/**
 * Display pieces of a rendering. `speechShare` (the share of matches whose first word is inside
 * quoted dialogue) decides which way the quotes face when it is clear-cut; otherwise the shape does.
 */
export function readablePieces(rendering: string, speechShare: number | null = null): Piece[] {
  const toks = lex(rendering);
  const quotes = toks.map((t, i) => (t.kind === "quote" ? i : -1)).filter((i) => i >= 0);
  let inSpeech = false;
  if (quotes.length) {
    const alpha = toks.findIndex(hasLetter);
    if (speechShare !== null && alpha >= 0 && (speechShare >= 0.7 || speechShare <= 0.3)) {
      const before = quotes.filter((i) => i < alpha).length;
      inSpeech = (speechShare >= 0.7) !== (before % 2 === 1);
    } else inSpeech = firstQuoteCloses(toks, quotes[0]);
  }
  const out: Piece[] = [];
  let capNext = false, glueNext = false;
  if (quotes.length && inSpeech) {
    // the pattern starts inside the speech: “… stands for it
    out.push({ kind: "word", text: OPEN }, { kind: "speech", text: "…" });
    const first = toks.find((t) => t.kind !== "start");
    glueNext = isPunct(first) || first?.kind === "quote";
    if (first && !glueNext) first.sp = true; // “… NOUN,”
  }
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.kind === "start") { capNext = true; continue; }
    const sp = out.length > 0 && !glueNext && t.sp;
    glueNext = false;
    if (t.kind === "quote") {
      if (inSpeech) {
        out.push({ kind: "word", text: CLOSE, sp: false });
        inSpeech = false;
        const n = toks[i + 1];
        if (n && !isPunct(n)) n.sp = true;
      } else {
        out.push({ kind: "word", text: OPEN, sp: out.length > 0 });
        inSpeech = true;
        glueNext = true;
        capNext = true;
      }
      continue;
    }
    let text = t.text;
    if (t.kind === "word") {
      text = text.replace(/'/g, "’");
      if (/^i(?=$|’|[^\p{L}])/u.test(text)) text = "I" + text.slice(1);
      if (capNext && /\p{L}/u.test(text)) {
        const k = text.search(/\p{L}/u);
        text = text.slice(0, k) + text[k].toUpperCase() + text.slice(k + 1);
        capNext = false;
      }
    }
    let title = t.title;
    if (capNext && t.kind !== "word") { capNext = false; if (title) title = `at the start of a sentence: ${title}`; }
    out.push({ kind: t.kind as PieceKind, text, title, sp });
  }
  if (quotes.length && inSpeech && toks[toks.length - 1]?.kind === "quote") {
    // ends with an opening quote: the speech follows
    out.push({ kind: "speech", text: "…", sp: false }, { kind: "word", text: CLOSE, sp: false });
  }
  return out;
}

/** The pieces as plain text (tests, titles, aria labels). Chips show their engine tag. */
export function readableText(rendering: string, speechShare: number | null = null): string {
  return readablePieces(rendering, speechShare).map((p) => (p.sp ? " " : "") + (p.kind === "tag" ? p.text.toUpperCase() : p.text)).join("");
}

/** A family entry's forms: "dialect: thet · mebbe · an' i" → ["thet", "mebbe", "an' i"]. */
export function familyForms(rendering: string): string[] {
  const m = /^([a-z /]+):\s+(.*)$/.exec(rendering);
  return (m ? m[2] : rendering).split(" · ").map((s) => s.trim()).filter(Boolean);
}
