/**
 * System-drawn controls: menus, alerts, the date/time picker and (as a
 * prototype) bottom sheets.
 *
 * A native shell that can draw one of these adds the matching method to
 * `window.TasferBridge.ui`. A missing method means "not here": every helper
 * below then returns null and the caller keeps its own web UI. That is the
 * whole platform check, so browsers, desktop and a shell that has not built a
 * control yet all behave as before.
 *
 * The shapes are plain JSON and name nothing iOS-only except `icon` (an SF
 * Symbol name, the same convention as `NativeMenuItem` in platform/bridge.ts),
 * so Android can add the same three methods to its bridge:
 * `showMenu` → PopupMenu, `showAlert` → MaterialAlertDialog,
 * `pickDateTime` → MaterialDatePicker / MaterialTimePicker.
 *
 * All text is translated by the caller; the shell holds no strings.
 */

import { getBridge } from "@/platform/bridge";

/** A rectangle in viewport CSS pixels. */
export interface NativeAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One row the person can pick. */
export interface NativeMenuAction {
  type: "action";
  /** Echoed back when the row is picked. */
  id: string;
  title: string;
  /** Smaller grey text under the title. */
  subtitle?: string;
  /** SF Symbol name (iOS). */
  icon?: string;
  /** `#RRGGBB`: draw a colour dot instead of an icon. */
  color?: string;
  enabled?: boolean;
  /** Red. */
  destructive?: boolean;
  /** Checkmark, for radio and checkbox rows. */
  checked?: boolean;
}

/**
 * Rows shown together inside the menu, set apart by separators.
 * `row` lays them side by side as icon tiles; `palette` as a strip of dots.
 */
export interface NativeMenuGroup {
  type: "group";
  layout: "section" | "row" | "palette";
  title?: string;
  children: NativeMenuElement[];
}

/** A row that opens a second menu. */
export interface NativeMenuSubmenu {
  type: "submenu";
  title: string;
  subtitle?: string;
  icon?: string;
  children: NativeMenuElement[];
}

export type NativeMenuElement =
  | NativeMenuAction
  | NativeMenuGroup
  | NativeMenuSubmenu;

export interface NativeAlertButton {
  id: string;
  title: string;
  role?: "default" | "cancel" | "destructive";
  /** The bold button, which Return picks on a hardware keyboard. */
  preferred?: boolean;
}

