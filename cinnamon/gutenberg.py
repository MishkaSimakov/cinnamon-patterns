"""Download and clean Project Gutenberg plain-text books.

The cleaner removes the Gutenberg licence header and footer, then front matter (production
credits, transcriber's notes, the table of contents, editors' prefaces before the first chapter)
and back matter after a closing "THE END". It also drops transcription markup that varies by
transcriber rather than by author: `_italic_` underscores, `[Illustration]` tags and
`[Footnote ...]` blocks.
"""

from __future__ import annotations

import http.client
import re
import time
import urllib.error
import urllib.request

# Mirrors that serve the full collection under the /<d1>/<d2>/.../<id>/ layout. The primary
# site (www.gutenberg.org/cache/epub/...) is tried first.
MIRRORS = (
    "https://mirror.csclub.uwaterloo.ca/gutenberg",
    "http://mirrors.xmission.com/gutenberg",
    "https://gutenberg.pglaf.org",
)

USER_AGENT = "cinnamon-patterns corpus fetcher (research; polite, 1 request/s)"


def mirror_dir(book_id: int) -> str:
    """Path of a book's directory in the classic mirror layout: 1342 -> 1/3/4/1342."""
    s = str(book_id)
    if len(s) == 1:
        return f"0/{s}"
    return "/".join(s[:-1]) + f"/{s}"


def candidate_urls(book_id: int) -> list[str]:
    # pglaf.org also serves the /cache/epub/ layout, with the newest books that the classic
    # mirrors lack, when www.gutenberg.org answers 503 to a burst of downloads
    urls = [f"https://www.gutenberg.org/cache/epub/{book_id}/pg{book_id}.txt",
            f"https://gutenberg.pglaf.org/cache/epub/{book_id}/pg{book_id}.txt"]
    for base in MIRRORS:
        d = f"{base}/{mirror_dir(book_id)}"
        urls += [f"{d}/{book_id}-0.txt", f"{d}/{book_id}.txt", f"{d}/{book_id}-8.txt"]
    return urls


def _decode(raw: bytes) -> str:
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def download(book_id: int, timeout: float = 60.0, delay: float = 1.0) -> tuple[str, str]:
    """Return (text, url) for the first candidate URL that serves a Gutenberg text."""
    errors = []
    for url in candidate_urls(book_id):
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, OSError) as e:
            errors.append(f"{url}: {e}")
            time.sleep(delay / 4)
            continue
        text = _decode(raw)
        head = text[:2000].lower()
        is_html = "<html" in head or "<!doctype" in head
        # some mirror files lack the licence header; accept any long plain text
        if not is_html and ("PROJECT GUTENBERG" in text.upper()[:20000] or len(text) > 20000):
            time.sleep(delay)
            return text, url
        errors.append(f"{url}: not a Gutenberg text (maintenance page?)")
    raise RuntimeError(f"book {book_id}: all URLs failed:\n  " + "\n  ".join(errors))


# --- cleaning -----------------------------------------------------------------------------

_START_RE = re.compile(
    r"^\s*\*{3}\s*START OF (THE|THIS) PROJECT GUTENBERG E-?BOOK[^*]*\*{3}.*$"
    r"|^\s*\*END[* ]THE SMALL PRINT.*$",
    re.IGNORECASE | re.MULTILINE,
)
_END_RE = re.compile(
    r"^\s*\*{3}\s*END OF (THE|THIS) PROJECT GUTENBERG E-?BOOK.*$"
    r"|^\s*\**\s*End of (the )?Project Gutenberg['\u2019]?s? .*$"
    r"|^\s*End of this Project Gutenberg.*$",
    re.IGNORECASE | re.MULTILINE,
)

_ROMAN = r"[IVXLCDM]+"
_NUMWORD = (
    r"ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE|TEN|ELEVEN|TWELVE|"
    r"FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH"
)
_HEADING_RE = re.compile(
    rf"^\s*(?:"
    rf"(?:CHAPTER|CHAP\.|BOOK|PART|STAVE|ACT|LETTER|ADVENTURE|EPISODE|VOLUME|VOL\.)"
    rf"\s+(?:THE\s+)?(?:{_ROMAN}|\d+|{_NUMWORD})\b.*"
    rf"|(?:{_ROMAN}|\d{{1,3}})\.?(?:\s+\S.*)?"
    rf"|(?:THE\s+)?(?:FIRST|SECOND|THIRD|FOURTH|FIFTH)\s+(?:ACT|PART|BOOK)\b.*"
    rf")\s*$",
    re.IGNORECASE,
)
_FRONT_NOISE_RE = re.compile(
    r"^\s*(Produced by|E-?text prepared by|Transcribed by|Transcriber'?s? Note|"
    r"This (e-?book|etext) was produced|Proofread|Updated editions|HTML version by|"
    r"(Title|Author|Release Date|Language|Character set encoding|Edition|Credits|Illustrator|"
    r"Most recently updated|Original publication|Posting Date|Translator|Editor)\s*:)",
    re.IGNORECASE,
)


