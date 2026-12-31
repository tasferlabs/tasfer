"use client";

import { useTranslation } from "react-i18next";

import BrandMark from "@/components/BrandMark";
import { Link } from "@/components/Link";
import { DISCORD_URL } from "@/lib/seo";

/**
 * The site footer, shared by every page built on the mosaic system: one box
 * with the brand and the five site-wide links. Render it inside a `.lp`
 * wrapper, after the page's own boxes; its styles (`.foot`) live in the mosaic
 * section of styles/globals.css.
 *
 * `brandLink` turns the brand into a link home. The landing page leaves it
 * off: it would point at the page the visitor is already on.
 */
export function SiteFooter({ brandLink = true }: { brandLink?: boolean }) {
  const { t } = useTranslation();
  const brand = (
    <>
      <BrandMark />
      <b>{t("brand.wordmark", "Tasfer")}</b>
    </>
  );

  return (
    <footer className="box foot">
      <div className="foot-in">
        {brandLink ? (
          <Link
            className="foot-brand"
            to="/home"
            aria-label={t("site.a11y.home", "Tasfer home")}
          >
            {brand}
          </Link>
        ) : (
          <span className="foot-brand">{brand}</span>
        )}
        <nav aria-label={t("site.footer.label", "Footer")}>
          <Link to="/docs/internals/manifest">
            {t("site.footer.manifesto", "Manifesto")}
          </Link>
          <Link to="/docs">{t("site.footer.docs", "Docs")}</Link>
          <a href={DISCORD_URL} target="_blank" rel="noreferrer">
            {t("site.footer.discord", "Discord")}
          </a>
          <Link to="/privacy">{t("site.footer.privacy", "Privacy")}</Link>
          <Link to="/terms">{t("site.footer.terms", "Terms")}</Link>
        </nav>
      </div>
    </footer>
  );
}

export default SiteFooter;
