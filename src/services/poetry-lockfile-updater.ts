import { exists, logger } from "@versu/core";
import { join } from "path";
import { POETRY_LOCKFILE } from "../constants.js";
import {
  PackageManagerNotFoundError,
  runPackageManagerCommand,
} from "../utils/package-manager.js";
import type { LockfileUpdater } from "./lockfile-updater.js";

/**
 * Re-locks poetry.lock after pyproject.toml changes. Poetry 2's `poetry lock`
 * keeps existing pins. Poetry 1.x needs `--no-update` to do the same.
 */
export class PoetryLockfileUpdater implements LockfileUpdater {
  async update(directory: string): Promise<void> {
    if (!(await exists(join(directory, POETRY_LOCKFILE)))) return;

    try {
      const version = await runPackageManagerCommand(
        "poetry",
        ["--version"],
        directory,
      );
      const major = Number(/(\d+)\.\d+/.exec(version)?.[1] ?? "2");
      const args = major < 2 ? ["lock", "--no-update"] : ["lock"];
      await runPackageManagerCommand("poetry", args, directory);
    } catch (error) {
      if (!(error instanceof PackageManagerNotFoundError)) throw error;
      logger.warning("Poetry is not installed: poetry.lock was not updated", {
        directory,
      });
    }
  }
}
