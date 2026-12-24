/**
 * Finding many words in a text at once (Aho-Corasick, A-62). One pass over the text finds them
 * all, so a list of hundreds of error codes takes about as long as a single one.
 */
export class WordFinder {
  /** Next step for a character, per step. */
  private readonly next: Map<number, number>[] = [new Map()];
  /** Where to go on when the character does not fit: the longest ending that is also a beginning. */
  private readonly back: number[] = [0];
  /** Place in the list of the word that ends here, or `-1`. */
  private readonly word: number[] = [-1];
  /** The nearest step on the way back at which a word ends, or `0`. */
  private readonly shorter: number[] = [0];
  private readonly count: number;

  constructor(words: readonly string[]) {
    this.count = words.length;
    words.forEach((w, n) => {
      if (w === "") return;
      let at = 0;
      for (let i = 0; i < w.length; i++) {
        const c = w.charCodeAt(i);
        let to = this.next[at]!.get(c);
        if (to === undefined) {
          to = this.next.push(new Map()) - 1;
          this.back.push(0);
          this.word.push(-1);
          this.shorter.push(0);
          this.next[at]!.set(c, to);
        }
        at = to;
      }
      // A word that is listed twice counts at its first place.
      if (this.word[at] === -1) this.word[at] = n;
    });
    // Shorter beginnings first, so that the way back is always known.
    const todo = [...this.next[0]!.values()];
    for (let i = 0; i < todo.length; i++) {
      const at = todo[i]!;
      for (const [c, to] of this.next[at]!) {
        const back = this.step(this.back[at]!, c);
        this.back[to] = back;
        this.shorter[to] = this.word[back]! >= 0 ? back : this.shorter[back]!;
        todo.push(to);
      }
    }
  }

  private step(from: number, c: number): number {
    let at = from;
    for (;;) {
      const to = this.next[at]!.get(c);
      if (to !== undefined) return to;
      if (at === 0) return 0;
      at = this.back[at]!;
    }
  }

  /** Whether at least one of the words is in the text. */
  any(text: string): boolean {
    let at = 0;
    for (let i = 0; i < text.length; i++) {
      at = this.step(at, text.charCodeAt(i));
      if (this.word[at]! >= 0 || this.shorter[at]! > 0) return true;
    }
    return false;
  }

  /** Places in the list of the words that are in the text, in the order of the list. */
  which(text: string): number[] {
    const found = new Set<number>();
    const done = new Set<number>();
    let at = 0;
    for (let i = 0; i < text.length && found.size < this.count; i++) {
      at = this.step(at, text.charCodeAt(i));
      for (let s = at; s > 0 && !done.has(s); s = this.shorter[s]!) {
        done.add(s);
        if (this.word[s]! >= 0) found.add(this.word[s]!);
      }
    }
    return [...found].sort((x, y) => x - y);
  }
}

const KEEP = 50;
const finders = new Map<string, WordFinder>();

/** The finder for these words, made once and kept. */
export function wordFinder(words: readonly string[]): WordFinder {
  const key = JSON.stringify(words);
  let f = finders.get(key);
  if (!f) {
    f = new WordFinder(words);
    if (finders.size >= KEEP) finders.delete(finders.keys().next().value!);
    finders.set(key, f);
  }
  return f;
}
