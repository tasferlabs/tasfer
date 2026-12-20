// Generates the iOS Info.plist permission strings from the SAME i18next locale
// files the web app uses (public/app/locales/<lng>/translation.json).
//
// Why this exists: iOS shows the NS*UsageDescription strings verbatim in its
// system permission dialogs — native text the WebView never draws, so it cannot
// come from i18next at runtime. To keep those in the one translation store
// (instead of hand-maintaining English-only text in Info.plist), this script
// treats them as a DERIVED artifact: it writes an InfoPlist.xcstrings String
// Catalog with every locale, and rewrites the base Info.plist values from the
// source locale so the plist can't drift from translation.json.
//
// A String Catalog is a single file (like Assets.xcassets), so once it is
// registered in project.pbxproj — file ref + Resources build phase — locale
// entries can be regenerated from the supported locale list below.
//
// Source of truth for *which* Info.plist keys are localized is the IOS_INFOPLIST
// map below; each maps an Info.plist key to a translation key that must exist in
// the source locale, or this script throws. Localized values fall back to the
// source locale per key, matching i18next's `fallbackLng: "en"`.
//
// The Settings.bundle page (Settings → Tasfer) is localized the same way, via
// SETTINGS_BUNDLE below. Its Root.plist declares `StringsTable = Root`, so iOS
// looks each label up in Settings.bundle/<lng>.lproj/Root.strings — files that
// did not exist, which is why that page was permanently English. Root.plist
// holds SYMBOLIC keys rather than English text, so rewording the English copy
// changes only the generated .strings and can never desync the two.
//
// Settings.bundle is referenced in project.pbxproj as a wrapper (copied into
// Resources whole), so adding .lproj folders inside it needs no Xcode-project
// edits — same property the String Catalog relies on.
//
// The widget extension (apps/ios/App/TasferWidgets) draws native text too, so
// its strings are derived the same way: WIDGET_STRINGS below becomes the
// extension's Localizable.xcstrings. Unlike InfoPlist.xcstrings that catalog
// is tracked: the widget target is built before the App target's run-script
// phase, so on a fresh clone it has to exist already. A build from the Xcode
// app re-saves it: with compiler string extraction off, Xcode scans the Swift
// source itself and syncs the catalog with what it finds. So the catalog is
// written in Xcode's own layout (see xcodeJson) and every key the Swift code
// uses is one Xcode's scan can read in full, which makes that re-save a no-op.
//
// Run via `npm run gen:ios-strings`. Also run by scripts/build-and-sync.sh —
// the Xcode run-script phase every real iOS build (including CI releases) goes
// through — and by the cap:sync convenience scripts.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "..");
const repoRoot = resolve(webRoot, "..", "..");

const LOCALES_DIR = join(webRoot, "public", "app", "locales");
const IOS_APP_DIR = join(repoRoot, "apps", "ios", "App", "App");
const CATALOG = join(IOS_APP_DIR, "InfoPlist.xcstrings");
const INFO_PLIST = join(IOS_APP_DIR, "Info.plist");
const SETTINGS_BUNDLE_DIR = join(IOS_APP_DIR, "Settings.bundle");
const WIDGET_CATALOG = join(
  repoRoot,
  "apps",
  "ios",
  "App",
  "TasferWidgets",
  "Localizable.xcstrings",
);

// Info.plist key -> translation key. Adding a localized Info.plist string means
// adding an entry here and the key to translation.json.
const IOS_INFOPLIST = {
  // Keep the home-screen label sourced from the translation catalog along with
  // the other native strings.
  CFBundleDisplayName: "brand.name",
  NSCameraUsageDescription: "native.cameraUsageDescription",
  NSPhotoLibraryUsageDescription: "native.photoLibraryUsageDescription",
};

// Root.strings key -> translation key. The Root.strings key is the symbolic name
// used verbatim in Settings.bundle/Root.plist (as Title / FooterText).
const SETTINGS_BUNDLE = {
  DEVELOPER_GROUP_TITLE: "menu.developer",
  DEVELOPER_GROUP_FOOTER: "settings.devTools.description",
  SHOW_INSPECTOR_TITLE: "menu.showInspector",
};

