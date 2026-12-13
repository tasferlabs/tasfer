"use client";

import { useTranslation } from "react-i18next";

import {
  AndroidPhoneMock,
  DesktopMock,
  PhoneMock,
} from "@/views/HomePage/AppMock";

/* The app in each place it runs, side by side: a Mac window, a browser,
   an iPhone and an Android phone, each on its own small stage with a caption
   under it.
   The devices are the landing page's drawn ones (views/HomePage/AppMock.tsx),
   still here: no live note, so the article stays light. Their layout lives in
   DocsPage.css (`.dx-shots`). */
export function DeviceShots() {
  const { t } = useTranslation();
  const me = t("home.lp.stage.peerLaptop", "Noor");
  /* A `div`, not a `p`: the article styles its paragraphs, and this line is
     part of the picture. */
  const line = (
    <div className="ov">
      <div>
        {t(
          "download.shot.line",
          "Flights are booked. These notes go straight to your phone.",
        )}
      </div>
    </div>
  );

  return (
    <div className="dx-shots">
      <figure className="dx-shot">
        <div className="stage dark">
          <div className="win os-mac">
            <DesktopMock
              os="mac"
              me={me}
              label={t(
                "home.lp.stage.macAlt",
                "Tasfer in a Mac window: a sidebar of pages and the note Lisbon, in May",
              )}
            >
              {line}
            </DesktopMock>
          </div>
        </div>
        <figcaption>{t("docs.shots.mac", "Mac")}</figcaption>
      </figure>

      <figure className="dx-shot">
        <div className="stage dark">
          <div className="win os-web">
            <DesktopMock
              os="web"
              me={me}
              label={t(
                "docs.shots.webAlt",
                "Tasfer in a browser: a sidebar of pages and the note Lisbon, in May",
              )}
            >
              {line}
            </DesktopMock>
          </div>
        </div>
        <figcaption>{t("docs.shots.web", "Web")}</figcaption>
      </figure>

      <figure className="dx-shot dx-shot-phone">
        <div className="stage dark">
          <div className="phone">
            <PhoneMock
              label={t(
                "download.shot.phoneAlt",
                "Tasfer on an iPhone showing the note Lisbon, in May",
              )}
            >
              {line}
            </PhoneMock>
          </div>
        </div>
        <figcaption>{t("docs.shots.phone", "iPhone")}</figcaption>
      </figure>

      <figure className="dx-shot dx-shot-phone">
        <div className="stage dark">
          <div className="phone is-android">
            <AndroidPhoneMock
              label={t(
                "docs.shots.androidAlt",
                "Tasfer on an Android phone showing the note Lisbon, in May",
              )}
            >
              {line}
            </AndroidPhoneMock>
          </div>
        </div>
        <figcaption>{t("docs.shots.android", "Android")}</figcaption>
      </figure>
    </div>
  );
}
