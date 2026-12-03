import { basename, dirname, join, resolve, sep } from "path";
import fs from "fs/promises";
import fg from "fast-glob";
import { parse as parseToml } from "smol-toml";
import {
  type BaseModule,
  exists,
  logger,
  type RawProjectInformation,
} from "@versu/core";
import { HATCH_DEFAULT_PATTERN, PYPROJECT_FILE } from "./constants.js";
import { normalizeName, requirementName } from "./utils/dependencies.js";
import { findHatchVersion } from "./utils/hatch.js";
import { pep440ToSemver } from "./utils/pep440.js";

type Mutable<T> = { -readonly [P in keyof T]: T[P] };

type TomlTable = Record<string, unknown>;

/** Where a module's version is declared, and therefore where it is written. */
export type VersionLocation =
  /** A string in pyproject.toml: `[project].version` or `[tool.poetry].version`. */
  | { readonly kind: "pyproject"; readonly keyPath: readonly string[] }
  /** A file read by Hatch (`[tool.hatch.version] path`). */
  | {
      readonly kind: "hatch";
      readonly path: string;
      readonly pattern: string;
    };

export type PythonModule = BaseModule & {
  /** Absolute path of the module's pyproject.toml. */
  pyprojectPath: string;
  /** PEP 503-normalized distribution name, when the project declares one. */
  packageName?: string;
  /** Where the version is written; absent when the version is not declared. */
  versionLocation?: VersionLocation;
};

type PythonProjectInformation = {
  [id: string]: PythonModule;
};

function normalizePath(pathValue: string): string {
  return pathValue.split(sep).join("/").replace(/\/+$/, "") || ".";
}

function moduleIdFromPath(relPath: string): string {
  const normalized = normalizePath(relPath);
  return normalized === "." ? ":" : `:${normalized.split("/").join(":")}`;
}

function table(value: unknown): TomlTable | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as TomlTable)
    : undefined;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function getPath(root: TomlTable, path: readonly string[]): unknown {
  let current: unknown = root;
  for (const key of path) {
    current = table(current)?.[key];
    if (current === undefined) return undefined;
  }
  return current;
}

export async function readPyproject(path: string): Promise<TomlTable> {
  const content = await fs.readFile(path, "utf-8");
  return parseToml(content) as TomlTable;
}

/**
 * Resolves workspace member directories (relative to the workspace root)
 * from `[tool.uv.workspace]` `members` and `exclude` globs.
 */
async function resolveUvWorkspaceMembers(
  projectRoot: string,
  pyproject: TomlTable,
): Promise<string[]> {
  const workspace = table(getPath(pyproject, ["tool", "uv", "workspace"]));
  if (!workspace) return [];

  const members = stringArray(workspace.members);
  if (members.length === 0) return [];

  const directories = await fg(
    members.map((glob) => glob.replace(/\/+$/, "")),
    {
      cwd: projectRoot,
      onlyDirectories: true,
      dot: false,
      ignore: [
        "**/.venv/**",
        "**/node_modules/**",
        ...stringArray(workspace.exclude).map((glob) =>
          glob.replace(/\/+$/, ""),
        ),
      ],
    },
  );

  const withPyproject: string[] = [];
  for (const directory of directories) {
    const normalized = normalizePath(directory);
    if (normalized === ".") continue;
    if (await exists(join(projectRoot, normalized, PYPROJECT_FILE))) {
      withPyproject.push(normalized);
    }
  }
  return Array.from(new Set(withPyproject)).sort();
}

/**
 * Finds where a project declares its version, in the order build backends
 * read it:
 * 1. `[project].version`
 * 2. Hatch, when `[project].dynamic` lists `version` and
 *    `[tool.hatch.version]` reads it from a file with a regex
 * 3. `[tool.poetry].version` (Poetry 1.x, or Poetry 2 with a dynamic version)
 */
async function findVersion(
  pyproject: TomlTable,
  pyprojectPath: string,
): Promise<{ version: string; location: VersionLocation } | undefined> {
  const project = table(pyproject.project);

  if (typeof project?.version === "string") {
    return {
      version: project.version,
      location: { kind: "pyproject", keyPath: ["project", "version"] },
    };
  }

  const dynamic = stringArray(project?.dynamic);
  const hatchVersion = table(getPath(pyproject, ["tool", "hatch", "version"]));
  const hatchSource = hatchVersion?.source ?? "regex";
  if (
    dynamic.includes("version") &&
    typeof hatchVersion?.path === "string" &&
    hatchSource === "regex"
  ) {
    const path = resolve(dirname(pyprojectPath), hatchVersion.path);
    const pattern =
      typeof hatchVersion.pattern === "string"
        ? hatchVersion.pattern
        : HATCH_DEFAULT_PATTERN;
    if (!(await exists(path))) {
      throw new Error(`Hatch version file not found: ${path}`);
    }
    const found = findHatchVersion(await fs.readFile(path, "utf-8"), pattern);
    if (!found) {
      throw new Error(`No version found in ${path} with pattern ${pattern}`);
    }
    return { version: found.version, location: { kind: "hatch", path, pattern } };
  }

  const poetryVersion = getPath(pyproject, ["tool", "poetry", "version"]);
  if (
    typeof poetryVersion === "string" &&
    (project === undefined || dynamic.includes("version"))
  ) {
    return {
      version: poetryVersion,
      location: { kind: "pyproject", keyPath: ["tool", "poetry", "version"] },
    };
  }

  return undefined;
}

