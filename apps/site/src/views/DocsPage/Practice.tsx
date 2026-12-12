"use client";

import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { TasferEditor } from "@tasfer/editor";
import { readLook, sameLook, themeFor } from "../HomePage/LiveNote";

/* A practice box for the Markdown guide: a real Tasfer editor the reader types
   into, a list of goals that tick themselves as the reader reaches them, and
   the page's Markdown as Tasfer would export it, updated on every key.

   The goals are judged from that exported Markdown, so a goal is met by what
   is on the page right now, however the reader got there. Delete the bold
   word and the bold goal is open again: a tick never claims more than the
   page shows.

   A box with an `id` keeps its page in session storage, so a reload or a trip
   to another page and back does not wipe the reader's work. Closing the tab
   does. */

/** What a goal looks for in the exported Markdown. Each is matched with the
 *  escaped characters taken out, so a mark the reader took back (`\*`,
 *  `` \` ``) is never mistaken for formatting. */
const GOALS = {
  h1: /^# \S/m,
  h2: /^## \S/m,
  h3: /^### \S/m,
  bullet: /^[-*+] \S/m,
  nested: /^[ \t]+[-*+] \S/m,
  numbered: /^\d+[.)] \S/m,
  quote: /^> ?\S/m,
  divider: /^(?:-{3,}|\*{3,}|_{3,})[ \t]*$/m,
  bold: /(\*\*|__)[^*_\n]+\1/,
  italic:
    /(?<![*\w])\*[^*\s](?:[^*\n]*[^*\s])?\*(?!\*)|(?<![_\w])_[^_\s](?:[^_\n]*[^_\s])?_(?![_\w])/,
  strike: /~~[^~\n]+~~/,
  code: /(?<!`)`[^`\n]+`(?!`)/,
} satisfies Record<string, RegExp>;

/** The name of something a {@link Goal} can wait for. */
export type GoalName = keyof typeof GOALS;

const Reached = createContext<ReadonlySet<GoalName>>(new Set());

/** The goals a page meets as it stands. */
function reachedBy(markdown: string): ReadonlySet<GoalName> {
  const bare = markdown.replace(/\\./g, "");
  const reached = new Set<GoalName>();
  for (const name of Object.keys(GOALS) as GoalName[]) {
    if (GOALS[name].test(bare)) reached.add(name);
  }
  return reached;
}

const keyFor = (id: string) => `tasfer.docs.practice.page.${id}`;

/** Session storage can be switched off or full; a box then just forgets. */
function readKept(id: string | undefined): string | null {
  if (!id) return null;
  try {
    return sessionStorage.getItem(keyFor(id));
  } catch {
    return null;
  }
}

function writeKept(id: string | undefined, markdown: string | null) {
  if (!id) return;
  try {
    if (markdown === null) sessionStorage.removeItem(keyFor(id));
    else sessionStorage.setItem(keyFor(id), markdown);
  } catch {
    // Nothing to do: the page still works, it just starts empty next time.
  }
}

export function Practice({
  id,
  start = "",
  children,
}: {
  /** Names the box on its page. With it, the reader's page is kept for the
   *  browser session; without it, a reload starts the box again. */
  id?: string;
  /** The Markdown the box starts with, and goes back to on "start over". */
  start?: string;
  /** The goals, as {@link Goal} elements. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<TasferEditor | null>(null);
  const startOver = useRef(() => {});
  const [markdown, setMarkdown] = useState(start);
  const reached = useMemo(() => reachedBy(markdown), [markdown]);

  const placeholder = t("docs.practice.placeholder");
  const label = t("docs.practice.editorLabel");

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let gone = false;
    let teardown = () => {};

    void import("@tasfer/editor").then((tasfer) => {
      if (gone) return;
      const ink = document
        .createElement("canvas")
        .getContext("2d", { willReadFrequently: true });
      let look = readLook(el, ink);
      const kept = readKept(id);
      if (kept !== null) setMarkdown(kept);
      const editor = tasfer.createEditor({
        element: el,
        markdown: kept ?? start,
        autoHeight: true,
        ariaLabel: label,
        placeholder,
        theme: themeFor(look),
      });
      live.current = editor;

      // The editor takes sizes and colours as numbers, so it is told again
      // whenever the page's fonts, width or theme change.
      const relook = (force = false) => {
        const next = readLook(el, ink);
        if (!force && sameLook(next, look)) return;
        look = next;
        editor.setTheme(themeFor(look));
      };
      const fontsIn = () => {
        if (gone) return;
        tasfer.notifyFontsLoaded();
        tasfer.notifyFontsChanged();
        relook(true);
      };
      void document.fonts.ready.then(fontsIn);
      document.fonts.addEventListener("loadingdone", fontsIn);
      const sized = new ResizeObserver(() => relook());
      sized.observe(el);
      const themed = new MutationObserver(() => relook());
      themed.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-theme", "style"],
      });

      const offChange = editor.on("change", () => {
        const md = editor.getMarkdown();
        setMarkdown(md);
        writeKept(id, md);
      });
      startOver.current = () => {
        editor.setMarkdown(start);
        // Setting the page is an edit like any other, so the listener above
        // may have saved it; a box that was started over is simply forgotten.
        writeKept(id, null);
        setMarkdown(start);
        editor.focus();
      };

      teardown = () => {
        live.current = null;
        startOver.current = () => {};
        offChange();
        sized.disconnect();
        themed.disconnect();
        document.fonts.removeEventListener("loadingdone", fontsIn);
        editor.destroy();
      };
    });

    return () => {
      gone = true;
      teardown();
    };
  }, [id, start, placeholder, label]);

  const goals = Children.toArray(children).filter(isValidElement);

  return (
    <Reached.Provider value={reached}>
      <div className="dx-practice">
        {goals.length ? <ul className="dx-goals">{goals}</ul> : null}
        <div className="dx-practice-box">
          {/* A click on the box's own padding, around the editor, still puts
              the caret in it. */}
          <div
            className="dx-practice-page"
            onMouseDown={(e) => {
              if (e.target !== e.currentTarget) return;
              e.preventDefault();
              live.current?.focus();
            }}
          >
            <div ref={host} className="dx-practice-editor" />
          </div>
          <div className="dx-practice-saved">
            <div className="dx-practice-saved-head">
              <span>{t("docs.practice.saved")}</span>
              <button
                type="button"
                className="dx-practice-reset"
                onClick={() => startOver.current()}
              >
                {t("docs.practice.reset")}
              </button>
            </div>
            <pre dir="auto" aria-live="off">
              {markdown.trim() ? (
                markdown.trimEnd()
              ) : (
                <span className="dx-practice-empty">
                  {t("docs.practice.empty")}
                </span>
              )}
            </pre>
          </div>
        </div>
      </div>
    </Reached.Provider>
  );
}

/** One thing to try in a {@link Practice} box. Its mark fills in by itself once
 *  the page holds what `when` names. MDX wraps the line's text in a <p>, which
 *  is opened up so the goal stays one line. */
export function Goal({
  when,
  children,
}: {
  when: GoalName;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const done = useContext(Reached).has(when);
  const text = Children.map(children, (child) =>
    isValidElement<{ children?: ReactNode }>(child) && child.type === "p"
      ? child.props.children
      : child,
  );
  return (
    <li className={"dx-goal" + (done ? " is-done" : "")}>
      <span className="dx-goal-mark" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="12" height="12">
          <path
            d="M3.5 8.5l3 3 6-7"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span>
        {text}
        <span className="dx-sr-only">
          {" "}
          {t(done ? "docs.practice.done" : "docs.practice.todo")}
        </span>
      </span>
    </li>
  );
}
