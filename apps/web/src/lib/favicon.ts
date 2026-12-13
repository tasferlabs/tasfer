import { publicAssetUrl } from "./publicAssetUrl";

type FaviconTheme = "light" | "dark";

const faviconEnvironment = import.meta.env.DEV
  ? "development"
  : import.meta.env.VERCEL_ENV === "preview"
    ? "preview"
    : null;

export function faviconUrl(theme: FaviconTheme): string {
  if (!faviconEnvironment) {
    return publicAssetUrl(`favicon-${theme}.svg`);
  }

  const styles = getComputedStyle(document.documentElement);
  const backgroundToken =
    faviconEnvironment === "development" ? "--success" : "--info";
  const foregroundToken =
    faviconEnvironment === "development"
      ? "--success-foreground"
      : "--info-foreground";
  const background = styles.getPropertyValue(backgroundToken).trim();
  const foreground = styles.getPropertyValue(foregroundToken).trim();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="102" fill="${background}"/><path d="M 63.7 9.87 Q 90.61 33.27 97.68 65.09 A 7.61 7.61 0 0 1 95.63 72.12 Q 66.54 101.21 43.95 129.17 A 7.61 7.61 0 0 1 31.34 128.02 Q 17.14 101.8 2.94 73.41 A 7.61 7.61 0 0 1 3.85 65.19 Q 28.02 35.52 53.31 10.23 A 7.61 7.61 0 0 1 63.7 9.87 Z" transform="translate(118.5 63.5) scale(2.75)" fill="${foreground}"/></svg>`;

  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
