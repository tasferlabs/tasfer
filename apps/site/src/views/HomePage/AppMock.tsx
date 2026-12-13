"use client";

import { useEffect, useState, type ReactNode, type SVGProps } from "react";
import { useTranslation } from "react-i18next";

// IBM Plex Sans — the app's document face, for the note's title and text
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/700.css";

/* The app, drawn: a desktop window and a phone screen in the redesigned app's
   look, built from markup instead of screenshots. The landing page's two
   stages and the download page's stage put them on show; their styles live
   with the device stage in styles/globals.css (`.am`, `.ip` and `.ad`).

   Each one is a picture: it carries `role="img"` and one text alternative, and
   nothing inside it is a control or a heading. Its words come from the locale
   files like any other copy. */

/** A visitor's kind of computer, and the desktop window that goes with it. */
export type Os = "mac" | "win";

/** What the desktop mock sits in: an app window, or a browser for the web app. */
export type Frame = Os | "web";

/** Apple visitors see the Mac window, everyone else the Windows one. The
 *  server render and the first client render both say "mac"; the real answer
 *  lands right after hydration. */
export function useVisitorOs(): Os {
  const [os, setOs] = useState<Os>("mac");
  useEffect(() => {
    const nav = navigator as Navigator & {
      userAgentData?: { platform?: string };
    };
    const platform = nav.userAgentData?.platform || nav.platform || "";
    if (!/mac|iphone|ipad|ipod/i.test(platform)) setOs("win");
  }, []);
  return os;
}

const line = (width: number): SVGProps<SVGSVGElement> => ({
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: width,
  strokeLinecap: "round",
  strokeLinejoin: "round",
});