// The widget extension's strings: the key its Swift code looks up -> the
// translation key it comes from. `args` lists the i18next placeholders in the
// order the Swift code passes them; `plural` names the count placeholder of a
// key with `_one` / `_other` (and, per language, `_zero` / `_two` / `_few` /
// `_many`) forms, which Swift looks up as "<key> %lld".
const WIDGET_STRINGS = [
  { name: "widget.agenda.name", key: "widget.agenda.name" },
  { name: "widget.agenda.description", key: "widget.agenda.description" },
  { name: "widget.capture.name", key: "widget.capture.name" },
  { name: "widget.capture.description", key: "widget.capture.description" },
  { name: "widget.today", key: "common.today" },
  { name: "widget.tomorrow", key: "widget.tomorrow" },
  { name: "widget.later", key: "common.later" },
  { name: "widget.now", key: "widget.now" },
  { name: "widget.startsIn", key: "widget.startsIn", args: ["duration"] },
  { name: "widget.allDay", key: "calendar.allDay" },
  { name: "widget.task", key: "calendar.task" },
  { name: "widget.moreToday", key: "widget.moreToday", plural: "count" },
  { name: "widget.todayCount", key: "widget.todayCount" },
  { name: "widget.empty", key: "widget.empty" },
  { name: "widget.emptyHint", key: "widget.emptyHint" },
  { name: "widget.openApp", key: "widget.openApp" },
  { name: "widget.newPage", key: "page.newPage" },
  { name: "widget.newEvent", key: "widget.newEvent" },
  { name: "widget.inline", key: "widget.inline", args: ["title", "time"] },
];

const PLURAL_FORMS = ["zero", "one", "two", "few", "many", "other"];

// Locales to emit. The first is the catalog's source language and the per-key
// fallback for every other locale.
const LOCALES = ["en"];
const SOURCE_LNG = LOCALES[0];

function loadLocale(lng) {
  return JSON.parse(
    readFileSync(join(LOCALES_DIR, lng, "translation.json"), "utf8"),
  );
}

function escapeXml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// Build the String Catalog object with keys sorted for a stable diff.
function buildCatalog(tables) {
  const base = tables[SOURCE_LNG];
  const strings = {};
  for (const plistKey of Object.keys(IOS_INFOPLIST).sort()) {
    const key = IOS_INFOPLIST[plistKey];
    const localizations = {};
    for (const lng of LOCALES) {
      const table = tables[lng];
      const value = typeof table[key] === "string" ? table[key] : base[key];
      if (lng !== SOURCE_LNG && typeof table[key] !== "string") {
        console.warn(
          `gen-ios-strings: ${lng} missing "${key}", ` +
            `falling back to ${SOURCE_LNG} for ${plistKey}.`,
        );
      }
      localizations[lng] = {
        stringUnit: { state: "translated", value },
      };
    }
    strings[plistKey] = { extractionState: "manual", localizations };
  }
  return { sourceLanguage: SOURCE_LNG, strings, version: "1.0" };
}

// An i18next value as a printf format: `{{name}}` (and `{{name, format}}`)
// becomes the placeholder for that argument, and a literal % is doubled.
function toFormat(value, args, plural) {
  const escaped = value.replace(/%/g, "%%");
  return escaped.replace(/{{\s*([\w.]+)\s*(?:,[^}]*)?}}/g, (whole, name) => {
    if (name === plural) return "%lld";
    const index = args.indexOf(name);
    if (index === -1) {
      throw new Error(`gen-ios-strings: "${value}" uses {{${name}}}, which its WIDGET_STRINGS entry does not list.`);
    }
    return args.length === 1 ? "%@" : `%${index + 1}$@`;
  });
}

function buildWidgetCatalog(tables) {
  const base = tables[SOURCE_LNG];
  const unit = (value) => ({ stringUnit: { state: "translated", value } });
  const strings = {};
  for (const { name, key, args = [], plural } of WIDGET_STRINGS) {
    const localizations = {};
    for (const lng of LOCALES) {
      const table = tables[lng];
      if (plural) {
        // A language's own forms, or the source language's when it has none.
        const from = typeof table[`${key}_other`] === "string" ? table : base;
        const forms = {};
        for (const form of PLURAL_FORMS) {
          const value = from[`${key}_${form}`];
          if (typeof value === "string") forms[form] = unit(toFormat(value, args, plural));
        }
        localizations[lng] = { variations: { plural: forms } };
      } else {
        const value = typeof table[key] === "string" ? table[key] : base[key];
        localizations[lng] = unit(toFormat(value, args));
      }
    }
    strings[plural ? `${name} %lld` : name] = {
      extractionState: "manual",
      localizations,
    };
  }
  const sorted = Object.fromEntries(
    Object.keys(strings)
      .sort()
      .map((k) => [k, strings[k]]),
  );
  return { sourceLanguage: SOURCE_LNG, strings: sorted, version: "1.0" };
}

// JSON the way Xcode saves a String Catalog: `"key" : value`, an empty object
// or array spread over three lines, and no newline at the end. Matching it
// byte for byte keeps the tracked widget catalog clean after Xcode re-saves it.
function xcodeJson(value, indent = "") {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const inner = indent + "  ";
  const isArray = Array.isArray(value);
  const [open, close] = isArray ? "[]" : "{}";
  const items = isArray
    ? value.map((item) => inner + xcodeJson(item, inner))
    : Object.keys(value).map(
        (key) => `${inner}${JSON.stringify(key)} : ${xcodeJson(value[key], inner)}`,
      );
  if (items.length === 0) return `${open}\n\n${indent}${close}`;
  return `${open}\n${items.join(",\n")}\n${indent}${close}`;
}

