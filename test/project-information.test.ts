import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { getRawProjectInformation } from '../src/python-project-information';

describe('getRawProjectInformation', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), 'plugin-python-test-'));
  });

  afterEach(async () => {
    await rm(projectRoot, { recursive: true, force: true });
  });

  async function write(relPath: string, content: string): Promise<string> {
    const path = join(projectRoot, relPath);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, content, 'utf-8');
    return path;
  }

  it('should read a PEP 621 project', async () => {
    const pyprojectPath = await write('pyproject.toml', `
[project]
name = "My_App"
version = "1.2.3"
`);

    const result = await getRawProjectInformation(projectRoot);

    expect(Object.keys(result)).toEqual([':']);
    expect(result[':']).toMatchObject({
      name: 'My_App',
      path: '.',
      type: 'root',
      version: '1.2.3',
      declaredVersion: true,
      affectedModules: [],
      pyprojectPath,
      packageName: 'my-app',
      versionLocation: { kind: 'pyproject', keyPath: ['project', 'version'] },
    });
  });

  it('should convert PEP 440 versions to semver', async () => {
    await write('pyproject.toml', '[project]\nname = "app"\nversion = "2.0rc1"\n');
    const result = await getRawProjectInformation(projectRoot);
    expect(result[':']!.version).toBe('2.0.0-rc.1');
  });

  it('should throw when root pyproject.toml is missing', async () => {
    await expect(getRawProjectInformation(projectRoot)).rejects.toThrow(
      /Root pyproject.toml not found/,
    );
  });

  it('should read a Poetry 1.x version', async () => {
    await write('pyproject.toml', `
[tool.poetry]
name = "legacy"
version = "0.4.0"
`);
    const result = await getRawProjectInformation(projectRoot);
    expect(result[':']).toMatchObject({
      name: 'legacy',
      version: '0.4.0',
      declaredVersion: true,
      versionLocation: { kind: 'pyproject', keyPath: ['tool', 'poetry', 'version'] },
    });
  });

  it('should read a Poetry 2 dynamic version', async () => {
    await write('pyproject.toml', `
[project]
name = "modern"
dynamic = ["version"]

[tool.poetry]
version = "0.5.0"
`);
    const result = await getRawProjectInformation(projectRoot);
    expect(result[':']).toMatchObject({
      version: '0.5.0',
      versionLocation: { kind: 'pyproject', keyPath: ['tool', 'poetry', 'version'] },
    });
  });

  it('should read a Hatch version file with the default pattern', async () => {
    await write('pyproject.toml', `
[project]
name = "hatched"
dynamic = ["version"]

[tool.hatch.version]
path = "src/hatched/__about__.py"
`);
    const versionFile = await write('src/hatched/__about__.py', '# SPDX\n__version__ = "v3.1.0"\n');

    const result = await getRawProjectInformation(projectRoot);

    expect(result[':']).toMatchObject({
      version: '3.1.0',
      declaredVersion: true,
      versionLocation: {
        kind: 'hatch',
        path: versionFile,
      },
    });
  });

  it('should read a Hatch version file with a custom pattern', async () => {
    await write('pyproject.toml', `
[project]
name = "hatched"
dynamic = ["version"]

[tool.hatch.version]
path = "hatched.py"
pattern = "RELEASE: (?P<version>[^\\\\s]+)"
`);
    await write('hatched.py', '"""Docs.\n\nRELEASE: 1.0.0b2\n"""\n');

    const result = await getRawProjectInformation(projectRoot);
    expect(result[':']!.version).toBe('1.0.0-beta.2');
  });

  it('should fail when the Hatch version file has no version', async () => {
    await write('pyproject.toml', `
[project]
name = "hatched"
dynamic = ["version"]

[tool.hatch.version]
path = "hatched.py"
`);
    await write('hatched.py', 'print("no version")\n');
    await expect(getRawProjectInformation(projectRoot)).rejects.toThrow(/No version found/);
  });

  it.each([
    ['hatch-vcs', '[project]\nname = "x"\ndynamic = ["version"]\n\n[tool.hatch.version]\nsource = "vcs"\n'],
    ['setuptools dynamic', '[project]\nname = "x"\ndynamic = ["version"]\n\n[tool.setuptools.dynamic]\nversion = {attr = "x.__version__"}\n'],
    ['no version', '[project]\nname = "x"\n'],
    ['Poetry 2 static [project] without version', '[project]\nname = "x"\n\n[tool.poetry]\nversion = "1.0.0"\n'],
  ])('should treat %s as an undeclared version', async (_name, content) => {
    await write('pyproject.toml', content);
    const result = await getRawProjectInformation(projectRoot);
    expect(result[':']).toMatchObject({ declaredVersion: false, version: undefined });
    expect(result[':']!.versionLocation).toBeUndefined();
  });

  it('should discover uv workspace members and the dependency cascade', async () => {
    await write('pyproject.toml', `
[tool.uv.workspace]
members = ["packages/*", "apps/web"]
exclude = ["packages/scratch"]
`);
    await write('packages/core/pyproject.toml', '[project]\nname = "Acme.Core"\nversion = "1.0.0"\n');
    await write('packages/utils/pyproject.toml', `
[project]
name = "acme-utils"
version = "1.1.0"
dependencies = ["acme_core>=1.0.0"]
`);
    await write('packages/scratch/pyproject.toml', '[project]\nname = "scratch"\nversion = "0.0.1"\n');
    await write('packages/no-project/README.md', 'not a member\n');
    await write('apps/web/pyproject.toml', `
[project]
name = "acme-web"
version = "0.1.0"
dependencies = ["requests"]

[project.optional-dependencies]
extras = ["acme-utils[fast]"]

[dependency-groups]
dev = ["acme-core", {include-group = "lint"}]
lint = ["ruff"]
`);

    const result = await getRawProjectInformation(projectRoot);

    expect(Object.keys(result).sort()).toEqual([
      ':',
      ':apps:web',
      ':packages:core',
      ':packages:utils',
    ]);
    expect(result[':']).toMatchObject({
      name: 'root',
      declaredVersion: false,
      affectedModules: [':apps:web', ':packages:core', ':packages:utils'],
    });
    expect(result[':packages:core']!.affectedModules).toEqual([':apps:web', ':packages:utils']);
    expect(result[':packages:utils']!.affectedModules).toEqual([':apps:web']);
    expect(result[':apps:web']!.affectedModules).toEqual([]);
    expect(result[':packages:core']).toMatchObject({
      name: 'Acme.Core',
      path: 'packages/core',
      type: 'module',
      packageName: 'acme-core',
    });
  });

  it('should build the cascade from Poetry dependency tables', async () => {
    await write('pyproject.toml', `
[project]
name = "root-app"
version = "1.0.0"

[tool.uv.workspace]
members = ["libs/*"]

[tool.poetry.group.test.dependencies]
Lib_A = { path = "libs/a", develop = true }
`);
    await write('libs/a/pyproject.toml', `
[tool.poetry]
name = "lib-a"
version = "1.0.0"
`);
    await write('libs/b/pyproject.toml', `
[tool.poetry]
name = "lib-b"
version = "1.0.0"

[tool.poetry.dependencies]
python = "^3.10"
lib-a = "^1.0.0"
`);

    const result = await getRawProjectInformation(projectRoot);
    expect(result[':libs:a']!.affectedModules).toEqual([':', ':libs:b']);
  });
});
