import { useOutletContext } from "react-router-dom";

export interface SidebarOutletContext {
  /** The sidebar is showing: the drawer on a phone, the docked one elsewhere. */
  sidebarOpen: boolean;
  openSidebar: () => void;
}

/** The sidebar, as a route under the app layout sees it. */
export default function useSidebar(): SidebarOutletContext {
  return useOutletContext<SidebarOutletContext>();
}
