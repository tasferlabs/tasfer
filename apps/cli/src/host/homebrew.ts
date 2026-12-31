/**
 * An install Homebrew owns.
 *
 * Homebrew keeps every version in its own directory,
 * `<prefix>/Cellar/tasfer/<version>/`, and points `<prefix>/opt/tasfer` at the
 * current one. Two things follow for a build that updates itself:
 *
 * - Swapping files in place would leave Homebrew thinking the old version is
 *   installed, so the update has to go through `brew upgrade`.
 * - `process.execPath` names the versioned directory, which Homebrew deletes
 *   after an upgrade. Anything that starts the next build goes through `opt`.
 */

import { execFile, spawn } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

import { CliError } from "../cli/args";
import { isPackaged } from "./native";

const run = promisify(execFile);

export interface HomebrewInstall {
  /** The `brew` that owns this install. Services have no `PATH` to find it on. */
  brew: string;
  /** What Homebrew calls the formula. */
  formula: string;
  /** This executable's path in whichever version is current. */
  executable: string;
}

/** How Homebrew holds this build, or null when it was installed another way. */
export function homebrewInstall(): HomebrewInstall | null {
  if (!isPackaged()) return null;
  const match = /^(.+)\/Cellar\/([^/]+)\/[^/]+\/(.+)$/.exec(process.execPath);
  if (!match) return null;
  const [, prefix, formula, rest] = match;
  return {
    brew: join(prefix, "bin", "brew"),
    formula,
    executable: join(prefix, "opt", formula, rest),
  };
}

function brew(install: HomebrewInstall, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const failed = (reason: string) =>
      reject(
        new CliError("update.brewFailed", {
          command: `brew ${args.join(" ")}`,
          reason,
        }),
      );
    // Its output goes to this terminal or service log, where a failure can be
    // read in Homebrew's own words.
    const child = spawn(install.brew, args, {
      stdio: ["ignore", "inherit", "inherit"],
      env: { ...process.env, HOMEBREW_NO_ENV_HINTS: "1" },
    });
    child.on("error", (e) => failed(e.message));
    child.on("exit", (code, signal) =>
      code === 0 ? resolve() : failed(signal ?? `exit code ${code}`),
    );
  });
}

/**
 * Let Homebrew upgrade this formula, and say which version is current after.
 * That can still be the old one: the formula follows a release by some minutes,
 * and a pinned formula stays where it is.
 */
export async function brewUpgrade(install: HomebrewInstall): Promise<string> {
  // `brew upgrade` alone only looks for new formulae once in a while.
  await brew(install, ["update", "--quiet"]);
  await brew(install, ["upgrade", "--formula", install.formula]);
  const { stdout } = await run(install.executable, ["--version"]);
  return stdout.trim();
}
