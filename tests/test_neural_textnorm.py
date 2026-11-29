from cinnamon.neural.textnorm import chunk_spans, normalize, raw_span

RAW = (
    "“_Out_side?” he said--and\nstopped.[1]\n\n"
    "       *       *       *\n\n"
    "‘Yes’ — she   said."
)


def test_normalize_text():
    text, _, _ = normalize(RAW)
    assert text == "\"Outside?\" he said—and stopped.\n'Yes' — she said."


def test_offsets_map_back_to_raw():
    text, starts, ends = normalize(RAW)
    i = text.index("stopped")
    a, b = raw_span(starts, ends, i, i + len("stopped"))
    assert RAW[a:b] == "stopped"
    i = text.index("Outside")
    a, b = raw_span(starts, ends, i, i + len("Outside"))
    assert RAW[a:b] == "Out_side"
    i = text.index("—")
    a, b = raw_span(starts, ends, i, i + 1)
    assert RAW[a:b] == "--"


def test_chunk_spans():
    raw = "a bb  ccc\nd e f g"
    assert chunk_spans(raw, 3) == [(0, 9), (10, 15)]