def strip_gutenberg_boilerplate(text: str) -> str:
    """Cut the licence header (up to the START marker) and footer (from the END marker)."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    m = _START_RE.search(text)
    if m:
        text = text[m.end():]
    m = _END_RE.search(text)
    if m:
        text = text[: m.start()]
    return text


def _is_heading(line: str) -> bool:
    s = line.strip()
    if not s or len(s) > 120:
        return False
    if not _HEADING_RE.match(s):
        return False
    # "I am..." / "I said" is prose, not a heading: a bare roman numeral must be followed by
    # a dot or stand alone, and its title (if any) should not be lower-case prose.
    m = re.match(rf"^({_ROMAN}|\d+)(\.?)(\s+(.*))?$", s, re.IGNORECASE)
    if m and not re.match(r"^(CHAPTER|CHAP|BOOK|PART|STAVE|ACT|LETTER)", s, re.IGNORECASE):
        numeral, dot, _, rest = m.groups()
        if numeral.isalpha() and numeral != numeral.upper():
            return False
        if rest and not dot:
            return False
        if rest and rest[:1].islower():
            return False
        if rest:  # a numbered title is in Title Case or CAPITALS; a numbered sentence is not
            long_words = [w for w in re.findall(r"[A-Za-z]+", rest) if len(w) > 3]
            if long_words and sum(w[0].isupper() for w in long_words) < len(long_words) / 2:
                return False
    return True


def _roman_to_int(tok: str) -> int | None:
    vals = {"i": 1, "v": 5, "x": 10, "l": 50, "c": 100, "d": 500, "m": 1000}
    if not tok or any(ch not in vals for ch in tok):
        return None
    total = 0
    for a, b in zip(tok, tok[1:] + " "):
        v = vals[a]
        total += -v if b != " " and vals[b] > v else v
    return total


def _norm(line: str) -> str:
    """Canonical heading text: "CHAPTER I. I Am Born" and "1. I AM BORN" -> "1 i am born"."""
    toks = re.sub(r"[^\w\s]", " ", line.lower()).split()
    if toks and toks[0] in ("chapter", "chap"):
        toks = toks[1:]
    if toks:
        n = int(toks[0]) if toks[0].isdigit() else _roman_to_int(toks[0])
        if n is not None:
            toks[0] = str(n)
    return " ".join(toks)


_NUMBER_WORDS = {"one": 1, "first": 1, "two": 2, "second": 2, "three": 3, "third": 3}


def _number(norm: str) -> int | None:
    """Ordinal of a canonical heading: "1 the beginning" -> 1, "part one" -> 1."""
    for tok in norm.split()[:3]:
        if tok.isdigit():
            return int(tok)
        if tok in _NUMBER_WORDS:
            return _NUMBER_WORDS[tok]
    return None


def _label(norm: str) -> str:
    """Heading label without its title: "1 on the arizona hills" -> "1"; "book the first"."""
    toks = norm.split()
    if toks and toks[0].isdigit():
        return toks[0]
    return " ".join(toks[:2])


def find_body_start(lines: list[str], min_gap_words: int = 120, max_frac: float = 0.25) -> int:
    """Index of the line where the body (first chapter) starts.

    1. Table of contents: a TOC entry is a heading in a run of >= 3 consecutive headings with
       fewer than 40 words after each. The body begins at the first later heading that repeats
       a TOC entry's text or label ("CHAPTER I") and is followed by prose (>= 100 words) within
       two headings.
    2. Otherwise the body begins at the first heading followed by >= `min_gap_words` words.
    Returns 0 when nothing qualifies within the first `max_frac` of the text.
    """
    heads = [i for i, ln in enumerate(lines) if _is_heading(ln)]
    if not heads:
        return 0
    limit = max(int(len(lines) * max_frac), 60)
    ends = heads[1:] + [len(lines)]
    words_after = [sum(len(ln.split()) for ln in lines[a + 1 : b]) for a, b in zip(heads, ends)]
    norms = [_norm(lines[h]) for h in heads]
    short = [w < 40 for w in words_after]
    in_toc = [False] * len(heads)
    i = 0
    while i < len(heads):
        k = i
        while k < len(heads) and short[k]:
            k += 1
        if k - i >= 3:
            for x in range(i, k):
                in_toc[x] = heads[x] <= limit
        i = max(k, i + 1)

    toc_norms: set[str] = set()
    toc_labels: set[str] = set()
    for m, h in enumerate(heads):
        if h > limit:
            break
        if in_toc[m]:
            if norms[m] in toc_norms or _label(norms[m]) in toc_labels:
                pass  # a repeat inside the TOC itself (e.g. BOOK II's "CHAPTER I")
            else:
                toc_norms.add(norms[m])
                toc_labels.add(_label(norms[m]))
                continue
        if (toc_norms and (norms[m] in toc_norms or _label(norms[m]) in toc_labels)
                and any(w >= 100 for w in words_after[m : m + 3])):
            return h

    if len(heads) < 3:  # a stray numbered line is no evidence of chapters
        return 0
    total = sum(len(ln.split()) for ln in lines) or 1
    for m, (a, w) in enumerate(zip(heads, words_after)):
        if a > limit:
            break
        if w >= min_gap_words:
            # Only a first chapter ("CHAPTER I", "PART ONE") closes the front matter, and only
            # when little text precedes it: an unnumbered first section or a run of untitled
            # stories before "PART ONE" of a later story must stay.
            before = sum(len(ln.split()) for ln in lines[:a])
            if _number(norms[m]) == 1 and before <= 0.12 * total:
                return a
            return 0
    return 0


def _drop_front_noise(lines: list[str]) -> list[str]:
    """Drop leading paragraphs that are production credits or transcriber's notes."""
    out = list(lines)
    while True:
        while out and not out[0].strip():
            out.pop(0)
        if out and _FRONT_NOISE_RE.match(out[0]):
            while out and out[0].strip():
                out.pop(0)
            continue
        return out


