// Hash routes of the pattern pages and the return to their list.
import { describe, expect, it } from "vitest";
import { listHash, parseRoute, patternHash, returnsToList, scrollKey } from "../src/lib/routes.ts";

describe("routes", () => {
  it("keeps the existing pages", () => {
    expect(parseRoute("")).toEqual({ view: "gallery", era: "classic" });
    expect(parseRoute("#/")).toEqual({ view: "gallery", era: "classic" });
    expect(parseRoute("#/mid")).toEqual({ view: "gallery", era: "mid" });
    expect(parseRoute("#/how")).toEqual({ view: "how" });
    expect(parseRoute("#/analyze")).toEqual({ view: "analyze" });
    expect(parseRoute("#/author/jane-austen")).toEqual({ view: "author", slug: "jane-austen" });
    expect(parseRoute("#/author/")).toEqual({ view: "gallery", era: "classic" });
    expect(parseRoute("#/nonsense")).toEqual({ view: "gallery", era: "classic" });
  });

  it("parses gallery pattern pages", () => {
    expect(parseRoute("#/author/dan-simmons/cinnamon/A%3ANUM%20NOUN%20above")).toEqual({
      view: "pattern", source: "gallery", slug: "dan-simmons", list: "cinnamon", key: "A:NUM NOUN above",
    });
    expect(parseRoute("#/author/dan-simmons/subject/W%3Aships")).toMatchObject({ list: "subject", key: "W:ships" });
    // a list without a key stays on the author's page
    expect(parseRoute("#/author/dan-simmons/cinnamon")).toEqual({ view: "author", slug: "dan-simmons" });
    expect(parseRoute("#/author/dan-simmons/cinnamon/")).toEqual({ view: "author", slug: "dan-simmons" });
  });

  it("parses upload pattern pages", () => {
    expect(parseRoute("#/analyze/fingerprint/L%3Aof%20the")).toEqual({ view: "pattern", source: "upload", list: "fingerprint", key: "L:of the" });
    expect(parseRoute("#/analyze/cinnamon")).toEqual({ view: "analyze" });
  });

  it("round-trips keys with slashes, quotes, gaps and per-cent signs", () => {
    for (const key of ['L:" said he .', "G:what 's … on", "O:gray | traveled | he realized", "W:and/or", "W:100%", "X:<s> \" my dear"]) {
      for (const slug of ["charles-dickens", null]) {
        const r = parseRoute(patternHash(slug, "cinnamon", key));
        expect(r).toMatchObject({ view: "pattern", list: "cinnamon", key });
        if (slug) expect(r).toMatchObject({ source: "gallery", slug });
        else expect(r).toMatchObject({ source: "upload" });
      }
    }
  });

  it("does not throw on a broken per-cent escape", () => {
    expect(parseRoute("#/author/jane-austen/cinnamon/W%E0%A4%A")).toEqual({ view: "author", slug: "jane-austen" });
    expect(parseRoute("#/analyze/cinnamon/%")).toEqual({ view: "analyze" });
  });

  it("knows when a page returns to its list", () => {
    const page = patternHash("jane-austen", "cinnamon", "W:civility");
    expect(returnsToList(page, "#/author/jane-austen")).toBe(true);
    expect(returnsToList(page, "#author/jane-austen")).toBe(true);
    expect(returnsToList(page, "#/author/emma")).toBe(false);
    expect(returnsToList(page, "#/")).toBe(false);
    expect(returnsToList("#/author/jane-austen", "#/author/jane-austen")).toBe(false);
    expect(returnsToList(patternHash(null, "cinnamon", "W:upon"), "#/analyze")).toBe(true);
    expect(returnsToList(patternHash(null, "cinnamon", "W:upon"), "#/author/jane-austen")).toBe(false);
  });

  it("names each list page once for the scroll memory", () => {
    expect(scrollKey("#author/jane-austen")).toBe(listHash("jane-austen"));
    expect(scrollKey("#/analyze")).toBe("#/analyze");
    expect(scrollKey("#/how")).toBe("#/how");
  });
});
