"use client";

import { Link } from "@/components/Link";
import BrandMark from "@/components/BrandMark";
import { Operator } from "@/components/Operator";
import { SiteFooter } from "@/components/SiteFooter";
import { useTranslation } from "react-i18next";
import "../PrivacyPage/PrivacyPage.css";

/** Last substantive revision of these terms. Formatted in the active locale. */
const LAST_UPDATED = "2026-12-31";

/** The terms of use. The same layout and styles as the privacy policy
 *  (`.lp.pv` in PrivacyPage.css), so the two always look alike. */
export default function TermsPage() {
  const { t, i18n } = useTranslation();
  // Western digits, as on the privacy page.
  const lastUpdated = new Intl.DateTimeFormat(i18n.language, {
    year: "numeric",
    month: "long",
    day: "numeric",
    numberingSystem: "latn",
  }).format(new Date(`${LAST_UPDATED}T00:00:00`));

  const items = [
    {
      id: "your-notes",
      title: t("terms.yourNotes", "Your notes are yours"),
      text: t(
        "terms.yourNotesDesc",
        "You own what you write, and you are responsible for it. We claim no rights to it. Your notes live on your devices and the devices you share them with. We have no copy.",
      ),
    },
    {
      id: "backups",
      title: t("terms.backups", "Keep a backup"),
      text: t(
        "terms.backupsDesc",
        "We work hard to keep your notes safe, but we can't promise you will never lose any. We have no copy, so we can't restore them for you. Save your own backup often, from Settings → Data → Export all.",
      ),
    },
    {
      id: "sync-server",
      title: t("terms.syncServer", "The sync server"),
      text: t(
        "terms.syncServerDesc",
        "Our server helps your devices find each other. When they can't connect directly, it passes encrypted data between them, without reading or storing your notes. It may sometimes be slow or unavailable, and we may change or stop it. The notes on your device keep working without it.",
      ),
    },
    {
      id: "not-allowed",
      title: t("terms.notAllowed", "What's not allowed"),
      text: t(
        "terms.notAllowedDesc",
        "Don't use the sync server to break the law, harm others or spread malware. Don't attack it, overload it, get around its limits, or use it to carry traffic that has nothing to do with Tasfer.",
      ),
    },
    {
      id: "enforcement",
      title: t("terms.enforcement", "If the rules are broken"),
      text: t(
        "terms.enforcementDesc",
        "Notes are encrypted, so we can't read or review them. The server automatically limits some connection requests, and we may limit or block connections that break these rules. If you think we got it wrong, email us and a person will look at it.",
      ),
    },
    {
      id: "open-source",
      title: t("terms.openSource", "Open source"),
      text: t(
        "terms.openSourceDesc",
        "Tasfer's source code comes with open source licenses. They decide how you may use, change and share the code, and nothing here takes those rights away.",
      ),
    },
    {
      id: "no-guarantee",
      title: t("terms.noGuarantee", "No guarantee"),
      text: t(
        "terms.noGuaranteeDesc",
        "Tasfer is free and comes as it is. As far as the law allows, we give no guarantee and are not liable for lost notes or other damage from using it. This does not limit your rights as a consumer, or any liability that the law does not let us exclude.",
      ),
    },
    {
      id: "changes",
      title: t("terms.changes", "Changes to these terms"),
      text: t(
        "terms.changesDesc",
        "If we change these terms, we update this page and its date. We also announce important changes in Tasfer's release notes.",
      ),
    },
  ];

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
            <p className="pv-kicker">{t("terms.kicker", "Terms")}</p>
            <h1 className="h2">{t("terms.title", "Terms of use")}</h1>
            <p className="lede">
              {t(
                "terms.intro",
                "Tasfer is free and needs no account. A few simple rules come with it, and by using Tasfer you agree to them.",
              )}
            </p>
            <p className="pv-date">
              {t("terms.lastUpdated", "Last updated")}: {lastUpdated}
            </p>
          </div>
        </header>

        <section className="box pv-body">
          <ol className="pv-items">
            {items.map((item, index) => (
              <li className="pv-item" id={item.id} key={item.id}>
                <span className="pv-num" aria-hidden="true">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <h2>{item.title}</h2>
                <p>{item.text}</p>
              </li>
            ))}
          </ol>
          <Operator />
          <p className="pv-contact">
            {t(
              "terms.contact",
              "Questions, complaints or a legal request? Write to us in English at",
            )}{" "}
            <a href="mailto:hi@tasfer.app">hi@tasfer.app</a>
          </p>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
