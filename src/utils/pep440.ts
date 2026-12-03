/**
 * Conversions between semantic versions (what Versu computes and tags) and
 * PEP 440 versions (what Python packaging accepts).
 *
 *   semver                         PEP 440
 *   1.2.0                          1.2.0
 *   1.2.0-alpha.3                  1.2.0a3
 *   1.2.0-beta.0                   1.2.0b0
 *   1.2.0-rc.1                     1.2.0rc1
 *   1.2.0-dev.4                    1.2.0.dev4
 *   1.2.0-alpha.1.dev.2            1.2.0a1.dev2
 *   1.2.0-alpha.20261203.915.0     1.2.0a0.dev202612030915  (timestamp versions)
 *   1.2.0-dev.20261203.915.0       1.2.0.dev202612030915    (timestamp versions)
 *   1.2.0+build.5                  1.2.0+build.5            (local version)
 */

/** PEP 440 pre-release labels and the semver identifier each maps to. */
const PEP440_PRE_LABELS: Record<string, string> = {
  a: "alpha",
  alpha: "alpha",
  b: "beta",
  beta: "beta",
  c: "rc",
  rc: "rc",
  pre: "rc",
  preview: "rc",
};

/** Semver pre-release identifiers and the PEP 440 label each maps to. */
const SEMVER_PRE_LABELS: Record<string, string> = {
  a: "a",
  alpha: "a",
  b: "b",
  beta: "b",
  c: "rc",
  rc: "rc",
  pre: "rc",
  preview: "rc",
};

/** The version pattern from PEP 440 (Appendix B), accepting non-normalized forms. */
const PEP440_PATTERN = new RegExp(
  "^\\s*v?" +
    "(?:(?<epoch>[0-9]+)!)?" +
    "(?<release>[0-9]+(?:\\.[0-9]+)*)" +
    "(?<pre>[-_.]?(?<preLabel>alpha|a|beta|b|preview|pre|c|rc)[-_.]?(?<preNumber>[0-9]+)?)?" +
    "(?<post>(?:-(?<postNumber1>[0-9]+))|(?:[-_.]?(?:post|rev|r)[-_.]?(?<postNumber2>[0-9]+)?))?" +
    "(?<dev>[-_.]?dev[-_.]?(?<devNumber>[0-9]+)?)?" +
    "(?:\\+(?<local>[a-z0-9]+(?:[-_.][a-z0-9]+)*))?" +
    "\\s*$",
  "i",
);

const SEMVER_PATTERN =
  /^(?<major>0|[1-9]\d*)\.(?<minor>0|[1-9]\d*)\.(?<patch>0|[1-9]\d*)(?:-(?<prerelease>[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+(?<build>[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

const NUMERIC = /^(0|[1-9]\d*)$/;

/**
 * Converts a PEP 440 version (as written in a project) to the semantic
 * version Versu works with.
 * @throws When the version uses an epoch, a post-release, or more than three
 * release segments, which have no semantic version equivalent.
 */
export function pep440ToSemver(version: string): string {
  const match = PEP440_PATTERN.exec(version);
  if (!match?.groups) {
    throw new Error(`Invalid PEP 440 version: ${version}`);
  }
  const groups = match.groups;

  if (groups.epoch !== undefined && Number(groups.epoch) !== 0) {
    throw new Error(
      `Cannot convert PEP 440 version ${version}: epochs are not supported`,
    );
  }
  if (groups.post !== undefined) {
    throw new Error(
      `Cannot convert PEP 440 version ${version}: post-releases are not supported`,
    );
  }

  const release = groups.release!.split(".").map((part) => Number(part));
  if (release.length > 3) {
    throw new Error(
      `Cannot convert PEP 440 version ${version}: more than three release segments`,
    );
  }
  while (release.length < 3) release.push(0);

  const prerelease: string[] = [];
  if (groups.pre !== undefined) {
    prerelease.push(
      PEP440_PRE_LABELS[groups.preLabel!.toLowerCase()]!,
      String(Number(groups.preNumber ?? 0)),
    );
  }
  if (groups.dev !== undefined) {
    prerelease.push("dev", String(Number(groups.devNumber ?? 0)));
  }

  let result = release.join(".");
  if (prerelease.length > 0) result += `-${prerelease.join(".")}`;
  if (groups.local !== undefined) {
    result += `+${groups.local.toLowerCase().replace(/[-_]/g, ".")}`;
  }
  return result;
}

/**
 * Converts a semantic version computed by Versu to its PEP 440 form.
 * @throws When the pre-release identifiers have no PEP 440 equivalent.
 */
export function semverToPep440(version: string): string {
  const match = SEMVER_PATTERN.exec(version);
  if (!match?.groups) {
    throw new Error(`Invalid semantic version: ${version}`);
  }
  const { major, minor, patch, prerelease, build } = match.groups;

  let result = `${major}.${minor}.${patch}`;
  if (prerelease !== undefined) {
    result += prereleaseToPep440(prerelease, version);
  }
  if (build !== undefined) {
    result += `+${build.toLowerCase().replace(/-/g, ".")}`;
  }
  return result;
}

function prereleaseToPep440(prerelease: string, version: string): string {
  const identifiers = prerelease.split(".");
  const [label, ...rest] = identifiers;
  const numbers = rest.every((identifier) => NUMERIC.test(identifier));

  if (label === "dev" && rest.length <= 1 && numbers) {
    return `.dev${rest[0] ?? "0"}`;
  }

  // dev.YYYYMMDD.HHMM[.0] (Versu timestamp versions): the timestamp is the
  // dev number. A later counter has nowhere to go, so only 0 is accepted.
  if (
    label === "dev" &&
    numbers &&
    isTimestamp(rest) &&
    (rest[2] === undefined || rest[2] === "0")
  ) {
    return `.dev${rest[0]}${rest[1]!.padStart(4, "0")}`;
  }

  const pepLabel = SEMVER_PRE_LABELS[label!.toLowerCase()];
  if (pepLabel !== undefined) {
    // alpha, alpha.3
    if (rest.length <= 1 && numbers) {
      return `${pepLabel}${rest[0] ?? "0"}`;
    }
    // alpha.1.dev.2 (round trip of 1.2.0a1.dev2)
    if (
      rest.length === 3 &&
      rest[1] === "dev" &&
      NUMERIC.test(rest[0]!) &&
      NUMERIC.test(rest[2]!)
    ) {
      return `${pepLabel}${rest[0]}.dev${rest[2]}`;
    }
    // alpha.YYYYMMDD.HHMM[.N] (Versu timestamp versions)
    if (numbers && isTimestamp(rest)) {
      const time = rest[1]!.padStart(4, "0");
      return `${pepLabel}${rest[2] ?? "0"}.dev${rest[0]}${time}`;
    }
  }

  throw new Error(
    `Cannot convert version ${version} to PEP 440: use a pre-release identifier of alpha, beta, rc or dev`,
  );
}

/** Matches the numeric identifiers after a timestamp pre-release label: YYYYMMDD, HHMM and an optional counter. */
function isTimestamp(rest: readonly string[]): boolean {
  return (
    (rest.length === 2 || rest.length === 3) &&
    /^\d{8}$/.test(rest[0]!) &&
    Number(rest[1]) < 2400
  );
}
