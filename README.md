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
patterns matching inside it. The default Report ranks *cinnamon* expressions (robust lift held by
most books, grown to their most specific template, with slot fillers) and carries the
*fingerprint* ranking (attribution) in `report.fingerprint`; `options.onProgress(stage, fraction)`
reports progress. `cinnamon evaluate --reports-only` also writes a per-author gallery export.
Full-size runs go through the Kaggle kernel `kaggle/engine`
(`scripts/kaggle_engine_dataset.sh <config>` then `scripts/kaggle_run.sh kaggle/engine <out>`).

## Site (`site/`)

Static Vite + Preact app, live at https://mishkasimakov.github.io/cinnamon-patterns/: a gallery of
precomputed lists for the 22 target authors and an "analyse your own books" page that runs the
engine in a Web Worker (nothing is uploaded). It imports the engine's browser-safe core directly
(`@engine` → `engine/src/core`).

```sh
cd engine && pnpm install                     # the site compiles the engine sources
cd ../site && pnpm install
gh release download background-v1 --pattern background.bin.gz --dir public   # model, not committed
pnpm dev                                      # http://localhost:5173/cinnamon-patterns/
pnpm build                                    # → dist/
node scripts/gallery.ts --from <dir>          # rebuild public/gallery from per-author JSON
```

`--from` takes a folder of `<author_slug>.json` files: full engine Reports (compacted on the way)
or the engine's compact gallery export (copied). Pushing to `main` deploys through
`.github/workflows/pages.yml`, which downloads the background model from the release named in
`BACKGROUND_TAG`.
