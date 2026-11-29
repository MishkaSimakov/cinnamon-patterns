"""Normalise Gutenberg transcription conventions, keeping a map back to raw offsets.

Gutenberg books differ in how transcribers typed the same thing: curly or straight quotes,
"--" or "—", _underscores_ for italics, [1] footnote marks, "* * *" section breaks, hard line
wraps. These differ by edition, not by author, so a classifier would use them as a book
shortcut (the Fremen case in typography). The neural branch feeds the model normalised text and
maps every normalised character back to its raw span, so attributions land on raw offsets.

Rules (one left-to-right pass):
- a line of only asterisks (section break) and the whitespace around it -> paragraph break
- [digits] footnote marks and underscores -> deleted
- “ ” -> "  and  ‘ ’ -> '
- runs of "--", "—", "―", "–" -> "—"
- whitespace with a blank line in it -> "\n" (paragraph break), other whitespace -> " "
"""

from __future__ import annotations

import re

_PATTERN = re.compile(
    r"(?P<stars>\s*\n[ \t]*\*[ \t*]*(?=\n|$)\s*)"
    r"|(?P<footnote>\[\d+\])"
    r"|(?P<under>_+)"
    r"|(?P<dq>[“”„])"
    r"|(?P<sq>[‘’])"
    r"|(?P<dash>(?:--+|[—―–])+)"
    r"|(?P<ws>\s+)"
)


def _replacement(m: re.Match) -> str:
    kind = m.lastgroup
    if kind == "stars":
        return "\n"
    if kind in ("footnote", "under"):
        return ""
    if kind == "dq":
        return '"'
    if kind == "sq":
        return "'"
    if kind == "dash":
        return "—"
    # whitespace
    return "\n" if m.group().count("\n") >= 2 else " "


def normalize(raw: str) -> tuple[str, list[int], list[int]]:
    """Return (text, starts, ends): text[i] comes from raw[starts[i]:ends[i]].

    Leading and trailing whitespace of the result is stripped.
    """
    out: list[str] = []
    starts: list[int] = []
    ends: list[int] = []
    pos = 0
    for m in _PATTERN.finditer(raw):
        a, b = m.span()
        for i in range(pos, a):
            out.append(raw[i])
            starts.append(i)
            ends.append(i + 1)
        for ch in _replacement(m):
            out.append(ch)
            starts.append(a)
            ends.append(b)
        pos = b
    for i in range(pos, len(raw)):
        out.append(raw[i])
        starts.append(i)
        ends.append(i + 1)
    # strip
    lo, hi = 0, len(out)
    while lo < hi and out[lo].isspace():
        lo += 1
    while hi > lo and out[hi - 1].isspace():
        hi -= 1
    return "".join(out[lo:hi]), starts[lo:hi], ends[lo:hi]


def raw_span(starts: list[int], ends: list[int], s: int, e: int) -> tuple[int, int]:
    """Raw [start, end) of the normalised span [s, e) (e > s)."""
    return starts[s], ends[e - 1]


_WORD = re.compile(r"\S+")


def chunk_spans(raw: str, n_words: int) -> list[tuple[int, int]]:
    """Non-overlapping chunks of n_words whitespace words: raw (char_start, char_end) each.

    The last, shorter chunk is dropped.
    """
    words = [m.span() for m in _WORD.finditer(raw)]
    return [
        (words[i][0], words[i + n_words - 1][1])
        for i in range(0, len(words) - n_words + 1, n_words)
    ]
