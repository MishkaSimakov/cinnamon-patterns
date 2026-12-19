// Corpus access for the CLI (Node only): split/manifest reading, cached parallel tokenisation.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, readdirSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join, basename, extname } from "node:path";
import { Worker } from "node:worker_threads";
import { deserializeDoc, isJunkEntry, serializeDoc, tokenize, TOKENIZER_VERSION, type Doc } from "../core/index.js";

export interface BookRow {
  path: string;
  author: string;
  book: string;
  role: "target" | "background";
  series: string;
  split: "train" | "test";
}

export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

export function readSplit(splitCsv: string): BookRow[] {
  return parseCsv(readFileSync(splitCsv, "utf8")).map((r) => ({
    path: r.path, author: r.author_slug, book: r.book_slug, role: r.role as BookRow["role"],
    series: r.series ?? "", split: r.split as BookRow["split"],
  }));
}

/** Directory against which manifest/split `raw/...` paths resolve. */
export function resolveDataRoot(dataDir: string): string {
  const cands = [dataDir, join(dataDir, "corpus")];
  for (const c of cands) if (existsSync(join(c, "raw"))) return c;
  // Kaggle: search for a raw/ dir below
  const stack = [dataDir];
  while (stack.length) {
    const d = stack.pop()!;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      if (e.name === "raw") return d;
      stack.push(join(d, e.name));
    }
  }
  throw new Error(`no raw/ directory under ${dataDir}`);
}

export interface TokenizeJob {
  name: string;
  path: string;
}

function cacheKey(path: string): string {
  const st = statSync(path);
  return createHash("sha1").update(`${path}|${st.size}|${st.mtimeMs}|v1`).digest("hex").slice(0, 16) + "-t" + TOKENIZER_VERSION;
}

const IS_BUNDLE = import.meta.url.endsWith(".mjs");

/** Tokenise files (cached in cacheDir when given), in parallel when running from the bundle. */
export async function tokenizeFiles(jobs: TokenizeJob[], cacheDir?: string, workers = Math.max(1, cpus().length - 1)): Promise<Doc[]> {
  if (cacheDir) mkdirSync(cacheDir, { recursive: true });
  const out: (Doc | null)[] = jobs.map(() => null);
  const todo: number[] = [];
  jobs.forEach((j, i) => {
    if (cacheDir) {
      const f = join(cacheDir, cacheKey(j.path) + ".tok");
      if (existsSync(f)) {
        const d = deserializeDoc(new Uint8Array(readFileSync(f)));
        d.name = j.name;
        out[i] = d;
        return;
      }
    }
    todo.push(i);
  });
  const save = (i: number, buf: Uint8Array) => {
    if (cacheDir) writeFileSync(join(cacheDir, cacheKey(jobs[i].path) + ".tok"), buf);
  };
  if (!IS_BUNDLE || workers <= 1 || todo.length < 4) {
    for (const i of todo) {
      const d = tokenize(jobs[i].name, readFileSync(jobs[i].path, "utf8"));
      if (cacheDir) save(i, serializeDoc(d));
      out[i] = d;
    }
  } else {
    let next = 0;
    const url = new URL(import.meta.url);
    await Promise.all(
      Array.from({ length: Math.min(workers, todo.length) }, () => new Promise<void>((resolve, reject) => {
        const w = new Worker(url, { workerData: { cinnamonWorker: true } });
        const feed = () => {
          if (next >= todo.length) { w.terminate().then(() => resolve()); return; }
          const i = todo[next++];
          w.postMessage({ i, name: jobs[i].name, path: jobs[i].path });
        };
        w.on("message", (m: { i: number; buf: Uint8Array }) => {
          const buf = new Uint8Array(m.buf);
          save(m.i, buf);
          out[m.i] = deserializeDoc(buf);
          feed();
        });
        w.on("error", reject);
        feed();
      })),
    );
  }
  return out as Doc[];
}

/** Worker body (called from main.ts when workerData.cinnamonWorker is set). */
export async function workerMain(): Promise<void> {
  const { parentPort } = await import("node:worker_threads");
  parentPort!.on("message", (m: { i: number; name: string; path: string }) => {
    const d = tokenize(m.name, readFileSync(m.path, "utf8"));
    const buf = serializeDoc(d);
    parentPort!.postMessage({ i: m.i, buf }, [buf.buffer as ArrayBuffer]);
  });
}

/** Expand CLI inputs (files and directories of .txt files). */
export function expandInputs(inputs: string[]): TokenizeJob[] {
  const jobs: TokenizeJob[] = [];
  for (const p of inputs) {
    const st = statSync(p);
    if (st.isDirectory()) {
      for (const f of readdirSync(p).sort()) {
        if (!isJunkEntry(f)) jobs.push({ name: basename(f, ".txt"), path: join(p, f) });
      }
    } else jobs.push({ name: basename(p, extname(p)), path: p });
  }
  return jobs;
}

export { dirname };
