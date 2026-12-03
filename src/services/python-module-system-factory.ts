import type {
  ModuleDetector,
  ModuleRegistry,
  ModuleSystemFactory,
  VersionUpdateStrategy,
} from "@versu/core";
import { PythonModuleDetector } from "./python-module-detector.js";
import { PythonVersionUpdateStrategy } from "./python-version-update-strategy.js";
import { PoetryLockfileUpdater } from "./poetry-lockfile-updater.js";
import { UvLockfileUpdater } from "./uv-lockfile-updater.js";

/**
 * Factory for creating Python-specific module system components.
 */
export class PythonModuleSystemFactory implements ModuleSystemFactory {
  /** Absolute path to the repository root directory. */
  constructor(private readonly repoRoot: string) {}

  async createDetector(_outputFile: string): Promise<ModuleDetector> {
    return new PythonModuleDetector(this.repoRoot);
  }

  async createVersionUpdateStrategy(
    moduleRegistry: ModuleRegistry,
  ): Promise<VersionUpdateStrategy> {
    return new PythonVersionUpdateStrategy(this.repoRoot, moduleRegistry, [
      new UvLockfileUpdater(),
      new PoetryLockfileUpdater(),
    ]);
  }
}
