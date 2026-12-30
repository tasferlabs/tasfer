import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { useActiveEditor } from "../contexts/ActiveEditorContext";
import useDrawerSwipe, { type DrawerBack } from "../hooks/useDrawerSwipe";
import style from "./Layout.module.css";
import { SidebarContent } from "./SidebarContent";

export function FloatingSidebar({
  open,
  setOpen,
  asksFirst,
  onAddSpace,
  onSpaceSettings,
  onInviteMembers,
  settingsRequest,
  newPageRequest,
}: {
  open: boolean;
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  /** Will opening put a question to the user first? */
  asksFirst: () => boolean;
  onAddSpace: () => void;
  onSpaceSettings: (spaceId: string) => void;
  onInviteMembers: (spaceId: string) => void;
  /** Goes up by one each time the Settings screen is asked for from outside. */
  settingsRequest: number;
  /** Goes up by one each time the new-page sheet is asked for from outside. */
  newPageRequest: number;
}) {
  const { i18n } = useTranslation();
  const location = useLocation();
  const prevLocation = useRef(location);
  const { editor } = useActiveEditor();
  // Filled in by the drawer's content while it shows a screen to go back from.
  const backRef = useRef<DrawerBack | null>(null);

  // Stays mounted at every position, closed included: the drag has to have
  // something to pull, and this is also the tree that has to be listening when a
  // peer adds a page.
  const { drawerRef } = useDrawerSwipe({
    open,
    setOpen,
    isRtl: i18n.dir() === "rtl",
    // The canvas fills the page and is a single element, so a drag over it can
    // only be told apart from the inside: the editor knows whether the finger
    // came down on a selection handle, the caret, or the selection itself, and
    // a sideways drag on any of those is the user adjusting a selection, not
    // reaching for the drawer.
    ownsGesture: () => editor?.host.ownsPointerGesture() ?? false,
    asksFirst,
    back: () => backRef.current,
  });

  // Close sidebar when navigating to a page. A move that was made to show
  // something in the drawer says so, and leaves it open.
  useEffect(() => {
    if (prevLocation.current !== location) {
      prevLocation.current = location;
      const keep = (location.state as { keepDrawer?: boolean } | null)
        ?.keepDrawer;
      if (open && !keep) setOpen(false);
    }
  }, [location, open, setOpen]);

  return (
    <div
      ref={drawerRef}
      data-app-sidebar=""
      className={style.floatingSidebar}
      inert={!open ? (true as unknown as boolean) : undefined}
    >
      <SidebarContent
        setOpen={setOpen}
        onAddSpace={onAddSpace}
        onSpaceSettings={onSpaceSettings}
        onInviteMembers={onInviteMembers}
        isMobile
        open={open}
        settingsRequest={settingsRequest}
        newPageRequest={newPageRequest}
        backRef={backRef}
      />
    </div>
  );
}
