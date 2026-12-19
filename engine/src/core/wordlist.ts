// Standard English word forms (SCOWL size 60, en_US + en_GB, inflections included; see
// wordlist-data.ts and scripts/build-wordlist.py). The dialect rule asks it whether a word that is
// rare in the background is still an ordinary word (anymore, slew, slay) or a non-standard
// spelling (thet, mebbe, knowed, hoss).
import { STANDARD_WORDS_FC } from "./wordlist-data.js";

let words: Set<string> | null = null;

function load(): Set<string> {
  if (words) return words;
  const s = new Set<string>();
  const data = STANDARD_WORDS_FC;
  let prev = "";
  let i = 0;
  while (i < data.length) {
    const p = data.charCodeAt(i) - 65; // shared prefix length, written as A-Z
    let j = i + 1;
    while (j < data.length) {
      const c = data.charCodeAt(j);
      if (c >= 65 && c <= 90) break;
      j++;
    }
    prev = prev.slice(0, p) + data.slice(i + 1, j);
    s.add(prev);
    i = j;
  }
  words = s;
  return s;
}

/** Number of forms in the list (tests). */
export function standardWordCount(): number {
  return load().size;
}

/**
 * True when `word` is a standard English word form. Case and accents are ignored; a hyphenated
 * word is standard when each part is (well-known, half-past).
 */
export function isStandardWord(word: string): boolean {
  const w = word.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "");
  if (!w) return false;
  const set = load();
  if (set.has(w)) return true;
  if (w.includes("-")) {
    const parts = w.split("-").filter((x) => x);
    return parts.length > 0 && parts.every((x) => set.has(x));
  }
  return false;
}
