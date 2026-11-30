// Engine v5: WordNet lexical classes and the subject-matter split.
import { describe, expect, it } from "vitest";
import { groupGreedy, isCinnamonLike, isFamilyKind, lexClass, type TOcc } from "../src/core/index.js";

const occAt = (starts: number[], len = 2): TOcc[] => starts.map((s) => ({ doc: 0, start: s, end: s + len, gs: -1, ge: -1 }));

describe("lexical classes (WordNet 3.0)", () => {
  it("tags things, beings, places and groups as topical", () => {
    for (const w of ["hoofs", "tracks", "valley", "horse", "sailor", "prey", "coach", "muscles", "palace"]) {
      expect(lexClass(w, true), w).toBe("topical");
    }
  });
  it("catches words the tagger reads as adverbs or adjectives", () => {
    expect(lexClass("ashore", false)).toBe("topical");
    expect(lexClass("magic", false)).toBe("topical");
  });
  it("classes mostly-verb words only as nouns", () => {
    expect(lexClass("trail", true)).toBe("topical");
    expect(lexClass("trail", false)).toBeNull();
  });
  it("keeps word choice and abstract nouns as habits", () => {
    expect(lexClass("edifice", true)).toBe("abstract"); // rare synonym of "building"
    expect(lexClass("immobility", true)).toBe("abstract");
    expect(lexClass("misgiving", true)).toBe("abstract");
    expect(lexClass("girl", true)).toBe("abstract"); // everyday person noun: a referent
    expect(lexClass("tedious", true)).toBeNull();
    expect(lexClass("queer", true)).toBeNull(); // never a noun in use
  });
});

describe("subject-matter lists", () => {
  it("rank like cinnamon and group like habits", () => {
    expect(isCinnamonLike("habits")).toBe(true);
    expect(isCinnamonLike("subject")).toBe(true);
    expect(isCinnamonLike("fingerprint")).toBe(false);
    expect(isFamilyKind("subject")).toBe(false);
    const g = groupGreedy([
      { sig: "trail", kind: "subject" as const, occ: occAt([10, 50]) },
      { sig: "hoof", kind: "subject" as const, occ: occAt([500, 900]) },
      { sig: "trail", kind: "subject" as const, occ: occAt([11, 51]) },
    ]);
    expect(g).toEqual([[0, 2], [1]]);
  });
});