/** A wall-clock moment. No time zone: the caller owns that. */
export interface NativeDateTimeParts {
  year: number;
  /** 1–12. */
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export interface NativeDateTimeRequest {
  mode: "date" | "time" | "datetime";
  value?: NativeDateTimeParts | null;
  min?: NativeDateTimeParts | null;
  max?: NativeDateTimeParts | null;
  /** BCP-47 tag of the app's language. */
  locale: string;
  /** Unicode calendar name, e.g. "gregory" (default) or "islamic-umalqura". */
  calendar?: string;
  /** 0 = Sunday … 6 = Saturday. Default: the locale's. */
  firstWeekday?: number;
  /** Default: the locale's. */
  hourCycle?: "h12" | "h23";
  title?: string;
  doneTitle: string;
  cancelTitle: string;
  /** `#RRGGBB` accent for the selected day. */
  tint?: string;
}

/** How a system sheet should look and behave. */
export interface NativeSheetOptions {
  /** Names one opening; the same on every call about it. */
  token: string;
  /** Height of the content in CSS pixels, without the home-indicator inset. */
  height?: number;
  /** Full height, for content with no height of its own. */
  tall?: boolean;
  /** Work is running: a swipe must not hide the sheet. */
  locked?: boolean;
  /** `#RRGGBB` behind the content. */
  background?: string;
  /** Corner radius in CSS pixels. */
  cornerRadius?: number;
}

/**
 * A system bottom sheet that the page fills. The page draws into a blank
 * window it opens between `arm` and `present`; see `useNativeSheet`.
 */
export interface NativeSheetBridge {
  /** The next `window.open("")` becomes a sheet. False: no sheet right now. */
  arm(req: NativeSheetOptions): Promise<boolean>;
  /**
   * Show the armed sheet. Resolves when it is gone: "user" when the person
   * swiped it away, "closed" after `dismiss`, "failed" when it never showed.
   */
  present(req: NativeSheetOptions): Promise<"user" | "closed" | "failed">;
  /** Change the height or the lock of the sheet on screen. */
  update(req: NativeSheetOptions): Promise<void>;
  /** Slide the sheet away, or drop an `arm` that was not used. */
  dismiss(req: { token: string }): Promise<void>;
}

/** What a shell may add under `window.TasferBridge.ui`. */
export interface NativeUiBridge {
  /** Resolves with the picked action's id, or null when dismissed. */
  showMenu?(req: {
    model: NativeMenuElement[];
    anchor: NativeAnchor;
  }): Promise<string | null>;
  /** Resolves with the tapped button's id. */
  showAlert?(req: {
    title?: string;
    message?: string;
    buttons: NativeAlertButton[];
  }): Promise<string | null>;
  /** Resolves with the chosen moment, or null when cancelled. */
  pickDateTime?(req: NativeDateTimeRequest): Promise<NativeDateTimeParts | null>;
  /** System bottom sheets. */
  sheet?: NativeSheetBridge;
}

/** Set `localStorage["tasfer.nativeUi"] = "off"` to compare with the web UI. */
const SWITCH_KEY = "tasfer.nativeUi";

/** The shell's system controls, or null in a browser, on desktop, or when off. */
export function getNativeUi(): NativeUiBridge | null {
  const ui = (getBridge() as { ui?: NativeUiBridge } | null)?.ui;
  if (!ui) return null;
  try {
    if (window.localStorage.getItem(SWITCH_KEY) === "off") return null;
  } catch {
    // No storage: the controls stay on.
  }
  return ui;
}

/** True when menus are drawn by the system. */
export function hasNativeMenus(): boolean {
  return !!getNativeUi()?.showMenu;
}

/** Set `localStorage["tasfer.nativeSheet"] = "off"` to get the web drawer back. */
const SHEET_SWITCH_KEY = "tasfer.nativeSheet";

/** The shell's system sheet, or null where there is none or it is off. */
export function getNativeSheet(): NativeSheetBridge | null {
  const sheet = getNativeUi()?.sheet;
  if (!sheet) return null;
  try {
    if (window.localStorage.getItem(SHEET_SWITCH_KEY) === "off") return null;
  } catch {
    // No storage: the sheet stays on.
  }
  return sheet;
}

/** True when the system date/time picker is there. */
export function hasNativeDateTimePicker(): boolean {
  return !!getNativeUi()?.pickDateTime;
}

/**
 * Ask a yes/no question in a system alert.
 *
 * Returns null — not a promise — when there is no system alert, so a caller
 * can fall through to its own dialog:
 *
 *   const native = nativeConfirm({ … });
 *   if (native) return native;
 */
export function nativeConfirm(options: {
  title: string;
  message?: string;
  confirmTitle: string;
  cancelTitle: string;
  /** Draw the confirm button red. */
  destructive?: boolean;
}): Promise<boolean> | null {
  const ui = getNativeUi();
  if (!ui?.showAlert) return null;
  return ui
    .showAlert({
      title: options.title,
      message: options.message,
      buttons: [
        { id: "cancel", title: options.cancelTitle, role: "cancel" },
        {
          id: "confirm",
          title: options.confirmTitle,
          role: options.destructive ? "destructive" : "default",
          preferred: !options.destructive,
        },
      ],
    })
    .then((id) => id === "confirm");
}

/**
 * Show a system alert with any buttons; resolves with the tapped button's id.
 * Returns null when there is no system alert.
 */
export function nativeAlert(options: {
  title?: string;
  message?: string;
  buttons: NativeAlertButton[];
}): Promise<string | null> | null {
  const ui = getNativeUi();
  if (!ui?.showAlert) return null;
  return ui.showAlert(options);
}

/**
 * Open the system date/time picker; resolves with the chosen moment, or null
 * when cancelled. Returns null — not a promise — when there is no system
 * picker.
 */
export function pickNativeDateTime(
  request: NativeDateTimeRequest,
): Promise<NativeDateTimeParts | null> | null {
  const ui = getNativeUi();
  if (!ui?.pickDateTime) return null;
  return ui.pickDateTime(request);
}
