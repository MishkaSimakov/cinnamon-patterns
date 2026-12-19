// Input hygiene shared by the site and the CLI: junk entries, page headers, duplicate copies.
import { describe, expect, it } from "vitest";
import { cleanText, dedupeTexts, isJunkEntry, stripPageHeaders } from "../src/core/index.js";

/** A deterministic pseudo-novel: varied sentences from a small vocabulary. */
function novel(seed: number, sentences: number): string[] {
  const W = "the a man woman house garden river road horse letter window door table city friend child dog morning evening tree hill ship old young dark bright quiet small cold warm saw found opened closed watched left reached crossed followed carried and but then slowly again never".split(" ");
  let x = seed;
  const rnd = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 2 ** 32);
  const out: string[] = [];
  for (let s = 0; s < sentences; s++) {
    const n = 6 + Math.floor(rnd() * 10);
    const w = Array.from({ length: n }, () => W[Math.floor(rnd() * W.length)]);
    out.push(w[0][0].toUpperCase() + w[0].slice(1) + " " + w.slice(1).join(" ") + ".");
  }
  return out;
}
/** Hard-wrap at a width, as a scanned or converted copy would. */
const wrap = (s: string, width: number) => s.replace(new RegExp(`(.{1,${width}})(\\s|$)`, "g"), "$1\n").trimEnd();

describe("junk entries", () => {
  it("skips macOS, Windows and hidden metadata and anything not .txt", () => {
    for (const j of ["__MACOSX/DanSimmons/._Hardcase.txt", "DanSimmons/._Hardcase.txt", "DanSimmons/.DS_Store", "__MACOSX/._.DS_Store", "Thumbs.db", "DanSimmons/", "cover.jpg", "notes.pdf", ".hidden/book.txt"]) {
      expect(isJunkEntry(j), j).toBe(true);
    }
    for (const t of ["DanSimmons/Hardcase.txt", "Hyperion -- Simmons, Dan.txt", "books\\The Rise of Endymion.TXT"]) expect(isJunkEntry(t), t).toBe(false);
  });
});

describe("page headers", () => {
  it("removes running lines that repeat verbatim or with a changing page number", () => {
    const body = novel(1, 4000);
    const lines: string[] = [];
    body.forEach((s, i) => {
      lines.push(s);
      if (i % 25 === 24) {
        const page = (i + 1) / 25;
        lines.push("file:///F|/rah/Dan%20Simmons/Simmons,%20Dan%20-%2001%20-%20Hyperion.txt");
        lines.push(`file:///F|/rah/Dan%20Simmons/Simmons,%20Dan%20-%2001%20-%20Hyperion.txt (${page} of 160) [4/11/2005 12:${page % 60}:01 PM]`);
      }
    });
    const { text, removed } = stripPageHeaders(lines.join("\n"));
    expect(removed).toBe(2 * 160);
    expect(text).not.toContain("file:///");
    expect(text.split("\n").length).toBe(4000);
  });
  it("keeps chapter headings, scene breaks and short repeated speech", () => {
    const lines: string[] = [];
    novel(2, 3000).forEach((s, i) => {
      if (i % 250 === 0) lines.push(`CHAPTER ${i / 250 + 1}`); // ~2,500 words a chapter
      if (i % 40 === 20) lines.push("«^»");
      if (i % 30 === 5) lines.push("“No.”");
      lines.push(s);
    });
    expect(stripPageHeaders(lines.join("\n")).removed).toBe(0);
  });
  it("cleanText also cuts Gutenberg boilerplate", () => {
    const raw = "﻿The Project Gutenberg eBook\n*** START OF THE PROJECT GUTENBERG EBOOK X ***\nIt was a dark night.\n*** END OF THE PROJECT GUTENBERG EBOOK X ***\nlicence";
    const c = cleanText(raw);
    expect(c.strippedGutenberg).toBe(true);
    expect(c.text.trim()).toBe("It was a dark night.");
    expect(c.headerLines).toBe(0);
  });
});

describe("duplicate texts", () => {
  const a = novel(3, 3000), b = novel(4, 3000), c = novel(5, 3000);
  it("finds a re-wrapped, re-punctuated copy with no identical paragraphs", () => {
    const original = a.join(" ");
    // other layout (40-column lines vs paragraphs of 5 sentences), curly quotes, other dashes
    const paras: string[] = [];
    for (let i = 0; i < a.length; i += 5) paras.push(a.slice(i, i + 5).join(" "));
    const copy = wrap(paras.join("\n\n").replace(/\./g, " —").replace(/\bthe\b/g, "The"), 40);
    const sameParas = new Set(paras);
    expect(copy.split("\n\n").filter((p) => sameParas.has(p)).length).toBe(0);
    const { kept, dropped } = dedupeTexts([
      { name: "Hyperion -- Simmons, Dan", text: copy },
      { name: "hyperion", text: original + " " + c.slice(0, 50).join(" ") },
      { name: "The Rise of Endymion", text: b.join(" ") },
    ]);
    expect(kept.map((t) => t.name)).toEqual(["hyperion", "The Rise of Endymion"]);
    expect(dropped).toHaveLength(1);
    expect(dropped[0].text.name).toBe("Hyperion -- Simmons, Dan");
    expect(dropped[0].sameAs.name).toBe("hyperion");
    expect(dropped[0].overlap).toBeGreaterThan(0.9);
  });
  it("keeps different books of one author", () => {
    const { kept, dropped } = dedupeTexts([{ name: "a", text: a.join(" ") }, { name: "b", text: b.join(" ") }, { name: "c", text: c.join(" ") }]);
    expect(kept).toHaveLength(3);
    expect(dropped).toHaveLength(0);
  });
});
