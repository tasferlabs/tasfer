import type { Metadata } from "next";

import { getDictionary, isLng } from "@/lib/i18n/locales";
import { getOgImage } from "@/lib/og";
import { absoluteUrl, alternates, localizedPath, SITE_NAME } from "@/lib/seo";
import TermsPage from "@/views/TermsPage/TermsPage";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ lang: string }>;
}): Promise<Metadata> {
  const { lang } = await params;
  if (!isLng(lang)) return {};
  const dictionary = getDictionary(lang);
  const title = dictionary["terms.metadata.title"];
  const description = dictionary["terms.metadata.description"];
  // No card of its own: the site-wide one fits a page this plain.
  const image = getOgImage("home", lang);

  return {
    title,
    description,
    alternates: alternates(lang, "terms"),
    openGraph: {
      type: "website",
      locale: lang,
      siteName: SITE_NAME,
      title,
      description,
      url: absoluteUrl(localizedPath(lang, "terms")),
      images: [{ url: image, width: 1200, height: 630, alt: title }],
    },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default function Page() {
  return <TermsPage />;
}
