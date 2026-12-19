// Reading uploads: zip entry names and text encodings, then the whole upload path
// (readFiles -> analyze -> fragments) on texts as EPUB-to-text converters write them.
import { zipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import {
  analyzeSession, BackgroundBuilder, decodeModel, encodeModel, F_BOUND, type Report, type Session, symbols, tokenize,
} from "@engine/index.ts";
import { addTexts, decodeText, decodeZipName, makeText, readFiles } from "../src/lib/prep.ts";

const ch = (...cps: number[]) => String.fromCodePoint(...cps);
const RSQUO = ch(0x2019);
const utf8 = (s: string) => new TextEncoder().encode(s);

/**
 * A zip whose entry names are the given raw bytes, with or without the UTF-8 flag (bit 11).
 * fflate writes ASCII placeholders of the same length, which are then overwritten in the local
 * headers and the central directory.
 */
function zipWithNames(entries: { name: Uint8Array; text: string; utf8Flag: boolean }[]): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const holders = entries.map((e, i) => {
    const h = `${String.fromCharCode(65 + i)}${"x".repeat(e.name.length - 5)}.txt`;
    files[h] = utf8(e.text);
    return h;
  });
  const zip = zipSync(files, { level: 0 });
  const find = (from: number, sig: number[]) => {
    for (let i = from; i < zip.length - 4; i++) if (sig.every((b, k) => zip[i + k] === b)) return i;
    return -1;
  };
  for (const [sig, nameAt, flagAt] of [[[0x50, 0x4b, 0x03, 0x04], 30, 6], [[0x50, 0x4b, 0x01, 0x02], 46, 8]] as const) {
    let at = find(0, [...sig]);
    while (at >= 0) {
      const len = zip[at + nameAt - (sig[2] === 3 ? 4 : 18)] | (zip[at + nameAt - (sig[2] === 3 ? 3 : 17)] << 8);
      const current = new TextDecoder("latin1").decode(zip.subarray(at + nameAt, at + nameAt + len));
      const k = holders.indexOf(current);
      if (k >= 0) {
        zip.set(entries[k].name, at + nameAt);
        const flags = zip[at + flagAt + 1];
        zip[at + flagAt + 1] = entries[k].utf8Flag ? flags | 0x08 : flags & ~0x08;
      }
      at = find(at + 4, [...sig]);
    }
  }
  return zip;
}

const zipFile = (bytes: Uint8Array, name = "books.zip") => new File([bytes as BlobPart], name);

describe("zip entry names", () => {
  const body = "Some text.\n".repeat(5);

  it("decodes UTF-8 names written without the UTF-8 flag (Anna's Archive files)", async () => {
    const name = `Hyperion -- Simmons, Dan -- Anna${RSQUO}s Archive.txt`;
    const { texts } = await readFiles([zipFile(zipWithNames([{ name: utf8(name), text: body, utf8Flag: false }]))]);
    expect(texts.map((t) => t.name)).toEqual([`Hyperion -- Simmons, Dan -- Anna${RSQUO}s Archive`]);
  });

  it("honours the UTF-8 flag, also for names that are Latin-1 lookalikes", async () => {
    const { texts } = await readFiles([zipFile(zipWithNames([
      { name: utf8("Café stories.txt"), text: body, utf8Flag: true },
      { name: utf8(`Endymion ${RSQUO}97.txt`), text: body, utf8Flag: true },
    ]))]);
    expect(texts.map((t) => t.name).sort()).toEqual(["Café stories", `Endymion ${RSQUO}97`]);
  });

  it("falls back to code page 437 for names that are not UTF-8 (old Windows zips)", async () => {
    // "Café.txt" in CP437 is 43 61 66 82 2e 74 78 74; "Ñandú.txt": a5 61 6e 64 a3
    const { texts } = await readFiles([zipFile(zipWithNames([
      { name: new Uint8Array([0x43, 0x61, 0x66, 0x82, 0x2e, 0x74, 0x78, 0x74]), text: body, utf8Flag: false },
      { name: new Uint8Array([0xa5, 0x61, 0x6e, 0x64, 0xa3, 0x2e, 0x74, 0x78, 0x74]), text: body, utf8Flag: false },
    ]))]);
    expect(texts.map((t) => t.name).sort()).toEqual(["Café", "Ñandú"]);
  });

  it("maps every CP437 byte to one character and reads Info-ZIP Unicode Path fields", () => {
    const all = decodeZipName(Uint8Array.from({ length: 128 }, (_, i) => 0x80 + i), 0);
    expect([...all].length).toBe(128);
    expect(all.slice(0, 3) + all[0x61] + all[0x7f]).toBe("Çüéß ");
    // tag 0x7075, size, version 1, CRC of the raw name (not checked), UTF-8 name
    const u = utf8(`Anna${RSQUO}s.txt`);
    const extra = new Uint8Array([0x75, 0x70, 5 + u.length, 0, 1, 0, 0, 0, 0, ...u]);
    expect(decodeZipName(utf8("Anna_s.txt"), 0, extra)).toBe(`Anna${RSQUO}s.txt`);
  });

  it("keeps folders out of the name and skips macOS metadata", async () => {
    const { texts } = await readFiles([zipFile(zipWithNames([
      { name: utf8("Simmons/Hardcase.txt"), text: body, utf8Flag: false },
      { name: utf8("__MACOSX/Simmons/._Hardcase.txt"), text: body, utf8Flag: false },
    ]))]);
    expect(texts.map((t) => t.name)).toEqual(["Hardcase"]);
  });
});

