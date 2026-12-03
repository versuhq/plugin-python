import { HATCH_DEFAULT_PATTERN } from "../constants.js";

/** Where a Hatch project reads its version from (`[tool.hatch.version]`). */
export type HatchVersionSource = {
  /** Absolute path of the file holding the version. */
  readonly path: string;
  /** Regex (Python syntax) with a `version` group that locates the version. */
  readonly pattern: string;
};

/**
 * Converts a Hatch version pattern (Python regex syntax, compiled by Hatch
 * with re.MULTILINE) to a JavaScript RegExp with match indices.
 *
 * Supported Python-only syntax: leading inline flags (`(?i)`, `(?s)`, `(?x)`
 * is not supported), `(?P<name>...)` groups and `(?P=name)` back-references.
 */
export function hatchPatternToRegExp(pattern: string): RegExp {
  let source = pattern;
  const flags = new Set(["m", "d"]);

  const inline = /^\(\?([aiLmsux]+)\)/.exec(source);
  if (inline) {
    for (const flag of inline[1]!) {
      if (flag === "i" || flag === "m" || flag === "s") flags.add(flag);
      else if (flag === "x") {
        throw new Error(
          `Unsupported Hatch version pattern ${pattern}: verbose (?x) mode`,
        );
      }
    }
    source = source.slice(inline[0].length);
  }

  source = source
    .replace(/\(\?P<([A-Za-z_]\w*)>/g, "(?<$1>")
    .replace(/\(\?P=([A-Za-z_]\w*)\)/g, "\\k<$1>");

  return new RegExp(source, [...flags].join(""));
}

/** Locates the version in a file using a Hatch pattern. */
export function findHatchVersion(
  content: string,
  pattern: string = HATCH_DEFAULT_PATTERN,
): { version: string; start: number; end: number } | undefined {
  const regex = hatchPatternToRegExp(pattern);
  const match = regex.exec(content);
  const span = match?.indices?.groups?.version;
  if (!match || !span) return undefined;
  return { version: match.groups!.version!, start: span[0], end: span[1] };
}