# "By FRANK HERBERT", or a bare "By" with the name in the next paragraph
_BYLINE_RE = re.compile(r"^\s*by(\s+[A-Z][\w.'’ -]{2,60})?$", re.IGNORECASE)
# a short unpunctuated line next to the byline: the author's name, the magazine's name
_NAME_LINE_RE = re.compile(r"^\s*\S+(\s+\S+){0,5}(?<![.!?,;:\"'”’)\-—])\s*$")
_CREDIT_RE = re.compile(r"^\s*(Illustrated|Illustrations|Cover|Drawings?)\s+by\b", re.IGNORECASE)


def _is_display(lines: list[str], a: int, b: int) -> bool:
    """A paragraph set off from the prose: every line indented (centred titles, blurbs, verse)."""
    return all(ln[:1].isspace() for ln in lines[a:b])


def _display_allowed(lines: list[str], paras: list[tuple[int, int]]) -> bool:
    """Indentation marks display text only where prose paragraphs are not indented too."""
    return sum(_is_display(lines, a, b) for a, b in paras) < 0.3 * max(len(paras), 1)


def _is_blurb(lines: list[str], a: int, b: int, allow_display: bool) -> bool:
    """Indented as a whole (while the prose is not) or wrapped in italics as a whole."""
    text = " ".join(ln.strip() for ln in lines[a:b])
    return (allow_display and _is_display(lines, a, b)) or (
        text[:1] in "_=*" and text[-1:] in "_=*"
    )


def _is_caps_line(lines: list[str], a: int, b: int) -> bool:
    """A title in capitals, or a "* * *" separator."""
    text = " ".join(ln.strip() for ln in lines[a:b])
    return not re.search(r"[a-z]", text) and len(text) < 120


def _is_display_matter(lines: list[str], a: int, b: int, allow_display: bool) -> bool:
    return _is_blurb(lines, a, b, allow_display) or _is_caps_line(lines, a, b)


