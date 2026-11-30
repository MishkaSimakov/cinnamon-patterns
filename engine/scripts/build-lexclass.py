"""Build engine/src/core/lexclass-data.ts: a word -> class map from WordNet 3.0 noun files.

    python3 -I engine/scripts/build-lexclass.py <wordnet-dict-dir> <split.csv> <data-root> [out.ts]

<wordnet-dict-dir> holds WordNet 3.0's index.noun / data.noun / index.sense / noun.exc (e.g. the
NLTK `wordnet` package). The background books of <split.csv> (role=background, split=train) give
word frequencies for the synonym rule and to keep the list small.

Classes (one letter per surface form):
  T  topical: the word's main sense (most frequent in WordNet's tagged corpus) is a thing, being,
     place or group: noun.animal, artifact, object, location, plant, body, food, substance, group,
     person (except everyday person nouns, ≥ 1000 background hits: girl, stranger). A rare synonym of a common word in that sense (edifice ~ building, steed ~ horse) is
     word choice, so it gets H instead.
  H  habit: an abstract main sense (attribute, feeling, cognition, communication, state, act,
     event, time, …) or such a rare synonym.
The engine applies a class only to words the author's texts mostly tag as nouns ("the trail" yes,
"trailed", "shook", "ai(n't)", "cos" no). A few words that WordNet files elsewhere, or that the
tagger rarely reads as nouns, are topical whatever the tag (ALWAYS_TOPICAL: ashore, magic).
"""
import csv
import re
import sys
from collections import Counter, defaultdict

TOPICAL = {"noun.animal", "noun.artifact", "noun.object", "noun.location", "noun.plant", "noun.body",
           "noun.food", "noun.substance", "noun.group", "noun.person"}
# WordNet files these as adverbs (ashore) or under noun.cognition (magic, as a field like science)
EXTRA_TOPICAL = {"ashore", "aboard", "overboard", "afloat", "magic", "magical", "sorcery", "witchcraft"}
# no plain synonym in WordNet (its synset is {personage} alone), but a literary word choice
EXTRA_ABSTRACT = {"personage", "personages"}
SYNONYM_FACTOR = 3  # a true synonym this many times as frequent makes the word a choice
MIN_BG = 2  # keep surface forms seen at least this often in the background books
PERSON_COMMON = 1000  # person nouns this frequent in the background (18.3M tokens) are referents

wn, split_csv, root = sys.argv[1], sys.argv[2], sys.argv[3]
out = sys.argv[4] if len(sys.argv) > 4 else "engine/src/core/lexclass-data.ts"

lexnames = {}
for line in open(f"{wn}/lexnames"):
    num, name, _ = line.split()
    lexnames[int(num)] = name

synset_lex = {}  # noun offset -> lexname
synset_words = {}
synset_hyper = {}  # noun offset -> hypernym offsets
for line in open(f"{wn}/data.noun", encoding="latin-1"):
    if line.startswith("  "):
        continue
    f = line.split()
    off, lexn, n = f[0], int(f[1]), int(f[3], 16)
    synset_lex[off] = lexnames[lexn]
    synset_words[off] = [f[4 + 2 * i].lower() for i in range(n)]
    k = 4 + 2 * n
    npt = int(f[k])
    synset_hyper[off] = [f[k + 2 + 4 * j] for j in range(npt) if f[k + 1 + 4 * j] in ("@", "@i") and f[k + 3 + 4 * j] == "n"]

senses = defaultdict(list)  # lemma -> [(offset, sense_no, tag_cnt)] nouns
other_tags = Counter()  # lemma -> tag count of non-noun senses
noun_tags = Counter()
for line in open(f"{wn}/index.sense"):
    key, off, sno, cnt = line.split()
    lemma, rest = key.split("%")
    pos = int(rest.split(":")[0])
    lemma = lemma.lower()
    if pos == 1:
        senses[lemma].append((off, int(sno), int(cnt)))
        noun_tags[lemma] += int(cnt)
    else:
        other_tags[lemma] += int(cnt)
other_senses = Counter()
for p in ("verb", "adj", "adv"):
    for line in open(f"{wn}/index.{p}"):
        if line.startswith(" "):
            continue
        f = line.split()
        other_senses[f[0].lower()] += int(f[2])

# background word frequencies
freq = Counter()
rows = [r for r in csv.DictReader(open(split_csv)) if r["role"] == "background" and r["split"] == "train"]
for r in rows:
    text = open(f"{root}/{r['path']}", encoding="utf-8", errors="replace").read().lower()
    freq.update(re.findall(r"[a-z]+(?:'[a-z]+)?", text))

exc = defaultdict(set)  # lemma -> irregular plurals
for line in open(f"{wn}/noun.exc"):
    f = line.split()
    if len(f) == 2:
        exc[f[1]].add(f[0])


def plurals(w):
    out = {w + "s"}
    if re.search(r"(s|x|z|ch|sh)$", w):
        out.add(w + "es")
    if re.search(r"[^aeiou]y$", w):
        out.add(w[:-1] + "ies")
    if w.endswith("f"):
        out.add(w[:-1] + "ves")
    if w.endswith("fe"):
        out.add(w[:-2] + "ves")
    return out | exc[w]


def lemma_freq(w):
    return freq[w] + sum(freq[p] for p in plurals(w))


