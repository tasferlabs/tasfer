/**
 * Open at login — starts Tasfer, hidden in the tray, when the person signs in
 * to their computer. Event reminders are timed inside the running app, so
 * after a restart none would arrive until it was opened by hand.
 *
 * The OS owns the setting (System Settings on macOS, Task Manager on Windows)
 * and the person can change it there, so it is always read back from the OS and
 * never stored here.
 */

import { app, ipcMain } from "electron";

/**
 * `needs-approval`: macOS has the request but will not honour it until the
 * person allows Tasfer under Login Items. `unsupported`: there is nothing to
 * switch on. Mirrored by the web app's `reminders/openAtLogin.ts`.
 */
export type OpenAtLoginState = "on" | "off" | "needs-approval" | "unsupported";

/** Marks a Windows launch that came from the login item. */
const HIDDEN_ARG = "--hidden";

// Electron has no login items on Linux, and an unpackaged run would register
// the bare Electron binary instead of Tasfer.
function supported(): boolean {
  return (
    app.isPackaged &&
    (process.platform === "darwin" || process.platform === "win32")
  );
}

function readState(): OpenAtLoginState {
  if (!supported()) return "unsupported";
  // Windows matches the entry by its arguments, so ask with the ones we set.
  const item = app.getLoginItemSettings({ args: [HIDDEN_ARG] });
  if (process.platform === "win32") {
    // False when the entry exists but was switched off in Task Manager.
    return item.executableWillLaunchAtLogin ? "on" : "off";
  }
  if (item.status === "requires-approval") return "needs-approval";
  return item.openAtLogin ? "on" : "off";
}

/**
 * Whether this launch is the login item's, so the window should stay hidden.
 * macOS also reports a login launch when it reopens apps after a restart; that
 * one keeps its window unless the person turned this setting on.
 */
export function startedAtLogin(): boolean {
  if (!supported()) return false;
  if (process.platform === "win32") return process.argv.includes(HIDDEN_ARG);
  return app.getLoginItemSettings().wasOpenedAtLogin && readState() === "on";
}

export function registerOpenAtLoginHandlers() {
  ipcMain.handle("openAtLogin:get", () => readState());
  // Answers with the state read back, which is not always the one asked for.
  ipcMain.handle("openAtLogin:set", (_event, enabled: boolean) => {
    if (supported()) {
      app.setLoginItemSettings({
        openAtLogin: enabled === true,
        args: [HIDDEN_ARG],
      });
    }
    return readState();
  });
}