def _drop_magazine_front(lines: list[str], max_paras: int = 8) -> list[str]:
    """Drop a magazine story's opening: title, byline, illustrator credit, editor's blurb.

    The title (short paragraphs before it) is dropped when a byline ("By FRANK HERBERT",
    "_By_") is one of the first six paragraphs, and so are short unpunctuated lines right after
    it (the author's name after a bare "By", the magazine's name). The blurb or epigraph is a
    paragraph wrapped in italics
    (`_..._` or `=...=`), or indented as a whole while the prose is not; a paragraph in
    capitals is a title. Three or more such paragraphs in a row are the blurb followed by a
    prologue in italics: only the first goes. Transcriber's notes among them are skipped here
    and dropped later by `_drop_pg_notes`.
    """
    all_paras = _paragraphs(lines)
    allow_display = _display_allowed(lines, all_paras)
    paras = all_paras[:max_paras]

    def plain(a: int, b: int) -> str:  # without italic or bold markers
        return re.sub(r"[_=*]", "", " ".join(ln.strip() for ln in lines[a:b])).strip()

    bylines = [k for k, (a, b) in enumerate(paras[:6])
               if b - a == 1 and _BYLINE_RE.match(plain(a, b))]
    kinds = []
    for k, (a, b) in enumerate(paras):
        text = plain(a, b)
        if (
            (bylines and k < bylines[0] and b - a <= 2 and len(text.split()) <= 12)  # title
            or k in bylines
            or (bylines and k <= bylines[-1] + 2 and b - a == 1 and _NAME_LINE_RE.match(text))
            or (_CREDIT_RE.match(text) and len(text.split()) <= 8)
            or _PG_NOTE_MAGAZINE_RE.search(text)
            or _is_caps_line(lines, a, b)
        ):
            kinds.append("meta")
        elif _is_blurb(lines, a, b, allow_display):
            kinds.append("blurb")
        else:
            break
    cut = 0
    for k, kind in enumerate(kinds):
        if kind == "blurb":
            run = 1
            while k + run < len(kinds) and kinds[k + run] == "blurb":
                run += 1
            if run >= 3 or (k + run == len(kinds) == len(paras)):
                # a prologue in italics follows the blurb (or fills the whole window)
                return lines[paras[k][1]:]
        cut = paras[k][1]
    return lines[cut:]


_BOOK_FRONT_RE = re.compile(
    r"\bcopyright(ed)?\b|\bcopr\.|all rights reserved|library of congress|catalog card|"
    r"printed in (the )?(u\.? ?s|united states|great britain|canada)|"
    r"first (edition|printing|published)|published (by|simultaneously)|may not be reproduced",
    re.IGNORECASE,
)


def _drop_book_front(lines: list[str], max_frac: float = 0.08, max_lines: int = 300) -> list[str]:
    """Drop a book edition's title and copyright pages: everything up to the last paragraph
    near the start that names a copyright, a publisher's imprint or a catalog number."""
    limit = min(int(len(lines) * max_frac), max_lines)
    last = None
    for a, b in _paragraphs(lines):
        if a > limit:
            break
        if _BOOK_FRONT_RE.search(" ".join(lines[a:b])):
            last = b
    return lines[last:] if last else lines


def _drop_magazine_back(lines: list[str], max_paras: int = 6) -> list[str]:
    """Drop trailing display matter: a back-cover blurb, "THE END", the title and author."""
    paras = _paragraphs(lines)
    allow_display = _display_allowed(lines, paras)
    end = len(lines)
    for a, b in reversed(paras[-max_paras:]):
        if not _is_display_matter(lines, a, b, allow_display):
            break
        end = a
    return lines[:end]


def _cut_back_matter(lines: list[str]) -> list[str]:
    n = len(lines)
    for i in range(n - 1, max(-1, int(n * 0.9)) - 1, -1):
        if re.match(r"^\s*(THE END|FINIS|THE END\.)\s*[.*]*\s*$", lines[i], re.IGNORECASE):
            return lines[:i]
    return lines


_ILLUSTRATION_RE = re.compile(r"\[(Illustration|Ill\.)[^\]]*\]", re.IGNORECASE | re.DOTALL)
_FOOTNOTE_RE = re.compile(r"\[Footnote[^\]]*\]", re.IGNORECASE | re.DOTALL)
_TRANSCRIBER_RE = re.compile(r"\[Transcriber'?s? [Nn]ote[^\]]*\]", re.DOTALL)
_ITALIC_RE = re.compile(r"(?<![\w_])_(?=\S)([^_\n]+(?:\n[^_\n]+)?)(?<=\S)_(?![\w_])")
# Magazine mode: italics spanning any number of lines within a paragraph, HTML-style tags and
# "[Sidenote: ...]" blurbs.
_ITALIC_PARA_RE = re.compile(r"(?<![\w_])_(?=\S)((?:(?!\n[ \t]*\n)[^_])+?)(?<=\S)_(?![\w_])")
_HTML_ITALIC_RE = re.compile(r"</?(?:i|em)>", re.IGNORECASE)
_HTML_TAG_RE = re.compile(r"</?(?:b|strong|u|small|big|span|p|br|hr|tb)\b[^>\n]*>",
                          re.IGNORECASE)
