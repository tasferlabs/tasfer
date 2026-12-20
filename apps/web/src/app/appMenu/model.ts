/**
 * The Mac menu bar's contents, worked out from what the app can do right now.
 *
 * The menu is drawn by macOS from a template only the Electron main process can
 * set, and that process knows nothing about pages, spaces or the editor. So the
 * app describes the menu here and sends it over (see `useAppMenu`); the main
 * process adds the standard Mac items around it and sends back the id of the
 * item that was picked (see `apps/desktop/src/main/handlers/appMenu.ts`).
 *
 * App-wide commands are the command palette's own actions, so the two always
 * offer the same things and run the same code. What cannot run right now is
 * greyed out rather than removed, so the menus keep their shape and the search
 * field in the Help menu still finds it.
 */

import type { TFunction } from "i18next";
import {
  FORMAT_BLOCK_TYPES,
  type EditorMenuState,
  type FormatBlockType,
  type FormatMark,
  type InsertBlockType,
} from "./editorMenu";

/** Standard items macOS names and runs itself. */
export type AppMenuRole =
  | "cut"
  | "copy"
  | "paste"
  | "pasteAndMatchStyle"
  | "delete";

/** One row, as sent to the main process. Keep in step with its copy there. */
export type AppMenuItem =
  | { role: AppMenuRole }
  | {
      id: string;
      label: string;
      enabled: boolean;
      /** Set on an item that is ticked while it is on. */
      checked?: boolean;
      /** The shortcut, in Electron's spelling. */
      accelerator?: string;
    }
  | { label: string; submenu: AppMenuItem[] };

/** Rows that sit together, with a divider between one group and the next. */
export type AppMenuGroup = AppMenuItem[];

export interface AppMenuModel {
  app: AppMenuGroup[];
  file: AppMenuGroup[];
  edit: AppMenuGroup[];
  format: AppMenuGroup[];
  insert: AppMenuGroup[];
  view: AppMenuGroup[];
  go: AppMenuGroup[];
  help: AppMenuGroup[];
}

/** The part of a command palette action the menu needs. */
export interface MenuAction {
  id: string;
  label: string;
}

/** Ids of the commands that are not palette actions. */
export const MENU_COMMANDS = {
  undo: "edit:undo",
  redo: "edit:redo",
  copyMarkdown: "edit:copy-markdown",
  selectAll: "edit:select-all",
  link: "format:link",
  indent: "format:indent",
  outdent: "format:outdent",
  search: "go:search",
  back: "go:back",
  forward: "go:forward",
  docs: "help:docs",
  reportIssue: "help:report-issue",
} as const;

export const MARK_COMMAND_PREFIX = "format:mark:";
export const BLOCK_COMMAND_PREFIX = "format:block:";
export const INSERT_COMMAND_PREFIX = "insert:";

const INVITE_PREFIX = "invite-members:";
/** Makes a page in the space whose id follows. */
export const NEW_PAGE_IN_PREFIX = "new-page:";

