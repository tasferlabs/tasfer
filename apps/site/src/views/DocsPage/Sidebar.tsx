"use client";

import {
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type ReactNode,
} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Link } from "@/components/Link";
import { useTranslation } from "react-i18next";
import { SiteNavLinks } from "@/components/SiteHeader";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { APP_OPEN_URL } from "@/lib/appUrl";
import { APP_LICENSE_URL, ENGINE_LICENSE_URL } from "@/lib/licenseUrls";
import { DocsBrand, DocsMobileBar } from "./DocsChrome";
import { Icons } from "./docsIcons";
import { NAV, FLAT, type NavItem } from "./docsNav";

function highlightTitle(title: string, q: string): ReactNode {
  if (!q) return title;
  const i = title.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return title;
  return (
    <>
      {title.slice(0, i)}
      <mark className="dx-hit">{title.slice(i, i + q.length)}</mark>
      {title.slice(i + q.length)}
    </>
  );
}

/** Width at which the rail stops being a column of the shell and becomes the
 *  drawer. Mirrors the breakpoint the sidebar CSS uses; DocsArticle reads it to
 *  decide whether the rail is mounted inline or inside a modal dialog. */
export const DRAWER_MEDIA = "(max-width: 1100px)";

/** Width at which a page with no page list beside it (the docs home, the
 *  internal notes) trades the links in its head for the bar and the drawer.
 *  Mirrors the phone breakpoint in the docs CSS. */
export const PHONE_MEDIA = "(max-width: 640px)";

/** Left navigation rail with type-ahead filtering. `current` is the active
 *  route (e.g. "app/getting-started"). Extra props land on the `<aside>` so a
 *  Radix `Dialog.Content asChild` can drive it as the mobile drawer. */
