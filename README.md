# cinnamon-patterns

Cinnamon expressions are the words, phrases, discontinuous templates ("not X, but Y") and
punctuation habits that mark an author's prose against general English, and that hold across the
author's different books rather than living in one series' vocabulary (Herbert's "Fremen",
Baum's "Oz"). This repository holds the research code that mines them from Project Gutenberg
novels, the Kaggle experiments that evaluate them, and, later, a browser demo.

## Statistical engine (`engine/`)

TypeScript, browser-safe core (`engine/src/core`) plus a Node CLI (`engine/src/cli`).

```sh
cd engine && pnpm install && pnpm test
node scripts/bundle.mjs                       # → dist/cinnamon.mjs (single file)
node dist/cinnamon.mjs build-background --data ../data --split ../corpus/split.csv --out bg.bin.gz
node dist/cinnamon.mjs analyze path/to/books/ --model bg.bin.gz --out report.json   # + report.md
node dist/cinnamon.mjs eval --data ../data --split ../corpus/split.csv --model bg.bin.gz --out ev/
```

Library API: `analyze(texts: {name, text}[], background, options) → Report`, with
`decodeModel(bytes)` for the (gunzipped) background file and `analyzeSession(...)` when the caller
also needs `session.patternsInRange(doc, charStart, charEnd)` to map a text span to the lattice
patterns matching inside it. Full-size runs go through the Kaggle kernel `kaggle/engine`
(`scripts/kaggle_engine_dataset.sh <config>` then `scripts/kaggle_run.sh kaggle/engine <out>`).
