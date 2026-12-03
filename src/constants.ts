/** Standard filename for the Python project descriptor. */
export const PYPROJECT_FILE = "pyproject.toml";

/** Lockfile written by uv at the workspace root. */
export const UV_LOCKFILE = "uv.lock";

/** Lockfile written by Poetry next to each project's pyproject.toml. */
export const POETRY_LOCKFILE = "poetry.lock";

/** Unique identifier for the Python adapter ('python'). */
export const PYTHON_ID = "python";

/**
 * Hatch's default pattern for reading a version from a file
 * (`[tool.hatch.version] path`), in Python regex syntax.
 */
export const HATCH_DEFAULT_PATTERN =
  "(?i)^(__version__|VERSION) *= *([\\'\"])v?(?P<version>.+?)\\2";
