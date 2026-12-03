import { execa } from "execa";

/** Thrown when the package manager executable is not on PATH. */
export class PackageManagerNotFoundError extends Error {}

export async function runPackageManagerCommand(
  packageManager: string,
  args: string[],
  directory: string,
  env?: Record<string, string>,
): Promise<string> {
  try {
    const { stdout } = await execa(packageManager, args, {
      cwd: directory,
      env,
    });
    return stdout.trim();
  } catch (error) {
    const message = `Failed to run ${packageManager} ${args.join(" ")} in ${directory}: ${
      error instanceof Error ? error.message : String(error)
    }`;
    if ((error as { code?: string } | undefined)?.code === "ENOENT") {
      throw new PackageManagerNotFoundError(message, { cause: error });
    }
    throw new Error(message, { cause: error });
  }
}
