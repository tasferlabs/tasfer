"use client";

import { useTranslation } from "react-i18next";

import BrandMark from "@/components/BrandMark";
import { Link } from "@/components/Link";
import { SiteNavLinks } from "@/components/SiteHeader";
import { Icons } from "./docsIcons";

/* The docs' own chrome. A docs page has no bar across its top: the brand sits
   in the page list (or in the head of a page that has none), the site's links
   sit in the head box beside the breadcrumb, and the site's footer
   (components/SiteFooter.tsx) is the last box. */

/** The mark and the wordmark, as the link home. */
export function DocsBrand() {
  const { t } = useTranslation();
  return (
    <Link
      className="dx-brand"
      to="/home"
      aria-label={t("site.a11y.home", "Tasfer home")}
    >
      <BrandMark />
      <b>{t("brand.wordmark", "Tasfer")}</b>
    </Link>
  );
}

/** The site's links, from the header's one list, in the head of a docs page. */
export function DocsSiteNav() {
  const { t } = useTranslation();
  return (
    <nav
      className="dx-site-nav"
      aria-label={t("site.a11y.menu", "Site navigation")}
    >
      <SiteNavLinks activeSection="docs" themeToggle={false} />
    </nav>
  );
}

/** The bar over a narrow docs page: the brand and the button that opens the
 *  page list. Hidden by CSS above the drawer breakpoint. `phoneOnly` is for a
 *  page with no page list beside it (the docs home, the internal notes): its
 *  own head carries the brand and the site's links until they stop fitting on
 *  one row, so the bar only shows at phone width. */
export function DocsMobileBar({
  open,
  onMenu,
  phoneOnly = false,
}: {
  open: boolean;
  onMenu: () => void;
  phoneOnly?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className={"dx-box dx-mtop" + (phoneOnly ? " is-phone" : "")}>
      <DocsBrand />
      <button
        type="button"
        className="dx-icon-btn"
        aria-label={t("docs.a11y.openNavigation", "Open navigation")}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={onMenu}
      >
        <Icons.Sidebar />
      </button>
    </div>
  );
}