_SIDENOTE_RE = re.compile(r"\[(?:Sidenote|Note):[^\]]*\]", re.IGNORECASE | re.DOTALL)


def _illustration_repl(m: re.Match) -> str:
    """Drop an illustration tag but keep a chapter heading hidden in its caption."""
    inner = m.group(0)[1:-1].split(":", 1)[-1]
    keep = [ln.strip() for ln in inner.split("\n") if _is_heading(ln)]
    return "\n".join(keep)


def _strip_inline_markup(text: str, magazine: bool = False, italics: bool = True) -> str:
    """Drop illustration, footnote and transcriber tags and `_italic_` underscores.

    In magazine mode `<i>` tags become underscores and sidenotes go too; `italics=False`
    keeps the underscores, so that an italic blurb can still be recognised as a whole.
    """
    if magazine:
        text = _SIDENOTE_RE.sub("", text)
        text = _HTML_ITALIC_RE.sub("_", text)
        text = _HTML_TAG_RE.sub("", text)
    text = _ILLUSTRATION_RE.sub(_illustration_repl, text)
    text = _FOOTNOTE_RE.sub("", text)
    text = _TRANSCRIBER_RE.sub("", text)
    if not italics:
        return text
    if magazine:  # also emphasis inside a word: "hexagon_al_", "the _n_th time"
        return re.sub(r"(?<=[A-Za-z])_|_(?=[A-Za-z])", "", _ITALIC_PARA_RE.sub(r"\1", text))
    return _ITALIC_RE.sub(r"\1", text)


def clean_markup(text: str, magazine: bool = False) -> str:
    text = _strip_inline_markup(text, magazine=magazine)
    text = text.replace(" ", " ")
    lines = [ln.rstrip() for ln in text.split("\n")]
    text = "\n".join(lines)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip() + "\n"


_CONTENTS_RE = re.compile(
    r"^\s*(TABLE OF CONTENTS|CONTENTS|LIST OF ILLUSTRATIONS|ILLUSTRATIONS|INDEX TO CHAPTERS)"
    r"\.?:?\s*$",
    re.IGNORECASE,
)
_PG_NOTE_RE = re.compile(
    r"Project Gutenberg|gutenberg\.org|gutenberg\.net|\be-?text\b|Transcriber'?s? note|"
    r"Distributed Proofread|(printer'?s?|typographical) errors|"
    r"(spelling|punctuation|hyphenation)[^.]{0,60}(left|retained|preserved|unchanged)",
    re.IGNORECASE,
)
# Magazine mode also catches "Transcriber’s Note" (curly apostrophe), "... kept as is" and the
# copyright-research note of pulp reprints ("... the U.S. copyright on this publication was
# renewed").
_PG_NOTE_MAGAZINE_RE = re.compile(
    r"Project Gutenberg|gutenberg\.org|gutenberg\.net|\be-?text\b|Transcriber['’]?s? note|"
    r"Distributed Proofread|(printer['’]?s?|typographical) errors|"
    r"(spelling|punctuation|hyphenation)[^.]{0,60}(left|retained|preserved|unchanged|kept)|"
    r"copyright\s+(on|of|for)\s+this\s+(publication|work|book|story|text)|"
    r"italics?\s+(are|is)\s+(represented|indicated|shown)|"
    r"public\s+domain\s+in\s+the\s+United\s+States|copyright\s+notice|"
    r"Transcriber['’]s\s+\w+:|by\s+(the\s+)?transcriber|"
    r"copyright\s+(was|has\s+been)\s+(not\s+)?renewed",
    re.IGNORECASE,
)


def _paragraphs(lines: list[str]) -> list[tuple[int, int]]:
    """(start, end) line ranges of blank-line separated paragraphs."""
    out, i, n = [], 0, len(lines)
    while i < n:
        while i < n and not lines[i].strip():
            i += 1
        j = i
        while j < n and lines[j].strip():
            j += 1
        if j > i:
            out.append((i, j))
        i = j
    return out


