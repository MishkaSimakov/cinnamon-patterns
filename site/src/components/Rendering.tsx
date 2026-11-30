// A pattern's rendering with word-class slots, gaps and the sentence-start marker as chips.

const TAGS: Record<string, [string, string]> = {
  NOUN: ["noun", "any noun"],
  VERB: ["verb", "any verb"],
  ADJ: ["adj", "any adjective"],
  ADV: ["adv", "any adverb"],
  PRON: ["pron", "any pronoun"],
  PROPN: ["name", "any proper name"],
  NUM: ["num", "any number"],
  AUX: ["aux", "any auxiliary verb"],
  DET: ["det", "any determiner"],
  ADP: ["prep", "any preposition"],
  CCONJ: ["conj", "any coordinating conjunction"],
  SCONJ: ["conj", "any subordinating conjunction"],
  INTJ: ["interj", "any interjection"],
  PART: ["part", "any particle"],
  SYM: ["sym", "any symbol"],
  X: ["other", "any other word"],
};

type Piece = { kind: "word" | "tag" | "gap" | "start" | "slot"; text: string; title?: string; sp?: boolean };

export function pieces(rendering: string): Piece[] {
  const out: Piece[] = [];
  const re = /\[sentence start\]|…|_{2,}|\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rendering))) {
    const t = m[0];
    const from = out.length;
    if (t === "[sentence start]") out.push({ kind: "start", text: "sentence start", title: "the pattern begins a sentence" });
    else if (t === "…") out.push({ kind: "gap", text: "…", title: "a gap of 1–4 words inside the sentence" });
    else if (/^_{2,}$/.test(t)) out.push({ kind: "slot", text: "___", title: "a slot; see the fillers below" });
    else {
      const mm = /^([("'\[]*)([A-Z]+)(.*)$/.exec(t);
      if (mm && TAGS[mm[2]] && (mm[3] === "" || /^[^A-Za-z]|^'s$|^n't$/.test(mm[3]))) {
        if (mm[1]) out.push({ kind: "word", text: mm[1] });
        out.push({ kind: "tag", text: TAGS[mm[2]][0], title: TAGS[mm[2]][1] });
        if (mm[3]) out.push({ kind: "word", text: mm[3] });
      } else out.push({ kind: "word", text: t });
    }
    if (from > 0 && out[from]) out[from].sp = true;
  }
  return out;
}

export function Rendering({ text }: { text: string }) {
  const ps = pieces(text);
  return (
    <span class="rendering">
      {ps.map((p, i) => {
        const glue = p.sp ? " " : "";
        if (p.kind === "word") return <>{glue}<span class="w">{p.text}</span></>;
        return <>{glue}<abbr class={`chip chip-${p.kind}`} title={p.title}>{p.text}</abbr></>;
      })}
    </span>
  );
}
