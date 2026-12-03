import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { execa } from 'execa';
import type { Module, ModuleRegistry } from '@versu/core';
import { getProjectInformationFromRawData } from '@versu/core';
import { getRawProjectInformation } from '../src/python-project-information';
import { PythonModuleSystemFactory } from '../src/services/python-module-system-factory';
import { PythonVersionUpdateStrategy } from '../src/services/python-version-update-strategy';
import type { LockfileUpdater } from '../src/services/lockfile-updater';

async function hasCommand(command: string): Promise<boolean> {
  try {
    await execa(command, ['--version']);
    return true;
  } catch {
    return false;
  }
}

const hasUv = await hasCommand('uv');
const hasPoetry = await hasCommand('poetry');

async function registryFor(projectRoot: string): Promise<ModuleRegistry> {
  const info = getProjectInformationFromRawData(await getRawProjectInformation(projectRoot));
  return {
    getModuleIds: () => [...info.modules.keys()],
    getModule: (moduleId: string) => {
      const module = info.modules.get(moduleId);
      if (!module) throw new Error(`Module ${moduleId} not found`);
      return module as Module;
    },
    hasModule: (moduleId: string) => info.modules.has(moduleId),
    getModules: () => info.modules as Map<string, Module>,
  };
}

describe('PythonVersionUpdateStrategy', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), 'plugin-python-update-test-'));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(projectRoot, { recursive: true, force: true });
  });

  async function write(relPath: string, content: string): Promise<string> {
    const path = join(projectRoot, relPath);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, content, 'utf-8');
    return path;
  }

  async function read(relPath: string): Promise<string> {
    return readFile(join(projectRoot, relPath), 'utf-8');
  }

  async function apply(versions: Record<string, string>, updaters: LockfileUpdater[] = []) {
    const registry = await registryFor(projectRoot);
    await new PythonVersionUpdateStrategy(projectRoot, registry, updaters)
      .writeVersionUpdates(new Map(Object.entries(versions)));
  }

  it('should write the version in PEP 440 form and keep formatting', async () => {
    const content = `# Project file
[project]
name = "app"   # the name
version = '1.0.0'  # bumped by Versu
description = "version = \\"1.0.0\\""

[tool.other]
version = "1.0.0"
`;
    await write('pyproject.toml', content);

    await apply({ ':': '1.1.0-rc.2' });

    expect(await read('pyproject.toml')).toBe(
      content.replace("version = '1.0.0'", "version = '1.1.0rc2'"),
    );
  });

  it('should write Poetry 1.x versions', async () => {
    await write('pyproject.toml', '[tool.poetry]\nname = "legacy"\nversion = "0.4.0"\n');
    await apply({ ':': '0.5.0' });
    expect(await read('pyproject.toml')).toBe('[tool.poetry]\nname = "legacy"\nversion = "0.5.0"\n');
  });

  it('should write Hatch version files and leave pyproject.toml alone', async () => {
    const pyproject = `[project]
name = "hatched"
dynamic = ["version"]

[tool.hatch.version]
path = "src/hatched/__about__.py"
`;
    await write('pyproject.toml', pyproject);
    await write('src/hatched/__about__.py', '# SPDX\n__version__ = "v3.1.0"  # keep\nVERSION = "3.1.0"\n');

    await apply({ ':': '4.0.0-alpha.0' });

    expect(await read('src/hatched/__about__.py')).toBe(
      '# SPDX\n__version__ = "v4.0.0a0"  # keep\nVERSION = "3.1.0"\n',
    );
    expect(await read('pyproject.toml')).toBe(pyproject);
  });

  it('should write Hatch version files with a custom pattern', async () => {
    await write('pyproject.toml', `[project]
name = "hatched"
dynamic = ["version"]

[tool.hatch.version]
path = "hatched.py"
pattern = "RELEASE: (?P<version>[^\\\\s]+)"
`);
    await write('hatched.py', '"""Docs.\n\nRELEASE: 1.0.0\n"""\n');

    await apply({ ':': '1.1.0' });

    expect(await read('hatched.py')).toBe('"""Docs.\n\nRELEASE: 1.1.0\n"""\n');
  });

  it('should update internal dependency pins across a uv workspace', async () => {
    await write('pyproject.toml', `[project]
name = "workspace"
version = "1.0.0"
dependencies = ["acme-core"]

[tool.uv.workspace]
members = ["packages/*"]

[tool.uv.sources]
acme-core = { workspace = true }
`);
    await write('packages/core/pyproject.toml', '[project]\nname = "acme_core"\nversion = "1.0.0"\n');
    const utils = `[project]
name = "acme-utils"
version = "1.0.0"
dependencies = [
    "Acme.Core>=1.0.0",          # pinned
    "acme-core[fast] ~=1.0; python_version >= '3.10'",
    "acme-core>=1.0,<2",
    "requests>=2.0.0",
]

[project.optional-dependencies]
cli = ["acme-core==1.0.0"]

[dependency-groups]
test = ["acme-core>=1.0.0", { include-group = "lint" }]
lint = ["ruff"]

[tool.poetry.dependencies]
python = "^3.10"
acme-core = "^1.0.0"

[tool.poetry.group.dev.dependencies]
acme_core = { version = "~1.0", optional = true }
other = "1.0.0"
`;
    await write('packages/utils/pyproject.toml', utils);

    await apply({ ':packages:core': '2.0.0' });

    expect(await read('packages/core/pyproject.toml')).toContain('version = "2.0.0"');
    expect(await read('pyproject.toml')).toContain('version = "1.0.0"');
    expect(await read('packages/utils/pyproject.toml')).toBe(utils
      .replace('"Acme.Core>=1.0.0"', '"Acme.Core>=2.0.0"')
      .replace("~=1.0;", "~=2.0;")
      .replace('"acme-core==1.0.0"', '"acme-core==2.0.0"')
      .replace('test = ["acme-core>=1.0.0"', 'test = ["acme-core>=2.0.0"')
      .replace('acme-core = "^1.0.0"', 'acme-core = "^2.0.0"')
      .replace('version = "~1.0"', 'version = "~2.0.0"'));
  });

  it('should not write undeclared versions', async () => {
    const pyproject = '[project]\nname = "x"\ndynamic = ["version"]\n\n[tool.hatch.version]\nsource = "vcs"\n';
    await write('pyproject.toml', pyproject);
    const updater: LockfileUpdater = { update: vi.fn() };

    await apply({ ':': '2.0.0' }, [updater]);

    expect(await read('pyproject.toml')).toBe(pyproject);
    expect(updater.update).not.toHaveBeenCalled();
  });

  it('should run lockfile updaters for changed directories and the root', async () => {
    await write('pyproject.toml', '[tool.uv.workspace]\nmembers = ["packages/*"]\n');
    await write('packages/core/pyproject.toml', '[project]\nname = "core"\nversion = "1.0.0"\n');
    const updater: LockfileUpdater = { update: vi.fn() };

    await apply({ ':packages:core': '1.0.1' }, [updater]);

    expect(updater.update).toHaveBeenCalledTimes(2);
    expect(updater.update).toHaveBeenCalledWith(join(projectRoot, 'packages/core'));
    expect(updater.update).toHaveBeenCalledWith(projectRoot);
  });

  it('should reject versions without a PEP 440 form', async () => {
    await write('pyproject.toml', '[project]\nname = "app"\nversion = "1.0.0"\n');
    await expect(apply({ ':': '1.1.0-SNAPSHOT' })).rejects.toThrow(/Cannot convert version/);
  });

  it.skipIf(!hasUv)('should synchronize uv.lock with workspace versions', async () => {
    vi.stubEnv('UV_OFFLINE', '1');
    await write('pyproject.toml', `[project]
name = "workspace"
version = "1.0.0"
requires-python = ">=3.9"
dependencies = ["acme-core"]

[tool.uv.workspace]
members = ["packages/*"]

[tool.uv.sources]
acme-core = { workspace = true }
`);
    await write('packages/core/pyproject.toml', `[project]
name = "acme-core"
version = "1.0.0"
requires-python = ">=3.9"

[build-system]
requires = ["hatchling"]
build-backend = "hatchling.build"
`);
    await execa('uv', ['lock'], { cwd: projectRoot });
    expect(await read('uv.lock')).toMatch(/name = "acme-core"\nversion = "1.0.0"/);

    const registry = await registryFor(projectRoot);
    const strategy = await new PythonModuleSystemFactory(projectRoot)
      .createVersionUpdateStrategy(registry);
    await strategy.writeVersionUpdates(new Map([[':packages:core', '1.1.0-beta.1']]));

    expect(await read('uv.lock')).toMatch(/name = "acme-core"\nversion = "1.1.0b1"/);
    await execa('uv', ['lock', '--check'], { cwd: projectRoot });
  }, 60_000);

  it.skipIf(!hasPoetry)('should synchronize poetry.lock after pins change', async () => {
    vi.stubEnv('POETRY_VIRTUALENVS_CREATE', 'false');
    await write('libs/a/pyproject.toml', `[tool.poetry]
name = "lib-a"
version = "1.0.0"
description = ""
authors = []

[tool.poetry.dependencies]
python = ">=3.9"

[build-system]
requires = ["poetry-core"]
build-backend = "poetry.core.masonry.api"
`);
    await write('pyproject.toml', `[project]
name = "app"
version = "1.0.0"
requires-python = ">=3.9"
dependencies = ["lib-a>=1.0.0"]

[tool.uv.workspace]
members = ["libs/*"]

[tool.poetry.dependencies]
lib-a = { path = "libs/a" }

[build-system]
requires = ["poetry-core>=2"]
build-backend = "poetry.core.masonry.api"
`);
    await execa('poetry', ['lock'], { cwd: projectRoot });

    const registry = await registryFor(projectRoot);
    const strategy = await new PythonModuleSystemFactory(projectRoot)
      .createVersionUpdateStrategy(registry);
    await strategy.writeVersionUpdates(new Map([[':libs:a', '2.0.0']]));

    expect(await read('pyproject.toml')).toContain('"lib-a>=2.0.0"');
    expect(await read('poetry.lock')).toMatch(/name = "lib-a"\nversion = "2.0.0"/);
    await execa('poetry', ['check', '--lock'], { cwd: projectRoot });
  }, 120_000);
});
