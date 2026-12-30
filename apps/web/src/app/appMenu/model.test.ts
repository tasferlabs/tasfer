import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import type { EditorMenuState } from "./editorMenu";
import {
  buildAppMenuModel,
  type AppMenuItem,
  type AppMenuModel,
  type MenuAction,
} from "./model";

/** The English fallback, with `{{label}}` filled in. */
const t = ((_key: string, fallback: string, values?: { label?: string }) =>
  fallback.replace("{{label}}", values?.label ?? "")) as unknown as TFunction;

const typing: EditorMenuState = {
  hasSelection: false,
  editable: true,
  availableMarks: ["strong", "emphasis", "strike", "code", "math"],
  activeMarks: [],
  canLink: false,
  canChangeBlock: true,
  blockType: "paragraph",
  inList: false,
};

type Command = Extract<AppMenuItem, { id: string }>;

function commands(model: AppMenuModel): Command[] {
  const walk = (items: AppMenuItem[]): Command[] =>
    items.flatMap((item) =>
      "submenu" in item ? walk(item.submenu) : "id" in item ? [item] : [],
    );
  return Object.values(model).flatMap((groups) => groups.flatMap(walk));
}

function build({
  actions = [],
  editor = null,
  blocked = false,
}: {
  actions?: MenuAction[];
  editor?: EditorMenuState | null;
  blocked?: boolean;
} = {}) {
  const model = buildAppMenuModel({ t, actions, editor, blocked });
  const byId = new Map(commands(model).map((item) => [item.id, item]));
  return {
    model,
    item: (id: string) => {
      const item = byId.get(id);
      if (!item) throw new Error(`no menu item ${id}`);
      return item;
    },
  };
}

const enabledIds = (model: AppMenuModel, prefix: RegExp) =>
  commands(model)
    .filter((item) => prefix.test(item.id) && item.enabled)
    .map((item) => item.id);

describe("the Mac menu bar", () => {
  it("greys out what the palette does not offer, and keeps it in the menu", () => {
    const { item } = build({
      actions: [{ id: "new-page", label: "New Page" }],
    });
    expect(item("new-page").enabled).toBe(true);
    expect(item("this-page:export").enabled).toBe(false);
  });

  it("takes a toggle's label from the palette, which says what it would do", () => {
    const { item } = build({
      actions: [{ id: "toggle-sidebar", label: "Hide Sidebar" }],
    });
    expect(item("toggle-sidebar").label).toBe("Hide Sidebar");
    expect(build().item("toggle-sidebar").label).toBe("Show Sidebar");
  });

  it("offers formatting and inserting only while the page is being typed in", () => {
    const editing = /^(format|insert):/;
    expect(enabledIds(build().model, editing)).toEqual([]);
    expect(enabledIds(build({ editor: typing }).model, editing)).not.toEqual(
      [],
    );
    expect(
      enabledIds(
        build({ editor: { ...typing, editable: false } }).model,
        editing,
      ),
    ).toEqual([]);
  });

  it("ticks the caret's marks and the kind of line it is in", () => {
    const { model, item } = build({
      editor: { ...typing, activeMarks: ["strong"], blockType: "heading2" },
    });
    expect(
      commands(model)
        .filter((command) => command.checked)
        .map((command) => command.id),
    ).toEqual(["format:mark:strong", "format:block:heading2"]);
    // A plain command carries no tick at all, so it is not drawn as one.
    expect(item("format:link").checked).toBeUndefined();
  });

  it("offers list, link and copy items only where they do something", () => {
    const plain = build({ editor: typing });
    expect(plain.item("format:indent").enabled).toBe(false);
    expect(plain.item("format:link").enabled).toBe(false);
    expect(plain.item("edit:copy-markdown").enabled).toBe(false);

    const list = build({
      editor: { ...typing, inList: true, canLink: true, hasSelection: true },
    });
    expect(list.item("format:indent").enabled).toBe(true);
    expect(list.item("format:link").enabled).toBe(true);
    expect(list.item("edit:copy-markdown").enabled).toBe(true);
  });

  it("leaves only the text field commands while a dialog is open", () => {
    const { model } = build({
      actions: [
        { id: "new-page", label: "New Page" },
        { id: "settings", label: "Settings" },
      ],
      editor: typing,
      blocked: true,
    });
    expect(enabledIds(model, /./)).toEqual([
      "edit:undo",
      "edit:redo",
      "edit:select-all",
    ]);
  });

  it("names each space to invite to once there are several", () => {
    const one = { id: "invite-members:a", label: "Invite Members to Home" };
    const two = { id: "invite-members:b", label: "Invite Members to Work" };
    const rows = (actions: MenuAction[]) =>
      build({ actions }).model.file[3] ?? [];

    expect(rows([one])[0]).toMatchObject({
      id: one.id,
      label: "Invite Members…",
      enabled: true,
    });
    expect(rows([one, two])[0]).toMatchObject({
      label: "Invite Members",
      submenu: [
        { id: one.id, label: "Invite Members to Home…" },
        { id: two.id, label: "Invite Members to Work…" },
      ],
    });
    expect(rows([])[0]).toMatchObject({ enabled: false });
  });

  describe("New Page", () => {
    const only = { id: "new-page", label: "New Page" };
    const home = { id: "new-page:home", label: "New Page in Home" };
    const work = { id: "new-page:work", label: "New Page in Work" };
    const row = (...args: Parameters<typeof build>) =>
      build(...args).model.file[0]?.[0];

    it("is a plain item while there is one space", () => {
      expect(row({ actions: [only, home] })).toEqual({ ...only, enabled: true });
    });

    it("lists every space once there are several", () => {
      expect(row({ actions: [home, work] })).toEqual({
        label: "New Page",
        submenu: [
          { ...home, enabled: true },
          { ...work, enabled: true },
        ],
      });
    });

    it("is greyed out while a dialog is open", () => {
      const { item } = build({ actions: [home, work], blocked: true });
      expect(item("new-page:home").enabled).toBe(false);
    });
  });

  it("never gives two items the same id or shortcut", () => {
    const items = commands(build({ editor: typing }).model);
    const ids = items.map((item) => item.id);
    const keys = items.flatMap((item) => item.accelerator ?? []);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