/* The icons are the app's own shapes, so a drawn button reads as the real one. */
const Glyph = {
  Sidebar: () => (
    <svg {...line(1.7)}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M9 3v18" />
    </svg>
  ),
  Search: () => (
    <svg {...line(1.7)}>
      <path d="m21 21-4.34-4.34" />
      <circle cx="11" cy="11" r="8" />
    </svg>
  ),
  Settings: () => (
    <svg {...line(1.7)}>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ),
  Calendar: () => (
    <svg {...line(1.7)}>
      <path d="M8 2v4M16 2v4M3 10h18" />
      <rect x="3" y="4" width="18" height="18" rx="2" />
    </svg>
  ),
  Timeline: () => (
    <svg {...line(1.7)}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  ),
  AddSpace: () => (
    <svg {...line(1.7)}>
      <rect x="3.5" y="6" width="12" height="12" rx="3" />
      <path d="M19 9v6M16 12h6" />
    </svg>
  ),
  ChevronDown: () => (
    <svg {...line(2.4)}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  ),
  ChevronUp: () => (
    <svg {...line(2)}>
      <path d="M7 14l5-5 5 5" />
    </svg>
  ),
  Back: () => (
    <svg {...line(2)}>
      <path d="m15 18-6-6 6-6" />
    </svg>
  ),
  Forward: () => (
    <svg {...line(2)}>
      <path d="M9 5l7 7-7 7" />
    </svg>
  ),
  ArrowLeft: () => (
    <svg {...line(2)}>
      <path d="m12 19-7-7 7-7M19 12H5" />
    </svg>
  ),
  Reload: () => (
    <svg {...line(2)}>
      <path d="M20 12a8 8 0 1 1-2.3-5.6" />
      <path d="M20 4.5V9h-4.5" />
    </svg>
  ),
  Lock: () => (
    <svg {...line(2)}>
      <rect x="5" y="11" width="14" height="9" rx="2.5" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  ),
  Plus: () => (
    <svg {...line(2)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  ),
  Check: () => (
    <svg {...line(2.2)}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  ),
  MoreH: () => (
    <svg {...line(1.7)}>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </svg>
  ),
  MoreV: () => (
    <svg {...line(1.7)}>
      <circle cx="12" cy="5" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="12" cy="19" r="1" />
    </svg>
  ),
  Todo: () => (
    <svg {...line(1.8)}>
      <rect x="3" y="5" width="6" height="6" rx="1" />
      <path d="m3 17 2 2 4-4M13 6h8M13 12h8M13 18h8" />
    </svg>
  ),
  Image: () => (
    <svg {...line(1.8)}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </svg>
  ),
  NewPage: () => (
    <svg {...line(1.8)}>
      <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
    </svg>
  ),
  /* Windows title bar buttons, as the app draws them */
  WinMin: () => (
    <svg {...line(2)}>
      <path d="M5 12h14" />
    </svg>
  ),
  WinMax: () => (
    <svg {...line(2)}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
    </svg>
  ),
  WinClose: () => (
    <svg {...line(2)}>
      <path d="M18 6L6 18M6 6l12 12" />
    </svg>
  ),
};

/** Where the web app lives, as a browser's address bar shows it. */
const APP_ADDRESS = "tasfer.app/app";

/** Page colours for the sidebar dots, as oklch hues. */
const HUE = { reading: 250, journal: 165, recipes: 20, note: 80 } as const;

const dot = (hue: number) => (
  <i className="am-dot" style={{ background: `oklch(0.8 0.13 ${hue})` }} />
);

/** The first letter of a name, for an avatar. */
const initial = (name: string) => Array.from(name.trim())[0] ?? "";

/** The words every mock shares. */
function useMockWords() {
  const { t } = useTranslation();
  return {
    title: t("home.lp.tile.local.noteTitle", "Lisbon, in May"),
    file: t("menu.file", "File"),
    view: t("menu.view", "View"),
    search: t("home.lp.mock.search", "Search"),
    settings: t("settings.title", "Settings"),
    calendar: t("calendar.title", "Calendar"),
    schedule: t("calendar.schedule", "Schedule"),
    addCover: t("image.addCover", "Add cover"),
    timeline: t("home.lp.mock.timeline", "Timeline"),
    addSpace: t("space.addSpace", "Add space"),
    space: t("common.personal", "Personal"),
    reading: t("home.lp.mock.page.reading", "Reading list"),
    journal: t("home.lp.mock.page.journal", "Journal"),
    recipes: t("home.lp.mock.page.recipes", "Recipes"),
  };
}

/**
 * The desktop app in a window: the curved sidebar panel, the top bar with its
 * breadcrumb, and the note under its Schedule and Add cover buttons. On a Mac
 * the profile sits at the sidebar's foot, clear of the window buttons;
 * everywhere else it sits at the top. On Windows a title bar runs across the
 * top, with the app's menus and the window buttons; on the web a browser's
 * toolbar does, and the sidebar runs flush down the side instead of floating.
 * `children` are the note's body, under its title.
 * Render it inside a `.win` box, which gives it the window's edge and shadow.
 */
export function DesktopMock({
  os,
  label,
  me,
  peer,
  children,
}: {
  os: Frame;
  /** The picture's text alternative. */
  label: string;
  /** Whose app this is: the name on the profile row. */
  me: string;
  /** A collaborator shown in the top bar. */
  peer?: string;
  children?: ReactNode;
}) {
  const w = useMockWords();
  /* The web app shows the visitor's own shortcut key. */
  const visitor = useVisitorOs();
  const searchKey = (os === "web" ? visitor : os) === "mac" ? "⌘K" : "Ctrl+K";
  const nav: [string, ReactNode][] = [
    [w.search, <Glyph.Search key="i" />],
    [w.settings, <Glyph.Settings key="i" />],
    [w.calendar, <Glyph.Calendar key="i" />],
    [w.timeline, <Glyph.Timeline key="i" />],
    [w.addSpace, <Glyph.AddSpace key="i" />],
  ];
  const pages: [string, number, boolean][] = [
    [w.reading, HUE.reading, false],
    [w.journal, HUE.journal, false],
    [w.recipes, HUE.recipes, false],
    [w.title, HUE.note, true],
  ];

  return (
    <div className="win-in" role="img" aria-label={label}>
      <div className={os === "mac" ? "am" : `am am-${os}`}>
        {os === "mac" ? (
          <div className="lights">
            <i />
            <i />
            <i />
          </div>
        ) : os === "web" ? (
          <div className="am-browser">
            <Glyph.Back />
            <Glyph.Forward />
            <Glyph.Reload />
            <span className="am-url" dir="ltr">
              <Glyph.Lock />
              {APP_ADDRESS}
            </span>
          </div>
        ) : (
          <div className="am-menu">
            <span>{w.file}</span>
            <span>{w.view}</span>
            <span className="am-sp" />
            <i>
              <Glyph.WinMin />
            </i>
            <i>
              <Glyph.WinMax />
            </i>
            <i>
              <Glyph.WinClose />
            </i>
          </div>
        )}

        <div className="am-side">
          <div className="am-side-top">
            {/* off the Mac the profile sits here, not at the bottom */}
            {os !== "mac" ? (
              <span className="am-who">
                <span className="am-av">{initial(me)}</span>
                <span>{me}</span>
              </span>
            ) : null}
            <span className="am-ib">
              <Glyph.Sidebar />
            </span>
          </div>
          <div className="am-side-scroll">
            <div className="am-list">
              {nav.map(([text, icon], i) => (
                <div className="am-row" key={text}>
                  {icon}
                  <span>{text}</span>
                  {/* the search shortcut, as the app shows it beside Search */}
                  {i === 0 ? (
                    <kbd className="am-key" dir="ltr">
                      {searchKey}
                    </kbd>
                  ) : null}
                </div>
              ))}
            </div>
            <div className="am-list">
              <div className="am-space">
                <Glyph.ChevronDown />
                <b>{w.space}</b>
                <span className="am-ib">
                  <Glyph.MoreH />
                </span>
                <span className="am-ib">
                  <Glyph.Plus />
                </span>
              </div>
              {pages.map(([text, hue, current]) => (
                <div
                  className={current ? "am-row am-page is-current" : "am-row am-page"}
                  key={text}
                >
                  {dot(hue)}
                  <span>{text}</span>
                </div>
              ))}
            </div>
          </div>
          {os === "mac" ? (
            <div className="am-me">
              <span className="am-av">{initial(me)}</span>
              <span>{me}</span>
              <Glyph.ChevronUp />
            </div>
          ) : null}
        </div>

        <div className="am-main">
          <div className="am-bar">
            <span className="am-crumb">
              {dot(HUE.note)}
              <span>{w.title}</span>
              <Glyph.ChevronDown />
            </span>
            <span className="am-sp" />
            {peer ? (
              <span className="am-av am-peer">{initial(peer)}</span>
            ) : null}
            <span className="am-ib">
              <Glyph.MoreV />
            </span>
          </div>
          <div className="am-scroll">
            <div className="am-doc">
              <div className="am-tags">
                <span>
                  <Glyph.Calendar />
                  {w.schedule}
                </span>
                <span>
                  <Glyph.Image />
                  {w.addCover}
                </span>
              </div>
              <b className="am-title">{w.title}</b>
              {children}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The phone app on its screen: floating round buttons over the same note.
 * Render it inside `.phone`; it draws the bezel and the screen itself.
 */
export function PhoneMock({
  label,
  peer,
  offline = false,
  children,
}: {
  /** The picture's text alternative. */
  label: string;
  /** A collaborator shown in the top bar. */
  peer?: string;
  /** Dims the signal and Wi-Fi marks in the status bar. */
  offline?: boolean;
  children?: ReactNode;
}) {
  const w = useMockWords();

  return (
    <div className="phone-bezel" role="img" aria-label={label}>
      <div className="phone-screen">
        <div className="ip">
          <div className="ip-page">
            <div className="ip-doc">
              <b className="ip-title">{w.title}</b>
              {children}
            </div>
          </div>
          <div className="ip-fade-t" />
          <div className="ip-fade-b" />

          <div className="ios-top">
            <span>9:41</span>
            <svg viewBox="0 0 70 12">
              <g style={{ opacity: offline ? 0.28 : 1 }}>
                <rect x="0" y="8" width="3" height="4" rx="0.8" />
                <rect x="5" y="5.5" width="3" height="6.5" rx="0.8" />
                <rect x="10" y="3" width="3" height="9" rx="0.8" />
                <rect x="15" y="0.5" width="3" height="11.5" rx="0.8" />
                <path d="M31.5 2.6c2.5 0 4.7 1 6.3 2.6l-1.3 1.4a7 7 0 0 0-10 0l-1.3-1.4a8.9 8.9 0 0 1 6.3-2.6zm0 3.7c1.5 0 2.8.6 3.8 1.5l-1.4 1.4a3.4 3.4 0 0 0-4.8 0l-1.4-1.4c1-.9 2.3-1.5 3.8-1.5zm0 3.5l1.5 1.6-1.5 1.5-1.5-1.5z" />
              </g>
              <rect
                x="45.5"
                y="0.5"
                width="21"
                height="11"
                rx="3.2"
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.45"
              />
              <rect x="47" y="2" width="18" height="8" rx="2" />
              <rect
                x="67.5"
                y="4"
                width="1.5"
                height="4"
                rx="0.7"
                fillOpacity="0.45"
              />
            </svg>
          </div>

          <div className="ip-nav">
            <span className="ip-gb ip-gl">
              <Glyph.Back />
            </span>
            <span className="am-sp" />
            {peer ? (
              <span className="ip-gp ip-gl ip-peers">
                <span className="am-av am-peer">{initial(peer)}</span>
              </span>
            ) : null}
            <span className="ip-gp ip-gl">
              <i>
                <Glyph.Calendar />
              </i>
              <i>
                <Glyph.MoreH />
              </i>
            </span>
          </div>

          <div className="ip-tab">
            <span className="ip-gp ip-gl">
              <i>
                <Glyph.Todo />
              </i>
              <i>
                <Glyph.Image />
              </i>
              <i>
                <Glyph.Search />
              </i>
            </span>
            <span className="am-sp" />
            <span className="ip-gb ip-gl">
              <Glyph.NewPage />
            </span>
          </div>

          <div className="ios-home">
            <i />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The app on an Android phone, in its Material look: a bare back arrow and
 * the three dots at the top, the note, and a bottom bar docked to the screen's
 * edge with Find, Schedule and the Insert button. Nothing floats and nothing
 * is see-through. Render it inside `.phone.is-android`.
 */
export function AndroidPhoneMock({
  label,
  peer,
  children,
}: {
  /** The picture's text alternative. */
  label: string;
  /** A collaborator shown in the top bar. */
  peer?: string;
  children?: ReactNode;
}) {
  const w = useMockWords();

  return (
    <div className="phone-bezel" role="img" aria-label={label}>
      <div className="phone-screen">
        <div className="ad">
          <div className="ad-status">
            <span>9:30</span>
            <svg viewBox="0 0 52 14">
              {/* Wi-Fi, signal, battery */}
              <path d="M9 13.2 0.6 4.2a12.2 12.2 0 0 1 16.8 0z" />
              <path d="M34 1v12H22z" />
              <path d="M43.5 0h3v1.4h1.6a1.4 1.4 0 0 1 1.4 1.4v9.8a1.4 1.4 0 0 1-1.4 1.4h-6.2a1.4 1.4 0 0 1-1.4-1.4V2.8a1.4 1.4 0 0 1 1.4-1.4h1.6z" />
            </svg>
          </div>

          <div className="ad-top">
            <span className="ad-ib ad-back">
              <Glyph.ArrowLeft />
            </span>
            <span className="am-sp" />
            {peer ? (
              <span className="am-av am-peer">{initial(peer)}</span>
            ) : null}
            <span className="ad-ib">
              <Glyph.MoreV />
            </span>
          </div>

          <div className="ad-page">
            <div className="ip-doc">
              <b className="ip-title">{w.title}</b>
              {children}
            </div>
          </div>

          <div className="ad-bar">
            <span className="ad-ib">
              <Glyph.Search />
            </span>
            <span className="ad-ib">
              <Glyph.Calendar />
            </span>
            <span className="am-sp" />
            <span className="ad-fab">
              <Glyph.Plus />
            </span>
          </div>

          <div className="ad-home">
            <i />
          </div>
        </div>
      </div>
    </div>
  );
}

/** A to-do line in the note. */
export function MockTodo({ done, children }: { done?: boolean; children: ReactNode }) {
  return (
    <p className={done ? "am-todo is-done" : "am-todo"}>
      <i>{done ? <Glyph.Check /> : null}</i>
      <span>{children}</span>
    </p>
  );
}
