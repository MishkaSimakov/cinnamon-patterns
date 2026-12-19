// Navigation memory for the pattern pages: where each list page was scrolled when it was left, and
// the previous hash, so "← Author" can step back in history instead of stacking a new entry.
import { returnsToList, scrollKey } from "./routes.ts";

let previous: string | null = null;
const scrolls = new Map<string, number>();

/**
 * Record each page's scroll position as it scrolls. Read at hashchange time it can already be the
 * next entry's: WebKit restores that before the event, even with manual scroll restoration.
 */
export function trackScroll(): () => void {
  const on = () => scrolls.set(scrollKey(location.hash), window.scrollY);
  addEventListener("scroll", on, { passive: true });
  return () => removeEventListener("scroll", on);
}

/** Call on every hash change, before the new page renders. */
export function leaving(oldHash: string) {
  previous = oldHash;
}

/** Where to scroll after moving from `from` to `to`: the list's old position on a return, else the top. */
export function scrollAfter(from: string, to: string): number {
  return returnsToList(from, to) ? scrolls.get(scrollKey(to)) ?? 0 : 0;
}

/** The back link of a pattern page: a step back in history when the previous page was its list. */
export function backToList(e: MouseEvent) {
  if (previous !== null && returnsToList(location.hash, previous)) {
    e.preventDefault();
    history.back();
  }
}
