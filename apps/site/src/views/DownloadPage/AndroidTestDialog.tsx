"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Trans, useTranslation } from "react-i18next";
import {
  ANDROID_TEST_GROUP_URL,
  ANDROID_TEST_PLAY_URL,
} from "@/lib/androidTest";

const stroke = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: "2.2",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

/** Leaves the site. `dir-arrow` (globals.css) mirrors it in right-to-left pages. */
const OutIcon = () => (
  <svg {...stroke} className="dir-arrow">
    <path d="M8 16L17 7" />
    <path d="M9 7h8v8" />
  </svg>
);

/**
 * How to join the test of the Android app: the testers' group, then Google
 * Play. A centred dialog, and a sheet at the bottom edge on a phone. Its styles
 * are in DownloadPage.css.
 */
export function AndroidTestDialog({
  open,
  onOpenChange,
  contactEmail,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where testers report what breaks. */
  contactEmail: string;
}) {
  const { t } = useTranslation();

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dl-ask-scrim" />
        <Dialog.Content className="dl-ask dl-test">
          <Dialog.Close
            className="dl-ask-close"
            aria-label={t("common.close", "Close")}
          >
            <svg {...stroke}>
              <path d="M6 6l12 12" />
              <path d="M18 6L6 18" />
            </svg>
          </Dialog.Close>
          <Dialog.Title className="dl-ask-title">
            {t("download.test.title", "Test Tasfer on Android")}
          </Dialog.Title>
          <Dialog.Description className="dl-ask-body">
            {t(
              "download.test.body",
              "Get the app before it is public on Google Play. Use the Google account that is on your phone for both steps.",
            )}
          </Dialog.Description>

          <ol className="dl-test-steps">
            <li>
              <span className="dl-test-n" aria-hidden="true">
                1
              </span>
              <div>
                <h3>
                  {t("download.test.joinTitle", "Join the testers’ group")}
                </h3>
                <p>
                  {t(
                    "download.test.joinBody",
                    "A Google Group. It tells Google Play who can install the test.",
                  )}
                </p>
                <a
                  className="dl-test-go is-main"
                  href={ANDROID_TEST_GROUP_URL}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("download.test.joinCta", "Join the group")}
                  <OutIcon />
                </a>
              </div>
            </li>
            <li>
              <span className="dl-test-n" aria-hidden="true">
                2
              </span>
              <div>
                <h3>
                  {t("download.test.playTitle", "Say yes on Google Play")}
                </h3>
                <p>
                  {t(
                    "download.test.playBody",
                    "Choose to become a tester, then install Tasfer from the same page.",
                  )}
                </p>
                <a
                  className="dl-test-go"
                  href={ANDROID_TEST_PLAY_URL}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("download.test.playCta", "Open Google Play")}
                  <OutIcon />
                </a>
              </div>
            </li>
          </ol>

          <p className="dl-test-note">
            <Trans
              i18nKey="download.test.note"
              defaults="Please keep it installed for at least two weeks, and tell us what breaks at <mail>{{email}}</mail>. We can see the address you join with, and use it only for this test."
              values={{ email: contactEmail }}
              components={{
                mail: <a href={`mailto:${contactEmail}`} dir="ltr" />,
              }}
            />
          </p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
