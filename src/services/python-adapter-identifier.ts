import * as fs from "fs/promises";
import { PYPROJECT_FILE, PYTHON_ID } from "../constants.js";
import { type AdapterIdentifier, exists, logger } from "@versu/core";

/**
 * Adapter identifier for Python projects.
 * Detects Python projects by looking for pyproject.toml in the project root.
 */
export class PythonAdapterIdentifier implements AdapterIdentifier {
  /** Metadata describing this Python adapter (id: 'python', no snapshot support). */
  readonly metadata = {
    id: PYTHON_ID,
    capabilities: {
      supportsSnapshots: false,
    },
  };

  /**
   * Determines whether the specified project is a Python project.
   * @param projectRoot - Absolute path to the project root directory
   * @returns True if pyproject.toml is found in the project root
   */
  async accept(projectRoot: string): Promise<boolean> {
    const projectRootExists = await exists(projectRoot);

    if (!projectRootExists) {
      logger.debug("Project root does not exist", { projectRoot });
      return false;
    }

    const files = await fs.readdir(projectRoot);
    return files.includes(PYPROJECT_FILE);
  }
}