def _drop_contents_blocks(lines: list[str], max_frac: float = 0.15) -> list[str]:
    """Remove "CONTENTS" / "ILLUSTRATIONS" lists near the start (titles that are not headings).

    A block runs from the CONTENTS line to the first paragraph of prose: >= 3 lines and
    >= 50 words.
    """
    limit = int(len(lines) * max_frac)
    paras = _paragraphs(lines)
    drop = set()
    for pi, (a, b) in enumerate(paras):
        if a > limit:
            break
        if b - a == 1 and _CONTENTS_RE.match(lines[a]):
            end = len(lines)
            for a2, b2 in paras[pi + 1 :]:
                if b2 - a2 >= 3 and sum(len(ln.split()) for ln in lines[a2:b2]) >= 50:
                    end = a2
                    break
            if end - a < limit:
                drop.update(range(a, end))
    return [ln for i, ln in enumerate(lines) if i not in drop]


def _drop_pg_notes(lines: list[str], rx: re.Pattern = _PG_NOTE_RE) -> list[str]:
    """Drop paragraphs that talk about the Project Gutenberg edition rather than the book."""
    keep = []
    for a, b in _paragraphs(lines):
        para = "\n".join(lines[a:b])
        if rx.search(para):
            continue
        keep.extend(lines[a:b])
        keep.append("")
    return keep


def _drop_trailing_colophon(lines: list[str]) -> list[str]:
    """Drop up to three trailing paragraphs with no lower-case letters (printer's colophons)."""
    out = list(lines)
    for _ in range(3):
        while out and not out[-1].strip():
            out.pop()
        k = len(out)
        while k > 0 and out[k - 1].strip():
            k -= 1
        para = "\n".join(out[k:])
        if para and not re.search(r"[a-z]", para) and len(para) < 400:
            out = out[:k]
        else:
            break
    return out


def clean(text: str, drop_headings: bool = True, magazine: bool = False) -> str:
    """Full cleaning pipeline: boilerplate, markup, front matter, back matter, headings.

    `magazine` (used for the extra gallery authors and the mid-century corpus, mostly pulp
    stories) also drops the story's title, byline, illustrator credit, editor's blurb or
    epigraph, sidenotes, a back-cover blurb, more transcriber's notes and the copyright-research
    note. It is off for the classic training corpus, which stays as the background model was
    built from it.
    """
    body = strip_gutenberg_boilerplate(text)
    body = _strip_inline_markup(body, magazine=magazine, italics=not magazine)
    lines = _drop_front_noise(body.split("\n"))
    start = find_body_start(lines)
    lines = lines[start:]
    if magazine:
        lines = _drop_book_front(lines)
        lines = _drop_magazine_front(lines)
    lines = _drop_contents_blocks(lines)
    lines = _cut_back_matter(lines)
    lines = _drop_pg_notes(lines, _PG_NOTE_MAGAZINE_RE if magazine else _PG_NOTE_RE)
    if magazine:
        lines = _drop_magazine_back(lines)
    lines = _drop_trailing_colophon(lines)
    if drop_headings:
        lines = [ln for ln in lines if not _is_heading(ln.replace("_", "") if magazine else ln)]
    return clean_markup("\n".join(lines), magazine=magazine)


_SOURCE_YEAR_RES = (
    # "This etext was produced from Astounding Science Fiction, February 1959."
    re.compile(r"(?:produced|transcribed|prepared)\s+from\b[^\]]{0,240}?\b(19[0-9]\d)\b",
               re.IGNORECASE),
    re.compile(r"(?:first\s+)?(?:published|appeared|printed)\s+in\b[^\]]{0,160}?\b(19[0-9]\d)\b",
               re.IGNORECASE),
    re.compile(r"\b(?:Copyright|Copr\.|©)[^\n]{0,60}?\b(19[0-9]\d)\b", re.IGNORECASE),
)


def source_year(text: str) -> int | None:
    """Year of the print source, read from a transcriber's or copyright note near the start
    or end of the text ("produced from Galaxy Magazine, June 1958" -> 1958); None if absent.
    """
    body = strip_gutenberg_boilerplate(text)
    for chunk in (body[:6000], body[-3000:]):
        for rx in _SOURCE_YEAR_RES:
            m = rx.search(chunk)
            if m:
                return int(m.group(1))
    return None


def count_words(text: str) -> int:
    return len(re.findall(r"[A-Za-z]+(?:['’][A-Za-z]+)*", text))
