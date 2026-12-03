import {
  getProjectInformationFromRawData,
  type ModuleDetector,
  type ProjectInformation,
} from "@versu/core";
import { getRawProjectInformation } from "../python-project-information.js";

/**
 * Module detector for Python projects.
 * Parses pyproject.toml files to discover uv workspace members and their dependencies.
 */
export class PythonModuleDetector implements ModuleDetector {
  /** Absolute path to the repository root directory. */
  constructor(readonly repoRoot: string) {}

  async detect(): Promise<ProjectInformation> {
    const rawProjectInformation = await getRawProjectInformation(this.repoRoot);
    return getProjectInformationFromRawData(rawProjectInformation);
  }
}
