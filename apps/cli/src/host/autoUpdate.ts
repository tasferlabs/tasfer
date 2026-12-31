/**
 * Auto-update — keep a running host on the newest build.
 *
 * Off until asked for: `tasfer update --auto on` for every run on a data
 * directory, or `tasfer host --auto-update` for one run. The first is what a
 * service with a fixed command line needs, such as the one Homebrew writes.
 *
 * Once soon after start and then about once a day, the host does what
 * `tasfer update` does — find the newest release with a build for this
 * machine and install it — and then restarts itself in place (see
 * `control.ts`), so the new build is the one that comes back.
 *
 * Two rules make this safe to leave on a box nobody watches:
 *
 * - Never a pre-release, and a release is only taken once it has been out for a
 *   few days. A broken build that reaches people who update by hand can be
 *   pulled before it reaches every host. An install from Homebrew does not
 *   wait: it takes a release as soon as the formula has it, the way
 *   `brew upgrade` would.
 * - Any failure leaves the host running on the build it has. Nothing here is
 *   allowed to stop it; the next check simply tries again.
 */

import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { t } from "../cli/messages";
import {
  compareVersions,
  installDir,
  installRelease,
  latestRelease,
  type Candidate,
} from "../cli/update";
import { VERSION } from "../version";
import { brewUpgrade, homebrewInstall } from "./homebrew";
import { isPackaged } from "./native";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long a release must have been out before a host takes it. */
export const AUTO_UPDATE_MIN_AGE_DAYS = 3;

/** The first check, a little after start so it does not crowd startup. */
const FIRST_CHECK_MS = { min: 10_000, max: 60_000 };

/** Spread hosts that started together so they do not all ask at once. */
const INTERVAL_MS = { min: DAY_MS - 2 * 60 * 60 * 1000, max: DAY_MS + 2 * 60 * 60 * 1000 };

/** Its presence in the data directory is the choice; it holds nothing. */
const CHOICE_FILE = "auto-update";

function between({ min, max }: { min: number; max: number }): number {
  return min + Math.random() * (max - min);
}

/** Whether hosts on this data directory were told to update themselves. */
export function autoUpdateChosen(dataDir: string): boolean {
  return existsSync(join(dataDir, CHOICE_FILE));
}

/** Remember the choice for every later run on this data directory. */
export function chooseAutoUpdate(dataDir: string, on: boolean): void {
  const file = join(dataDir, CHOICE_FILE);
  if (!on) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(file, "");
}

/** How this install takes a release on its own. */
interface Installer {
  /** What to say about it when it is turned on. */
  announcement: string;
  minAgeMs: number;
  /** Put the release in place, and say which version that left current. */
  install(release: Candidate): Promise<string>;
}

/** Work out how this install updates itself, or in words why it cannot. */
async function findInstaller(): Promise<Installer | { blocked: string }> {
  let dir: string;
  try {
    dir = await installDir();
  } catch (e) {
    // A released build that cannot write its own directory is a system-wide
    // install run by a service account: root updates it, from a timer.
    return {
      blocked: isPackaged()
        ? t("autoUpdate.notWritable", { path: dirname(process.execPath) })
        : t("autoUpdate.off", { reason: e instanceof Error ? e.message : String(e) }),
    };
  }

  const homebrew = homebrewInstall();
  if (homebrew) {
    // Homebrew refuses to run as root, so say it now and not every day.
    if (process.getuid?.() === 0) return { blocked: t("autoUpdate.brewRoot") };
    return {
      announcement: t("autoUpdate.onBrew"),
      minAgeMs: 0,
      install: () => brewUpgrade(homebrew),
    };
  }

  return {
    announcement: t("autoUpdate.on", { days: AUTO_UPDATE_MIN_AGE_DAYS }),
    minAgeMs: AUTO_UPDATE_MIN_AGE_DAYS * DAY_MS,
    async install(release) {
      await installRelease(release, dir);
      return release.version;
    },
  };
}

/** Why this install cannot update itself, in words, or null when it can. */
export async function autoUpdateBlocked(): Promise<string | null> {
  const installer = await findInstaller();
  return "blocked" in installer ? installer.blocked : null;
}

export interface AutoUpdater {
  /** No more checks. One in progress finishes, but restarts nothing. */
  stop(): void;
}

/**
 * Start checking, or explain why this install cannot update itself and return
 * null. `onInstalled` runs once a new build is in place.
 */
export async function startAutoUpdate(
  onInstalled: (version: string) => void,
): Promise<AutoUpdater | null> {
  const installer = await findInstaller();
  if ("blocked" in installer) {
    console.warn(installer.blocked);
    return null;
  }

  console.log(installer.announcement);

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const schedule = (delay: number) => {
    timer = setTimeout(() => void check(), delay);
    // The host's own heartbeat keeps the process alive, not this.
    timer.unref();
  };

  const check = async () => {
    try {
      const newest = await latestRelease({ minAgeMs: installer.minAgeMs });
      if (stopped) return;
      if (newest && compareVersions(newest.version, VERSION) > 0) {
        console.log(
          t("autoUpdate.installing", { version: newest.version, current: VERSION }),
        );
        const installed = await installer.install(newest);
        if (stopped) return;
        if (compareVersions(installed, VERSION) > 0) {
          console.log(t("autoUpdate.installed", { version: installed }));
          onInstalled(installed);
          return;
        }
        console.log(t("update.brewBehind", { version: newest.version }));
      }
    } catch (e) {
      console.warn(
        t("autoUpdate.failed", { reason: e instanceof Error ? e.message : String(e) }),
      );
    }
    if (!stopped) schedule(between(INTERVAL_MS));
  };

  schedule(between(FIRST_CHECK_MS));

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
