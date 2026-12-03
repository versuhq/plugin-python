/**
 * Locates string values in a TOML document so they can be replaced in place,
 * leaving comments, ordering, quoting and whitespace untouched.
 *
 * This is not a validating parser: documents are parsed with smol-toml first,
 * and this scanner only records where each string value sits.
 */

export type TomlStringToken = {
  /**
   * Full key path of the value, e.g. `["project", "version"]`. Array elements
   * share the path of their array; inline table keys extend it.
   */
  readonly path: readonly string[];
  /** Offset of the opening quote. */
  readonly start: number;
  /** Offset just past the closing quote. */
  readonly end: number;
  /** Quote style of the literal. */
  readonly quote: '"' | "'" | '"""' | "'''";
  /** Decoded value. */
  readonly value: string;
};

const BARE_KEY = /[A-Za-z0-9_-]/;

class Scanner {
  private pos = 0;
  readonly tokens: TomlStringToken[] = [];

  constructor(private readonly text: string) {}

  scan(): TomlStringToken[] {
    let table: string[] = [];
    for (;;) {
      this.skipWhitespaceCommentsNewlines();
      if (this.pos >= this.text.length) break;

      if (this.text[this.pos] === "[") {
        const arrayTable = this.text[this.pos + 1] === "[";
        this.pos += arrayTable ? 2 : 1;
        this.skipInlineWhitespace();
        table = this.parseKey();
        this.skipInlineWhitespace();
        this.expect(arrayTable ? "]]" : "]");
      } else {
        this.parseKeyValue(table);
      }
    }
    return this.tokens;
  }

  private parseKeyValue(prefix: readonly string[]): void {
    const key = this.parseKey();
    this.skipInlineWhitespace();
    this.expect("=");
    this.skipInlineWhitespace();
    this.parseValue([...prefix, ...key]);
  }

  private parseKey(): string[] {
    const parts: string[] = [];
    for (;;) {
      this.skipInlineWhitespace();
      const ch = this.text[this.pos];
      if (ch === '"' || ch === "'") {
        parts.push(this.parseString([]).value);
      } else {
        const start = this.pos;
        while (
          this.pos < this.text.length &&
          BARE_KEY.test(this.text[this.pos]!)
        ) {
          this.pos++;
        }
        if (this.pos === start) this.fail("expected a key");
        parts.push(this.text.slice(start, this.pos));
      }
      this.skipInlineWhitespace();
      if (this.text[this.pos] !== ".") return parts;
      this.pos++;
    }
  }