export function buildAppMenuModel({
  t,
  actions,
  editor,
  blocked,
}: {
  t: TFunction;
  actions: readonly MenuAction[];
  /** The focused page editor's state, or `null` when there is none. */
  editor: EditorMenuState | null;
  /** A dialog is open: nothing behind it can be run until it closes. */
  blocked: boolean;
}): AppMenuModel {
  const byId = new Map(actions.map((action) => [action.id, action]));

  /** The label of an item that opens a dialog, with the Mac's "…" after it. */
  const opens = (label: string) =>
    t("menu.opensDialog", "{{label}}…", {
      label,
      interpolation: { escapeValue: false },
    });

  /** A palette action. Greyed out while the palette does not offer it. */
  const action = (
    id: string,
    label: string,
    accelerator?: string,
  ): AppMenuItem => ({
    id,
    label,
    enabled: !blocked && byId.has(id),
    accelerator,
  });

  /** A palette action whose label says what it would do ("Hide Sidebar"). */
  const toggle = (
    id: string,
    fallback: string,
    accelerator?: string,
  ): AppMenuItem => action(id, byId.get(id)?.label ?? fallback, accelerator);

  const command = (
    id: string,
    label: string,
    accelerator?: string,
    enabled = true,
  ): AppMenuItem => ({ id, label, enabled: enabled && !blocked, accelerator });

  // Only one space can be invited to: a plain row. Several: a submenu, where
  // each row names its space.
  const inviteLabel = t("palette.inviteMembers", "Invite Members");
  const invites = actions.filter((a) => a.id.startsWith(INVITE_PREFIX));
  const invite: AppMenuItem =
    invites.length > 1
      ? {
          label: inviteLabel,
          submenu: invites.map((a) => action(a.id, opens(a.label))),
        }
      : action(invites[0]?.id ?? INVITE_PREFIX, opens(inviteLabel));

  // The same for a new page.
  const newPageLabel = t("page.newPageTitle", "New Page");
  const newPages = actions.filter((a) => a.id.startsWith(NEW_PAGE_IN_PREFIX));
  const newPage: AppMenuItem =
    newPages.length > 1
      ? {
          label: newPageLabel,
          submenu: newPages.map((a) => action(a.id, a.label)),
        }
      : action("new-page", newPageLabel);

  const editable = editor?.editable ?? false;

  const mark = (
    name: FormatMark,
    label: string,
    accelerator?: string,
  ): AppMenuItem => ({
    id: MARK_COMMAND_PREFIX + name,
    label,
    enabled:
      !blocked && editable && !!editor?.availableMarks.includes(name),
    checked: editor?.activeMarks.includes(name) ?? false,
    accelerator,
  });

  const blockLabels: Record<FormatBlockType, string> = {
    paragraph: t("common.text", "Text"),
    heading1: t("blocks.heading1", "Heading 1"),
    heading2: t("blocks.heading2", "Heading 2"),
    heading3: t("blocks.heading3", "Heading 3"),
    bullet_list: t("blocks.bulletList", "Bullet List"),
    numbered_list: t("blocks.numberedList", "Numbered List"),
    todo_list: t("blocks.todoList", "To-do List"),
    quote: t("blocks.quote", "Quote"),
  };
  const block = (type: FormatBlockType): AppMenuItem => ({
    id: BLOCK_COMMAND_PREFIX + type,
    label: blockLabels[type],
    enabled: !blocked && editable && !!editor?.canChangeBlock,
    checked: editor?.blockType === type,
  });

  const insert = (type: InsertBlockType, label: string): AppMenuItem =>
    command(
      INSERT_COMMAND_PREFIX + type,
      label,
      undefined,
      editable && editor?.blockType != null,
    );

  return {
    app: [
      [action("check-updates", t("update.checkForUpdates", "Check for Updates"))],
      [action("settings", t("menu.settings", "Settings…"), "Cmd+,")],
    ],
    file: [
      [
        newPage,
        action("new-space", opens(t("palette.newSpace", "New Space"))),
      ],
      [
        action(
          "this-page:rename",
          opens(t("palette.renamePage", "Rename Page")),
        ),
        action("this-page:move", opens(t("palette.movePage", "Move Page"))),
        action(
          "this-page:version-history",
          opens(t("palette.versionHistory", "Version History")),
        ),
        // Archives at once, so no "…".
        action("this-page:archive", t("page.archivePage", "Archive Page")),
      ],
      [
        action("import", opens(t("palette.importPages", "Import Pages"))),
        action(
          "this-page:export",
          opens(t("palette.exportPage", "Export Page")),
        ),
        action(
          "export-all",
          opens(t("palette.exportAllPages", "Export All Pages")),
        ),
      ],
      [
        invite,
        action("link-device", opens(t("palette.linkDevice", "Link a Device"))),
      ],
    ],
    edit: [
      // Not blocked by a dialog, like the standard items: they work on
      // whichever field is being typed in.
      [
        {
          id: MENU_COMMANDS.undo,
          label: t("editor.undo", "Undo"),
          enabled: true,
          accelerator: "Cmd+Z",
        },
        {
          id: MENU_COMMANDS.redo,
          label: t("editor.redo", "Redo"),
          enabled: true,
          accelerator: "Cmd+Shift+Z",
        },
      ],
      [
        { role: "cut" },
        { role: "copy" },
        command(
          MENU_COMMANDS.copyMarkdown,
          t("contextMenu.copyAsMarkdown", "Copy as Markdown"),
          "Cmd+Shift+C",
          !!editor?.hasSelection,
        ),
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        {
          id: MENU_COMMANDS.selectAll,
          label: t("contextMenu.selectAll", "Select All"),
          enabled: true,
          accelerator: "Cmd+A",
        },
      ],
      [
        action(
          "this-page:find",
          opens(t("palette.findInPage", "Find in Page")),
          "Cmd+F",
        ),
      ],
      [
        toggle(
          "toggle-spellcheck",
          t("settings.spelling.turnOn", "Turn On Spell Check"),
        ),
      ],
    ],
    format: [
      [
        mark("strong", t("contextMenu.bold", "Bold"), "Cmd+B"),
        mark("emphasis", t("contextMenu.italic", "Italic"), "Cmd+I"),
        mark(
          "strike",
          t("contextMenu.strikethrough", "Strikethrough"),
          "Cmd+Shift+X",
        ),
        mark("code", t("menu.inlineCode", "Inline Code"), "Cmd+E"),
        mark("math", t("menu.inlineMath", "Inline Math")),
        command(
          MENU_COMMANDS.link,
          opens(t("contextMenu.link", "Link")),
          undefined,
          editable && !!editor?.canLink,
        ),
      ],
      FORMAT_BLOCK_TYPES.map(block),
      // No shortcut shown: Tab means this only while the caret is in a list.
      [
        command(
          MENU_COMMANDS.indent,
          t("editor.indent", "Indent"),
          undefined,
          editable && !!editor?.inList,
        ),
        command(
          MENU_COMMANDS.outdent,
          t("editor.outdent", "Outdent"),
          undefined,
          editable && !!editor?.inList,
        ),
      ],
    ],
    insert: [
      [
        insert("image", t("blocks.image", "Image")),
        insert("table", t("blocks.table", "Table")),
        insert("math", t("blocks.math", "Math Equation")),
        insert("code", t("menu.codeBlock", "Code Block")),
        insert("line", t("blocks.divider", "Divider")),
      ],
    ],
    view: [
      [
        toggle(
          "toggle-sidebar",
          t("palette.showSidebar", "Show Sidebar"),
          "Cmd+;",
        ),
      ],
      [
        toggle(
          "this-page:toggle-width",
          t("palette.switchToFullWidth", "Switch to Full Width"),
        ),
        toggle(
          "this-page:toggle-font",
          t("palette.switchToSerifFont", "Switch to Serif Font"),
        ),
        toggle(
          "this-page:toggle-word-count",
          t("palette.showWordCount", "Show Word Count"),
        ),
      ],
      [
        toggle(
          "toggle-theme",
          t("settings.theme.switchToDark", "Switch to Dark Mode"),
        ),
        // Left out of the palette, so greyed out here, while already in use.
        action("system-theme", t("palette.useSystemTheme", "Use System Theme")),
      ],
    ],
    go: [
      [command(MENU_COMMANDS.search, t("menu.search", "Search…"), "Cmd+K")],
      [
        command(MENU_COMMANDS.back, t("common.back", "Back"), "Cmd+["),
        command(MENU_COMMANDS.forward, t("menu.forward", "Forward"), "Cmd+]"),
      ],
      [
        action("calendar", t("calendar.title", "Calendar")),
        action("calendar-today", t("menu.today", "Today")),
        action("timeline", t("timeline.title", "Timeline")),
      ],
    ],
    help: [
      [
        command(
          MENU_COMMANDS.docs,
          t("settings.information.docs", "Documentation"),
        ),
        command(
          MENU_COMMANDS.reportIssue,
          t("menu.reportIssue", "Report an Issue"),
        ),
      ],
    ],
  };
}
