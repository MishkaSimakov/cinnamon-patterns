// Hash routes. Plain erasable TS, unit-tested.
//
//   #/                                   classic gallery (landing)
//   #/mid                                mid-century gallery
//   #/author/<slug>                      an author's lists
//   #/author/<slug>/<list>/<key>         one pattern of a gallery author
//   #/analyze                            your books
//   #/analyze/<list>/<key>               one pattern of the analysis in this tab (kept in memory)
//   #/how                                how it works
//
// <list> is a ranking id (cinnamon, fingerprint) or "subject"; <key> is the pattern's engine key
// (its rendering when the data has no key), URI-encoded, so it may hold "/" as %2F.

export type Route =
  | { view: "gallery"; era: "classic" | "mid" }
  | { view: "author"; slug: string }
  | { view: "analyze" }
  | { view: "how" }
  | { view: "pattern"; source: "gallery"; slug: string; list: string; key: string }
  | { view: "pattern"; source: "upload"; list: string; key: string };

const decode = (s: string): string | null => {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
};

/** The route of a location hash ("#/author/jane-austen/cinnamon/W%3Acivility"). */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/");
  const [view] = parts;
  if (view === "author" && parts[1]) {
    const slug = decode(parts[1]);
    if (slug === null) return { view: "gallery", era: "classic" };
    if (parts.length >= 4 && parts[2]) {
      const key = decode(parts.slice(3).join("/"));
      if (key) return { view: "pattern", source: "gallery", slug, list: parts[2], key };
    }
    return { view: "author", slug };
  }
  if (view === "analyze") {
    if (parts.length >= 3 && parts[1]) {
      const key = decode(parts.slice(2).join("/"));
      if (key) return { view: "pattern", source: "upload", list: parts[1], key };
    }
    return { view: "analyze" };
  }
  if (view === "how") return { view: "how" };
  if (view === "mid") return { view: "gallery", era: "mid" };
  return { view: "gallery", era: "classic" };
}

/** The list page a route belongs to: "#/author/<slug>" or "#/analyze". */
export function listHash(slug: string | null): string {
  return slug ? `#/author/${encodeURIComponent(slug)}` : "#/analyze";
}

/** Link to one pattern's page; `slug` null for the analysis in this tab. */
export function patternHash(slug: string | null, list: string, key: string): string {
  return `${listHash(slug)}/${encodeURIComponent(list)}/${encodeURIComponent(key)}`;
}

/** True when going from hash `from` (a pattern page) to hash `to` returns to that pattern's list. */
export function returnsToList(from: string, to: string): boolean {
  const a = parseRoute(from), b = parseRoute(to);
  if (a.view !== "pattern") return false;
  return a.source === "gallery" ? b.view === "author" && b.slug === a.slug : b.view === "analyze";
}

/** One name per list page, whatever spelling of its hash led there. */
export function scrollKey(hash: string): string {
  const r = parseRoute(hash);
  return r.view === "author" ? listHash(r.slug) : r.view === "analyze" ? listHash(null) : hash;
}
