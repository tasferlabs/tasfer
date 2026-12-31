"use client";

import { useEffect, useState, type CSSProperties, type SVGProps } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Link } from "@/components/Link";
import BrandMark from "@/components/BrandMark";
import { CopyBtn } from "@/components/CopyBtn";
import { SiteFooter } from "@/components/SiteFooter";
import { REPO_URL } from "@/components/SiteHeader";
import { useTranslation } from "react-i18next";
import { ANDROID_TEST_OPEN } from "@/lib/androidTest";
import { APP_OPEN_URL } from "@/lib/appUrl";
import { DesktopMock, PhoneMock } from "@/views/HomePage/AppMock";
import { LiveNote } from "@/views/HomePage/LiveNote";
import { AndroidTestDialog } from "./AndroidTestDialog";
import "./DownloadPage.css";

const RELEASES_URL = `${REPO_URL}/releases`;
const APP_STORE_URL = "https://apps.apple.com/app/tasfer/id6794223843";
/** Where a visitor writes to ask for a build that is not published yet, and
    where Android testers report what breaks. */
const CONTACT_EMAIL = "hi@tasfer.app";

/**
 * Release assets are linked through GitHub's `latest` permalink, so the site
 * never has to know which version is current — no version constant to bump, no
 * redeploy when a release ships. That only holds while the filenames stay
 * versionless: they come from `artifactName` in
 * apps/desktop/electron-builder.yml. Change them there and here together.
 */
const FILES = {
  macArm: "Tasfer-arm64.dmg",
  macIntel: "Tasfer-x64.dmg",
  // Kept for when these builds are published — the page links to macOS only
  // for now.
  windows: "Tasfer-x64.exe",
  linuxAppImage: "Tasfer-x86_64.AppImage",
  linuxDeb: "Tasfer-amd64.deb",
  linuxPacman: "Tasfer-x64.pacman",
} as const;

const assetUrl = (file: string) => `${RELEASES_URL}/latest/download/${file}`;

/* ── Icons: the redesign's 2.2px stroke set ── */

const stroke = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: "2.2",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

const Icons = {
  /* `dir-arrow` (globals.css) mirrors it in right-to-left pages. */
  Arrow: (p: SVGProps<SVGSVGElement>) => (
    <svg {...stroke} className="dir-arrow" {...p}>
      <path d="M5 12h14" />
      <path d="M13 6l6 6-6 6" />
    </svg>
  ),
  Download: (p: SVGProps<SVGSVGElement>) => (
    <svg {...stroke} {...p}>
      <path d="M12 4v14" />
      <path d="M6 12l6 6 6-6" />
    </svg>
  ),
  Close: (p: SVGProps<SVGSVGElement>) => (
    <svg {...stroke} {...p}>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </svg>
  ),
  GitHub: (p: SVGProps<SVGSVGElement>) => (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
      <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.89 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02a9.56 9.56 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2z" />
    </svg>
  ),
};

/* ── Platform detection ── */

type PlatformId = "mac" | "windows" | "linux" | "ios" | "android" | "web";

/**
 * Deliberately shallow UA sniffing: it only decides which build gets the top
 * box. Every other build stays one click away in the tiles under it, so an
 * unrecognised browser loses nothing.
 */
function detectPlatform(): PlatformId | null {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; touch points are what tell them apart.
  if (
    /iPhone|iPad|iPod/.test(ua) ||
    (/Mac/.test(ua) && navigator.maxTouchPoints > 1)
  )
    return "ios";
  if (/Android/.test(ua)) return "android";
  if (/Mac/.test(ua)) return "mac";
  if (/Win/.test(ua)) return "windows";
  if (/Linux|X11/.test(ua)) return "linux";
  return null;
}

/* Apple Silicon vs Intel is deliberately NOT detected. The macOS user agent
   claims "Intel Mac OS X" on every Mac, and the one real signal — the
   `architecture` client hint — is Chromium-only (no Safari, no Firefox) and
   reports x86 for a Chrome running under Rosetta. Guessing wrong is not
   symmetric either: an arm64 build refuses to launch on an Intel Mac, while an
   Intel build merely runs under Rosetta. So macOS gets both buttons and picks
   for itself. */

/* ── Page ── */

interface Asset {
  label: string;
  /** Release asset filename — rendered as a download button. */
  file?: string;
  /** Destination that isn't a release asset (the browser build). */
  href?: string;
  /** No published build yet — rendered as a muted chip, not a link. */
  pending?: boolean;
  /** No published build yet — a button that says who to write to for it. */
  ask?: boolean;
  /** In testing — a button that opens how to join the test. */
  test?: boolean;
  /** The tile's filled button; the rest are outlined. */
  primary?: boolean;
}

