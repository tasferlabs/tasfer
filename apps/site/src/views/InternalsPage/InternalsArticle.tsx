"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "@/components/Link";
import { PkgMgrProvider } from "@/views/DocsPage/docsComponents";
import { SiteFooter } from "@/components/SiteFooter";
import { DocsBrand, DocsSiteNav } from "@/views/DocsPage/DocsChrome";
import { DocsPhoneNav } from "@/views/DocsPage/Sidebar";
import { NOTE_BY_SLUG } from "./internalsNav";
import "@/views/DocsPage/DocsPage.css";
import "./InternalsPage.css";

function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * Internals — a hidden, blog-style long-form page, one per build-log note.
 *
 * Routed at /docs/internals/:slug but intentionally absent from the docs nav
 * (docsNav.tsx), so nothing links to it from the docs surface. It is a docs
 * article without the page list: the same head box (breadcrumb, title,
 * summary, byline) and the same outlined body box, with the documentation
 * prose and component styles (DocsPage.css) and a few additions of its own
 * (InternalsPage.css). The post body lives in `pages/<slug>.mdx`; title, date,
 * and summary come from `internalsNav`.
 */
export default function InternalsArticle({ slug }: { slug: string }) {
  const { i18n } = useTranslation();
  const t = i18n.getFixedT("en");
  const note = NOTE_BY_SLUG[slug];

  // The drawer's portal needs this node during render, so it is state.
  const [page, setPage] = useState<HTMLDivElement | null>(null);

  // Long-form pages start at the top, like the docs articles.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [slug]);

  const Post = note?.Comp;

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
                <Link to="/docs/internals">
                  {t("internals.backToArchive", "Internal notes")}
                </Link>
                {note ? (
                  <>
                    <span className="sep" aria-hidden="true">
                      /
                    </span>
                    <span className="cur" aria-current="page">
                      {note.title}
                    </span>
                  </>
                ) : null}
              </nav>
              {note ? (
                <>
                  <h1 className="dx-h1">{note.title}</h1>
                  {note.summary ? (
                    <p className="dx-lede">{note.summary}</p>
                  ) : null}
                  <div className="ix-byline">
                    <span className="authors">
                      {note.authors.map((author, index) => (
                        <span key={author}>
                          {index > 0 ? ", " : null}
                          <a
                            className="author"
                            href={`https://github.com/${author}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {author}
                          </a>
                        </span>
                      ))}
                    </span>
                    <span className="dot" aria-hidden="true" />
                    <span>{formatDate(note.date)}</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="dx-eyebrow">404</div>
                  <h1 className="dx-h1">
                    {t("internals.notFound", "This note wandered off.")}
                  </h1>
                </>
              )}
            </header>
            {Post ? (
              <div className="dx-box is-outline dx-body is-single">
                <article className="dx-article">
                  <div className="ix-body">
                    <Post />
                  </div>
                </article>
              </div>
            ) : null}
          </main>
        </div>
        <SiteFooter />
      </div>
    </PkgMgrProvider>
  );
}
