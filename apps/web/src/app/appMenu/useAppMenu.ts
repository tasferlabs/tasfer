import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { isModalSurfaceOpen } from "@/lib/modalSurface";
import { ISSUES_URL, siteLink } from "@/lib/projectLinks";
import { detectAdapterDetailed } from "@/platform";
import { useActiveEditor } from "../contexts/ActiveEditorContext";
import {
  editLink,
  formatBlock,
  indentList,
  insertBlock,
  outdentList,
  readEditorMenuState,
  toggleMark,
  type EditorMenuState,
  type FormatBlockType,
  type FormatMark,
  type InsertBlockType,
} from "./editorMenu";
import {
  BLOCK_COMMAND_PREFIX,
  buildAppMenuModel,
  INSERT_COMMAND_PREFIX,
  MARK_COMMAND_PREFIX,
  MENU_COMMANDS,
  type MenuAction,
} from "./model";

interface DesktopIpc {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  on(channel: string, callback: (...args: unknown[]) => void): () => void;
}

/** The desktop app's IPC, on a Mac only: elsewhere there is no menu bar. */
function macMenuIpc(): DesktopIpc | null {
  return detectAdapterDetailed() === "electron-macos"
    ? (window as unknown as { tasfer: DesktopIpc }).tasfer
    : null;
}

/**
 * Press a shortcut on whatever has focus, for the items that mean something
 * different in each place: Undo belongs to the page, the calendar, a title or
 * a plain text field depending on where the person is. Each already answers
 * the key; `fallback` is the browser's own command, for a plain field.
 */
function pressShortcut(
  key: { key: string; code: string; shiftKey?: boolean },
  fallback: "undo" | "redo" | "selectAll",
): void {
  const target = document.activeElement ?? document.body;
  const unhandled = target.dispatchEvent(
    new KeyboardEvent("keydown", {
      ...key,
      metaKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  if (unhandled) document.execCommand(fallback);
}

/** The focused page editor's menu state, kept current as the caret moves. */
function useEditorMenuState(active: boolean): EditorMenuState | null {
  const { editor } = useActiveEditor();
  const [state, setState] = useState<EditorMenuState | null>(null);

  useEffect(() => {
    if (!active || !editor) return;
    let last = "null";
    let frame = 0;
    // The editor reports every change, scrolling included. One read a frame is
    // plenty, and the menu is only touched when something it shows changed.
    const read = () => {
      frame = 0;
      const next = readEditorMenuState(editor);
      const serialized = JSON.stringify(next);
      if (serialized === last) return;
      last = serialized;
      setState(next);
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(read);
    };
    schedule();
    const offs = [
      editor.subscribe(schedule),
      editor.on("focus", schedule),
      editor.on("blur", schedule),
    ];
    return () => {
      cancelAnimationFrame(frame);
      for (const off of offs) off();
      setState(null);
    };
  }, [active, editor]);

  return state;
}

/** Whether a dialog, sheet or menu is open over the app. */
function useModalSurfaceOpen(active: boolean): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!active) return;
    const read = () => setOpen(isModalSurfaceOpen());
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["style"],
      childList: true,
    });
    return () => observer.disconnect();
  }, [active]);
  return open;
}

/**
 * Fills the macOS menu bar with the app's own actions and runs the one that is
 * picked. Does nothing anywhere else. Mounted by the command palette, whose
 * actions it shows.
 */
export function useAppMenu({
  actions,
  runAction,
  openSearch,
}: {
  actions: readonly MenuAction[];
  runAction: (id: string) => void;
  openSearch: () => void;
}): void {
  const [ipc] = useState(macMenuIpc);
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { editor } = useActiveEditor();
  const editorState = useEditorMenuState(ipc !== null);
  const blocked = useModalSurfaceOpen(ipc !== null);

  const model = useMemo(
    () =>
      ipc
        ? JSON.stringify(
            buildAppMenuModel({ t, actions, editor: editorState, blocked }),
          )
        : null,
    [ipc, t, actions, editorState, blocked],
  );
  useEffect(() => {
    if (ipc && model) void ipc.invoke("menu:set-model", JSON.parse(model));
  }, [ipc, model]);
  // Back to the plain menu when there is nothing to act on, as in onboarding.
  useEffect(() => {
    if (!ipc) return;
    return () => void ipc.invoke("menu:set-model", null);
  }, [ipc]);

  const run = (id: string) => {
    switch (id) {
      case MENU_COMMANDS.undo:
        return pressShortcut({ key: "z", code: "KeyZ" }, "undo");
      case MENU_COMMANDS.redo:
        return pressShortcut(
          { key: "z", code: "KeyZ", shiftKey: true },
          "redo",
        );
      case MENU_COMMANDS.selectAll:
        return pressShortcut({ key: "a", code: "KeyA" }, "selectAll");
    }
    // The menu was drawn a moment ago; a dialog may have opened since.
    if (isModalSurfaceOpen()) return;
    switch (id) {
      case MENU_COMMANDS.search:
        return openSearch();
      case MENU_COMMANDS.back:
        return void navigate(-1);
      case MENU_COMMANDS.forward:
        return void navigate(1);
      case MENU_COMMANDS.docs:
        return void window.open(siteLink("docs"), "_blank", "noopener");
      case MENU_COMMANDS.reportIssue:
        return void window.open(ISSUES_URL, "_blank", "noopener");
    }
    if (actions.some((action) => action.id === id)) return runAction(id);
    if (!editor) return;
    switch (id) {
      case MENU_COMMANDS.copyMarkdown:
        return void editor.copy(undefined, false, { asMarkdown: true });
      case MENU_COMMANDS.link:
        return editLink(editor);
      case MENU_COMMANDS.indent:
        return indentList(editor);
      case MENU_COMMANDS.outdent:
        return outdentList(editor);
    }
    if (id.startsWith(MARK_COMMAND_PREFIX)) {
      toggleMark(editor, id.slice(MARK_COMMAND_PREFIX.length) as FormatMark);
    } else if (id.startsWith(BLOCK_COMMAND_PREFIX)) {
      formatBlock(
        editor,
        id.slice(BLOCK_COMMAND_PREFIX.length) as FormatBlockType,
      );
    } else if (id.startsWith(INSERT_COMMAND_PREFIX)) {
      insertBlock(
        editor,
        id.slice(INSERT_COMMAND_PREFIX.length) as InsertBlockType,
      );
    }
  };
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });
  useEffect(
    () => ipc?.on("menu:command", (id) => runRef.current(String(id))),
    [ipc],
  );
}
