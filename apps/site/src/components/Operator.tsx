"use client";

import { useTranslation } from "react-i18next";

/** Who runs Tasfer. Change it here and both legal pages follow. */
const OPERATOR_NAME = "Hamza Khuswan";
const OPERATOR_ADDRESS = "Holgersgatan 5N, 311 35 Falkenberg, Sweden";

/** Who "we" are and where to write to us by post, at the end of the privacy
 *  policy and the terms. Styled by `.pv-contact` in PrivacyPage.css. */
export function Operator() {
  const { t } = useTranslation();

  return (
    <p className="pv-contact">
      {t(
        "legal.operator",
        "Tasfer is run by {{name}}, a sole trader in Sweden. That is who “we” means on this page.",
        { name: OPERATOR_NAME },
      )}
      <br />
      {t("legal.address", "Address")}: <bdi>{OPERATOR_ADDRESS}</bdi>
    </p>
  );
}
