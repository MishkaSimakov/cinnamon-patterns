from cinnamon import gutenberg as g

PROSE = " ".join(["The quick brown fox jumped over the lazy dog again."] * 20)

BOOK = f"""The Project Gutenberg eBook of Example

This eBook is for the use of anyone anywhere.

*** START OF THE PROJECT GUTENBERG EBOOK EXAMPLE ***

Produced by Some Volunteer and the Online Distributed
Proofreading Team.

                    EXAMPLE NOVEL

                      CONTENTS

     CHAPTER I      The Beginning
     CHAPTER II     The Middle
     CHAPTER III    The End

[Illustration: A frontispiece]

PREFACE

An editor wrote this preface, which should not be kept.

CHAPTER I.
The Beginning

{PROSE} It was _very_ odd.

CHAPTER II.
The Middle

{PROSE}

CHAPTER III.
The End

{PROSE}

THE END

*** END OF THE PROJECT GUTENBERG EBOOK EXAMPLE ***

Licence text that must go.
"""


def test_mirror_dir():
    assert g.mirror_dir(5) == "0/5"
    assert g.mirror_dir(84) == "8/84"
    assert g.mirror_dir(1342) == "1/3/4/1342"


def test_clean_strips_boilerplate_toc_and_markup():
    out = g.clean(BOOK)
    assert out.startswith("The Beginning")
    assert "Project Gutenberg" not in out
    assert "Licence" not in out
    assert "CONTENTS" not in out and "preface" not in out.lower()
    assert "Illustration" not in out
    assert "It was very odd." in out
    assert "CHAPTER" not in out
    assert "THE END" not in out


def test_is_heading():
    assert g._is_heading("CHAPTER XII. The Storm")
    assert g._is_heading("IV.")
    assert g._is_heading("Chapter the First")
    assert not g._is_heading("I said nothing.")
    assert not g._is_heading("1894")


def test_count_words():
    assert g.count_words("Don't stop — it's 5 o'clock.") == 4


STORY = f"""*** START OF THE PROJECT GUTENBERG EBOOK STORY ***

MISSING LINK

BY FRANK HERBERT

Transcriber’s Note: This etext was produced from Astounding Science
Fiction, February 1959.

_The Romantics used to say that the eyes were the windows of the Soul.
A good Alien Xenologist might not put it quite so poetically ... but he
can, if he’s sharp, read a lot in the look of an eye!_

Illustrated by van Dongen

“We ought to scrape this planet clean,” muttered Umbo Stetson. {PROSE}

Transcriber’s Note:

Obvious errors in punctuation have been silently corrected in this
version, while spelling and hyphenation have been kept as is.

*** END OF THE PROJECT GUTENBERG EBOOK STORY ***
"""


def test_clean_magazine_story():
    out = g.clean(STORY, magazine=True)
    assert out.startswith("“We ought to scrape")
    assert "HERBERT" not in out and "Illustrated" not in out and "Romantics" not in out
    assert "Transcriber" not in out and "kept as is" not in out
    # the default (training corpus) cleaning is unchanged
    assert g.clean(STORY).startswith("MISSING LINK")
