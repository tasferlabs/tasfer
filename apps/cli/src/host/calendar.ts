/**
 * `tasfer calendar` — write the calendar this host holds to an `.ics` file,
 * and `tasfer host --calendar`, which keeps that file up to date.
 *
 * A file and not a feed: calendar apps and scripts on this machine can read it,
 * and nothing has to listen on a port or guard a secret address for them.
 */

import {
  closeSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { DateTime } from "luxon";

import { buildICalendar } from "@/lib/icalendar";
import type { Engine } from "@/platform/engine";
import { CliError } from "../cli/args";
import { t } from "../cli/messages";
import { openHost, type HostOptions } from "./runtime";

/** `dateTimeTimezone` in the app's `OWN_PREF_KEYS`. */
const TIMEZONE_PREF = "dateTime.timezone";

/** A sync brings changes in bursts; one write covers what arrives this close. */
const SETTLE_MS = 2_000;

/** How long until a write that failed is tried again. */
const RETRY_MS = 60_000;

/** In the first lines of every file `buildICalendar` makes. */
const OUR_MARK = "PRODID:-//Tasfer//";
const HEAD_BYTES = 256;

/**
 * The zone the person sees their calendar in: the one they picked in the app,
 * which reaches this host like every preference, or else this machine's.
 */
async function calendarTimezone(engine: Engine): Promise<string> {
  const chosen = (await engine.prefs.getAll())[TIMEZONE_PREF];
  if (typeof chosen === "string" && chosen !== "system") {
    if (DateTime.local().setZone(chosen).isValid) return chosen;
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

interface CalendarText {
  text: string;
  entries: number;
}

/** Null while this host holds no spaces, so an empty host erases nothing. */
async function calendarText(engine: Engine): Promise<CalendarText | null> {
  if ((await engine.spaces.list()).length === 0) return null;
  const entries = await engine.pages.calendarSource();
  const text = buildICalendar(entries, {
    name: t("calendar.name"),
    untitled: t("calendar.untitled"),
    timezone: await calendarTimezone(engine),
  });
  return { text, entries: entries.length };
}

/** Follows a link, so the file it points at is replaced and not the link. */
function realTarget(file: string): string {
  try {
    return realpathSync(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return resolve(file);
    throw e;
  }
}

/**
 * Refuse to replace anything but a file of ours. Another app's calendar may be
 * the only copy of what is in it, and a mistyped path is not a yes.
 */
function checkTarget(file: string): void {
  const stat = statSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isFile()) throw new CliError("calendar.notAFile", { path: file });
  if (stat.size === 0) return;
  const head = Buffer.alloc(HEAD_BYTES);
  const fd = openSync(file, "r");
  let read: number;
  try {
    read = readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  const start = head.toString("latin1", 0, read);
  if (!start.startsWith("BEGIN:VCALENDAR") || !start.includes(OUR_MARK)) {
    throw new CliError("calendar.notOurs", { path: file });
  }
}

/**
 * Write the file in one step, so a reader never finds half of one, and leave it
 * alone when it already says the same. Returns whether it wrote.
 */
function writeCalendar(file: string, text: string): boolean {
  const target = realTarget(file);
  checkTarget(target);
  const stat = statSync(target, { throwIfNoEntry: false });
  if (stat && readFileSync(target, "utf8") === text) return false;

  const temp = join(dirname(target), `.${basename(target)}.${process.pid}.tmp`);
  try {
    writeFileSync(temp, text, { mode: stat ? stat.mode & 0o777 : 0o666 });
    renameSync(temp, target);
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
  return true;
}

function writeFailure(file: string, e: unknown): CliError {
  if (e instanceof CliError) return e;
  return new CliError("calendar.failed", {
    path: file,
    // Without the ", open '…'" of a system error: that names our temporary file.
    reason: (e instanceof Error ? e.message : String(e)).replace(
      /, \w+ '.*$/s,
      "",
    ),
  });
}

// =============================================================================
// tasfer calendar
// =============================================================================

export async function exportCalendar(
  hostOptions: HostOptions,
  out: string | undefined,
): Promise<number> {
  if (!out) throw new CliError("calendar.needFile");
  const file = resolve(out);
  const host = await openHost(hostOptions);
  try {
    const calendar = await calendarText(host.engine);
    if (!calendar) throw new CliError("export.nothingToExport");
    writeCalendar(file, calendar.text);
    console.log(
      t("calendar.done", {
        path: file,
        entries: t("calendar.entryCount", { count: calendar.entries }),
      }),
    );
    return 0;
  } catch (e) {
    throw writeFailure(file, e);
  } finally {
    await host.close();
  }
}

// =============================================================================
// tasfer host --calendar
// =============================================================================

export interface CalendarFile {
  /** Write what is still waiting, then stop following changes. */
  stop(): Promise<void>;
}

/**
 * Write the file now and after every change. Never throws: syncing is what the
 * host is for, and a calendar file it cannot write (a disk that is not mounted,
 * a path that names something else) must not stop it. The failure is reported
 * once and tried again.
 */
export async function keepCalendarFile(
  engine: Engine,
  out: string,
): Promise<CalendarFile> {
  const file = resolve(out);

  let timer: NodeJS.Timeout | null = null;
  let due = 0;
  let running: Promise<void> = Promise.resolve();
  let stopped = false;
  let lastFailure: string | null = null;

  const write = async (): Promise<void> => {
    try {
      const calendar = await calendarText(engine);
      if (calendar) writeCalendar(file, calendar.text);
      lastFailure = null;
    } catch (e) {
      const { message } = writeFailure(file, e);
      if (message !== lastFailure) console.warn(message);
      lastFailure = message;
      schedule(RETRY_MS);
    }
  };
  /** One write at a time, in the order they were asked for. */
  const enqueue = (): Promise<void> => (running = running.then(write));

  const schedule = (delay: number): void => {
    if (stopped) return;
    // Only ever brought forward: putting it off with every change would mean
    // no write until the end of a long first sync.
    if (timer && due <= Date.now() + delay) return;
    if (timer) clearTimeout(timer);
    due = Date.now() + delay;
    timer = setTimeout(() => {
      timer = null;
      void enqueue();
    }, delay);
  };
  const changed = () => schedule(SETTLE_MS);

  const unsubscribeSpaces = engine.spaces.onChange(changed);
  const unsubscribePrefs = engine.prefs.onChange((keys) => {
    if (TIMEZONE_PREF in keys) changed();
  });

  console.log(t("calendar.keeping", { path: file }));
  await enqueue();

  return {
    async stop() {
      stopped = true;
      unsubscribeSpaces();
      unsubscribePrefs();
      const waiting = timer !== null;
      if (timer) clearTimeout(timer);
      timer = null;
      await (waiting ? enqueue() : running);
    },
  };
}
