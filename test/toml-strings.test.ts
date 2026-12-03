import { describe, it, expect } from 'vitest';
import { parse } from 'smol-toml';
import { applyTomlStringEdits, scanTomlStrings } from '../src/utils/toml-strings';

const DOCUMENT = `# A comment with [fake.table] and version = "9.9.9"
title = "root"
[project]
name = 'my-app'   # literal string
version = "1.0.0"
description = """
A [not.a.table] line
version = "0.0.0"
"""
dependencies = [
  "core>=1.0.0",  # pinned
  'utils',
  "other[extra] ==1.0.0 ; python_version >= \\"3.10\\"",
]
numbers = [1, 2.5, true, 1979-05-27T07:32:00Z]
optional-dependencies.cli = ["click"]

[tool.poetry.dependencies]
python = "^3.10"
core = { version = "^1.0.0", optional = true }
"quoted.name" = "1.0.0"

[[tool.hatch.envs]]
inline = { nested = { deep = "x" }, list = ["a", "b"] }
`;

describe('scanTomlStrings', () => {
  const tokens = scanTomlStrings(DOCUMENT);
  const byPath = (path: string) =>
    tokens.filter((token) => token.path.join('.') === path).map((token) => token.value);

  it('records string values with their key paths', () => {
    expect(byPath('title')).toEqual(['root']);
    expect(byPath('project.name')).toEqual(['my-app']);
    expect(byPath('project.version')).toEqual(['1.0.0']);
    expect(byPath('project.description')).toEqual(['A [not.a.table] line\nversion = "0.0.0"\n']);
    expect(byPath('project.dependencies')).toEqual([
      'core>=1.0.0',
      'utils',
      'other[extra] ==1.0.0 ; python_version >= "3.10"',
    ]);
    expect(byPath('project.optional-dependencies.cli')).toEqual(['click']);
    expect(byPath('tool.poetry.dependencies.python')).toEqual(['^3.10']);
    expect(byPath('tool.poetry.dependencies.core.version')).toEqual(['^1.0.0']);
    expect(byPath('tool.poetry.dependencies.quoted.name')).toEqual(['1.0.0']);
    expect(byPath('tool.hatch.envs.inline.nested.deep')).toEqual(['x']);
    expect(byPath('tool.hatch.envs.inline.list')).toEqual(['a', 'b']);
  });

  it('ignores strings in comments', () => {
    expect(tokens.some((token) => token.value === '9.9.9')).toBe(false);
  });

  it('replaces values in place, keeping everything else', () => {
    const version = tokens.find((token) => token.path.join('.') === 'project.version')!;
    const name = tokens.find((token) => token.path.join('.') === 'project.name')!;
    const dependency = tokens.find((token) => token.value.startsWith('other'))!;

    const result = applyTomlStringEdits(DOCUMENT, [
      { token: version, value: '2.0.0' },
      { token: name, value: 'renamed' },
      { token: dependency, value: 'other[extra] ==2.0.0 ; python_version >= "3.10"' },
    ]);

    expect(result).toBe(
      DOCUMENT.replace('version = "1.0.0"', 'version = "2.0.0"')
        .replace("name = 'my-app'", "name = 'renamed'")
        .replace('==1.0.0 ;', '==2.0.0 ;'),
    );
    const parsed = parse(result) as { project: { version: string; dependencies: string[] } };
    expect(parsed.project.version).toBe('2.0.0');
    expect(parsed.project.dependencies[2]).toBe('other[extra] ==2.0.0 ; python_version >= "3.10"');
  });
});
