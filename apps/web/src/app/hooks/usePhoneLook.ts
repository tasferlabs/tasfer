import { type PlatformLook, platformLook } from "@/lib/platformLook";
import useMobileLayout from "./useMobileLayout";

/**
 * The look of the phone layout: `"apple"` on Apple devices, `"material"`
 * everywhere else, and `null` on the desktop layout, which has one look.
 *
 * Use it only where a control moves or is swapped for another (search at the
 * top instead of the bottom, a docked bar instead of floating buttons). A
 * difference in colour, shape or size belongs in CSS: the `apple-phone:` and
 * `material:` variants, or the shared classes in `styles.css`.
 */
export default function usePhoneLook(): PlatformLook | null {
  const { isMobile } = useMobileLayout();
  return isMobile ? platformLook() : null;
}