export function Sidebar({
  current,
  onNavigate,
  closeButton,
  className,
  children,
  ...rest
}: {
  current: string;
  onNavigate?: () => void;
  /** The drawer's close button, sat beside the brand. Absent in the shell. */
  closeButton?: ReactNode;
} & ComponentPropsWithRef<"aside">) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const query = q.trim().toLowerCase();

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const input = inputRef.current;
      if (e.key === "/" && document.activeElement !== input) {
        e.preventDefault();
        input?.focus();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input?.focus();
      } else if (e.key === "Escape" && document.activeElement === input) {
        setQ("");
        input?.blur();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function match(item: NavItem) {
    if (!query) return true;
    const translatedTitle = t(item.titleKey, item.title);
    return (translatedTitle + " " + item.title + " " + item.kw)
      .toLowerCase()
      .includes(query);
  }

  const anyMatch = FLAT.some(match);

  return (
    <aside
      className={"dx-box dx-sidebar" + (className ? " " + className : "")}
      aria-label={t("docs.a11y.navigation", "Documentation navigation")}
      {...rest}
    >
      <div className="dx-side-pane">
        {/* Empty in the shell; carries the dialog's accessible name when the
            rail is mounted as the drawer. */}
        {children}
        <div className="dx-side-top">
          <DocsBrand />
          {closeButton}
        </div>
        <div className="dx-search">
          <Icons.Search aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            placeholder={t("docs.search.placeholder", "Search the docs…")}
            aria-label={t("docs.search.placeholder", "Search the docs…")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            // Chrome on iOS tags inputs with its own attribute before React
            // hydrates, which trips the dev-only mismatch warning.
            suppressHydrationWarning
          />
          {!q ? <kbd aria-hidden="true">/</kbd> : null}
        </div>

        {!anyMatch ? (
          <div className="dx-nav-empty">
            {t("docs.search.empty", "No pages match")} “{q}”.
          </div>
        ) : null}

        {NAV.map((section) => {
          const visibleGroups = section.groups
            .map((g) => ({ ...g, items: g.items.filter(match) }))
            .filter((g) => g.items.length > 0);
          if (visibleGroups.length === 0) return null;
          const sectionLabel = section.labelKey
            ? t(section.labelKey, section.label)
            : section.label;
          return (
            <nav
              className="dx-nav-section"
              key={section.id}
              aria-label={sectionLabel}
            >
              <div className="dx-nav-section-head">
                {sectionLabel}
                {section.version ? (
                  <span className="dx-nav-version" dir="ltr">
                    v{section.version}
                  </span>
                ) : null}
              </div>
              {visibleGroups.map((g, gi) => (
                <div className="dx-nav-group" key={gi}>
                  {g.label ? (
                    <div className="dx-nav-group-label">
                      {g.labelKey ? t(g.labelKey, g.label) : g.label}
                    </div>
                  ) : null}
                  <ul className="dx-nav-list">
                    {g.items.map((it) => (
                      <li key={it.route}>
                        <Link
                          className={"dx-nav-link" + (it.route === current ? " is-active" : "")}
                          aria-current={it.route === current ? "page" : undefined}
                          to={"/docs/" + it.route}
                          onClick={onNavigate}
                        >
                          {highlightTitle(t(it.titleKey, it.title), query)}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </nav>
          );
        })}

        {/* What each half is licensed under. The licence names are identifiers,
            so they stay as written in every language. */}
        <div className="dx-lic-row">
          <a
            className="dx-pill dx-pill-link"
            href={APP_LICENSE_URL}
            target="_blank"
            rel="noreferrer"
          >
            <b dir="ltr">AGPL-3.0</b>
            {t("docs.sidebar.license.app", "the app")}
          </a>
          <a
            className="dx-pill dx-pill-link"
            href={ENGINE_LICENSE_URL}
            target="_blank"
            rel="noreferrer"
          >
            <b dir="ltr">MIT</b>
            {t("docs.sidebar.license.editor", "the editor engine")}
          </a>
        </div>

        {/* The site links the head of the page carries. On a narrow page that
            row is gone and the drawer is the only menu, so they live here.
            Hidden by CSS above the drawer breakpoint. */}
        <div className="dx-sidebar-site">
          <SiteNavLinks
            activeSection="docs"
            onNavigate={onNavigate}
            themeToggle={false}
            cta={false}
          />
        </div>
      </div>
      {/* The button that opens the app, in a footer of its own so it stays put
          while the list scrolls. Drawer only, like the links above. */}
      <div className="dx-side-foot">
        <a
          className="dx-btn dx-btn-primary"
          href={APP_OPEN_URL}
          onClick={onNavigate}
        >
          {t("site.nav.open", "Open Tasfer")}
        </a>
      </div>
    </aside>
  );
}

/** The rail as the drawer of a narrow page: the content of a modal dialog.
 *  Radix owns the scroll lock, the focus trap, Escape and the inert
 *  background, so the page behind the drawer neither scrolls nor keeps a
 *  second scrollbar.
 *
 *  Portalled into `.dx-page` (`container`) rather than `<body>` so the docs
 *  CSS — scoped under that class on purpose — still reaches it. */
export function SidebarDrawer({
  current,
  open,
  onOpenChange,
  container,
}: {
  current: string;
  open: boolean;
  onOpenChange: (next: boolean) => void;
  container: HTMLElement | null;
}) {
  const { t, i18n } = useTranslation();
  const drawerRef = useRef<HTMLElement>(null);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="dx-scrim" />
        <Dialog.Content
          asChild
          aria-describedby={undefined}
          // The search field is the first thing in the rail, and focusing it
          // would raise the on-screen keyboard over the links the reader just
          // asked to see. Hold focus on the drawer itself instead.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            drawerRef.current?.focus();
          }}
        >
          <Sidebar
            ref={drawerRef}
            tabIndex={-1}
            // The internal notes pin their page to English and left-to-right;
            // the drawer is the site's own menu, so it keeps the reader's
            // language and side wherever it is mounted.
            lang={i18n.language}
            dir={i18n.dir()}
            current={current}
            onNavigate={() => onOpenChange(false)}
            closeButton={
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="dx-icon-btn"
                  aria-label={t("site.a11y.closeMenu", "Close menu")}
                >
                  <Icons.Close />
                </button>
              </Dialog.Close>
            }
          >
            <Dialog.Title className="dx-sr-only">
              {t("docs.a11y.navigation", "Documentation navigation")}
            </Dialog.Title>
          </Sidebar>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The bar and the drawer of a docs page that has no page list beside it: the
 *  docs home and the internal notes. Above phone width the page's own head
 *  carries the brand and the site's links, and this renders nothing visible.
 *  `container` is the page's `.dx-page` node. */
export function DocsPhoneNav({ container }: { container: HTMLElement | null }) {
  const isPhone = useMediaQuery(PHONE_MEDIA);
  const [open, setOpen] = useState(false);

  // A window widened past phone width has its links back in the head.
  useEffect(() => {
    if (!isPhone) setOpen(false);
  }, [isPhone]);

  return (
    <>
      <DocsMobileBar phoneOnly open={open} onMenu={() => setOpen(true)} />
      {isPhone ? (
        <SidebarDrawer
          current=""
          open={open}
          onOpenChange={setOpen}
          container={container}
        />
      ) : null}
    </>
  );
}
