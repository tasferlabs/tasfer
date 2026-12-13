import "@/styles/globals.css";
import "@fontsource/poppins/400.css";
import "@fontsource/poppins/500.css";
import "@fontsource/poppins/600.css";
import "@fontsource/libre-baskerville/400.css";
import "./NotFoundPage.css";

import BrandMark from "@/components/BrandMark";
import { Link } from "@/components/Link";
import { APP_OPEN_URL } from "@/lib/appUrl";
import { getDictionary } from "@/lib/i18n/locales";
import { ThemeProvider } from "@/providers/ThemeProvider";

/** The site-wide 404, on the mosaic system (`.lp` in styles/globals.css): one
 *  centred box. It sits outside `[lang]`, so it reads the English dictionary
 *  directly and its links fall back to the default locale. */
export default function NotFound() {
  const dictionary = getDictionary("en");

  return (
    <ThemeProvider>
      <div className="lp nf">
        <main className="box nf-box">
          <Link
            className="foot-brand"
            to="/home"
            aria-label={dictionary["site.a11y.home"]}
          >
            <BrandMark />
            <b>{dictionary["brand.wordmark"]}</b>
          </Link>
          <h1 className="h2">{dictionary["notFound.title"]}</h1>
          <p className="lede">{dictionary["notFound.body"]}</p>
          <div className="cta">
            <a className="btn btn-primary" href={APP_OPEN_URL}>
              {dictionary["docs.nav.openApp"]}
            </a>
            <Link className="btn btn-ghost" to="/home">
              {dictionary["notFound.goHome"]}
            </Link>
          </div>
        </main>
      </div>
    </ThemeProvider>
  );
}
