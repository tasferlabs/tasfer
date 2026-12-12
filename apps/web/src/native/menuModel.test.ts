import { describe, expect, it } from "vitest";
import { buildNativeMenuModel, type RawMenuNode } from "./menuModel";

type Item = Extract<RawMenuNode, { kind: "item" }>;

let n = 0;
function item(title: string, over: Partial<Item> = {}): Item {
  n += 1;
  return {
    kind: "item",
    id: `m${n}`,
    title,
    enabled: true,
    destructive: false,
    checked: false,
    role: "item",
    expander: false,
    top: n * 40,
    ...over,
  };
}
const separator: RawMenuNode = { kind: "separator" };

describe("buildNativeMenuModel", () => {
  it("returns null for a menu with nothing to pick", () => {
    expect(buildNativeMenuModel([])).toBeNull();
    expect(buildNativeMenuModel([separator, { kind: "label", title: "x" }])).toBeNull();
  });

  it("keeps a plain list flat and maps icons, red, disabled and checked", () => {
    const model = buildNativeMenuModel([
      item("Rename", { id: "a", icon: "pencil" }),
      item("Busy", { id: "b", enabled: false, icon: "no-such-icon" }),
      item("Archive", { id: "c", destructive: true, icon: "archive" }),
      item("Serif", { id: "d", role: "radio", checked: true }),
    ]);
    expect(model).toEqual([
      { type: "action", id: "a", title: "Rename", icon: "pencil" },
      { type: "action", id: "b", title: "Busy", enabled: false },
      { type: "action", id: "c", title: "Archive", icon: "archivebox", destructive: true },
      { type: "action", id: "d", title: "Serif", checked: true },
    ]);
  });

  it("turns separators into sections and drops empty ones", () => {
    const model = buildNativeMenuModel([
      separator,
      item("One", { id: "a" }),
      separator,
      separator,
      item("Two", { id: "b" }),
      separator,
    ]);
    expect(model).toEqual([
      { type: "group", layout: "section", children: [{ type: "action", id: "a", title: "One" }] },
      { type: "group", layout: "section", children: [{ type: "action", id: "b", title: "Two" }] },
    ]);
  });

  it("uses a label as the title of the section it starts", () => {
    const model = buildNativeMenuModel([
      item("Rename", { id: "a" }),
      { kind: "label", title: "Color" },
      item("", { id: "b", color: "#ef4444", checked: true }),
      item("", { id: "c", color: "#22c55e" }),
    ]);
    expect(model).toEqual([
      { type: "group", layout: "section", children: [{ type: "action", id: "a", title: "Rename" }] },
      {
        type: "group",
        layout: "section",
        title: "Color",
        children: [
          {
            type: "group",
            layout: "palette",
            children: [
              { type: "action", id: "b", title: "", color: "#ef4444", checked: true },
              { type: "action", id: "c", title: "", color: "#22c55e" },
            ],
          },
        ],
      },
    ]);
  });

  it("shows a colour offered twice once, where the full set has it", () => {
    const model = buildNativeMenuModel([
      item("", { id: "a", color: "#888888" }),
      item("", { id: "b", color: "#22C55E", checked: true }),
      item("", { id: "c", color: "#888888" }),
      item("", { id: "d", color: "#ef4444" }),
      item("", { id: "e", color: "#22c55e" }),
    ]);
    expect(model).toEqual([
      {
        type: "group",
        layout: "palette",
        children: [
          { type: "action", id: "c", title: "", color: "#888888" },
          { type: "action", id: "d", title: "", color: "#ef4444" },
          { type: "action", id: "e", title: "", color: "#22c55e", checked: true },
        ],
      },
    ]);
  });

  it("groups buttons that share a line into one row of tiles", () => {
    const model = buildNativeMenuModel([
      item("Find", { id: "a", top: 10 }),
      item("Move", { id: "b", top: 10 }),
      item("Export", { id: "c", top: 11 }),
      item("Rename", { id: "d", top: 80 }),
    ]);
    expect(model).toEqual([
      {
        type: "group",
        layout: "row",
        children: [
          { type: "action", id: "a", title: "Find" },
          { type: "action", id: "b", title: "Move" },
          { type: "action", id: "c", title: "Export" },
        ],
      },
      { type: "action", id: "d", title: "Rename" },
    ]);
  });

  it("makes a fold-out row and its radio rows one submenu", () => {
    const model = buildNativeMenuModel([
      item("Font style", { id: "a", expander: true, subtitle: "Default" }),
      item("Default", { id: "b", role: "radio", checked: true }),
      item("Serif", { id: "c", role: "radio" }),
      item("Show word count", { id: "d", role: "checkbox" }),
    ]);
    expect(model).toEqual([
      {
        type: "submenu",
        title: "Font style",
        subtitle: "Default",
        children: [
          { type: "action", id: "b", title: "Default", checked: true },
          { type: "action", id: "c", title: "Serif" },
        ],
      },
      { type: "action", id: "d", title: "Show word count" },
    ]);
  });

  it("keeps one level of Radix sub-menu and drops an empty one", () => {
    const model = buildNativeMenuModel([
      { kind: "submenu", title: "More", icon: "settings", children: [item("Deep", { id: "a" })] },
      { kind: "submenu", title: "Empty", children: [] },
    ]);
    expect(model).toEqual([
      {
        type: "submenu",
        title: "More",
        icon: "gearshape",
        children: [{ type: "action", id: "a", title: "Deep" }],
      },
    ]);
  });
});
