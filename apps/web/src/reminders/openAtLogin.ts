/**
 * The desktop app's "open at login" setting. Reminders there are timed inside
 * the running app, so this is what keeps them coming after a restart. The OS
 * holds the setting; the desktop shell reads and writes it
 * (`apps/desktop/src/main/handlers/openAtLogin.ts`).
 */

/**
 * `needs-approval`: asked for, but macOS waits for the person to allow it.
 * `unsupported`: not the desktop app, or a system without login items.
 */
export type OpenAtLoginState = "on" | "off" | "needs-approval" | "unsupported";

async function ask(
  channel: string,
  ...args: unknown[]
): Promise<OpenAtLoginState> {
  const bridge = (
    window as {
      tasfer?: { invoke(c: string, ...args: unknown[]): Promise<unknown> };
    }
  ).tasfer;
  if (!bridge) return "unsupported";
  try {
    return (await bridge.invoke(channel, ...args)) as OpenAtLoginState;
  } catch (err) {
    console.warn("[Reminders] open at login unavailable:", err);
    return "unsupported";
  }
}

export function getOpenAtLogin(): Promise<OpenAtLoginState> {
  return ask("openAtLogin:get");
}

/** Resolves to the state the OS ended up in, which may not be the one asked. */
export function setOpenAtLogin(enabled: boolean): Promise<OpenAtLoginState> {
  return ask("openAtLogin:set", enabled);
}
