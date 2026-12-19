// node --test scripts/clean_texts.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanAll, joinLines, paragraphs, vocabOf } from "./clean_texts.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const word = (i: number) => { let s = ""; do { s += String.fromCharCode(97 + (i % 26)); i = Math.floor(i / 26); } while (i); return s; };
const story = (n: number) => Array.from({ length: n }, (_, i) => `The ship ${word(i * 7)} drifted past ${word(i * 13 + 5)} while the crew slept and nobody understood why.`).join(" ");

test("page headers, page numbers, headings and separators go; prose stays", () => {
  const header = "file:///F|/books/Some%20Author%20-%20Book.txt";
  const lines: string[] = [];
  for (let p = 1; p <= 6; p++) lines.push(header, "", `CHAPTER ${p}`, "", story(3), "", String(p), "", "* * *", "");
  const { out, report } = cleanAll(new Map([["A/book.txt", enc(lines.join("\r\n"))]]));
  const text = out.get("A/book.txt")!;
  assert.ok(!text.includes("file:"));
  assert.ok(!/CHAPTER|\* \* \*/.test(text));
  assert.ok(!/^\d+$/m.test(text));
  assert.equal(text.split("\n\n").length, 6);
  assert.equal(report[0].removed["URLs and file paths"], 6);
});

test("indented paragraphs are rebuilt and line-end hyphens joined when the word is known", () => {
  const raw = ["   He understood the sig-", "nal at once and turned", "back to the others.", "   The signal was loud and", "nobody slept that", "night.", "   A signal again, and", "again, and again."];
  const { paras } = paragraphs(raw);
  assert.equal(paras.length, 3);
  const v = vocabOf(["signal signal signal"]);
  assert.equal(joinLines(paras[0], v, {}), "He understood the signal at once and turned back to the others.");
});

test("compounds and stammers keep their hyphens", () => {
  const v = vocabOf(["dropship dropship dropship ship ship but but"]);
  assert.equal(joinLines(["the drop-ship landed, b-but why"], v, {}), "the drop-ship landed, b-but why");
});

test("| scanned for I", () => {
  const { out } = cleanAll(new Map([["A/b.txt", enc(`| said that | would go.\n\n${story(2)}`)]]));
  assert.ok(out.get("A/b.txt")!.startsWith("I said that I would go."));
});

test("spec cuts, splits and checks a declared duplicate by content", () => {
  const body = story(40);
  const book = `PRAISE FOR THE BOOK\n\nA blurb.\n\nPROLOGUE\n\n${body}\n\nABOUT THE AUTHOR\n\nShe lives somewhere.\n`;
  const files = new Map([["A/book.txt", enc(book)], ["A/copy.txt", enc(body.replace(/\. /g, ".\n"))]]);
  const res = cleanAll(files, {
    "A/book.txt": [{ out: "A/book.txt", from: "^PROLOGUE$", to: "^ABOUT THE AUTHOR" }],
    "A/copy.txt": { drop: "duplicate", duplicateOf: "A/book.txt" },
  });
  const text = res.out.get("A/book.txt")!;
  assert.ok(!/PRAISE|blurb|ABOUT|lives somewhere/.test(text));
  assert.equal(res.dropped[0].source, "A/copy.txt");
  assert.ok(res.dropped[0].overlap! > 0.9);
  assert.throws(() => cleanAll(files, { "A/copy.txt": { drop: "duplicate", duplicateOf: "A/missing.txt" } }));
});
