import type { NextConfig } from "next";
import createMDX from "@next/mdx";
import { withMicrofrontends } from "@vercel/microfrontends/next/config";
import { fileURLToPath } from "node:url";

/**
 * Tasfer site (marketing home + docs + privacy).
 *
 * Static export to match the existing static-hosting model (served behind the
 * same Traefik/CDN as the editor SPA). All pages are pre-rendered to plain
 * HTML; client components hydrate for interactivity (theme, search, scroll-spy).
 */
// The live notes on the landing and download pages run the real editor. There
// is no workspace, so tsconfig `paths` points `@tasfer/editor` at the package's
// build (`npm run packages` makes it; the site build already needs it for the
// API reference). The package sits outside this app, so the repo is the root
// the bundler may read from.
const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  // Pinned, so Next doesn't guess a root from whichever lockfile it finds. It
  // is the repo and not this app because of the editor import above.
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
  // next/image optimization needs a server; the static export uses plain <img>.
  images: { unoptimized: true },
  // TypeScript 7 has no JS compiler API; invoke the native tsc CLI instead.
  experimental: { useTypeScriptCli: true },
  // The repo curates its own AGENTS.md/CLAUDE.md at the root; don't let
  // `next dev` generate per-app ones.
  agentRules: false,
  // `next dev` refuses its own scripts to any host but localhost, so a phone
  // opening the site by the Mac's LAN address gets a page that never hydrates
  // (no button works). Allow private-network addresses and Bonjour names.
  // Dev only: the static export ignores it.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*", "*.local"],
  // NEXT_PUBLIC_APP_URL overrides the editor origin outside Vercel's
  // microfrontend routing and is exposed automatically by the public prefix.
  // VERCEL itself is server-only, so mirror it into a public flag the client
  // bundle can inline — appUrl.ts needs it to link to the /app microfrontend.
  env: { NEXT_PUBLIC_ON_VERCEL: process.env.VERCEL ? "1" : "" },
};

// The docs articles (src/views/DocsPage/pages/**/*.mdx) are MDX imported as
// components; routes themselves stay .tsx, so pageExtensions is untouched.
// Code samples are fenced blocks (markdown keeps their indentation intact —
// JSX attribute expressions don't) rendered through the mdx-components map.
// remarkFrontmatter parses the leading `---` YAML; remarkMdxFrontmatter then
// re-exports it as a named `frontmatter` export each .mdx module exposes
// (consumed by internalsNav.tsx). Order matters: parse before re-export.
// Plugins are path/name strings (not imported functions): Turbopack requires
// MDX loader options to be serializable. remarkCodeMeta (meta string → data-meta
// attribute for CodeFence) lives in scripts/remark-code-meta.mjs.
const withMDX = createMDX({
  options: {
    remarkPlugins: [
      "remark-gfm",
      "remark-frontmatter",
      "remark-mdx-frontmatter",
      fileURLToPath(new URL("./scripts/remark-code-meta.mjs", import.meta.url)),
    ],
  },
});

export default withMicrofrontends(withMDX(nextConfig));
