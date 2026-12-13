"use client";

import {
  isValidElement,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";

export interface TocItem {
  id: string;
  text: string;
  level: 2 | 3;
}

/** A heading's text, as the page will show it. */
function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return textOf(node.props.children);
  }
  return "";
}

/** The headings an article will put on the page, read from its elements
 *  before anything is drawn. It finds the `h2`/`h3` an article writes itself,
 *  not the ones a component draws on its own (the API reference's); the scan
 *  in `Toc` picks those up once the page is there. */
export function tocItemsOf(node: ReactNode): TocItem[] {
  const out: TocItem[] = [];
  function walk(n: ReactNode) {
    if (Array.isArray(n)) {
      n.forEach(walk);
      return;
    }
    if (!isValidElement<{ id?: unknown; children?: ReactNode }>(n)) return;
    const { id, children } = n.props;
    if ((n.type === "h2" || n.type === "h3") && typeof id === "string" && id) {
      out.push({ id, text: textOf(children), level: n.type === "h3" ? 3 : 2 });
      return;
    }
    walk(children);
  }
  walk(node);
  return out;
}

/** Table of contents with scroll-spy, pinned beside the prose. Re-scans the
 *  page's `h2[id]`/`h3[id]` (the article's, and the closing section's under it) whenever `route` changes. `children` sit under
 *  the list (the link to the article's markdown) and stay when the list is
 *  too short to show, or hidden on a narrow page.
 *
 *  `initial` is the list as far as it is known before the page is drawn
 *  (`tocItemsOf`). It is what the prerendered page shows, so the list is
 *  already there on a reload and the link under it does not start at the top
 *  and drop when the scan comes back. */
export function Toc({
  route,
  initial,
  children,
}: {
  route: string;
  initial?: TocItem[];
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [items, setItems] = useState<TocItem[]>(initial ?? []);
  // At the top of a page the first section is the current one.
  const [active, setActive] = useState<string | null>(initial?.[0]?.id ?? null);

  useLayoutEffect(() => {
    let raf = 0;
    function scan() {
      const article = document.querySelector(".dx-main");
      if (!article) return;
      const hs = Array.from(article.querySelectorAll<HTMLElement>("h2[id], h3[id]"));
      const next: TocItem[] = hs.map((h) => ({
        id: h.id,
        text: h.textContent || "",
        level: h.tagName === "H3" ? 3 : 2,
      }));
      // Keep the same array when nothing changed, so a rescan is free.
      setItems((prev) =>
        prev.length === next.length &&
        prev.every((p, i) => p.id === next[i].id && p.text === next[i].text)
          ? prev
          : next,
      );
    }
    function schedule() {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(scan);
    }
    // The first scan runs before the page is painted, so a list that was not
    // known up front does not appear a frame late.
    scan();
    // An article can change its own headings after it mounts: the API
    // reference swaps them when the reader picks another package or filters.
    const article = document.querySelector(".dx-main");
    const observer = article ? new MutationObserver(schedule) : null;
    observer?.observe(article!, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
    };
  }, [route]);

  useEffect(() => {
    if (items.length === 0) return;
    function onScroll() {
      const offset = 60;
      let cur = items[0].id;
      for (const it of items) {
        const el = document.getElementById(it.id);
        if (el && el.getBoundingClientRect().top - offset <= 0) cur = it.id;
      }
      setActive(cur);
    }
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [items]);

  if (items.length < 2) return <aside className="dx-toc">{children}</aside>;

  const label = t("docs.toc.label", "On this page");

  return (
    <aside className="dx-toc">
      <div className="dx-toc-label" aria-hidden="true">
        {label}
      </div>
      <nav className="dx-toc-nav" aria-label={label}>
        <ul className="dx-toc-list">
          {items.map((it) => (
            <li key={it.id}>
              <a
                className={"dx-toc-link lvl-" + it.level + (active === it.id ? " is-active" : "")}
                aria-current={active === it.id ? "location" : undefined}
                href={"#" + it.id}
                onClick={(e) => {
                  e.preventDefault();
                  const el = document.getElementById(it.id);
                  if (el) {
                    const y = el.getBoundingClientRect().top + window.scrollY - 24;
                    window.scrollTo({ top: y, behavior: "smooth" });
                  }
                  // Put the section in the address, and tell the page: an
                  // article can react to its own headings (the API reference
                  // unfolds a folded group). Setting `location.hash` would jump
                  // instead of the smooth scroll above.
                  try {
                    const from = window.location.href;
                    window.history.replaceState(window.history.state, "", "#" + it.id);
                    window.dispatchEvent(
                      new HashChangeEvent("hashchange", {
                        oldURL: from,
                        newURL: window.location.href,
                      }),
                    );
                  } catch {
                    /* the scroll alone still works */
                  }
                }}
              >
                {it.text}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {children}
    </aside>
  );
}
