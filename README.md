<!-- markdownlint-disable MD041 -->

![versu](docs/assets/images/versu-hero.png)

<!-- markdownlint-enable MD041 -->

# @versu/plugin-python - Python Adapter Plugin

Python adapter plugin for Versu. Provides support for detecting and updating versions in `pyproject.toml` projects, including uv workspace monorepos, Poetry projects and Hatch projects that keep their version in code.

See the [Python Plugin documentation](https://versuhq.github.io/tools/python-plugin) for the full guide, including pre-release flows.

## Installation

With the core library:

```bash
npm install @versu/core @versu/plugin-python
```

With the CLI:

```bash
npm install -g @versu/cli @versu/plugin-python
```

With the [GitHub Action](https://versuhq.github.io/tools/github-action): Versu runs on Node.js, so a Python project's release job needs Node as well. The action ships only the core engine, so install the plugin in the job before the action runs:

```yaml
- uses: actions/setup-node@v7
  with:
    node-version: 24

# Only when the project has a uv.lock or poetry.lock (see Lockfile synchronization)
- uses: astral-sh/setup-uv@v7

- run: npm i -g @versu/plugin-python

- uses: versuhq/versu@v6
```

## Usage

Once installed, the plugin is discovered automatically from `node_modules` (or list it explicitly in the `plugins` array of your `versu.config.js`):

```typescript
import { Versu } from "@versu/core";

const versu = new Versu({ repoRoot: "/path/to/repository" });

const result = await versu.release({
  adapter: "python", // Optional - auto-detected
  // ...other options as needed; all are optional
});
```

To run your own steps between writing the new versions and committing them (code generation, builds, tests), use `versu.prepare()` and then `prepared.finalize()`. See [Two-Stage Release](https://versuhq.github.io/guide/advanced/two-stage-release).

With the CLI, run Versu as usual:

```bash
versu run                   # adapter auto-detected
versu run --adapter python  # or chosen explicitly
```

## Auto-Detection

The plugin automatically activates when `pyproject.toml` is present in the repository root. When a repository also has a `package.json` or another build file, set `adapter: "python"` to choose this plugin.

## Workspace Support

Workspace members are discovered from the `members` globs of `[tool.uv.workspace]` in the root `pyproject.toml`, minus its `exclude` globs. Only directories that contain a `pyproject.toml` become modules. Projects without a uv workspace are handled as a single root module.

Dependencies between workspace members are used to build the dependency cascade: bumping a package also affects the packages that depend on it. Names are compared after [PEP 503](https://peps.python.org/pep-0503/#normalized-names) normalization, so `Acme_Core` and `acme-core` are the same package. Dependencies are read from:

- `[project] dependencies` and `[project.optional-dependencies]`
- `[dependency-groups]` ([PEP 735](https://peps.python.org/pep-0735/))
- `[tool.poetry.dependencies]`, `[tool.poetry.dev-dependencies]` and `[tool.poetry.group.<name>.dependencies]`

## Version Sources

A module's version is read from, and written back to, the first of these that applies:

| Source | When |
| --- | --- |
| `[project] version` | The project declares a static version ([PEP 621](https://peps.python.org/pep-0621/)). |
| Hatch version file | `[project] dynamic` lists `version` and `[tool.hatch.version]` has a `path` (with the default `regex` source). The version is located with Hatch's default pattern (`__version__ = "..."` or `VERSION = "..."`), or with the project's own `pattern`. |
| `[tool.poetry] version` | Poetry 1.x projects without a `[project]` table, or Poetry 2 projects that list `version` in `[project] dynamic`. |

Projects whose version comes from somewhere else are tracked for the dependency cascade but are never written or tagged. This covers `hatch-vcs` (`source = "vcs"`), setuptools `attr:` and `file:` versions, and `setup.py` or `setup.cfg` projects.

Custom Hatch patterns use Python regex syntax. The plugin understands `(?P<version>...)` groups, `(?P=name)` back-references and leading `(?i)`, `(?m)` and `(?s)` flags. Verbose `(?x)` patterns are not supported.

## Notes

### Version format

Versu computes semantic versions and tags releases with them. Python packaging needs [PEP 440](https://peps.python.org/pep-0440/) versions, so the plugin converts when it reads and writes:

| Versu (semver) | Written (PEP 440) |
| --- | --- |
| `1.2.0` | `1.2.0` |
| `1.2.0-alpha.3` | `1.2.0a3` |
| `1.2.0-beta.0` | `1.2.0b0` |
| `1.2.0-rc.1` | `1.2.0rc1` |
| `1.2.0-dev.4` | `1.2.0.dev4` |
| `1.2.0-alpha.1.dev.2` | `1.2.0a1.dev2` |
| `1.2.0-alpha.20261203.915.0` (timestamp versions) | `1.2.0a0.dev202612030915` |
| `1.2.0-dev.20261203.915.0` (timestamp versions) | `1.2.0.dev202612030915` |
| `1.2.0+build.5` | `1.2.0+build.5` |

Use a pre-release identifier of `alpha`, `beta`, `rc` or `dev`. Other identifiers have no PEP 440 form and fail the release. PyPI rejects local versions (`+build.5`), so leave build metadata off for packages you publish there.

Tags keep the semantic version. A release candidate writes `1.2.0rc1` to the project, and its tag is `acme@1.2.0-rc.1` (or `v1.2.0-rc.1` in a single-module repository with a `v` prefix). Match tags in that form when a workflow filters on them.

Existing versions with an epoch (`1!2.0`), a post-release (`2.0.post1`) or more than three release segments (`1.2.3.4`) cannot be converted and fail detection. Versions with one or two segments are read as three (`1.2` is `1.2.0`).

The plugin has no snapshot support.

### Version updates

- Module IDs use Gradle-style notation: `:` for the repository root and `:packages:core` for a nested workspace member.
- A module's version is updated only when that module already declares one.
- Edits are made in place. Comments, ordering, quoting and whitespace in `pyproject.toml` are kept.
- Internal dependencies are updated when they refer to a package whose version is changing:
  - PEP 508 requirements with a single `==`, `>=` or `~=` clause keep their operator, extras and markers. For example, `acme-core[fast]>=1.0.0; python_version >= "3.10"` becomes `acme-core[fast]>=2.0.0; python_version >= "3.10"`. `~=` keeps its number of release segments, so `~=1.2` becomes `~=2.0`.
  - Poetry constraints with a single version keep their operator (`^1.2.0` becomes `^2.0.0`, `~1.2` becomes `~2.0.0`, and an exact `1.2.0` becomes `2.0.0`).
- Requirements without a single concrete version are left unchanged. This includes bare names (the usual uv workspace style), `<` and `!=` clauses, compound and wildcard specifiers, and URL or path dependencies.

### Lockfile synchronization

After a `pyproject.toml` or Hatch version file changes, the plugin synchronizes any matching lockfile that already exists. Workspace changes also check the repository root.

| Lockfile | Synchronization command |
| --- | --- |
| `uv.lock` | `uv lock` |
| `poetry.lock` | `poetry lock` (Poetry 2), or `poetry lock --no-update` (Poetry 1.x) |

Both commands keep existing pins and only refresh what changed. When `uv` or `poetry` is not installed, the plugin logs a warning and leaves that lockfile as it is. When the command runs and fails, the update fails rather than leaving changed projects with stale lockfiles.

In CI, install the tool in the release job before Versu runs, with `astral-sh/setup-uv` for uv or `pipx install poetry` for Poetry. Otherwise the release commit carries a lockfile that no longer matches the new versions.

### Publishing

The plugin only renumbers packages. Building and uploading to PyPI stays in your pipeline, for example with `uv build` and `pypa/gh-action-pypi-publish` in a workflow that runs at each release tag. The [agent skill](https://versuhq.github.io/tools/agent-skill) can write that workflow for you.

## 📄 License

MIT License - see [LICENSE](LICENSE) for details.
