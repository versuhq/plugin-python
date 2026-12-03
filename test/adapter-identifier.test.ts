import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { PythonAdapterIdentifier } from '../src/services/python-adapter-identifier';

describe('PythonAdapterIdentifier', () => {
  let projectRoot: string;
  const identifier = new PythonAdapterIdentifier();

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), 'plugin-python-identifier-test-'));
  });

  afterEach(async () => {
    await rm(projectRoot, { recursive: true, force: true });
  });

  it('should expose python adapter metadata', () => {
    expect(identifier.metadata.id).toBe('python');
    expect(identifier.metadata.capabilities.supportsSnapshots).toBe(false);
  });

  it('should accept a project with pyproject.toml in the root', async () => {
    await writeFile(join(projectRoot, 'pyproject.toml'), '', 'utf-8');
    expect(await identifier.accept(projectRoot)).toBe(true);
  });

  it('should reject a project without pyproject.toml', async () => {
    await writeFile(join(projectRoot, 'setup.py'), '', 'utf-8');
    expect(await identifier.accept(projectRoot)).toBe(false);
  });

  it('should reject a non-existing project root', async () => {
    expect(await identifier.accept(join(projectRoot, 'missing'))).toBe(false);
  });
});
