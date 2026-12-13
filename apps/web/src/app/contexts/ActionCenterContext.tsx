import { createContext, useCallback, useContext, useMemo, useState } from "react";

/**
 * What the open page lets the command palette do. The page menu owns these
 * (its dialogs, its archive rule) and hands them over while it is on screen.
 * A command the person may not run is left out: a view-only page cannot be
 * moved, renamed or archived.
 */
export interface PageCommands {
  find?: () => void;
  move?: () => void;
  exportPage: () => void;
  rename?: () => void;
  versionHistory: () => void;
  archive?: () => void;
}

interface ActionCenterContextValue {
  /** Whether the command palette is currently showing */
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  /** The open page's commands, or null when no page is open. */
  pageCommands: PageCommands | null;
  /**
   * Hands the palette the open page's commands. Returns the call that takes
   * them back, which leaves a newer page's commands alone.
   */
  registerPageCommands: (commands: PageCommands) => () => void;
}

const ActionCenterContext = createContext<ActionCenterContextValue>({
  open: false,
  setOpen: () => {},
  pageCommands: null,
  registerPageCommands: () => () => {},
});

export function ActionCenterProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pageCommands, setPageCommands] = useState<PageCommands | null>(null);

  const registerPageCommands = useCallback((commands: PageCommands) => {
    setPageCommands(commands);
    return () =>
      setPageCommands((current) => (current === commands ? null : current));
  }, []);

  const value = useMemo(
    () => ({ open, setOpen, pageCommands, registerPageCommands }),
    [open, pageCommands, registerPageCommands],
  );

  return (
    <ActionCenterContext.Provider value={value}>
      {children}
    </ActionCenterContext.Provider>
  );
}

export function useActionCenter() {
  return useContext(ActionCenterContext);
}