// Skip the write when content is unchanged: this runs on every native build
// (build-and-sync.sh), and a fresh mtime would re-trigger Xcode's plist and
// resource processing each time.
function writeIfChanged(path, content) {
  try {
    if (readFileSync(path, "utf8") === content) return;
  } catch {
    // Missing file — write it.
  }
  writeFileSync(path, content);
}

// Escape a string for a .strings value: backslashes and quotes are the
// delimiters, and a literal newline would terminate the entry.
function escapeStrings(value) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n");
}

// Settings.bundle/<lng>.lproj/Root.strings for every locale, including the
// source one — Root.plist carries symbolic keys, so without an `en` table iOS
// would render those keys verbatim.
function writeSettingsBundleStrings(tables) {
  const base = tables[SOURCE_LNG];
  for (const lng of LOCALES) {
    const table = tables[lng];
    const body = Object.entries(SETTINGS_BUNDLE)
      .map(([stringsKey, key]) => {
        const value = typeof table[key] === "string" ? table[key] : base[key];
        if (lng !== SOURCE_LNG && typeof table[key] !== "string") {
          console.warn(
            `gen-ios-strings: ${lng} missing "${key}", ` +
              `falling back to ${SOURCE_LNG} for ${stringsKey}.`,
          );
        }
        return `"${stringsKey}" = "${escapeStrings(value)}";`;
      })
      .join("\n");

    const dir = join(SETTINGS_BUNDLE_DIR, `${lng}.lproj`);
    mkdirSync(dir, { recursive: true });
    writeIfChanged(
      join(dir, "Root.strings"),
      `/* DO NOT EDIT. Generated by scripts/gen-ios-strings.mjs from\n` +
        `   public/app/locales/${lng}/translation.json.\n` +
        `   Run \`npm run gen:ios-strings\`. */\n\n${body}\n`,
    );
  }
}

// Rewrite the base Info.plist value for each localized key from the source
// locale, so the plist fallback can never drift from translation.json.
function syncInfoPlist(base) {
  let plist = readFileSync(INFO_PLIST, "utf8");
  for (const plistKey of Object.keys(IOS_INFOPLIST)) {
    const value = escapeXml(base[IOS_INFOPLIST[plistKey]]);
    const re = new RegExp(
      `(<key>${plistKey}</key>\\s*<string>)([^<]*)(</string>)`,
    );
    if (!re.test(plist)) {
      throw new Error(
        `Info.plist has no <string> for <key>${plistKey}</key>. ` +
          `Add the key to Info.plist, or remove it from IOS_INFOPLIST.`,
      );
    }
    plist = plist.replace(re, `$1${value}$3`);
  }
  writeIfChanged(INFO_PLIST, plist);
}

function main() {
  const tables = Object.fromEntries(LOCALES.map((lng) => [lng, loadLocale(lng)]));
  const base = tables[SOURCE_LNG];

  const missing = [
    ...Object.entries(IOS_INFOPLIST),
    ...Object.entries(SETTINGS_BUNDLE),
    ...WIDGET_STRINGS.map(({ name, key, plural }) => [
      name,
      plural ? `${key}_other` : key,
    ]),
  ].filter(([, key]) => typeof base[key] !== "string");
  if (missing.length > 0) {
    throw new Error(
      `Translation key(s) missing from ${SOURCE_LNG}/translation.json for ` +
        `gen-ios-strings.mjs:\n` +
        missing.map(([plistKey, key]) => `  - ${plistKey} -> ${key}`).join("\n"),
    );
  }

  writeIfChanged(CATALOG, JSON.stringify(buildCatalog(tables), null, 2) + "\n");
  syncInfoPlist(base);
  writeSettingsBundleStrings(tables);
  writeIfChanged(WIDGET_CATALOG, xcodeJson(buildWidgetCatalog(tables)));

  console.log(
    `gen-ios-strings: wrote ${Object.keys(IOS_INFOPLIST).length} key(s) x ` +
      `${LOCALES.length} locale(s) to InfoPlist.xcstrings and synced Info.plist.`,
  );
  console.log(
    `gen-ios-strings: wrote ${Object.keys(SETTINGS_BUNDLE).length} key(s) x ` +
      `${LOCALES.length} locale(s) to Settings.bundle/<lng>.lproj/Root.strings.`,
  );
  console.log(
    `gen-ios-strings: wrote ${WIDGET_STRINGS.length} key(s) x ` +
      `${LOCALES.length} locale(s) to TasferWidgets/Localizable.xcstrings.`,
  );
}

main();
