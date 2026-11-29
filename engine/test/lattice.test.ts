import { describe, expect, it } from "vitest";
import { DEFAULT_LATTICE, enumerate, patternKey, renderKey, tokenize, type Doc } from "../src/core/index.js";

function occurrences(d: Doc) {
  const m = new Map<string, { n: number; h: string }>();
  enumerate(d, DEFAULT_LATTICE, (h1, h2, spec, s, e) => {
    const k = patternKey(d, spec, s, e);
    const r = m.get(k) ?? { n: 0, h: `${h1 >>> 0}:${h2 >>> 0}` };
    r.n++;
    m.set(k, r);
  });
  return m;
}

describe("lattice", () => {
  const d = tokenize("a", "It was not red, but green. He was as white as a sheet. Holmes laughed.");
  const occ = occurrences(d);

  it("emits abstract n-grams with literal function words", () => {
    expect(occ.has("A:not ADJ , but ADJ")).toBe(true);
    expect(occ.has("A:as ADJ as a NOUN")).toBe(true);
  });

  it("emits gapped templates with literal anchors, once per anchor position", () => {
    expect(occ.get("G:not … but")?.n).toBe(1);
    expect(occ.get("G:as … as")?.n).toBe(1);
    expect([...occ.keys()].some((k) => k.startsWith("G:") && /[A-Z]{3}/.test(k.slice(2)))).toBe(false);
  });

  it("emits literal n-grams and sentence-start forms", () => {
    expect(occ.has("L:as white as")).toBe(true);
    expect(occ.has("L:<s> he was")).toBe(true);
    expect(occ.has("S:SLEN:4-7")).toBe(true);
  });

  it("excludes proper nouns from words and literal n-grams", () => {
    expect(occ.has("W:holmes")).toBe(false);
    expect([...occ.keys()].some((k) => k.startsWith("L:") && k.includes("holmes"))).toBe(false);
  });

  it("hashes a pattern identically in different texts", () => {
    const e = tokenize("b", "Nothing was ever red, but grey.");
    const o2 = occurrences(e);
    expect(o2.get("A:ADJ , but ADJ")?.h).toBe(occ.get("A:ADJ , but ADJ")?.h);
    expect(o2.get("G:ADJ … but")).toBeUndefined();
  });

  it("renders keys readably", () => {
    expect(renderKey("A:not ADJ , but ADJ")).toBe("not ADJ, but ADJ");
    expect(renderKey("G:not … but")).toBe("not … but");
    expect(renderKey("L:<s> and")).toBe("[sentence start] and");
  });
});
