from cinnamon.neural.spans import extract_spans


def test_runs_bridge_and_rank():
    a = [0.0] * 50
    a[10], a[11], a[13] = 1.0, 2.0, 1.5   # 12 is a small non-negative gap -> one span
    a[12] = 0.01
    a[30] = 0.5
    a[40] = 3.0
    spans = extract_spans(a, top_q=0.1, per_chunk=3)
    assert spans[0][:2] == (10, 14)
    assert spans[1][:2] == (40, 41)
    assert spans[2][:2] == (30, 31)


def test_negative_gap_splits_and_long_runs_are_cut():
    a = [1.0, 1.0, -0.5, 1.0] + [0.0] * 6
    spans = extract_spans(a, top_q=0.3)
    assert sorted(s[:2] for s in spans) == [(0, 2), (3, 4)]
    a = [1.0] * 10 + [3.0] * 2
    (s,) = extract_spans(a, top_q=1.0, max_words=8, per_chunk=1)
    assert s[:2] == (4, 12)
