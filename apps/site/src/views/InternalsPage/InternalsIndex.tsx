"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "@/components/Link";
import { PkgMgrProvider } from "@/views/DocsPage/docsComponents";
import { SiteFooter } from "@/components/SiteFooter";
import { DocsBrand, DocsSiteNav } from "@/views/DocsPage/DocsChrome";
import { DocsPhoneNav } from "@/views/DocsPage/Sidebar";
import { NOTES } from "./internalsNav";
import "@/views/DocsPage/DocsPage.css";
import "./InternalsPage.css";

function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * Internal notes — the hidden build-log index at /docs/internals.
 *
 * Lists the design notes and architecture docs written while Tasfer was being
 * built, newest-first, each linking to its own blog-style page. Like the
 * individual notes, this page is intentionally absent from the docs nav and
 * reachable only by direct URL.
 */
export default function InternalsIndex() {
  const { i18n } = useTranslation();
  const t = i18n.getFixedT("en");

  // The drawer's portal needs this node during render, so it is state.
  const [page, setPage] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);

  return (
    <PkgMgrProvider>
      <div className="lp dx-page ix-blog" lang="en" dir="ltr" ref={setPage}>
        <DocsPhoneNav container={page} />
        <div className="dx-shell is-single dx-has-phone-drawer">
          <main className="dx-main">
            <header className="dx-box is-outline dx-head">
              <div className="dx-bar">
                <DocsBrand />
                <DocsSiteNav />
              </div>
              <nav
                className="dx-breadcrumb"
                aria-label={t("docs.a11y.breadcrumb", "Breadcrumb")}
              >
                <Link to="/docs">{t("docs.tag", "Docs")}</Link>
                <span className="sep" aria-hidden="true">
                  /
                </span>
                <span className="cur" aria-current="page">
                  {t("internals.archive.title", "Internal notes")}
                </span>
              </nav>
              <h1 className="dx-h1">
                {t("internals.archive.title", "Internal notes")}
              </h1>
              <p className="dx-lede">
                {t(
                  "internals.archive.lede",
                  "How Tasfer got built — the design notes, architecture decisions, and plans behind the editor, written as the work happened.",
                )}
              </p>
            </header>
            <ul className="ix-list">
              {NOTES.map((note) => (
                <li className="dx-box ix-entry" key={note.slug}>
                  <span className="ix-entry-date">{formatDate(note.date)}</span>
                  <h2 className="ix-entry-title">
                    <Link to={`/docs/internals/${note.slug}`}>
                      {note.title}
                    </Link>
                  </h2>
                  <p className="ix-entry-summary">{note.summary}</p>
                </li>
              ))}
            </ul>
          </main>
        </div>
        <SiteFooter />
      </div>
    </PkgMgrProvider>
  );
}
