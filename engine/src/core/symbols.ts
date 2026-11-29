import { SEED1, SEED2, strHash } from "./hash.js";

/** Process-wide interning table: string ↔ small integer id, with the two string hashes cached. */
export class Symbols {
  private ids = new Map<string, number>();
  readonly str: string[] = [];
  h1 = new Int32Array(1024);
  h2 = new Int32Array(1024);

  id(s: string): number {
    let i = this.ids.get(s);
    if (i !== undefined) return i;
    i = this.str.length;
    this.str.push(s);
    this.ids.set(s, i);
    if (i >= this.h1.length) {
      const n1 = new Int32Array(this.h1.length * 2);
      n1.set(this.h1);
      this.h1 = n1;
      const n2 = new Int32Array(this.h2.length * 2);
      n2.set(this.h2);
      this.h2 = n2;
    }
    this.h1[i] = strHash(s, SEED1) | 0;
    this.h2[i] = strHash(s, SEED2) | 0;
    return i;
  }

  get size(): number {
    return this.str.length;
  }
}

export const symbols = new Symbols();
