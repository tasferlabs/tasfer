import { createLucideIcon } from "lucide-react";

/**
 * The Timeline's icon: a clock face, as the sidebar and the phone's spaces
 * screen draw it. Built with Lucide's factory so it takes the same props
 * (size, strokeWidth).
 */
export const TimelineIcon = createLucideIcon("timeline", [
  ["circle", { cx: "12", cy: "12", r: "8.5", key: "face" }],
  ["path", { d: "M12 7.5V12l3 2", key: "hands" }],
]);