describe("text decoding", () => {
  const s = `${ch(0x201c)}It${RSQUO}s twenty meters above,${ch(0x201d)} she said${ch(0x2014)}café${ch(0x2026)}`;

  it("reads UTF-8 with and without a BOM", () => {
    expect(decodeText(utf8(s))).toBe(s);
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8(s)]))).toBe(s);
  });

  it("reads Windows-1252 when the bytes are not UTF-8", () => {
    // the same string in Windows-1252: curly quotes 93/94, apostrophe 92, em dash 97, ellipsis 85
    const cp = new Uint8Array([0x93, ...utf8("It"), 0x92, ...utf8("s twenty meters above,"), 0x94, ...utf8(" she said"), 0x97, ...utf8("caf"), 0xe9, 0x85]);
    expect(decodeText(cp)).toBe(s);
  });

  it("reads UTF-16 files (Notepad's 'Unicode'), with or without a BOM", () => {
    const le = new Uint8Array(s.length * 2), be = new Uint8Array(s.length * 2);
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      le[2 * i] = c & 0xff; le[2 * i + 1] = c >> 8;
      be[2 * i] = c >> 8; be[2 * i + 1] = c & 0xff;
    }
    expect(decodeText(new Uint8Array([0xff, 0xfe, ...le]))).toBe(s);
    expect(decodeText(new Uint8Array([0xfe, 0xff, ...be]))).toBe(s);
    const long = s.repeat(20);
    const le2 = new Uint8Array(long.length * 2);
    for (let i = 0; i < long.length; i++) { le2[2 * i] = long.charCodeAt(i) & 0xff; le2[2 * i + 1] = long.charCodeAt(i) >> 8; }
    expect(decodeText(le2)).toBe(long);
  });
});

// ---------------------------------------------------------------------------------------------

function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return x / 4294967296;
  };
}
const NOUNS = "man woman house garden river road horse letter window door table city friend child dog morning evening tree hill ship".split(" ");
const ADJS = "old young dark bright quiet small large cold warm green narrow heavy".split(" ");
const VERBS = "saw found opened closed watched left reached crossed followed carried".split(" ");
function paragraphs(seed: number, n: number, inject: number): string[] {
  const r = rng(seed);
  const p = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const out: string[] = [];
  let cur: string[] = [];
  for (let i = 0; i < n; i++) {
    let x = r() < 0.5
      ? `The ${p(ADJS)} ${p(NOUNS)} ${p(VERBS)} the ${p(NOUNS)}.`
      : `She ${p(VERBS)} the ${p(NOUNS)} and he ${p(VERBS)} the ${p(ADJS)} ${p(NOUNS)}.`;
    if (r() < inject) x = x.replace(/\.$/, `, ${p(["twenty", "ten", "fifty"])} ${p(["meters", "feet"])} above the ${p(NOUNS)}.`);
    cur.push(x);
    if (i % 6 === 5) { out.push(cur.join(" ")); cur = []; }
  }
  return out;
}

