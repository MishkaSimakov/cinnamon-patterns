// Lexical class of a content word from WordNet 3.0 (see lexclass-data.ts and
// scripts/build-lexclass.py): "topical" = its main sense is a thing, being, place or group (hoofs,
// sailor, valley); "abstract" = an abstract main sense (misgiving, attachment), a rare synonym of a
// common word (edifice ~ building: word choice) or an everyday person noun (girl: a referent).
// Used to split recurring subject matter from habits and to spare abstract nouns the topic penalty.
import { ABSTRACT_WORDS, ALWAYS_TOPICAL_WORDS, TOPICAL_WORDS } from "./lexclass-data.js";

export type LexClass = "topical" | "abstract" | null;

let maps: { cls: Map<string, LexClass>; always: Set<string> } | null = null;

function load() {
  if (maps) return maps;
  const cls = new Map<string, LexClass>();
  for (const w of TOPICAL_WORDS.split(" ")) cls.set(w, "topical");
  for (const w of ABSTRACT_WORDS.split(" ")) cls.set(w, "abstract");
  maps = { cls, always: new Set(ALWAYS_TOPICAL_WORDS.split(" ")) };
  return maps;
}

/**
 * Class of a lower-case word used as a noun (`nounish`: the texts mostly tag it NOUN). A few
 * words are topical whatever the tag ("ashore" ADV, "magic" ADJ); anything else used mostly as
 * another part of speech has no class ("trailed", "shook", "cos").
 */
export function lexClass(word: string, nounish: boolean): LexClass {
  const m = load();
  if (m.always.has(word)) return "topical";
  return nounish ? m.cls.get(word) ?? null : null;
}
