import { createLucideIcon } from "lucide-react";

/**
 * "Add space" as the sidebar draws it: a rounded box with a plus beside it.
 * Built with Lucide's factory so it takes the same props as the other icons.
 */
export const AddSpaceIcon = createLucideIcon("add-space", [
  [
    "rect",
    { x: "3.5", y: "6", width: "12", height: "12", rx: "3", key: "box" },
  ],
  ["path", { d: "M19 9v6M16 12h6", key: "plus" }],
]);
