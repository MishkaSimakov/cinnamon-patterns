// What the pattern page lists under "Matches": every match for uploads, the published sample for
// public-domain gallery authors, the examples (with a copyright line) for licensed authors, and the
// examples without a note when the matches file is missing.
//
// TEST DATA: the "matches files" below are built at run time from the examples already published
// in site/public/gallery/jane-austen.json; no fragment is invented.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadMatches } from "../src/lib/gallery.ts";
import { booksWithMatches, findPattern, LICENSED, patternId, pickMatches, possessive, totalMatches } from "../src/lib/matches.ts";
import { type AuthorResult, normalizeResult } from "../src/lib/model.ts";

const here = new URL(".", import.meta.url).pathname;
const gallery = (slug: string, opts: { name: string; era?: string }) => {
  const r = normalizeResult(JSON.parse(readFileSync(`${here}../public/gallery/${slug}.json`, "utf8")), { slug, name: opts.name });
  r.era = opts.era ?? "classic";
  return r;
};
const austen = gallery("jane-austen", { name: "Jane Austen" });
const simmons = gallery("dan-simmons", { name: "Dan Simmons", era: "mid" });
const herbert = gallery("frank-herbert", { name: "Frank Herbert", era: "mid" });
const first = (r: AuthorResult) => r.rankings[0].patterns[0];

afterEach(() => vi.unstubAllGlobals());

describe("pattern lookup", () => {
  it("finds a pattern by its key in its list, and in any list as a fallback", () => {
    const p = first(austen);
    expect(findPattern(austen, "cinnamon", patternId(p))).toBe(p);
    expect(findPattern(austen, "no-such-list", patternId(p))).toBe(p);
    expect(findPattern(austen, "cinnamon", "W:no such pattern")).toBeNull();
    const fp = austen.rankings.find((x) => x.id === "fingerprint")!.patterns[0];
    expect(findPattern(austen, "fingerprint", patternId(fp))).toBe(fp);
  });
  it("totals the per-book counts", () => {
    const p = simmons.rankings[0].patterns.find((q) => q.key === "A:NUM NOUN above")!;
    expect(totalMatches(p)).toBe(56);
    expect(totalMatches({ ...p, perBookCount: null })).toBeNull();
  });
});

describe("matches shown", () => {
  it("licensed authors: the examples and the copyright line, nothing fetched", async () => {
    const p = simmons.rankings[0].patterns.find((q) => q.key === "A:NUM NOUN above")!;
    const v = pickMatches(p, simmons, undefined);
    expect(v.fragments.length).toBe(3);
    expect(v.note).toBe("Simmons' books are under copyright, so the site shows 3 of the 56 matches.");
    const hp = first(herbert);
    expect(pickMatches(hp, herbert, undefined).note).toMatch(/^Some of Herbert's books are under copyright, so the site shows \d+ of the [\d,]+ matches\.$/);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await loadMatches("dan-simmons", p.key!, simmons.books)).toBeNull();
    expect(await loadMatches("frank-herbert", hp.key!, herbert.books)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("public-domain authors: the published sample, and how many of all it is", async () => {
    const p = first(austen);
    // TEST DATA: a matches file holding this pattern's published examples
    const file = { version: 1, patterns: { [p.key!]: p.examples } };
    const fetch = vi.fn(async (url: string) => new Response(JSON.stringify(file), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    const sample = await loadMatches("jane-austen", p.key!, austen.books);
    expect(String(fetch.mock.calls[0][0])).toMatch(/gallery\/matches\/jane-austen\.json$/);
    expect(sample).toEqual(p.examples);
    const v = pickMatches(p, austen, sample);
    expect(v.fragments).toEqual(p.examples);
    expect(v.note).toBe(`Showing ${p.examples.length} of ${totalMatches(p)!.toLocaleString("en")} matches.`);
    // a file listing every match: no line
    const all = { ...p, perBookCount: p.perBookCount!.map((c, i) => (i === 0 ? p.examples.length : 0)) };
    expect(pickMatches(all, austen, sample).note).toBeNull();
  });

  it("a missing file or pattern falls back to the examples without a note", async () => {
    const p = first(austen);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not found", { status: 404 })));
    expect(await loadMatches("test-missing-file", p.key!, austen.books)).toBeNull();
    // the Vite dev server answers unknown paths with index.html
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } })));
    expect(await loadMatches("test-html-answer", p.key!, austen.books)).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ version: 1, patterns: {} }), { status: 200 })));
    expect(await loadMatches("test-other-patterns", p.key!, austen.books)).toBeNull();
    const v = pickMatches(p, austen, null);
    expect(v.fragments.length).toBe(p.examples.length);
    expect(v.note).toBeNull();
  });

  it("uploads: every match the engine kept, and the examples for older reports", () => {
    const p = first(austen);
    // TEST DATA: an upload report whose matches are the published examples, twice over
    const raw = {
      books: austen.books.map((b) => ({ name: b.id, tokens: b.tokens })),
      patterns: [{ key: p.key, rendering: p.rendering, examples: p.examples.slice(0, 1), matches: [...p.examples, ...p.examples] }],
    };
    const r = normalizeResult(raw);
    r.source = "local";
    const up = r.rankings[0].patterns[0];
    expect(up.matches?.length).toBe(2 * p.examples.length);
    expect(pickMatches(up, r, undefined)).toMatchObject({ fragments: up.matches, note: null });
    const old = { ...up, matches: null };
    expect(pickMatches(old, r, undefined).fragments).toEqual(up.examples);
  });

  it("filters books with matches, in book order", () => {
    const p = simmons.rankings[0].patterns.find((q) => q.key === "A:NUM NOUN above")!;
    expect(booksWithMatches(p, simmons, p.examples)).toEqual(["hyperion", "the-rise-of-endymion", "hardcase", "muse-of-fire"]);
    expect(booksWithMatches({ ...p, perBookCount: null }, simmons, p.examples).length).toBe(new Set(p.examples.map((f) => f.book)).size);
  });

  it("possessives", () => {
    expect(possessive("Dan Simmons")).toBe("Simmons'");
    expect(possessive("Frank Herbert")).toBe("Herbert's");
  });
});

describe("licensed authors", () => {
  it("match corpus/licensed.csv", () => {
    // fields may be quoted ("Title, with comma")
    const split = (l: string) => [...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, "").replace(/""/g, '"')).slice(0, -1);
    const [head, ...rows] = readFileSync(`${here}../../corpus/licensed.csv`, "utf8").trim().split("\n").map(split);
    const slug = head.indexOf("author_slug"), source = head.indexOf("source");
    const want: Record<string, "all" | "some"> = {};
    for (const a of new Set(rows.filter((r) => r[source] === "licensed").map((r) => r[slug]))) {
      want[a] = rows.filter((r) => r[slug] === a).every((r) => r[source] === "licensed") ? "all" : "some";
    }
    expect(LICENSED).toEqual(want);
  });
});
