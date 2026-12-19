// Which fragments are shown and in what order, for the pattern card and the pattern page.
// Plain erasable TS, unit-tested.
import type { AuthorResult, Fragment, Pattern } from "./model.ts";

// Fragments containing an ethnic slur are not shown as examples on a page meant for a general
// audience; the pattern itself and its counts are unaffected. A small explicit list, whole words.
const HIDDEN = [
  /\bnigg(?:er|ers|ah|a|as|ahs)\b/i,
  /\bjaps?\b/i,
  /\bgreasers?\b/i,
  /\b(?:wop|dago|kike|spic|gook|redskin)s?\b/i,
  /\bdark(?:ie|ies|y|eys?)\b/i,
  /\bChinks?\b/, // capitalised only: "a chink in the wall" is ordinary
];
export const hidden = (t: string) => HIDDEN.some((re) => re.test(t));

/** Notes and fragment order for single entries that need context. */
const ENTRY_NOTES: { author: string; rendering: string; note: string; demote?: RegExp }[] = [
  {
    author: "robert-e-howard",
    rendering: "the black",
    note: "Much of this is pulp-era racial description of characters (the black man, the black people), alongside colour words; shown as found.",
    demote: /\bthe black (?:jailers?|queen|king|chief|man|men|people|woman|women|girls?|slaves?|warriors?|villages?|savages?|giants?|ones?)\b/i,
  },
];
export const entryNote = (r: AuthorResult, p: Pattern) => ENTRY_NOTES.find((n) => n.author === r.slug && n.rendering === p.rendering);

/** Fragments ordered so consecutive ones come from different books. */
export function spread(all: Fragment[], demote?: RegExp): Fragment[] {
  const ex = all.filter((f) => !hidden(f.text));
  const by = new Map<string, Fragment[]>();
  for (const f of ex) by.set(f.book, [...(by.get(f.book) ?? []), f]);
  const out: Fragment[] = [];
  for (let r = 0; out.length < ex.length; r++) for (const list of by.values()) if (list[r]) out.push(list[r]);
  return demote ? [...out.filter((f) => !demote.test(f.text)), ...out.filter((f) => demote.test(f.text))] : out;
}
