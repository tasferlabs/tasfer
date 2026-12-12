import React, { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useTranslation } from "react-i18next";
import style from "./Layout.module.css";
import { SidebarContent } from "./SidebarContent";
import useLocalStorage from "../hooks/useLocalStorage";
import useResponsive from "../hooks/useResponsive";
import { detectAdapterDetailed } from "@/platform";

/** The gap between the window's edge and the panel, and the panel and the page. */
const PANEL_GUTTER = 8;
/** In a browser tab the panel is docked to the tab's edge: no gap, and a
 *  slimmer panel once the tab is narrow (a tablet, or half a screen). */
const DOCKED_WIDTH = 264;
const DOCKED_NARROW_WIDTH = 232;

export function ResizableSidebar({
  setOpen,
  open,
  onAddSpace,
  onSpaceSettings,
  onInviteMembers,
}: {
  setOpen: React.Dispatch<React.SetStateAction<boolean>>;
  open: boolean;
  onAddSpace: () => void;
  onSpaceSettings: (spaceId: string) => void;
  onInviteMembers: (spaceId: string) => void;
}) {
  const { i18n } = useTranslation();
  const isRtl = i18n.dir() === "rtl";

  const isFine = useResponsive("(pointer: fine)");
  const isNarrow = useResponsive("(max-width: 1023px)");
  const isDocked = detectAdapterDetailed() === "web";
  const gutter = isDocked ? 0 : PANEL_GUTTER;
  const sidebarRef = useRef<HTMLDivElement>(null);
  const [isResizing, setIsResizing] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useLocalStorage(
    // The docked panel keeps its own width: it is drawn narrower than the
    // floating one, and the floating default is already saved on every device.
    isDocked ? "sidebar-width-docked" : "sidebar-width",
    isDocked ? DOCKED_WIDTH : 272,
  );
  const shouldAnimate = useRef(false);

  React.useEffect(() => {
    shouldAnimate.current = true;
  }, []);

  const startResizing = React.useCallback(() => {
    setIsResizing(true);
  }, []);

  const stopResizing = React.useCallback(() => {
    setIsResizing(false);
  }, []);

  const resize = React.useCallback(
    (mouseMoveEvent: MouseEvent) => {
      if (isResizing && sidebarRef.current) {
        const rect = sidebarRef.current.getBoundingClientRect();
        // The stored width is the panel's own. The box around it also holds
        // the window inset before the panel and the handle after it, and the
        // pointer sits in the middle of the handle.
        const fromEdge = isRtl
          ? rect.right - mouseMoveEvent.clientX
          : mouseMoveEvent.clientX - rect.left;
        setSidebarWidth(
          Math.min(500, Math.max(240, fromEdge - gutter * 1.5)),
        );
      }
    },
    [isResizing, isRtl, setSidebarWidth, gutter],
  );

  React.useEffect(() => {
    window.addEventListener("mousemove", resize);
    window.addEventListener("mouseup", stopResizing);
    return () => {
      window.removeEventListener("mousemove", resize);
      window.removeEventListener("mouseup", stopResizing);
    };
  }, [resize, stopResizing]);

  // The panel is drawn 272px wide with an 8px gap on each side of it. Docked
  // (a browser tab) it has no gaps, and in a narrow tab a panel nobody has
  // resized slims down so the page keeps the width.
  const panelWidth =
    isDocked && isNarrow && sidebarWidth === DOCKED_WIDTH
      ? DOCKED_NARROW_WIDTH
      : (sidebarWidth as number);
  const sidebarWidthDefaulted = !isFine
    ? isDocked
      ? isNarrow
        ? DOCKED_NARROW_WIDTH
        : DOCKED_WIDTH
      : 300
    : panelWidth + gutter * 2;

  return (
    <AnimatePresence mode="wait">
      {open && (
        <motion.div
          ref={sidebarRef}
          data-app-sidebar=""
          className={style.appSidebar}
          style={{ width: sidebarWidthDefaulted }}
          initial={
            shouldAnimate.current
              ? { x: isRtl ? sidebarWidthDefaulted : -sidebarWidthDefaulted, opacity: 0 }
              : false
          }
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: isRtl ? sidebarWidthDefaulted : -sidebarWidthDefaulted, opacity: 0 }}
          transition={{ type: "spring", bounce: 0, duration: 0.2 }}
        >
          <div className={style.appSidebarContent}>
            <SidebarContent setOpen={setOpen} onAddSpace={onAddSpace} onSpaceSettings={onSpaceSettings} onInviteMembers={onInviteMembers} />
          </div>
          {isFine && (
            <div
              className={style.appSidebarResizer}
              onMouseDown={startResizing}
            />
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
