"use client";

import {
  Children,
  Fragment,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { useParams } from "next/navigation";
import { Link } from "@/components/Link";
import { useTranslation } from "react-i18next";
import { DEFAULT_LNG, isLng } from "@/lib/i18n/locales";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { Icons } from "./docsIcons";
import { SiteFooter } from "@/components/SiteFooter";
import { DocsMobileBar, DocsSiteNav } from "./DocsChrome";
import { DRAWER_MEDIA, Sidebar, SidebarDrawer } from "./Sidebar";
import { Toc, tocItemsOf } from "./Toc";
import {
  CardGrid,
  CardTiles,
  FrameworkProvider,
  Lede,
  PkgMgrProvider,
  TabsProvider,
} from "./docsComponents";
import { PAGE, type PageMeta } from "./docsNav";
import "./DocsPage.css";

/** Link to this article's plain-markdown twin (public/<lang>/docs/<route>.md,
 *  written by scripts/generate-llms.mjs). A real anchor, not a copy button: it
 *  is how a reader grabs the source and how anything crawling the page — a
 *  search engine, an assistant reading the DOM — finds the machine-readable
 *  version. The same URL is declared as a `text/markdown` alternate in the
 *  page's metadata. */
function MarkdownLink({ route }: { route: string }) {
  const { t } = useTranslation();
  const params = useParams<{ lang?: string }>();
  const lang = params.lang && isLng(params.lang) ? params.lang : DEFAULT_LNG;
  const label = t("docs.markdown.view", "View as Markdown");
  return (
    <a
      className="dx-md-link"
      href={`/${lang}/docs/${route}.md`}
    >
      <Icons.Braces aria-hidden="true" />
      {label}
    </a>
  );
}

/** The head of a docs page: the breadcrumb and the site's links on one row,
 *  the title under them. `meta` is absent on a page that does not exist. */
function Head({
  meta,
  title,
  children,
}: {
  meta?: PageMeta;
  title: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const sectionHome =
    meta?.sectionId === "app"
      ? "/docs/app/getting-started"
      : "/docs/editor/install";
  return (
    <header className="dx-box is-outline dx-head">
      <div className="dx-bar">
        <nav
          className="dx-breadcrumb"
          aria-label={t("docs.a11y.breadcrumb", "Breadcrumb")}
        >
          <Link to="/docs">{t("docs.tag", "Docs")}</Link>
          {meta ? (
            <>
              <span className="sep" aria-hidden="true">
                /
              </span>
              <Link to={sectionHome}>
                {meta.sectionKey
                  ? t(meta.sectionKey, meta.section)
                  : meta.section}
              </Link>
              {meta.group ? (
                <>
                  <span className="sep" aria-hidden="true">
                    /
                  </span>
                  <span>
                    {meta.groupKey ? t(meta.groupKey, meta.group) : meta.group}
                  </span>
                </>
              ) : null}
              <span className="sep" aria-hidden="true">
                /
              </span>
              <span className="cur" aria-current="page">
                {title}
              </span>
            </>
          ) : null}
        </nav>
        <DocsSiteNav />
      </div>
      {/* On a phone the breadcrumb is gone (the drawer leads everywhere it
          did), so the half of the docs this page belongs to is named here.
          Hidden by CSS above phone width. */}
      {meta ? (
        <p className="dx-eyebrow dx-head-kicker">
          {meta.sectionKey ? t(meta.sectionKey, meta.section) : meta.section}
        </p>
      ) : null}
      <h1 className="dx-h1">{title}</h1>
      {children}
    </header>
  );
}

/* ── an article, taken apart ──

   An article is one MDX file, but the page shows it in three places: its
   lede sits in the head box under the title, its last section ("what to read
   next") is a row of tiles under the article, and everything between is the
   prose. The MDX stays one plain file: the page asks MDX to wrap the article
   in `ArticleLayout` (MDX's own `wrapper` slot), which reads the article's
   top-level blocks and puts each where it belongs.

   MDX hands a wrapper the article as one element, so its blocks are read by
   calling that element's function. If MDX ever changes that shape, `split`
   finds nothing to take apart and the whole article renders in the body box,
   lede and tiles included. */

const ArticleContext = createContext<{ meta: PageMeta; title: string } | null>(
  null,
);

interface ArticleParts {
  lede: ReactNode;
  body: ReactNode;
  /** The heading of the closing section and the tiles under it. */
  next: { heading: ReactElement<{ id?: string; children?: ReactNode }>; tiles: ReactNode } | null;
}

function split(children: ReactNode): ArticleParts {
  const whole: ArticleParts = { lede: null, body: children, next: null };
  if (!isValidElement(children) || typeof children.type !== "function") {
    return whole;
  }
  let blocks: ReactNode[];
  try {
    const out = (children.type as (props: unknown) => ReactNode)(children.props);
    if (!isValidElement<{ children?: ReactNode }>(out) || out.type !== Fragment) {
      return whole;
    }
    blocks = Children.toArray(out.props.children);
  } catch {
    return whole;
  }

  let lede: ReactNode = null;
  const first = blocks.findIndex((b) => isValidElement(b));
  if (first >= 0 && (blocks[first] as ReactElement).type === Lede) {
    lede = blocks[first];
    blocks = blocks.slice(first + 1);
  }

  let next: ArticleParts["next"] = null;
  const at = blocks.findIndex(
    (b) =>
      isValidElement<{ id?: string }>(b) && b.type === "h2" && b.props.id === "next",
  );
  if (at >= 0) {
    const tail = blocks.slice(at + 1).filter((b) => isValidElement(b));
    const grid = tail[0];
    // Only a heading followed by a card grid and nothing else is the closing
    // section; anything richer stays in the prose as written.
    if (
      tail.length === 1 &&
      isValidElement<{ children?: ReactNode }>(grid) &&
      grid.type === CardGrid
    ) {
      next = {
        heading: blocks[at] as ReactElement<{ id?: string; children?: ReactNode }>,
        tiles: grid.props.children,
      };
      blocks = blocks.slice(0, at);
    }
  }
  return { lede, body: blocks, next };
}

/** "What to read next", with its last word set apart as the landing page's
 *  headlines do. */
function accentLastWord(text: ReactNode): ReactNode {
  if (typeof text !== "string") return text;
  const cut = text.trimEnd().lastIndexOf(" ");
  if (cut < 0) return text;
  return (
    <>
      {text.slice(0, cut + 1)}
      <em>{text.slice(cut + 1)}</em>
    </>
  );
}

function ArticleLayout({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  const article = useContext(ArticleContext);
  // Where a tile's page sits in the docs: its group, or its half of the docs
  // when that half has no groups.
  const kickerOf = (to: string) => {
    const page = PAGE[to.split(/[?#]/)[0]];
    if (!page) return null;
    if (page.group) return page.groupKey ? t(page.groupKey, page.group) : page.group;
    return page.sectionKey ? t(page.sectionKey, page.section) : page.section;
  };
  const { lede, body, next } = split(children);
  if (!article) return <>{children}</>;
  const { meta, title } = article;
  return (
    <>
      <Head meta={meta} title={title}>
        {lede}
      </Head>
      <div className="dx-box is-outline dx-body">
        <article className="dx-article">{body}</article>
        <Toc
          key={meta.route}
          route={meta.route}
          initial={tocItemsOf([body, next?.heading])}
        >
          <MarkdownLink route={meta.route} />
        </Toc>
      </div>
      {next ? (
        <section className="dx-next" aria-labelledby="next">
          <div className="dx-next-h">
            <h2 id="next">{accentLastWord(next.heading.props.children)}</h2>
          </div>
          <CardTiles kickerOf={kickerOf}>{next.tiles}</CardTiles>
        </section>
      ) : null}
    </>
  );
}

const ARTICLE_COMPONENTS = { wrapper: ArticleLayout };

/** The navigation rail. Above the drawer breakpoint it is simply a column of
 *  the shell. Below it, the same rail is the drawer (SidebarDrawer). */
function DocsNav({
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
  const isDrawer = useMediaQuery(DRAWER_MEDIA);

  if (!isDrawer) return <Sidebar current={current} />;

  return (
    <SidebarDrawer
      current={current}
      open={open}
      onOpenChange={onOpenChange}
      container={container}
    />
  );
}

/** Documentation article shell: the page list, then the article as two
 *  boxes (its head, and its prose beside the table of contents), then the
 *  footer. On a narrow page the list is a drawer. Routed at
 *  /docs/:section/:slug. */
export default function DocsArticle({
  section,
  slug,
}: {
  section: string;
  slug: string;
}) {
  const { t } = useTranslation();
  const route = `${section}/${slug}`;
  const meta = PAGE[route];
  const [drawer, setDrawer] = useState(false);
  // A callback ref, not a plain one: the portal needs this node during render,
  // so the container has to survive as state.
  const [page, setPage] = useState<HTMLDivElement | null>(null);

  // Start each page at the top — or at the section its URL names. Without the
  // second half, a link that lands here with a fragment (a moved page's
  // redirect, a pasted `…/schema/#math`) was scrolled back up to the title.
  useEffect(() => {
    let target: HTMLElement | null = null;
    try {
      const id = decodeURIComponent(window.location.hash.slice(1));
      target = id ? document.getElementById(id) : null;
    } catch {
      /* a malformed fragment is no fragment */
    }
    if (target) target.scrollIntoView();
    else window.scrollTo({ top: 0 });
    setDrawer(false);
  }, [route]);

  const nav = (
    <DocsNav
      current={route}
      open={drawer}
      onOpenChange={setDrawer}
      container={page}
    />
  );
  const mobileBar = (
    <DocsMobileBar open={drawer} onMenu={() => setDrawer(true)} />
  );

  // Unknown route → gentle 404.
  if (!meta) {
    return (
      <div className="lp dx-page" ref={setPage}>
        {mobileBar}
        <div className="dx-shell dx-has-drawer">
          {nav}
          <main className="dx-main">
            <Head title={t("docs.notFound.title", "This page wandered off.")}>
              <p className="dx-lede">
                {/* dir="ltr" isolates the route: its "/" separators are bidi
                    neutrals that would otherwise reorder inside Arabic prose. */}
                {t("docs.notFound.body", "The page")}{" "}
                <code dir="ltr">{route}</code>{" "}
                {t(
                  "docs.notFound.bodyTail",
                  "doesn't exist. Try the documentation home, or search the sidebar.",
                )}
              </p>
              <Link className="dx-btn dx-btn-primary" to="/docs">
                <Icons.ArrowLeft aria-hidden="true" />
                {t("docs.notFound.back", "Back to docs home")}
              </Link>
            </Head>
          </main>
        </div>
        <SiteFooter />
      </div>
    );
  }

  const PageComp = meta.Comp;

  return (
    <FrameworkProvider>
      <PkgMgrProvider>
        <TabsProvider>
          <div className="lp dx-page" ref={setPage}>
            {mobileBar}
            <div className="dx-shell dx-has-drawer">
              {nav}
              <main className="dx-main">
                <ArticleContext.Provider
                  value={{ meta, title: t(meta.titleKey, meta.title) }}
                >
                  <PageComp components={ARTICLE_COMPONENTS} />
                </ArticleContext.Provider>
              </main>
            </div>
            <SiteFooter />
          </div>
        </TabsProvider>
      </PkgMgrProvider>
    </FrameworkProvider>
  );
}
