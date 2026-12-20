import { SITE_URL } from "@/app/routes/siteUrl";

export const REPO_URL = "https://github.com/tasferlabs/tasfer";
export const ISSUES_URL = `${REPO_URL}/issues`;

/**
 * A page on the marketing/docs site. The locale segment is hard-coded because
 * the site ships English only (`SUPPORTED_LNGS` in apps/site), so following the
 * app's language would produce a 404 the moment the UI is in Arabic. The
 * trailing slash matches the site's `trailingSlash: true` and saves a redirect.
 */
export const siteLink = (path: string) => `${SITE_URL}/en/${path}/`;
