/** What is wrong with a JSON text, in plain words, and where (A-73). Lines and columns start at 1. */
export interface JsonProblem {
  readonly text: string;
  readonly offset: number;
  readonly line: number;
  readonly column: number;
}

const WORD = /[^\s,:[\]{}"]+/y;
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

class Mistake extends Error {
  constructor(
    text: string,
    readonly at: number,
  ) {
    super(text);
  }
}

/**
 * The first mistake in a JSON text, or `null`. Every browser words its own differently and some do
 * not say where, so Studio looks itself. It also finds a name that is given twice, which
 * `JSON.parse` takes without a word.
 */
export function jsonProblem(text: string): JsonProblem | null {
  let i = 0;
  const no = (what: string, at = i): never => {
    throw new Mistake(what, at);
  };
  const blank = (): void => {
    while (i < text.length && " \t\r\n".includes(text[i]!)) i++;
    if (text.startsWith("//", i) || text.startsWith("/*", i)) no("JSON has no comments: take this out");
  };
  const string = (): string => {
    const from = i++;
    for (; i < text.length && text[i] !== '"'; i++) {
      if (text[i] === "\n") no("The text has no closing quote \"", from);
      if (text[i]! < " ") no("A tab or line break inside a text is written \\t or \\n");
      if (text[i] !== "\\") continue;
      i++;
      if (text[i] === "u" ? !/^[0-9a-fA-F]{4}$/.test(text.slice(i + 1, i + 5)) : !'"\\/bfnrt'.includes(text[i] ?? "?")) no("A \\ in a text is written \\\\", i - 1);
    }
    if (i >= text.length) no("The text has no closing quote \"", from);
    i++;
    return JSON.parse(text.slice(from, i)) as string;
  };
  /** After a value in a list or record: `true` when another one follows. */
  const more = (close: string, opened: number): boolean => {
    const end = i;
    blank();
    if (text[i] === close) {
      i++;
      return false;
    }
    if (i >= text.length) no(close === "}" ? "This { is never closed with }" : "This [ is never closed with ]", opened);
    if (text[i] !== ",") no("A comma is missing here", end);
    const comma = i++;
    blank();
    if (text[i] === close) no("There is a comma too many before the end", comma);
    return true;
  };
  const value = (depth: number): void => {
    blank();
    const from = i;
    const c = text[i];
    if (depth > 200) no("This is nested too deep");
    if (c === undefined) no("A value is missing at the end");
    else if (c === '"') string();
    else if (c === "{") {
      i++;
      const names = new Set<string>();
      blank();
      if (text[i] === "}") {
        i++;
        return;
      }
      do {
        blank();
        if (i >= text.length) no("This { is never closed with }", from);
        if (text[i] !== '"') no(text[i] === "'" ? "Texts stand in double quotes \"…\"" : "A name in double quotes \"…\" is missing here");
        const at = i;
        const name = string();
        if (names.has(name)) no(`The name “${name}” is here twice; only the last one would count`, at);
        names.add(name);
        blank();
        if (text[i] !== ":") no("A colon : is missing after the name");
        i++;
        value(depth + 1);
      } while (more("}", from));
    } else if (c === "[") {
      i++;
      blank();
      if (text[i] === "]") {
        i++;
        return;
      }
      do value(depth + 1);
      while (more("]", from));
    } else if (c === "'" || c === "“" || c === "”") no("Texts stand in double quotes \"…\"");
    else {
      WORD.lastIndex = i;
      const word = WORD.exec(text)?.[0];
      if (word === undefined) return no("A value is missing here");
      NUMBER.lastIndex = i;
      if (["true", "false", "null"].includes(word) || NUMBER.exec(text)?.[0] === word) i += word.length;
      else if (/^[-+.]?\d/.test(word)) no(/^-?\d+,?\d*$/.test(word) ? "A number has no zeros in front" : "This is not a number as JSON writes it");
      else no(`“${word.length > 24 ? `${word.slice(0, 24)}…` : word}” needs double quotes around it`);
    }
  };
  try {
    value(0);
    blank();
    if (i < text.length) no("There is something after the end");
    return null;
  } catch (e) {
    if (!(e instanceof Mistake)) throw e;
    const before = text.slice(0, e.at);
    return { text: e.message, offset: e.at, line: before.split("\n").length, column: e.at - (before.lastIndexOf("\n") + 1) + 1 };
  }
}

/**
 * Where a place stands in a text that is JSON: the offset of the last name, or of the value when
 * the way there ends with a number. As far as the text goes along with `at`.
 */
export function jsonPlace(text: string, at: readonly (string | number)[]): number {
  let i = 0;
  const blank = (): void => {
    while (i < text.length && " \t\r\n".includes(text[i]!)) i++;
  };
  const string = (): string => {
    const from = i++;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    i++;
    return JSON.parse(text.slice(from, i)) as string;
  };
  const skip = (): void => {
    let depth = 0;
    do {
      if (text[i] === '"') string();
      else {
        if ("{[".includes(text[i]!)) depth++;
        if ("}]".includes(text[i]!)) depth--;
        i++;
      }
      // A number or a word ends where something else begins.
      if (depth === 0 && !/[\w.+-]/.test(text[i] ?? "")) return;
    } while (i < text.length);
  };
  blank();
  let found = i;
  for (const p of at) {
    if (text[i] !== (typeof p === "number" ? "[" : "{")) return found;
    i++;
    for (let n = 0; ; n++) {
      blank();
      if (i >= text.length || text[i] === "}" || text[i] === "]") return found;
      const here = i;
      if (typeof p === "string") {
        const name = string();
        blank();
        i++;
        blank();
        if (name === p) {
          found = here;
          break;
        }
      } else if (n === p) {
        found = here;
        break;
      }
      skip();
      blank();
      if (text[i] === ",") i++;
    }
  }
  return found;
}