export default function DownloadPage() {
  const { t } = useTranslation();
  const [platform, setPlatform] = useState<PlatformId | null>(null);

  useEffect(() => {
    setPlatform(detectPlatform());
  }, []);

  /* The card the address points at (`/download#ios`, as the landing page's
     platform links do) is ringed. Read from the address rather than CSS
     `:target`, which does not follow an in-app navigation. */
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setPicked(window.location.hash.slice(1) || null);
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  /* The platform whose "ask for the build" dialog is open, by display name. */
  const [asking, setAsking] = useState<string | null>(null);
  // const askLabel = t("download.ask.cta", "Ask for the build");
  const [joiningTest, setJoiningTest] = useState(false);

  const platforms: {
    id: PlatformId;
    /** The small coloured line above the name. */
    kicker: string;
    name: string;
    desc: string;
    assets: Asset[];
  }[] = [
    {
      id: "mac",
      kicker: t("download.mac.kicker", "Desktop"),
      name: "macOS",
      desc: t(
        "download.mac.desc",
        "Signed and notarized by Apple. One build for Apple Silicon, one for Intel.",
      ),
      assets: [
        {
          label: t("download.mac.arm", "Apple Silicon .dmg"),
          file: FILES.macArm,
          primary: true,
        },
        { label: t("download.mac.intel", "Intel .dmg"), file: FILES.macIntel },
      ],
    },
    /* Windows and Linux are off the page for now. Their strings and filenames
       are still in place — uncomment a card (and `askLabel` above, for Windows)
       to bring it back. */
    // {
    //   id: "windows",
    //   kicker: t("download.mac.kicker", "Desktop"),
    //   name: "Windows",
    //   desc: t(
    //     "download.windows.desc",
    //     "No signed build yet. Until there is one, Tasfer runs in the browser on Windows.",
    //   ),
    //   assets: [{ label: askLabel, ask: true }],
    // },
    // {
    //   id: "linux",
    //   name: "Linux",
    //   desc: t("download.linux.desc", "Pick the package your distro speaks."),
    //   assets: [
    //     {
    //       label: t("download.linux.appimage", "AppImage"),
    //       file: FILES.linuxAppImage,
    //     },
    //     { label: t("download.linux.deb", "Debian .deb"), file: FILES.linuxDeb },
    //     {
    //       label: t("download.linux.pacman", "Arch .pacman"),
    //       file: FILES.linuxPacman,
    //     },
    //   ],
    // },
    {
      id: "ios",
      kicker: t("download.ios.kicker", "Phone and tablet"),
      name: "iOS",
      desc: t(
        "download.ios.desc",
        "On the App Store. The same notes as the desktop app, synced straight between your devices.",
      ),
      assets: [{ label: "App Store", href: APP_STORE_URL }],
    },
    /* Only while its test takes people in (lib/androidTest.ts). */
    ...(ANDROID_TEST_OPEN
      ? [
          {
            id: "android" as const,
            kicker: t("download.ios.kicker", "Phone and tablet"),
            name: "Android",
            desc: t(
              "download.android.testDesc",
              "In testing, before it opens to everyone on Google Play. Join and you get the app early, for free.",
            ),
            assets: [
              {
                label: t("download.android.testCta", "Join the test"),
                test: true,
              },
            ],
          },
        ]
      : []),
    {
      id: "web",
      kicker: t("download.web.kicker", "Browser"),
      name: t("download.web.name", "Web"),
      desc: ANDROID_TEST_OPEN
        ? t(
            "download.web.descTesting",
            "Nothing to install. Runs local-first in your browser, and it is the way in on Windows and Linux until their builds are out.",
          )
        : t(
            "download.web.desc",
            "Nothing to install. Runs local-first in your browser, and it is the way in on Windows, Linux and Android until their builds are out.",
          ),
      assets: [
        { label: t("download.web.cta", "Open Tasfer"), href: APP_OPEN_URL },
      ],
    },
  ];

  /* The top box is for the visitor's own device: its build on macOS and iOS,
     the browser build everywhere else. Before detection (what the prerendered
     HTML ships, and what a browser with JS off keeps) it is the browser build
     too, so the page is never a dead end. The other builds are the tiles
     under it. */
  const featuredId: PlatformId =
    platform === "mac" || platform === "ios" ? platform : "web";
  const featured = platforms.find((p) => p.id === featuredId)!;
  const others = platforms.filter((p) => p.id !== featuredId);
  const isMac = platform === "mac";
  const isIos = platform === "ios";

  const title =
    isMac || isIos
      ? t("download.titleFor", "Tasfer for {{platform}}", {
          platform: featured.name,
        })
      : platform
        ? t("download.titleWeb", "Tasfer in your browser")
        : t("download.titleAny", "Download Tasfer");

  /* A system with no build of its own is told so, in place of the browser
     build's general description. */
  const desc =
    platform === "windows" || platform === "linux"
      ? t(
          "download.desktopHint",
          "The build for your system is not out yet. This one runs in your browser, nothing to install.",
        )
      : platform === "android"
        ? ANDROID_TEST_OPEN
          ? t(
              "download.android.testHint",
              "The Android app is in testing. Join the test to get it early, or use Tasfer in your browser, nothing to install.",
            )
          : t(
              "download.mobileHint",
              "The store builds are not out yet. This one runs in your browser and installs to your home screen.",
            )
        : featured.desc;

  /* The one line in the note, as if just typed. */
  const shotText = t(
    "download.shot.line",
    "Flights are booked. These notes go straight to your phone.",
  );
  const shotLine = (peerId: string) => (
    <LiveNote className="ov" peerId={peerId} markdown={shotText}>
      <p>{shotText}</p>
    </LiveNote>
  );

  const me = t("home.lp.stage.peerLaptop", "Noor");

  return (
    <div className="lp dl">
      <main className="boxes" id="platforms">
        <section className="box dl-top">
          <div className="tile dl-me">
            <Link
              className="foot-brand dl-home"
              to="/home"
              aria-label={t("site.a11y.home", "Tasfer home")}
            >
              <BrandMark />
              <b>{t("brand.wordmark", "Tasfer")}</b>
            </Link>

            <div className="dl-krow">
              <span className="k">{t("download.kicker", "Download")}</span>
              {(isMac || isIos) && (
                <span className="dl-you">
                  {t("download.yourDevice", "Your device")}
                </span>
              )}
            </div>
            <h1>{title}</h1>
            <p>{desc}</p>

            <div className="viz">
              {isMac ? (
                <>
                  <a className="btn btn-primary" href={assetUrl(FILES.macArm)}>
                    <Icons.Download />
                    {t("download.mac.arm", "Apple Silicon .dmg")}
                  </a>
                  <a className="btn btn-ghost" href={assetUrl(FILES.macIntel)}>
                    <Icons.Download />
                    {t("download.mac.intel", "Intel .dmg")}
                  </a>
                </>
              ) : isIos ? (
                <>
                  <a className="btn btn-primary" href={APP_STORE_URL}>
                    {t("download.ios.cta", "Get it on the App Store")}
                    <Icons.Arrow />
                  </a>
                  <a className="btn btn-ghost" href={APP_OPEN_URL}>
                    {t("download.ios.safari", "Open in Safari")}
                  </a>
                </>
              ) : (
                <>
                  <a className="btn btn-primary" href={APP_OPEN_URL}>
                    {t("download.web.cta", "Open Tasfer")}
                    <Icons.Arrow />
                  </a>
                  {platform === "android" && ANDROID_TEST_OPEN && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => setJoiningTest(true)}
                    >
                      {t(
                        "download.android.testCtaLong",
                        "Join the Android test",
                      )}
                    </button>
                  )}
                </>
              )}
            </div>

            {isMac && (
              <p className="dl-hint">
                {t(
                  "download.macHint",
                  "Both builds are native. The Apple menu, then About This Mac, names your chip.",
                )}
              </p>
            )}
          </div>

          {/* The visitor's device, cropped by the box: a phone on iOS, a
              desktop window everywhere else (and before detection). `dark`:
              the well holds the app in its dark theme, whatever the site's
              theme is. */}
          <div className="stage dark dl-well">
            {isIos ? (
              <div className="wins solo-phone">
                <div className="phone">
                  <PhoneMock
                    label={t(
                      "download.shot.phoneAlt",
                      "Tasfer on an iPhone showing the note Lisbon, in May",
                    )}
                  >
                    {shotLine("shot-phone")}
                  </PhoneMock>
                </div>
              </div>
            ) : (
              <div className="wins solo-win">
                <div className={"win win-a " + (isMac ? "os-mac" : "os-win")}>
                  <DesktopMock
                    os={isMac ? "mac" : "win"}
                    me={me}
                    label={t(
                      "download.shot.desktopAlt",
                      "Tasfer in a desktop window: a sidebar of pages and the note Lisbon, in May",
                    )}
                  >
                    {shotLine("shot-desktop")}
                  </DesktopMock>
                </div>
              </div>
            )}
          </div>
        </section>

        {others.map((p) => (
          <section key={p.id} className="box tile w">
            <span className="k">{p.kicker}</span>
            <h2>{p.name}</h2>
            <p>{p.desc}</p>
            <div className="viz">
              {p.assets.map((a) =>
                a.ask || a.test ? (
                  <button
                    key={a.label}
                    type="button"
                    className="btn btn-ghost"
                    onClick={() =>
                      a.test ? setJoiningTest(true) : setAsking(p.name)
                    }
                  >
                    {a.label}
                  </button>
                ) : a.pending ? (
                  /* Not published yet: a flat chip, not a link. */
                  <span key={a.label} className="pill">
                    {a.label}
                    <small>{t("download.pending", "not yet published")}</small>
                  </span>
                ) : a.file ? (
                  <a
                    key={a.label}
                    className={
                      "btn " + (a.primary ? "btn-primary" : "btn-ghost")
                    }
                    href={assetUrl(a.file)}
                  >
                    <Icons.Download />
                    {a.label}
                  </a>
                ) : (
                  <a key={a.label} className="btn btn-ghost" href={a.href}>
                    {a.label}
                    <Icons.Arrow />
                  </a>
                ),
              )}
            </div>
          </section>
        ))}

        <section
          className="box tile w f"
          style={{ "--h": 300 } as CSSProperties}
        >
          <span className="k">{t("download.verify.kicker", "Verify")}</span>
          <h2>{t("download.verify.title", "Check it before you run it.")}</h2>
          <p>
            {t(
              "download.note",
              "macOS builds are notarized by Apple, and every release ships sha512 sums alongside the binaries.",
            )}
          </p>
          <div className="viz">
            {/* A shell command: left-to-right in every language, and focusable
                so a keyboard can scroll it when it overflows on a phone. The
                `$` prompt is drawn in CSS, so it is never copied. */}
            <div className="dl-cmd" dir="ltr">
              <code
                tabIndex={0}
                role="group"
                aria-label={t("download.verify.cmdLabel", "Checksum command")}
              >
                shasum -a 512 <b>{FILES.macArm}</b>
              </code>
              <CopyBtn
                className="dl-copy"
                text={`shasum -a 512 ${FILES.macArm}`}
              />
            </div>
          </div>
        </section>

        <section
          className="box tile w f"
          style={{ "--h": 200 } as CSSProperties}
        >
          <span className="k">{t("download.updates.kicker", "Updates")}</span>
          <h2>{t("download.updates.title", "It asks before it updates.")}</h2>
          <p>
            {t(
              "download.updates",
              "The desktop app checks GitHub for a newer release and asks before downloading one. Apart from spaces you choose to sync, that check is the only request it makes on its own.",
            )}
          </p>
          <div className="viz">
            <a
              className="btn btn-ghost"
              href={RELEASES_URL}
              target="_blank"
              rel="noreferrer"
            >
              {t("download.releaseNotes", "Release notes")}
            </a>
            <a
              className="btn btn-ghost"
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
            >
              <Icons.GitHub />
              {t("download.buildFromSource", "Build it from source")}
            </a>
          </div>
        </section>
      </main>

      <SiteFooter />

      <AndroidTestDialog
        open={joiningTest}
        onOpenChange={setJoiningTest}
        contactEmail={CONTACT_EMAIL}
      />

      {/* Who to write to for a build that is not published yet. Portalled to
          <body>, so its styles are not under `.lp`. */}
      <Dialog.Root
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="dl-ask-scrim" />
          <Dialog.Content className="dl-ask">
            <Dialog.Close
              className="dl-ask-close"
              aria-label={t("common.close", "Close")}
            >
              <Icons.Close />
            </Dialog.Close>
            <Dialog.Title className="dl-ask-title">
              {t("download.titleFor", "Tasfer for {{platform}}", {
                platform: asking ?? "",
              })}
            </Dialog.Title>
            <Dialog.Description className="dl-ask-body">
              {t(
                "download.ask.body",
                "This build is not published yet. To ask for it, write to us at:",
              )}
            </Dialog.Description>
            {/* An address: left-to-right in every language. */}
            <div className="dl-ask-mail" dir="ltr">
              <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
              <CopyBtn
                className="dl-ask-copy"
                text={CONTACT_EMAIL}
                label={t("download.ask.copy", "Copy email address")}
              />
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
