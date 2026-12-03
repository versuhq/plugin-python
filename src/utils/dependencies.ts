/** Normalizes a distribution name as PEP 503 does (`My_Pkg.Name` -> `my-pkg-name`). */
export function normalizeName(name: string): string {
  return name.replace(/[-_.]+/g, "-").toLowerCase();
}

const PEP508_NAME =
  /^(\s*)([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)(\s*(?:\[[^\]]*\])?\s*)(.*)$/s;

/** Version clauses whose version is rewritten, keeping the operator. */
const PEP440_CLAUSE = /^(\s*)(==|>=|~=)(\s*)(v?[0-9][0-9A-Za-z.+!_-]*)(\s*)$/;

/** Poetry version constraints whose version is rewritten, keeping the operator. */
const POETRY_CLAUSE =
  /^(\s*)(\^|~(?!=)|==|>=|~=)?(\s*)(v?[0-9][0-9A-Za-z.+!_-]*)(\s*)$/;

/** Returns the normalized distribution name of a PEP 508 requirement string. */
export function requirementName(requirement: string): string | undefined {
  const match = PEP508_NAME.exec(requirement);
  return match ? normalizeName(match[2]!) : undefined;
}

/**
 * Rewrites a PEP 508 requirement (`pkg>=1.2.0; python_version >= "3.10"`) to
 * point at a new version, keeping the operator, extras and markers. Returns
 * undefined when the requirement has no single `==`, `>=` or `~=` clause
 * (bare names, URL requirements, compound or wildcard specifiers), which are
 * left untouched.
 */
export function updateRequirement(
  requirement: string,
  newVersion: string,
): string | undefined {
  const match = PEP508_NAME.exec(requirement);
  if (!match) return undefined;
  const [, lead, name, extras, rest] = match as unknown as [
    string,
    string,
    string,
    string,
    string,
  ];
  if (rest.startsWith("@")) return undefined;

  const markerIndex = rest.indexOf(";");
  const specifier = markerIndex === -1 ? rest : rest.slice(0, markerIndex);
  const marker = markerIndex === -1 ? "" : rest.slice(markerIndex);

  const parenthesized = /^(\s*\(\s*)(.*?)(\s*\)\s*)$/s.exec(specifier);
  const inner = parenthesized ? parenthesized[2]! : specifier;
  const updated = updateClause(inner, newVersion, PEP440_CLAUSE);
  if (updated === undefined) return undefined;

  const newSpecifier = parenthesized
    ? `${parenthesized[1]}${updated}${parenthesized[3]}`
    : updated;
  return `${lead}${name}${extras}${newSpecifier}${marker}`;
}

/**
 * Rewrites a Poetry version constraint (`^1.2.0`, `~1.2`, `1.2.0`, `>=1.2`)
 * to point at a new version, keeping the operator. Returns undefined for
 * constraints without a single concrete version (`*`, compound, wildcard).
 */
export function updatePoetryConstraint(
  constraint: string,
  newVersion: string,
): string | undefined {
  return updateClause(constraint, newVersion, POETRY_CLAUSE);
}

function updateClause(
  clause: string,
  newVersion: string,
  pattern: RegExp,
): string | undefined {
  const match = pattern.exec(clause);
  if (!match) return undefined;
  const [, lead, operator = "", gap, oldVersion, trail] = match as unknown as [
    string,
    string,
    string | undefined,
    string,
    string,
    string,
  ];

  // Local versions (+...) are only valid in == clauses
  let version = newVersion.replace(/\+.*$/, "");

  // ~=1.2 means >=1.2,<2: keep the number of release segments
  if (operator === "~=" && /^\d+(\.\d+)*$/.test(version)) {
    const oldSegments = /^v?(\d+(?:\.\d+)*)/.exec(oldVersion)![1]!.split(".");
    const segments = version.split(".");
    if (oldSegments.length >= 2 && oldSegments.length < segments.length) {
      version = segments.slice(0, oldSegments.length).join(".");
    }
  }

  return `${lead}${operator}${gap}${version}${trail}`;
}