  private parseValue(path: readonly string[]): void {
    const ch = this.text[this.pos];
    if (ch === '"' || ch === "'") {
      this.tokens.push(this.parseString(path));
    } else if (ch === "[") {
      this.pos++;
      for (;;) {
        this.skipWhitespaceCommentsNewlines();
        if (this.text[this.pos] === "]") break;
        this.parseValue(path);
        this.skipWhitespaceCommentsNewlines();
        if (this.text[this.pos] === ",") this.pos++;
        else if (this.text[this.pos] !== "]") this.fail("expected , or ]");
      }
      this.pos++;
    } else if (ch === "{") {
      this.pos++;
      for (;;) {
        this.skipWhitespaceCommentsNewlines();
        if (this.text[this.pos] === "}") break;
        this.parseKeyValue(path);
        this.skipWhitespaceCommentsNewlines();
        if (this.text[this.pos] === ",") this.pos++;
        else if (this.text[this.pos] !== "}") this.fail("expected , or }");
      }
      this.pos++;
    } else {
      // number, boolean or date: runs until a delimiter
      const start = this.pos;
      while (
        this.pos < this.text.length &&
        !/[,\]}\r\n#]/.test(this.text[this.pos]!)
      ) {
        this.pos++;
      }
      if (this.text.slice(start, this.pos).trim() === "") {
        this.fail("expected a value");
      }
    }
  }

  private parseString(path: readonly string[]): TomlStringToken {
    const start = this.pos;
    const ch = this.text[this.pos] as '"' | "'";
    const triple = this.text.startsWith(ch.repeat(3), this.pos);
    const quote = (triple ? ch.repeat(3) : ch) as TomlStringToken["quote"];
    this.pos += quote.length;

    let raw = "";
    for (;;) {
      if (this.pos >= this.text.length) this.fail("unterminated string");
      const c = this.text[this.pos]!;
      if (ch === '"' && c === "\\") {
        raw += this.text.slice(this.pos, this.pos + 2);
        this.pos += 2;
        continue;
      }
      if (this.text.startsWith(quote, this.pos)) {
        if (triple) {
          // up to two extra quotes before the closing delimiter belong to the content
          let extra = 0;
          while (extra < 2 && this.text[this.pos + 3 + extra] === ch) extra++;
          raw += ch.repeat(extra);
          this.pos += 3 + extra;
        } else {
          this.pos += 1;
        }
        break;
      }
      if (!triple && (c === "\n" || c === "\r")) {
        this.fail("newline in single-line string");
      }
      raw += c;
      this.pos++;
    }

    let value = ch === '"' ? decodeBasic(raw) : raw;
    if (triple && value.startsWith("\n")) value = value.slice(1);
    else if (triple && value.startsWith("\r\n")) value = value.slice(2);

    return { path, start, end: this.pos, quote, value };
  }

  private skipInlineWhitespace(): void {
    while (this.text[this.pos] === " " || this.text[this.pos] === "\t") {
      this.pos++;
    }
  }

  private skipWhitespaceCommentsNewlines(): void {
    for (;;) {
      const c = this.text[this.pos];
      if (c === " " || c === "\t" || c === "\n" || c === "\r") {
        this.pos++;
      } else if (c === "#") {
        while (this.pos < this.text.length && this.text[this.pos] !== "\n") {
          this.pos++;
        }
      } else {
        return;
      }
    }
  }

  private expect(token: string): void {
    if (!this.text.startsWith(token, this.pos)) this.fail(`expected ${token}`);
    this.pos += token.length;
  }

  private fail(message: string): never {
    const line = this.text.slice(0, this.pos).split("\n").length;
    throw new Error(`TOML scan error at line ${line}: ${message}`);
  }
}

function decodeBasic(raw: string): string {
  return raw.replace(
    /\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|\r?\n[\s]*|(.))/g,
    (whole, u4: string, u8: string, simple: string) => {
      if (u4 || u8) return String.fromCodePoint(parseInt(u4 ?? u8, 16));
      if (simple === undefined) return ""; // line-ending backslash
      const escapes: Record<string, string> = {
        b: "\b",
        t: "\t",
        n: "\n",
        f: "\f",
        r: "\r",
        e: "\x1b",
        '"': '"',
        "\\": "\\",
      };
      return escapes[simple] ?? whole;
    },
  );
}

/** Finds every string value in a TOML document, with its key path and position. */
export function scanTomlStrings(text: string): TomlStringToken[] {
  return new Scanner(text).scan();
}

/** Renders a new string literal in the quote style of the token it replaces. */
export function renderTomlString(
  token: TomlStringToken,
  value: string,
): string {
  const literal = token.quote === "'" || token.quote === "'''";
  if (literal && !value.includes("'") && !/[\r\n]/.test(value)) {
    return `${token.quote}${value}${token.quote}`;
  }
  const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped.replace(/\n/g, "\\n").replace(/\r/g, "\\r")}"`;
}

export type TomlStringEdit = {
  readonly token: TomlStringToken;
  readonly value: string;
};

/** Applies string replacements to a TOML document. Edits must not overlap. */
export function applyTomlStringEdits(
  text: string,
  edits: readonly TomlStringEdit[],
): string {
  const sorted = [...edits].sort((a, b) => b.token.start - a.token.start);
  let result = text;
  for (const { token, value } of sorted) {
    result =
      result.slice(0, token.start) +
      renderTomlString(token, value) +
      result.slice(token.end);
  }
  return result;
}

/** Returns true when `path` equals `expected`. */
export function pathEquals(
  path: readonly string[],
  expected: readonly string[],
): boolean {
  return (
    path.length === expected.length &&
    path.every((part, index) => part === expected[index])
  );
}
