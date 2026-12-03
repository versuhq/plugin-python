import { readFile, writeFile } from "fs/promises";
import { dirname, join } from "path";
import type { ModuleRegistry, VersionUpdateStrategy } from "@versu/core";
import { PYPROJECT_FILE } from "../constants.js";
import type { VersionLocation } from "../python-project-information.js";
import {
  normalizeName,
  requirementName,
  updatePoetryConstraint,
  updateRequirement,
} from "../utils/dependencies.js";
import { findHatchVersion } from "../utils/hatch.js";
import { semverToPep440 } from "../utils/pep440.js";
import {
  applyTomlStringEdits,
  pathEquals,
  scanTomlStrings,
  type TomlStringEdit,
  type TomlStringToken,
} from "../utils/toml-strings.js";
import type { LockfileUpdater } from "./lockfile-updater.js";

const POETRY_DEPENDENCY_TABLES = ["dependencies", "dev-dependencies"];

export class PythonVersionUpdateStrategy implements VersionUpdateStrategy {
  constructor(
    private readonly repoRoot: string,
    private readonly moduleRegistry: ModuleRegistry,
    private readonly lockfileUpdaters: readonly LockfileUpdater[],
  ) {}

  async writeVersionUpdates(
    moduleVersions: Map<string, string>,
  ): Promise<void> {
    // normalized distribution name -> new PEP 440 version
    const updatedPackages = new Map<string, string>();
    for (const [moduleId, newVersion] of moduleVersions) {
      const module = this.moduleRegistry.getModule(moduleId);
      const packageName = module["packageName"] as string | undefined;
      if (packageName) {
        updatedPackages.set(packageName, semverToPep440(newVersion));
      }
    }

    const changedDirectories = new Set<string>();

    for (const module of this.moduleRegistry.getModules().values()) {
      const pyprojectPath =
        (module["pyprojectPath"] as string | undefined) ||
        join(this.repoRoot, module.path, PYPROJECT_FILE);
      const location = module["versionLocation"] as VersionLocation | undefined;

      const moduleNewVersion = moduleVersions.get(module.id);
      const projectVersion =
        moduleNewVersion && module.declaredVersion && location
          ? semverToPep440(moduleNewVersion)
          : undefined;

      let changed = false;

      if (projectVersion && location?.kind === "hatch") {
        changed = await updateHatchVersionFile(location, projectVersion);
      }

      const pyprojectVersion =
        location?.kind === "pyproject" && projectVersion
          ? { keyPath: location.keyPath, version: projectVersion }
          : undefined;

      if (
        await updatePyproject(pyprojectPath, pyprojectVersion, updatedPackages)
      ) {
        changed = true;
      }

      if (changed) changedDirectories.add(dirname(pyprojectPath));
    }

    if (changedDirectories.size === 0) return;

    // Workspace changes also affect the shared lockfile at the repository root.
    changedDirectories.add(this.repoRoot);
    for (const directory of changedDirectories) {
      for (const updater of this.lockfileUpdaters) {
        await updater.update(directory);
      }
    }
  }
}

async function updateHatchVersionFile(
  location: Extract<VersionLocation, { kind: "hatch" }>,
  version: string,
): Promise<boolean> {
  const content = await readFile(location.path, "utf8");
  const found = findHatchVersion(content, location.pattern);
  if (!found) {
    throw new Error(
      `No version found in ${location.path} with pattern ${location.pattern}`,
    );
  }
  if (found.version === version) return false;

  await writeFile(
    location.path,
    content.slice(0, found.start) + version + content.slice(found.end),
    "utf8",
  );
  return true;
}

async function updatePyproject(
  pyprojectPath: string,
  projectVersion: { keyPath: readonly string[]; version: string } | undefined,
  updatedPackages: Map<string, string>,
): Promise<boolean> {
  const content = await readFile(pyprojectPath, "utf8");
  const edits: TomlStringEdit[] = [];

  for (const token of scanTomlStrings(content)) {
    let value: string | undefined;

    if (projectVersion && pathEquals(token.path, projectVersion.keyPath)) {
      value = projectVersion.version;
    } else if (isRequirementPath(token.path)) {
      const name = requirementName(token.value);
      const newVersion = name ? updatedPackages.get(name) : undefined;
      if (newVersion) value = updateRequirement(token.value, newVersion);
    } else {
      const name = poetryDependencyName(token);
      const newVersion = name ? updatedPackages.get(name) : undefined;
      if (newVersion) value = updatePoetryConstraint(token.value, newVersion);
    }

    if (value !== undefined && value !== token.value) {
      edits.push({ token, value });
    }
  }

  if (edits.length === 0) return false;

  await writeFile(pyprojectPath, applyTomlStringEdits(content, edits), "utf8");
  return true;
}

/** PEP 621 dependencies, optional dependencies, and PEP 735 dependency groups. */
function isRequirementPath(path: readonly string[]): boolean {
  return (
    pathEquals(path, ["project", "dependencies"]) ||
    (path.length === 3 &&
      path[0] === "project" &&
      path[1] === "optional-dependencies") ||
    (path.length === 2 && path[0] === "dependency-groups")
  );
}

/**
 * Returns the normalized dependency name when the token is a Poetry version
 * constraint: `pkg = "^1.2"` or `pkg = { version = "^1.2" }` in
 * `[tool.poetry.dependencies]`, `[tool.poetry.dev-dependencies]` or
 * `[tool.poetry.group.<name>.dependencies]`.
 */
function poetryDependencyName(token: TomlStringToken): string | undefined {
  const path = token.path;
  if (path[0] !== "tool" || path[1] !== "poetry") return undefined;

  let rest: readonly string[];
  if (POETRY_DEPENDENCY_TABLES.includes(path[2]!)) {
    rest = path.slice(3);
  } else if (path[2] === "group" && path[4] === "dependencies") {
    rest = path.slice(5);
  } else {
    return undefined;
  }

  const isConstraint =
    rest.length === 1 || (rest.length === 2 && rest[1] === "version");
  if (!isConstraint || rest[0]!.toLowerCase() === "python") return undefined;
  return normalizeName(rest[0]!);
}
