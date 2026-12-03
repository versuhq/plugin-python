import { describe, it, expect } from 'vitest';
import { pep440ToSemver, semverToPep440 } from '../src/utils/pep440';

describe('semverToPep440', () => {
  it.each([
    ['1.2.0', '1.2.0'],
    ['1.2.0-alpha.3', '1.2.0a3'],
    ['1.2.0-alpha', '1.2.0a0'],
    ['1.2.0-beta.0', '1.2.0b0'],
    ['1.2.0-rc.1', '1.2.0rc1'],
    ['1.2.0-pre.2', '1.2.0rc2'],
    ['1.2.0-dev.4', '1.2.0.dev4'],
    ['1.2.0-dev', '1.2.0.dev0'],
    ['1.2.0-alpha.1.dev.2', '1.2.0a1.dev2'],
    ['1.2.0-alpha.20261203.915.0', '1.2.0a0.dev202612030915'],
    ['1.2.0-rc.20261203.1430', '1.2.0rc0.dev202612031430'],
    ['1.2.0-dev.20261203.915.0', '1.2.0.dev202612030915'],
    ['1.2.0-dev.20261203.0', '1.2.0.dev202612030000'],
    ['1.2.0+build.5', '1.2.0+build.5'],
    ['1.2.0-beta.1+sha-abc', '1.2.0b1+sha.abc'],
  ])('converts %s to %s', (semver, pep440) => {
    expect(semverToPep440(semver)).toBe(pep440);
  });

  it.each(['1.2.0-snapshot', '1.2.0-alpha.x', '1.2.0-SNAPSHOT', '1.2.0-feature.1', '1.2.0-dev.20261203.915.1'])(
    'rejects %s',
    (semver) => {
      expect(() => semverToPep440(semver)).toThrow(/Cannot convert version/);
    },
  );

  it('rejects invalid semantic versions', () => {
    expect(() => semverToPep440('1.2')).toThrow(/Invalid semantic version/);
  });
});

describe('pep440ToSemver', () => {
  it.each([
    ['1.2.0', '1.2.0'],
    ['1.2', '1.2.0'],
    ['1', '1.0.0'],
    ['v1.2.3', '1.2.3'],
    ['1.2.0a3', '1.2.0-alpha.3'],
    ['1.2.0alpha3', '1.2.0-alpha.3'],
    ['1.2.0-a.3', '1.2.0-alpha.3'],
    ['1.2.0b0', '1.2.0-beta.0'],
    ['1.2.0rc1', '1.2.0-rc.1'],
    ['1.2.0c1', '1.2.0-rc.1'],
    ['1.2.0a', '1.2.0-alpha.0'],
    ['1.2.0.dev4', '1.2.0-dev.4'],
    ['1.2.0a1.dev2', '1.2.0-alpha.1.dev.2'],
    ['1.2.0+local_1', '1.2.0+local.1'],
    ['0!1.2.0', '1.2.0'],
    ['01.002.0003', '1.2.3'],
  ])('converts %s to %s', (pep440, semver) => {
    expect(pep440ToSemver(pep440)).toBe(semver);
  });

  it('rejects versions without a semver equivalent', () => {
    expect(() => pep440ToSemver('1!1.2.0')).toThrow(/epochs/);
    expect(() => pep440ToSemver('1.2.0.post1')).toThrow(/post-releases/);
    expect(() => pep440ToSemver('1.2.0-1')).toThrow(/post-releases/);
    expect(() => pep440ToSemver('1.2.3.4')).toThrow(/three release segments/);
    expect(() => pep440ToSemver('not-a-version')).toThrow(/Invalid PEP 440/);
  });

  it('round-trips versions Versu writes', () => {
    for (const version of ['1.2.0', '1.2.0-alpha.3', '1.2.0-rc.0', '1.2.0-dev.1', '1.2.0-beta.2.dev.5']) {
      expect(pep440ToSemver(semverToPep440(version))).toBe(version);
    }
  });
});
