const UNITS = ["kilobyte", "megabyte", "gigabyte", "terabyte"] as const;

/**
 * A size for people to read: "418 MB", "9.4 MB", "1.2 GB". Units step by
 * 1000, as the system settings of phones and Macs do, and nothing is shown
 * smaller than a kB. The number and the unit are written the way `locale`
 * writes them.
 */
export function formatBytes(bytes: number, locale: string): string {
  let value = Math.max(0, bytes) / 1000;
  let unit = 0;
  while (value >= 999.5 && unit < UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: UNITS[unit],
    unitDisplay: "short",
    // One decimal only where it says something: "9.4 MB", but "96 MB".
    maximumFractionDigits: value < 9.95 ? 1 : 0,
  }).format(value);
}
