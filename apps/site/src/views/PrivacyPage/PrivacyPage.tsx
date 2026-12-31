"use client";

import { Link } from "@/components/Link";
import BrandMark from "@/components/BrandMark";
import { Operator } from "@/components/Operator";
import { SiteFooter } from "@/components/SiteFooter";
import { useTranslation } from "react-i18next";
import { ANDROID_TEST_OPEN } from "@/lib/androidTest";
import "./PrivacyPage.css";

/** Last substantive revision of this policy. Formatted in the active locale. */
const LAST_UPDATED = "2026-12-31";

/** The privacy policy, on the mosaic system (`.lp` in styles/globals.css): a
 *  head box with the way home and the title, the policy in an outlined
 *  reading box, then the shared footer. */
export default function PrivacyPage() {
  const { t, i18n } = useTranslation();
  // numberingSystem: "latn" because every other number in ar.json is written
  // with Western digits; Intl would otherwise default Arabic to Arabic-Indic.
  const lastUpdated = new Intl.DateTimeFormat(i18n.language, {
    year: "numeric",
    month: "long",
    day: "numeric",
    numberingSystem: "latn",
  }).format(new Date(`${LAST_UPDATED}T00:00:00`));

  return (
    <div className="lp pv">
      <main className="boxes pv-main">
        <header className="box pv-head">
          <Link
            className="foot-brand pv-home"
            to="/home"
            aria-label={t("site.a11y.home", "Tasfer home")}
          >
            <BrandMark />
            <b>{t("brand.wordmark", "Tasfer")}</b>
          </Link>
          <div className="pv-title">
            <p className="pv-kicker">{t("privacy.kicker", "Privacy")}</p>
            <h1 className="h2">{t("privacy.title", "Privacy policy")}</h1>
            <p className="lede">
              {t(
                "privacy.intro",
                "Your data is yours. We don't collect it, we don't store it, and we don't want it. Here's how that works.",
              )}
            </p>
            <p className="pv-date">
              {t("privacy.lastUpdated", "Last updated")}: {lastUpdated}
            </p>
          </div>
        </header>

        <section className="box pv-body">
          <ol className="pv-items">
          <li className="pv-item" id="no-data-collection">
            <span className="pv-num" aria-hidden="true">
              01
            </span>
            <h2>{t("privacy.noCollection", "We don't collect your data")}</h2>
            <p>
              {t(
                "privacy.noCollectionDesc",
                "Tasfer runs on your device, and that's where your notes live. It only sends them when you sync, and they're encrypted on the way. We don't have a copy, and we can't read them.",
              )}
            </p>
          </li>
          <li className="pv-item">
            <span className="pv-num" aria-hidden="true">
              02
            </span>
            <h2>{t("privacy.p2pSync", "How sync works")}</h2>
            <p>
              {t(
                "privacy.p2pSyncDesc",
                "Our sync server helps your devices find each other. Then they talk directly whenever they can. When they can't, the server passes the encrypted data between them, and that includes your notes. It never gets the keys, so it can't read your notes, and it doesn't store them.",
              )}
            </p>
          </li>
          <li className="pv-item" id="no-tracking">
            <span className="pv-num" aria-hidden="true">
              03
            </span>
            <h2>{t("privacy.noAnalytics", "We don't track you")}</h2>
            <p>
              {t(
                "privacy.noAnalyticsDesc",
                "No trackers, no analytics, no telemetry. The only cookie we set remembers your language. We don't know who you are, what you write or how you use the app.",
              )}
            </p>
          </li>
          <li className="pv-item" id="no-third-parties">
            <span className="pv-num" aria-hidden="true">
              04
            </span>
            <h2>{t("privacy.noThirdParty", "No ads, no selling your data")}</h2>
            <p>
              {t(
                "privacy.noThirdPartyDesc",
                "We don't show ads, we don't work with data brokers, and we never sell your data.",
              )}
            </p>
          </li>
          <li className="pv-item">
            <span className="pv-num" aria-hidden="true">
              05
            </span>
            <h2>{t("privacy.openSource", "See for yourself")}</h2>
            <p>
              {t(
                "privacy.openSourceDesc",
                "You don't have to take our word for it. All of Tasfer's code is open source, so you can check every claim on this page.",
              )}
            </p>
          </li>
          {/* From here on, not in the numbered preview image, which lists
              01–05 (scripts/generate-og.mjs). */}
          <li className="pv-item" id="ip-address">
            <span className="pv-num" aria-hidden="true">
              06
            </span>
            <h2>{t("privacy.ipAddress", "Who can see your IP address")}</h2>
            <div className="pv-text">
              <p>
                {t(
                  "privacy.ipAddressDesc",
                  "Your IP address is a bit like a return address: any service you connect to online can see it. We don't save it ourselves, but these can see it:",
                )}
              </p>
              <ul>
                <li>
                  {t(
                    "privacy.ipSync",
                    "Cloudflare, when you sync. It runs our sync server, but it can't see what you write.",
                  )}
                </li>
                <li>{t("privacy.ipDevices", "The devices you sync with.")}</li>
                <li>
                  {t(
                    "privacy.ipGoogle",
                    "Google, if Tasfer uses Google's server to help your devices connect.",
                  )}
                </li>
                <li>
                  {t(
                    "privacy.ipWebsite",
                    "Cloudflare and Vercel, when you use our website or the web app.",
                  )}
                </li>
                <li>
                  {t(
                    "privacy.ipUpdates",
                    "GitHub, when Tasfer checks for updates.",
                  )}
                </li>
                <li>
                  {t(
                    "privacy.ipDictionaries",
                    "jsDelivr or unpkg, when you download a spelling dictionary.",
                  )}
                </li>
              </ul>
            </div>
          </li>
          {/* Last, so the other numbers hold while the test is closed. */}
          {ANDROID_TEST_OPEN && (
            <li className="pv-item" id="android-testers">
              <span className="pv-num" aria-hidden="true">
                07
              </span>
              <h2>{t("privacy.testers", "If you test the Android app")}</h2>
              <p>
                {t(
                  "privacy.testersDesc",
                  "To try the app before it's public, you join a Google Group. We can see the email address you join with, and we only use it for the test. Google runs the group under its own privacy policy. You can leave whenever you like.",
                )}
              </p>
            </li>
          )}
          </ol>
          <Operator />
          <p className="pv-contact">
            {t("privacy.contact", "Something unclear? Just ask us at")}{" "}
            <a href="mailto:hi@tasfer.app">hi@tasfer.app</a>
          </p>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
