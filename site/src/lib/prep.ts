// Reading user input: .txt files, one .zip, pasted text. The cleaning is the engine's
// (`@engine/clean.ts`, shared with the CLI): zip junk (__MACOSX, ._*, .DS_Store) is ignored,
// Project Gutenberg boilerplate and repeated page-header lines are cut, and a second copy of the
// same book is dropped with a notice.
import { unzipSync } from "fflate";
import { cleanText, dedupeTexts, isJunkEntry, stripGutenberg } from "@engine/clean.ts";

export { stripGutenberg };

export interface InputText {
  id: string;
  name: string;
  text: string;
  words: number;
  strippedGutenberg: boolean;
  /** repeated page-header lines removed */
  headerLines: number;
}

let counter = 0;

export function countWords(t: string): number {
  let n = 0, inWord = false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    const space = c === 32 || c === 10 || c === 13 || c === 9 || c === 160;
    if (!space && !inWord) n++;
    inWord = !space;
  }
  return n;
}

export function makeText(name: string, raw: string): InputText {
  const { text, strippedGutenberg, headerLines } = cleanText(raw);
  return { id: `t${++counter}`, name: name.replace(/\.txt$/i, ""), text, words: countWords(text), strippedGutenberg, headerLines };
}

/** Add texts to a list, dropping second copies of one book: "Skipped X: same book as Y". */
export function addTexts(old: InputText[], got: InputText[]): { texts: InputText[]; notices: string[] } {
  const { kept, dropped } = dedupeTexts([...old, ...got]);
  return { texts: kept, notices: dropped.map((d) => `Skipped ${d.text.name}: same book as ${d.sameAs.name}`) };
}

/** UTF-16 without a BOM: most high (or low) bytes of the first 4 KB are zero. */
function utf16Guess(bytes: Uint8Array): "utf-16le" | "utf-16be" | null {
  const n = Math.min(bytes.length, 4096) & ~1;
  if (n < 8) return null;
  let zeroEven = 0, zeroOdd = 0;
  for (let i = 0; i < n; i += 2) {
    if (bytes[i] === 0) zeroEven++;
    if (bytes[i + 1] === 0) zeroOdd++;
  }
  const half = n / 2;
  if (zeroOdd > 0.3 * half && zeroEven < 0.05 * half) return "utf-16le";
  if (zeroEven > 0.3 * half && zeroOdd < 0.05 * half) return "utf-16be";
  return null;
}

/** Text file bytes: UTF-8 or UTF-16 (BOM or guessed), else Windows-1252. The BOM is dropped. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  const wide = utf16Guess(bytes);
  if (wide) return new TextDecoder(wide).decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes); // old Gutenberg files are often Latin-1
  }
}

// Code page 437, bytes 0x80–0xFF: the zip format's charset for names without the UTF-8 flag.
const CP437 = [
  "ÇüéâäàåçêëèïîìÄÅ", "ÉæÆôöòûùÿÖÜ¢£¥₧ƒ", "áíóúñÑªº¿⌐¬½¼¡«»", "░▒▓│┤╡╢╖╕╣║╗╝╜╛┐",
  "└┴┬├─┼╞╟╚╔╩╦╠═╬╧", "╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀", "αßΓπΣσµτΦΘΩδ∞φε∩", "≡±≥≤⌠⌡÷≈°∙·√ⁿ²■",
].join("") + String.fromCharCode(0xa0);

/**
 * A zip entry name. With the UTF-8 flag (bit 11) or an Info-ZIP Unicode Path field it is UTF-8.
 * Without them the format says CP437, but most tools today (macOS, 7-Zip, Python, and the archives
 * ebook sites hand out) write UTF-8 without setting the flag: bytes that are valid UTF-8 are read
 * as UTF-8, anything else as CP437.
 */
export function decodeZipName(raw: Uint8Array, flags: number, extra: Uint8Array = new Uint8Array(0)): string {
  const utf8 = (b: Uint8Array) => new TextDecoder("utf-8").decode(b);
  if (flags & 0x800) return utf8(raw);
  for (let o = 0; o + 4 <= extra.length;) {
    const id = extra[o] | (extra[o + 1] << 8), size = extra[o + 2] | (extra[o + 3] << 8);
    if (id === 0x7075 && size > 5 && extra[o + 4] === 1) return utf8(extra.subarray(o + 9, o + 4 + size));
    o += 4 + size;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    let s = "";
    for (const b of raw) s += b < 0x80 ? String.fromCharCode(b) : CP437[b - 0x80];
    return s;
  }
}

/**
 * Entry names of a zip as fflate reports them (UTF-8 when flagged, else one char per byte),
 * mapped to the decoded names. Reads the central directory, like fflate's unzipSync.
 */
export function zipNames(data: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  const u16 = (o: number) => data[o] | (data[o + 1] << 8);
  const u32 = (o: number) => (data[o] | (data[o + 1] << 8) | (data[o + 2] << 16) | (data[o + 3] << 24)) >>> 0;
  let e = data.length - 22;
  while (e >= 0 && u32(e) !== 0x06054b50) {
    if (data.length - e > 65558) return out;
    e--;
  }
  if (e < 0) return out;
  let count = u16(e + 8), o = u32(e + 16);
  if (e >= 20 && u32(e - 20) === 0x07064b50) {
    const ze = u32(e - 12);
    if (u32(ze) === 0x06064b50) { count = u32(ze + 32); o = u32(ze + 48); }
  }
  for (let i = 0; i < count && o + 46 <= data.length && u32(o) === 0x02014b50; i++) {
    const flags = u16(o + 8), fnl = u16(o + 28), efl = u16(o + 30), fcl = u16(o + 32);
    const raw = data.subarray(o + 46, o + 46 + fnl);
    const asFflate = flags & 0x800 ? new TextDecoder("utf-8").decode(raw) : String.fromCharCode(...raw);
    out.set(asFflate, decodeZipName(raw, flags, data.subarray(o + 46 + fnl, o + 46 + fnl + efl)));
    o += 46 + fnl + efl + fcl;
  }
  return out;
}

export async function readFiles(files: File[]): Promise<{ texts: InputText[]; skipped: string[] }> {
  const texts: InputText[] = [];
  const skipped: string[] = [];
  for (const f of files) {
    const lower = f.name.toLowerCase();
    if (lower.endsWith(".zip")) {
      const data = new Uint8Array(await f.arrayBuffer());
      const entries = unzipSync(data, {
        filter: (e) => !isJunkEntry(e.name),
      });
      const decoded = zipNames(data);
      const names = Object.keys(entries).sort();
      if (!names.length) skipped.push(`${f.name} (no .txt files inside)`);
      for (const n of names) {
        const name = decoded.get(n) ?? n;
        texts.push(makeText(name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1), decodeText(entries[n])));
      }
    } else if (/^\._|^\.ds_store$/.test(lower)) {
      continue; // macOS metadata dragged in with a folder
    } else if (lower.endsWith(".txt") || f.type.startsWith("text/")) {
      texts.push(makeText(f.name, decodeText(new Uint8Array(await f.arrayBuffer()))));
    } else skipped.push(f.name);
  }
  return { texts, skipped };
}
