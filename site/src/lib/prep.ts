// Reading user input: .txt files, one .zip, pasted text. Project Gutenberg boilerplate is cut,
// because the licence text is identical in every book and would pass as a "habit".
import { unzipSync } from "fflate";

export interface InputText {
  id: string;
  name: string;
  text: string;
  words: number;
  strippedGutenberg: boolean;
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

const START = /\*{3}\s*START OF (?:THE |THIS )?PROJECT GUTENBERG[^\n]*\n/i;
const END = /\n[^\n]*\*{3}\s*END OF (?:THE |THIS )?PROJECT GUTENBERG|\nEnd of (?:the )?Project Gutenberg'?s?/i;

export function stripGutenberg(t: string): { text: string; stripped: boolean } {
  let text = t.replace(/^﻿/, "");
  let stripped = false;
  const s = START.exec(text);
  if (s) { text = text.slice(s.index + s[0].length); stripped = true; }
  const e = END.exec(text);
  if (e) { text = text.slice(0, e.index); stripped = true; }
  return { text, stripped };
}

export function makeText(name: string, raw: string): InputText {
  const { text, stripped } = stripGutenberg(raw);
  return { id: `t${++counter}`, name: name.replace(/\.txt$/i, ""), text, words: countWords(text), strippedGutenberg: stripped };
}

function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes); // old Gutenberg files are often Latin-1
  }
}

export async function readFiles(files: File[]): Promise<{ texts: InputText[]; skipped: string[] }> {
  const texts: InputText[] = [];
  const skipped: string[] = [];
  for (const f of files) {
    const lower = f.name.toLowerCase();
    if (lower.endsWith(".zip")) {
      const entries = unzipSync(new Uint8Array(await f.arrayBuffer()), {
        filter: (e) => /\.txt$/i.test(e.name) && !e.name.includes("__MACOSX") && !/(^|\/)\./.test(e.name),
      });
      const names = Object.keys(entries).sort();
      if (!names.length) skipped.push(`${f.name} (no .txt files inside)`);
      for (const n of names) texts.push(makeText(n.slice(n.lastIndexOf("/") + 1), decode(entries[n])));
    } else if (lower.endsWith(".txt") || f.type.startsWith("text/")) {
      texts.push(makeText(f.name, decode(new Uint8Array(await f.arrayBuffer()))));
    } else skipped.push(f.name);
  }
  return { texts, skipped };
}