function projectName(pyproject: TomlTable): string | undefined {
  const name =
    table(pyproject.project)?.name ??
    getPath(pyproject, ["tool", "poetry", "name"]);
  return typeof name === "string" ? name : undefined;
}

/**
 * Collects the normalized names of every dependency a project declares:
 * PEP 621 dependencies and optional dependencies, PEP 735 dependency
 * groups, and Poetry dependency tables.
 */
export function dependencyNames(pyproject: TomlTable): Set<string> {
  const names = new Set<string>();
  const addRequirements = (value: unknown) => {
    for (const requirement of stringArray(value)) {
      const name = requirementName(requirement);
      if (name) names.add(name);
    }
  };

  const project = table(pyproject.project);
  addRequirements(project?.dependencies);
  for (const group of Object.values(
    table(project?.["optional-dependencies"]) ?? {},
  )) {
    addRequirements(group);
  }
  for (const group of Object.values(
    table(pyproject["dependency-groups"]) ?? {},
  )) {
    addRequirements(group);
  }

  const poetry = table(getPath(pyproject, ["tool", "poetry"]));
  const poetryTables = [
    table(poetry?.dependencies),
    table(poetry?.["dev-dependencies"]),
    ...Object.values(table(poetry?.group) ?? {}).map((group) =>
      table(table(group)?.dependencies),
    ),
  ];
  for (const dependencies of poetryTables) {
    for (const name of Object.keys(dependencies ?? {})) {
      if (name.toLowerCase() !== "python") names.add(normalizeName(name));
    }
  }

  return names;
}

export async function getRawProjectInformation(
  projectRoot: string,
): Promise<RawProjectInformation> {
  const rootPyprojectPath = join(projectRoot, PYPROJECT_FILE);
  if (!(await exists(rootPyprojectPath))) {
    throw new Error(`Root pyproject.toml not found at ${rootPyprojectPath}`);
  }

  const rootPyproject = await readPyproject(rootPyprojectPath);
  const memberDirectories = await resolveUvWorkspaceMembers(
    projectRoot,
    rootPyproject,
  );

  const modules = new Map<string, PythonModule>();
  const pyprojects = new Map<string, TomlTable>();

  async function toModule(
    pyproject: TomlTable,
    relPath: string,
    pyprojectPath: string,
  ): Promise<PythonModule> {
    const path = normalizePath(relPath);
    const name = projectName(pyproject);
    const found = await findVersion(pyproject, pyprojectPath);
    return {
      name: name ?? (path === "." ? "root" : basename(path)),
      path,
      type: path === "." ? "root" : "module",
      affectedModules: [],
      version: found ? pep440ToSemver(found.version) : undefined,
      declaredVersion: found !== undefined,
      pyprojectPath,
      packageName: name ? normalizeName(name) : undefined,
      versionLocation: found?.location,
    };
  }

  modules.set(
    ":",
    await toModule(rootPyproject, ".", rootPyprojectPath),
  );
  pyprojects.set(":", rootPyproject);

  for (const directory of memberDirectories) {
    const pyprojectPath = join(projectRoot, directory, PYPROJECT_FILE);
    const pyproject = await readPyproject(pyprojectPath);
    const moduleId = moduleIdFromPath(directory);
    modules.set(moduleId, await toModule(pyproject, directory, pyprojectPath));
    pyprojects.set(moduleId, pyproject);
  }

  const packageNameToModuleId = new Map<string, string>();
  for (const [moduleId, module] of modules) {
    if (module.packageName) {
      packageNameToModuleId.set(module.packageName, moduleId);
    }
  }

  // dependency edges: dependent module -> internal modules it depends on
  const dependencyEdges = new Map<string, Set<string>>();
  for (const [moduleId, pyproject] of pyprojects) {
    const direct = new Set<string>();
    for (const name of dependencyNames(pyproject)) {
      const dependencyModuleId = packageNameToModuleId.get(name);
      if (dependencyModuleId && dependencyModuleId !== moduleId) {
        direct.add(dependencyModuleId);
      }
    }
    dependencyEdges.set(moduleId, direct);
  }

  const result: Mutable<PythonProjectInformation> = {};

  for (const [moduleId, module] of modules) {
    const affected = new Set<string>();

    // the workspace root contains every member: a root change cascades to all
    if (moduleId === ":") {
      for (const otherId of modules.keys()) {
        if (otherId !== ":") affected.add(otherId);
      }
    }

    for (const [dependent, dependencies] of dependencyEdges) {
      if (dependencies.has(moduleId)) affected.add(dependent);
    }

    result[moduleId] = {
      ...module,
      affectedModules: Array.from(affected).sort(),
    };
  }

  logger.info("Python project information generated", {
    moduleCount: Object.keys(result).length,
  });

  return result;
}
