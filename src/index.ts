import type { PluginContract } from "@versu/core";
import { PythonAdapterIdentifier } from "./services/python-adapter-identifier.js";
import { PythonModuleSystemFactory } from "./services/python-module-system-factory.js";
import { AUTHORS, VERSION } from "./utils/version.js";

const pythonPlugin: PluginContract = {
  id: "python",
  name: "Python",
  description:
    "Adapter plugin for Python projects. Provides support for detecting and updating versions in pyproject.toml projects, including uv workspaces, Poetry and Hatch.",
  version: VERSION,
  authors: AUTHORS,
  adapters: [
    {
      id: "python",
      adapterIdentifierFactory: async (_configDirectory: string) => {
        return {
          id: "python",
          create: async () => new PythonAdapterIdentifier(),
        };
      },
      moduleSystemFactory: async (repoRoot: string, _configDirectory: string) =>
        new PythonModuleSystemFactory(repoRoot),
    },
  ],
};

export default pythonPlugin;
