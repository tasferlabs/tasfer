import { useOutletContext } from "react-router-dom";

export interface SidebarOutletContext {
  /** The sidebar is showing: the drawer on a phone, the docked one elsewhere. */
  sidebarOpen: boolean;
  openSidebar: () => void;
  /** Closes the phone's drawer. A docked sidebar stays as it is. */
  closeDrawer: () => void;
  /**
   * Asked before the phone's drawer opens over the page; answering false keeps
   * it closed. For a page with unsaved work in it. Null lets it open freely.
   */
  setDrawerGuard: (guard: DrawerGuard | null) => void;
}

export type DrawerGuard = () => Promise<boolean>;

/** The sidebar, as a route under the app layout sees it. */
export default function useSidebar(): SidebarOutletContext {
  return useOutletContext<SidebarOutletContext>();
}
