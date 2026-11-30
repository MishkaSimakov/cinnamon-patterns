// Spelling alternates (US/UK and archaic pairs). An author's choice between two spellings that
// are both common in general English is usually the publisher's house style, not a habit.

const PAIRS: [string, string][] = [
  ["toward", "towards"], ["among", "amongst"], ["while", "whilst"], ["amid", "amidst"],
  ["gray", "grey"], ["plow", "plough"], ["jail", "gaol"], ["afterward", "afterwards"],
  ["upward", "upwards"], ["downward", "downwards"], ["backward", "backwards"], ["forward", "forwards"],
  ["onward", "onwards"], ["inward", "inwards"], ["outward", "outwards"], ["homeward", "homewards"],
  ["skeptic", "sceptic"], ["skeptical", "sceptical"], ["mold", "mould"], ["smolder", "smoulder"],
  ["pajamas", "pyjamas"], ["check", "cheque"], ["curb", "kerb"], ["tire", "tyre"],
  ["connection", "connexion"], ["show", "shew"], ["showed", "shewed"], ["shown", "shewn"],
  ["anyone", "any one"], ["someone", "some one"], ["everyone", "every one"],
];

const PAIR = new Map<string, string>();
for (const [a, b] of PAIRS) { PAIR.set(a, b); PAIR.set(b, a); }

/** Candidate alternate spellings of a lower-case word (rule-based; filter by usage). */
export function spellingAlternates(w: string): string[] {
  const out = new Set<string>();
  const p = PAIR.get(w);
  if (p) out.add(p);
  // -our / -or (colour, honour, labour, neighbour, …)
  if (/our(s|ed|ing|able|ite|ites)?$/.test(w) && w.length > 5) out.add(w.replace(/our(s|ed|ing|able|ite|ites)?$/, "or$1"));
  else if (/[^aeiou]or(s|ed|ing|able)?$/.test(w) && w.length > 4) out.add(w.replace(/or(s|ed|ing|able)?$/, "our$1"));
  // -re / -er (centre, theatre, sombre)
  if (/[^aeiou]re(s|d)?$/.test(w) && w.length > 4) out.add(w.replace(/re(s|d)?$/, "er$1"));
  else if (/[^aeiou]er(s|ed)?$/.test(w) && w.length > 4) out.add(w.replace(/er(s|ed)?$/, "re$1"));
  // -ise / -ize, -isation / -ization
  if (/i[sz](e|es|ed|ing|ation|ations)$/.test(w)) {
    out.add(w.replace(/is(e|es|ed|ing|ation|ations)$/, "iz$1"));
    out.add(w.replace(/iz(e|es|ed|ing|ation|ations)$/, "is$1"));
  }
  // travelled / traveled, travelling / traveling, traveller / traveler
  if (/[aeiou]ll(ed|ing|er|ers)$/.test(w)) out.add(w.replace(/ll(ed|ing|er|ers)$/, "l$1"));
  else if (/[aeiou]l(ed|ing|er|ers)$/.test(w) && !/ll/.test(w)) out.add(w.replace(/l(ed|ing|er|ers)$/, "ll$1")); // filtered by usage
  // defence / defense, offence / offense
  if (/ence$/.test(w)) out.add(w.replace(/ence$/, "ense"));
  else if (/ense$/.test(w)) out.add(w.replace(/ense$/, "ence"));
  out.delete(w);
  return [...out];
}