describe("upload path on ebook-converted texts", () => {
  const builder = new BackgroundBuilder({ chunkLen: 500, sketchLog2: 18, thresholds: { W: 3, L: 3, A: 3, G: 3, S: 1 } });
  const bg = Array.from({ length: 30 }, (_, b) => tokenize(`bg${b}`, paragraphs(100 + b, 700, 0.004).join("\n\n")));
  for (const d of bg) builder.sketch(d);
  for (const d of bg) builder.accumulate(d);
  const model = decodeModel(encodeModel(builder.finish()));

  // three books as converters write them: a BOM per chapter file and CRLF, Unicode line and
  // paragraph separators, page breaks; zipped with UTF-8 names lacking the UTF-8 flag
  const books = [
    { name: `Hyperion -- Simmons, Dan -- Anna${RSQUO}s Archive.txt`, text: paragraphs(1, 2200, 0.08).map((x) => ch(0xfeff) + x).join("\r\n\r\n") },
    { name: `Endymion -- Simmons, Dan -- Anna${RSQUO}s Archive.txt`, text: paragraphs(2, 2200, 0.08).map((x) => x.replace(/\. /g, "." + ch(0x2028))).join(ch(0x2029)) },
    { name: `Hardcase -- Simmons, Dan -- Anna${RSQUO}s Archive.txt`, text: paragraphs(3, 2200, 0.08).join("\n\f\n") },
  ];
  let report: Report, session: Session;
  beforeAll(async () => {
    const { texts } = await readFiles([zipFile(zipWithNames(books.map((b) => ({ name: utf8(b.name), text: b.text, utf8Flag: false }))))]);
    ({ report, session } = analyzeSession(texts.map((t) => ({ name: t.name, text: t.text })), model, { examples: 8 }));
  });

  it("names the sources without mojibake", () => {
    expect(report.books.map((b) => b.name).sort()).toEqual(books.map((b) => b.name.replace(/\.txt$/, "")).sort());
  });

  it("every highlighted fragment shows the tokens the pattern matched", () => {
    const lits = (s: string) => {
      const d = tokenize("h", s);
      return [...d.lit].filter((_, i) => !(d.flags[i] & F_BOUND)).map((x) => symbols.str[x]).join(" ");
    };
    const bad: string[] = [];
    let n = 0;
    for (const p of [...report.patterns, ...(report.fingerprint ?? [])]) {
      for (const f of p.examples) {
        const doc = session.docs.find((d) => d.name === f.book)!;
        const matched: string[] = [];
        for (let i = 0; i < doc.n; i++) {
          if (!(doc.flags[i] & F_BOUND) && doc.cs[i] >= f.charStart && doc.ce[i] <= f.charEnd) matched.push(symbols.str[doc.lit[i]]);
        }
        const hs = f.highlights.map(([a, b]) => lits(f.text.slice(a, b)));
        const m = matched.join(" ");
        n++;
        if (!m.startsWith(hs[0]) || !m.endsWith(hs[hs.length - 1])) bad.push(`${p.rendering}: ${JSON.stringify(f.text)} ${JSON.stringify(f.highlights)} matched ${JSON.stringify(m)}`);
      }
    }
    expect(n).toBeGreaterThan(20);
    expect(report.patterns.concat(report.fingerprint ?? []).some((p) => p.rendering.includes("above"))).toBe(true);
    expect(bad.slice(0, 4)).toEqual([]);
  });
});

describe("upload hygiene", () => {
  const story = (seed: number) => {
    const W = "the a man woman house garden river road horse letter window door table city friend child old dark saw found opened left and but then".split(" ");
    let x = seed;
    const rnd = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) / 2 ** 32);
    return Array.from({ length: 1500 }, () => Array.from({ length: 9 }, () => W[Math.floor(rnd() * W.length)]).join(" ") + ".").join(" ");
  };
  it("ignores __MACOSX, AppleDouble, .DS_Store and non-text entries", async () => {
    const { texts } = await readFiles([zipFile(zipWithNames([
      { name: utf8("DanSimmons/Hardcase.txt"), text: story(1), utf8Flag: false },
      { name: utf8("DanSimmons/._Hardcase.txt"), text: "\0\x05\x16\x07", utf8Flag: false },
      { name: utf8("DanSimmons/.DS_Store"), text: "Bud1", utf8Flag: false },
      { name: utf8("__MACOSX/DanSimmons/._.DS_Store"), text: "x", utf8Flag: false },
      { name: utf8("DanSimmons/cover.jpg"), text: "JFIF", utf8Flag: false },
    ]))]);
    expect(texts.map((t) => t.name)).toEqual(["Hardcase"]);
  });
  it("strips repeated page-header lines from a text", () => {
    const lines = story(2).split(". ").map((s) => s + ".");
    const withHeaders = lines.flatMap((l, i) => (i % 20 === 19 ? [l, `file:///F|/rah/Dan%20Simmons/Hyperion.txt (${(i + 1) / 20} of 75)`] : [l])).join("\n");
    const t = makeText("Hyperion -- Simmons, Dan.txt", withHeaders);
    expect(t.headerLines).toBe(75);
    expect(t.text).not.toContain("file:///");
  });
  it("drops a second copy of one book with a notice", () => {
    const a = makeText("hyperion.txt", story(3) + " " + story(9).slice(0, 2000));
    const copy = makeText("Hyperion -- Simmons, Dan.txt", story(3).replace(/\. /g, ".\n").replace(/\bthe\b/g, "The"));
    const other = makeText("Hardcase.txt", story(4));
    const { texts, notices } = addTexts([a, other], [copy]);
    expect(texts.map((t) => t.name)).toEqual(["hyperion", "Hardcase"]);
    expect(notices).toEqual(["Skipped Hyperion -- Simmons, Dan: same book as hyperion"]);
  });
});
