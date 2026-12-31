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
                "Tasfer is built on a simple principle: your data is yours. We don't collect it, we don't store it, we don't want it.",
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
            <h2>{t("privacy.noCollection", "No data collection")}</h2>
            <p>
              {t(
                "privacy.noCollectionDesc",
                "Tasfer runs on your device, and your notes are stored there. It sends them only when you sync, and they are encrypted on the way. We keep no copy and can't read them.",
              )}
            </p>
          </li>
          <li className="pv-item">
            <span className="pv-num" aria-hidden="true">
              02
            </span>
            <h2>{t("privacy.p2pSync", "Peer-to-peer sync")}</h2>
            <p>
              {t(
                "privacy.p2pSyncDesc",
                "Your devices connect directly to each other whenever they can. Our sync server helps them find each other. When they can't connect directly, it passes the encrypted data between them, notes included. It never gets the keys, so it can't read your notes, and it doesn't store them.",
              )}
            </p>
          </li>
          <li className="pv-item" id="no-tracking">
            <span className="pv-num" aria-hidden="true">
              03
            </span>
            <h2>{t("privacy.noAnalytics", "No analytics or tracking")}</h2>
            <p>
              {t(
                "privacy.noAnalyticsDesc",
                "No cookies, no trackers, no telemetry. We don't know who you are, what you write, or how you use the app.",
              )}
            </p>
          </li>
          <li className="pv-item" id="no-third-parties">
            <span className="pv-num" aria-hidden="true">
              04
            </span>
            <h2>{t("privacy.noThirdParty", "No ads or data sales")}</h2>
            <p>
              {t(
                "privacy.noThirdPartyDesc",
                "We show no ads, work with no data brokers and never sell your data.",
              )}
            </p>
          </li>
          <li className="pv-item">
            <span className="pv-num" aria-hidden="true">
              05
            </span>
            <h2>{t("privacy.openSource", "Open source")}</h2>
            <p>
              {t(
                "privacy.openSourceDesc",
                "Don't take our word for it. The entire codebase is open source — you can verify every claim on this page yourself.",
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
            <p>
              {t(
                "privacy.ipAddressDesc",
                "Any service you connect to online can see your IP address. Cloudflare runs our sync server, so it can see yours when you sync, but not what you write. Google can see it if Tasfer uses Google's server to help your devices connect. The devices you sync with can see it too. So can Cloudflare and Vercel when you use our website or the web app, GitHub when Tasfer checks for updates, and jsDelivr or unpkg when you download a spelling dictionary. We don't save IP addresses ourselves.",
              )}
            </p>
          </li>
          {/* Last, so the other numbers hold while the test is closed. */}
          {ANDROID_TEST_OPEN && (
            <li className="pv-item" id="android-testers">
              <span className="pv-num" aria-hidden="true">
                07
              </span>
              <h2>{t("privacy.testers", "Android testers")}</h2>
              <p>
                {t(
                  "privacy.testersDesc",
                  "To test the Android app before it is public, you join a Google Group, and we can see the email address you join with. We use it only for the test. Google runs the group under its own privacy policy, and you can leave it at any time.",
                )}
              </p>
            </li>
          )}
          </ol>
          <Operator />
          <p className="pv-contact">
            {t("privacy.contact", "Questions? Reach out at")}{" "}
            <a href="mailto:hi@tasfer.app">hi@tasfer.app</a>
          </p>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