verbs = set()
for line in open(f"{wn}/index.verb"):
    if not line.startswith(" "):
        verbs.add(line.split()[0].lower())
for line in open(f"{wn}/verb.exc"):
    f = line.split()
    if len(f) == 2:
        verbs.add(f[0])  # irregular forms count as verb forms


def verb_form(w):
    """An inflected verb form (pursued, stopping, ran) that WordNet also lists as a noun."""
    if w in verbs and w not in senses:
        return True
    for suf, reps in (("ied", ("y",)), ("ed", ("", "e")), ("ing", ("", "e")), ("es", ("",)), ("s", ("",))):
        if w.endswith(suf) and len(w) > len(suf) + 2:
            stem = w[: -len(suf)]
            cands = [stem + r for r in reps]
            if suf in ("ed", "ing") and len(stem) > 2 and stem[-1] == stem[-2]:
                cands.append(stem[:-1])  # stopped, stopping
            if any(c in verbs for c in cands) and suf in ("ied", "ed", "ing"):
                return True
    return False


def sense_share(lemma, off):
    """How often a lemma means synset `off`: its tagged share, at least an even split over its
    noun senses ("course" is rarely a path; "countenance" is a face half the time)."""
    ss = senses.get(lemma, [])
    if not ss or not any(o == off for o, _, _ in ss):
        return 0.0
    tot = sum(c for _, _, c in ss)
    tagged = sum(c for o, _, c in ss if o == off) / tot if tot else 0.0
    return max(tagged, 1 / len(ss))


def plain_word_freq(off, w):
    """Most frequent single-word lemma of synset `off` other than w, weighted by how often that
    lemma means this synset (background frequency x sense share)."""
    best = 0.0
    for syn in synset_words.get(off, []):
        if syn == w or not re.fullmatch(r"[a-z]+", syn):
            continue
        best = max(best, lemma_freq(syn) * sense_share(syn, off))
    return best


def main_sense(w):
    s = sorted(senses[w], key=lambda x: x[1])
    return s[0][0] if s else None


cls = {}
stats = Counter()
for w in senses:
    if not re.fullmatch(r"[a-z]+", w):
        continue
    # noun-dominant: tagged noun senses outweigh the others (sense counts break ties)
    nt, ot = noun_tags[w], other_tags[w]
    minor = ot > nt or (nt == 0 and ot == 0 and other_senses[w] > len(senses[w]))
    # a verb form listed as a noun too ("the pursued", "building") is classed only where it is
    # mostly a noun; a word never seen as a noun in WordNet's tagged corpus and mostly something
    # else (queer) gets no class
    if verb_form(w):
        minor = True  # applied only where the author's texts mostly tag it as a noun
    elif nt == 0 and (ot > 0 or other_senses[w] > 0):
        stats["not a noun in use"] += 1
        continue
    stats["minor"] += minor
    off = main_sense(w)
    lex = synset_lex[off]
    c = "T" if lex in TOPICAL else "H"
    # everyday person nouns (girl, stranger, captain) are how a narrator refers to characters,
    # not subject matter; specialised ones (sailor, sheriff) are
    if c == "T" and lex == "noun.person" and lemma_freq(w) >= PERSON_COMMON:
        c = "H"
        stats["common person"] += 1
    if c == "T":
        # rare synonym: the synset's most frequent plain lemma (in this sense) is far more common
        # (visage ~ countenance, garb ~ dress, edifice ~ building, steed ~ horse)
        f = lemma_freq(w)
        alt = plain_word_freq(off, w)
        if alt >= SYNONYM_FACTOR * max(f, 1) and alt >= 50:
            c = "H"
            stats["rare synonym"] += 1

    stats[c] += 1
    for form in {w} | plurals(w):
        if freq[form] >= MIN_BG and (form not in cls or (cls[form].islower() and not minor)):
            cls[form] = c.lower() if minor else c

for w in EXTRA_TOPICAL:
    cls.pop(w, None)
for w in EXTRA_ABSTRACT:
    cls[w] = "H"
t = " ".join(sorted(w for w, c in cls.items() if c in "Tt"))
h = " ".join(sorted(w for w, c in cls.items() if c in "Hh"))
always = " ".join(sorted(EXTRA_TOPICAL))
with open(out, "w") as fh:
    fh.write("// Generated by engine/scripts/build-lexclass.py from WordNet 3.0 — do not edit.\n")
    fh.write("// WordNet 3.0 Copyright 2006 by Princeton University. All rights reserved. Used under the\n")
    fh.write("// WordNet 3.0 licence (permission to use, copy, modify and distribute for any purpose, with\n")
    fh.write("// this notice); THE DATABASE IS PROVIDED \"AS IS\" WITHOUT WARRANTIES. See engine/LICENSE-WORDNET.\n")
    fh.write(f"// {len(t.split())} topical and {len(h.split())} abstract surface forms (classed where the texts mostly tag\n// them as nouns), {len(always.split())} topical whatever the tag.\n")
    fh.write(f"export const TOPICAL_WORDS = {t!r};\n".replace("'", '"'))
    fh.write(f"export const ABSTRACT_WORDS = {h!r};\n".replace("'", '"'))
    fh.write(f"export const ALWAYS_TOPICAL_WORDS = {always!r};\n".replace("'", '"'))
print(dict(stats), "forms T", len(t.split()), "H", len(h.split()), "always", len(always.split()), "bytes", len(t) + len(h), "->", out)
