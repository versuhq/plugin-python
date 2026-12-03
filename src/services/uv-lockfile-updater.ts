import { exists, logger } from "@versu/core";
import { join } from "path";
import { UV_LOCKFILE } from "../constants.js";
import {
  PackageManagerNotFoundError,
  runPackageManagerCommand,
} from "../utils/package-manager.js";
import type { LockfileUpdater } from "./lockfile-updater.js";

/**
 * Re-locks uv.lock, which records the versions of workspace members.
 * `uv lock` keeps existing pins and only refreshes what changed.
 */
export class UvLockfileUpdater implements LockfileUpdater {
  async update(directory: string): Promise<void> {
    if (!(await exists(join(directory, UV_LOCKFILE)))) return;

    try {
      await runPackageManagerCommand(
        "uv",
        ["lock", "--no-progress"],
        directory,
      );
    } catch (error) {
      if (!(error instanceof PackageManagerNotFoundError)) throw error;
      logger.warning("uv is not installed: uv.lock was not updated", {
        directory,
      });
    }
  }
}
