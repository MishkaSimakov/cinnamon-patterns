// The simplified pattern card: book titles from slugs and file names, readable renderings
// (typographic quotes, "…" for the speech side, no sentence-start marker), old tag entries.
import { describe, expect, it } from "vitest";
import { cleanTitle, legacyTags, normalizeResult, surname } from "../src/lib/model.ts";
import { familyForms, readablePieces, readableText } from "../src/lib/render.ts";

describe("book titles", () => {
  it("prettifies gallery slugs", () => {
    expect(cleanTitle("the-master-of-ballantrae")).toBe("The Master of Ballantrae");
    expect(cleanTitle("robert-louis-stevenson/treasure-island")).toBe("Treasure Island");
    expect(cleanTitle("almayer-s-folly")).toBe("Almayer's Folly");
    expect(cleanTitle("hyperion.txt")).toBe("Hyperion");
  });
  it("cuts download-site tails from uploaded file names", () => {
    expect(cleanTitle("Hyperion -- Simmons, Dan -- Hyperion 1, 0 -- 2f0c9d4e1a7b3c5d -- Anna's Archive")).toBe("Hyperion");
    expect(cleanTitle("Hyperion -- Simmons, Dan.txt")).toBe("Hyperion");
    expect(cleanTitle("books/The Rise of Endymion.txt")).toBe("The Rise of Endymion");
    expect(cleanTitle("Hellstrom's Hive (z-lib.org).txt")).toBe("Hellstrom's Hive");
    expect(cleanTitle("Dune - Anna’s Archive.txt")).toBe("Dune");
    expect(cleanTitle("Muse of Fire")).toBe("Muse of Fire");
  });
  it("uses the cleaned title for fragment sources and tooltip rows of uploads", () => {
    const r = normalizeResult({ books: [{ name: "Hyperion -- Simmons, Dan -- x -- Anna's Archive", tokens: 1 }], patterns: [{ rendering: "upon" }] });
    expect(r.books[0].title).toBe("Hyperion");
  });
  it("names an author by surname in running text", () => {
    expect(surname("Robert Louis Stevenson")).toBe("Stevenson");
    expect(surname("L. Frank Baum")).toBe("Baum");
    expect(surname("Ursula K. Le Guin")).toBe("Le Guin");
  });
});

describe("readable renderings", () => {
  it("turns a pattern starting with a closing quote into a speech tag", () => {
    expect(readableText(', " said he.')).toBe("“…,” said he.");
    expect(readableText(', " VERB he.', 0)).toBe("“…,” VERB he.");
    expect(readableText('? " asked the', 0.02)).toBe("“…?” asked the");
    expect(readableText('" he cried.', 0)).toBe("“…” he cried.");
    expect(readableText('NOUN, " VERB he', 0.5)).toBe("“… NOUN,” VERB he");
    expect(readableText('well, " VERB', 0.95)).toBe("“… well,” VERB");
  });
  it("follows a pattern ending with an opening quote by “…”", () => {
    expect(readableText('cried, "')).toBe("cried, “…”");
    expect(readableText('said: "')).toBe("said: “…”");
    expect(readableText('" said he, "', 0)).toBe("“…” said he, “…”");
  });
  it("replaces the sentence-start marker by a capital", () => {
    expect(readableText("[sentence start] and with")).toBe("And with");
    expect(readableText('[sentence start] " well;', 1)).toBe("“Well;");
    expect(readableText('[sentence start] " well;')).toBe("“Well;");
    const ps = readablePieces("[sentence start] ADV he");
    expect(ps.map((p) => p.text).join(" ")).toBe("adv he");
    expect(ps[0].title).toMatch(/start of a sentence/);
  });
  it("keeps word-class chips and gaps, typographic apostrophes, a capital I", () => {
    expect(readableText("upon my NOUN")).toBe("upon my NOUN");
    expect(readablePieces("upon my NOUN").map((p) => p.kind)).toEqual(["word", "word", "tag"]);
    expect(readableText("not … but")).toBe("not … but");
    expect(readableText("i'll say")).toBe("I’ll say");
    expect(readableText(", \" VERB he, \" i", 0.5)).toBe("“…,” VERB he, “I");
  });
  it("splits family forms without separators", () => {
    expect(familyForms("dialect: thet · mebbe · an' i")).toEqual(["thet", "mebbe", "an' i"]);
    expect(familyForms("upon")).toEqual(["upon"]);
  });
});

describe("old dialogue-tag entries", () => {
  it("read as ordinary habits without the label", () => {
    expect(legacyTags('dialogue tags: , " VERB he. · NOUN, " VERB he', "T")).toEqual({ rendering: ', " VERB he.', family: "A" });
    expect(legacyTags('dialogue tags: " declared the · ? " asked the', "T")).toEqual({ rendering: '" declared the', family: "L" });
    expect(legacyTags("upon", "W")).toEqual({ rendering: "upon", family: "W" });
    const r = normalizeResult({ cinnamon: [{ rendering: 'dialogue tags: , " said he. · " said he', family: "T", kind: "tags", typicalLift: 8.3 }] });
    const p = r.rankings[0].patterns[0];
    expect(p.rendering).toBe(', " said he.');
    expect(p.family).toBe("L");
    expect(p.kind).toBe("habit");
  });
});
