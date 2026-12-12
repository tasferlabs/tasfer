"use client";

import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Link } from "@/components/Link";
import { SiteFooter } from "@/components/SiteFooter";
import { DocsBrand, DocsSiteNav } from "./DocsChrome";
import { Icons } from "./docsIcons";
import { DocsPhoneNav } from "./Sidebar";
import "./DocsPage.css";

/** One half of the docs: a tile whose title links to where that half starts,
 *  with a few direct links into it underneath. The title's link is stretched
 *  over the tile by CSS, so the whole box is one target and the links below
 *  stay real links of their own. */
function Branch({
  to,
  icon,
  badge,
  name,
  desc,
  links,
}: {
  to: string;
  icon: ReactNode;
  badge: string;
  name: ReactNode;
  desc: string;
  links: { label: string; to: string }[];
}) {
  return (
    <section className="dx-box dx-branch">
      <span className="dx-branch-ic">{icon}</span>
      <span className="dx-branch-badge">{badge}</span>
      <h2 className="dx-branch-name">
        <Link to={to}>{name}</Link>
      </h2>
      <p className="dx-branch-desc">{desc}</p>
      <ul className="dx-branch-links">
        {links.map((link) => (
          <li key={link.to}>
            <Link to={link.to}>
              {link.label}
              <Icons.ChevronRight aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The docs index, routed at /docs: the head box, then one tile for the app's
 *  docs and one for the editor package's. */
export default function DocsPage() {
  const { t } = useTranslation();
  // A callback ref, not a plain one: the drawer's portal needs this node
  // during render, so the container has to survive as state.
  const [page, setPage] = useState<HTMLDivElement | null>(null);

  return (
    <div className="lp dx-page" ref={setPage}>
      <DocsPhoneNav container={page} />
      <div className="dx-shell is-single dx-has-phone-drawer">
        <main className="dx-main">
          <header className="dx-box is-outline dx-head dx-hub-head">
            <div className="dx-bar">
              <DocsBrand />
              <DocsSiteNav />
            </div>
            <h1 className="dx-h1">
              {t("docs.hub.title.a", "Tasfer today.")}
              <br />
              <em>{t("docs.hub.title.b", "Every note on your own disk.")}</em>
            </h1>
            <p className="dx-lede">
              {t(
                "docs.hub.lede.a",
                "Use and self-host the app now: peer-to-peer sync, end-to-end encryption, no accounts, and",
              )}{" "}
              <strong>
                {t(
                  "docs.hub.lede.b",
                  "markdown files you can read without us.",
                )}
              </strong>
            </p>
          </header>

          <div className="dx-hub-branch">
            <Branch
              to="/docs/app/getting-started"
              icon={<Icons.Shield aria-hidden="true" />}
              badge={t("docs.hub.app.badge", "The app · AGPL-3.0")}
              name={t("docs.hub.app.name", "Tasfer, the app")}
              desc={t(
                "docs.hub.app.desc",
                "A local-first markdown editor with end-to-end encrypted sync. Set it up, sync across your devices, and run your own relay.",
              )}
              links={[
                {
                  label: t("docs.hub.app.link1", "Get started"),
                  to: "/docs/app/getting-started",
                },
                {
                  label: t("docs.hub.app.link2", "Collaboration and sync"),
                  to: "/docs/app/sync-relay",
                },
                {
                  label: t("docs.navModel.app.markdown", "Markdown guide"),
                  to: "/docs/app/markdown",
                },
              ]}
            />
            <Branch
              to="/docs/editor/install"
              icon={<Icons.Terminal aria-hidden="true" />}
              badge={t("docs.hub.editor.badge", "The package · MIT")}
              name={<span dir="ltr">@tasfer/editor</span>}
              desc={t(
                "docs.hub.editor.desc",
                "The CRDT-first canvas editor as a standalone package. Read where the SDK stands, build your first editor, add collaboration, and dig into the full API reference.",
              )}
              links={[
                {
                  label: t("docs.hub.editor.link1", "Installation"),
                  to: "/docs/editor/install",
                },
                {
                  label: t("docs.hub.editor.link2", "Your first editor"),
                  to: "/docs/editor/first-editor",
                },
                {
                  label: t("docs.hub.editor.link3", "API reference"),
                  to: "/docs/editor/reference",
                },
              ]}
            />
          </div>
        </main>
      </div>
      <SiteFooter />
    </div>
  );
}
