import React from "react";
import { invariant } from "@shared/invariant";
import { useGetSpaces, type ISpace } from "../api/spaces.api";
import useLocalStorage from "../hooks/useLocalStorage";

interface SpaceContextValue {
  spaces: ISpace[];
  /**
   * The first listed space. There is no "current" space: the sidebar and the
   * calendar show every space at once. Anything tied to a page or event uses
   * that page's own space; this is only for actions with nothing to go by,
   * such as creating the very first page from an empty screen.
   */
  firstSpaceId: string | null;
  /**
   * The space the person was last in: the one holding the page they last had
   * open, or the one they last opened in the phone drawer. Kept across
   * restarts. For a screen with no page to go by, such as "Page not found",
   * so it carries on where the person was. Null once that space is gone.
   */
  lastSpaceId: string | null;
  setLastSpaceId: (id: string) => void;
  isLoading: boolean;
  loadError: Error | null;
}

const SpaceContext = React.createContext<SpaceContextValue | null>(null);

export function SpaceProvider({ children }: { children: React.ReactNode }) {
  const spacesQuery = useGetSpaces();
  const spaces = spacesQuery.data ?? [];
  const loadError =
    spacesQuery.isError && spacesQuery.data === undefined
      ? spacesQuery.error
      : null;

  const [storedLastSpaceId, setLastSpaceId] = useLocalStorage<string | null>(
    "lastSpaceId",
    null,
  );
  const lastSpaceId =
    spaces.find((s) => s.id === storedLastSpaceId)?.id ?? null;

  const value = React.useMemo(
    () => ({
      spaces,
      firstSpaceId: spaces[0]?.id ?? null,
      lastSpaceId,
      setLastSpaceId,
      isLoading: spacesQuery.isLoading,
      loadError,
    }),
    [spaces, lastSpaceId, setLastSpaceId, spacesQuery.isLoading, loadError],
  );

  return <SpaceContext.Provider value={value}>{children}</SpaceContext.Provider>;
}

export function useSpaces(): SpaceContextValue {
  const ctx = React.useContext(SpaceContext);
  invariant(ctx, "useSpaces must be used within SpaceProvider");
  return ctx;
}
