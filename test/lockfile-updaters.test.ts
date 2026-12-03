import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { execa } from 'execa';
import { logger } from '@versu/core';
import { UvLockfileUpdater } from '../src/services/uv-lockfile-updater';
import { PoetryLockfileUpdater } from '../src/services/poetry-lockfile-updater';

const hasUv = await execa('uv', ['--version']).then(() => true, () => false);

describe.each([
  ['uv', new UvLockfileUpdater(), 'uv.lock'],
  ['Poetry', new PoetryLockfileUpdater(), 'poetry.lock'],
])('%s lockfile updater', (tool, updater, lockfile) => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'plugin-python-lockfile-test-'));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true });
  });

  it('should skip directories without a lockfile', async () => {
    vi.stubEnv('PATH', '');
    const warning = vi.spyOn(logger, 'warning');
    await updater.update(directory);
    expect(warning).not.toHaveBeenCalled();
  });

  it(`should warn and skip when ${tool} is not installed`, async () => {
    await writeFile(join(directory, lockfile), '');
    vi.stubEnv('PATH', '');
    const warning = vi.spyOn(logger, 'warning');

    await updater.update(directory);

    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining(`${lockfile} was not updated`),
      { directory },
    );
  });
});

describe('UvLockfileUpdater failures', () => {
  it.skipIf(!hasUv)('should fail when uv lock fails', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plugin-python-lockfile-test-'));
    try {
      await writeFile(join(directory, 'pyproject.toml'), '[project\n');
      await writeFile(join(directory, 'uv.lock'), '');
      await expect(new UvLockfileUpdater().update(directory)).rejects.toThrow(
        /Failed to run uv lock/,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
