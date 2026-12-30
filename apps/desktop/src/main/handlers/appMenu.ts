/**
 * The macOS menu bar.
 *
 * The renderer knows what the app can do at any moment, so it describes the
 * menus and sends them here (see web `app/appMenu/model.ts`). This adds the
 * standard Mac items around them and sends back the id of the item that was
 * picked. Until the first description arrives, and whenever the renderer has
 * nothing to offer, the plain standard menus are shown.
 */

import {
  app,
  ipcMain,
  Menu,
  webContents,
  type BrowserWindow,
  type MenuItemConstructorOptions,
} from "electron";
import type { StringKey } from "../strings.generated";

/** One row, mirrored from the web host. */
type AppMenuItem =
  | { role: "cut" | "copy" | "paste" | "pasteAndMatchStyle" | "delete" }
  | {
      id: string;
      label: string;
      enabled: boolean;
      checked?: boolean;
      accelerator?: string;
    }
  | { label: string; submenu: AppMenuItem[] };

type AppMenuSection =
  | "app"
  | "file"
  | "edit"
  | "format"
  | "insert"
  | "view"
  | "go"
  | "help";

type AppMenuModel = Record<AppMenuSection, AppMenuItem[][]>;

const SEPARATOR: MenuItemConstructorOptions = { type: "separator" };

/** Commands that act on whatever is being typed in, by the id the app uses. */
const EDIT_COMMANDS: Record<string, "undo" | "redo" | "selectAll"> = {
  "edit:undo": "undo",
  "edit:redo": "redo",
  "edit:select-all": "selectAll",
};

/** Every command row, submenus included, by id. */
function commandRows(model: AppMenuModel) {
  const rows = new Map<string, Extract<AppMenuItem, { id: string }>>();
  const walk = (items: AppMenuItem[]) => {
    for (const item of items) {
      if ("submenu" in item) walk(item.submenu);
      else if ("id" in item) rows.set(item.id, item);
    }
  };
  for (const groups of Object.values(model)) groups.forEach(walk);
  return rows;
}

/** The model without what can change on a live menu: greying out and ticks. */
function shapeOf(model: AppMenuModel | null): string {
  return JSON.stringify(model, (key, value) =>
    key === "enabled" ? undefined : key === "checked" ? true : value,
  );
}

export function createAppMenu({
  t,
  getWindow,
  isInspectorEnabled,
  toggleInspector,
}: {
  t: (key: StringKey) => string;
  getWindow: () => BrowserWindow | null;
  isInspectorEnabled: () => boolean;
  toggleInspector: () => void;
}) {
  let model: AppMenuModel | null = null;

  const runCommand = (id: string) => {
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    // The developer tools are a page of their own, with its own fields.
    const focused = webContents.getFocusedWebContents();
    const edit = EDIT_COMMANDS[id];
    if (edit && focused && focused !== win.webContents) {
      focused[edit]();
      return;
    }
    win.webContents.send("menu:command", id);
  };

  /** A label to show as it is: Electron drops a lone "&", as in "Home & Work". */
  const literal = (label: string) => label.replaceAll("&", "&&");

  const toItem = (item: AppMenuItem): MenuItemConstructorOptions => {
    if ("role" in item) return { role: item.role };
    if ("submenu" in item) {
      return {
        label: literal(item.label),
        submenu: item.submenu.map(toItem),
      };
    }
    const { id, label, enabled, checked, accelerator } = item;
    return {
      id,
      label: literal(label),
      enabled,
      accelerator,
      type: checked === undefined ? "normal" : "checkbox",
      checked,
      click: (menuItem) => {
        // Electron flips the tick itself. The tick says what the caret is in,
        // so it stays as it was until the app reports the change.
        if (checked !== undefined) {
          const row = model && commandRows(model).get(id);
          menuItem.checked = row?.checked ?? false;
        }
        runCommand(id);
      },
    };
  };

  /** A section's groups, each with a divider after it. */
  const groups = (section: AppMenuSection): MenuItemConstructorOptions[] =>
    (model?.[section] ?? []).flatMap((group) => [
      ...group.map(toItem),
      SEPARATOR,
    ]);

  /** A menu of the app's own, left out while the app has nothing to offer. */
  const ownMenu = (
    section: AppMenuSection,
    label: string,
  ): MenuItemConstructorOptions[] =>
    model ? [{ label, submenu: groups(section) }] : [];

  const build = (): Menu =>
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: "about" },
          SEPARATOR,
          ...groups("app"),
          { role: "services" },
          SEPARATOR,
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          SEPARATOR,
          { role: "quit" },
        ],
      },
      {
        label: t("menu.file"),
        submenu: [...groups("file"), { role: "close" }],
      },
      model
        ? {
            label: t("menu.edit"),
            submenu: [
              ...groups("edit"),
              { label: t("menu.format"), submenu: groups("format") },
            ],
          }
        : { role: "editMenu", label: t("menu.edit") },
      ...ownMenu("insert", t("menu.insert")),
      {
        label: t("menu.view"),
        submenu: [
          ...groups("view"),
          { role: "reload" },
          { role: "forceReload" },
          { role: "toggleDevTools" },
          SEPARATOR,
          {
            id: "show-dev-tools",
            // Distinct from Electron's built-in "Toggle Developer Tools" above —
            // this drives Tasfer's own in-app inspector panel.
            label: t("menu.showInspector"),
            type: "checkbox",
            checked: isInspectorEnabled(),
            click: toggleInspector,
          },
          SEPARATOR,
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          SEPARATOR,
          { role: "togglefullscreen" },
        ],
      },
      ...ownMenu("go", t("menu.go")),
      { role: "windowMenu" },
      // The role is what makes macOS put its search field here, which finds
      // any item in any of these menus.
      { role: "help", label: t("menu.help"), submenu: groups("help") },
    ]);

  const install = () => Menu.setApplicationMenu(build());

  const setModel = (next: AppMenuModel | null) => {
    const sameShape = shapeOf(next) === shapeOf(model);
    model = next;
    const menu = Menu.getApplicationMenu();
    if (!sameShape || !menu || !next) {
      install();
      return;
    }
    // Moving the caret only greys out and ticks items. Changing those on the
    // live menu leaves one the person has open alone.
    for (const [id, row] of commandRows(next)) {
      const item = menu.getMenuItemById(id);
      if (!item) continue;
      item.enabled = row.enabled;
      if (row.checked !== undefined) item.checked = row.checked;
    }
  };

  return {
    /** Build the menu bar in the current language and show it. */
    install,
    registerHandlers: () => {
      ipcMain.handle("menu:set-model", (_event, next: AppMenuModel | null) =>
        setModel(next),
      );
    },
  };
}
