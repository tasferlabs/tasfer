#!/usr/bin/env node
// Generates the Google Play listing images: the icon, the feature graphic and
// the phone screenshots, in fastlane/metadata/android/en-US/images.
//
// The App Store pictures cannot be reused. They show an iPhone and the iPhone
// look, and at 1290x2796 they are taller than the 9:16 Play asks for. These
// start from captures of the real Android app (see fastlane/metadata/README.md)
// and put them on the same dotted stage under the same serif
// headlines, without a drawn phone, which Google advises against.
//
// Usage: node scripts/generate-play-store-images.mjs --captures DIR
//   DIR holds writing.png, calendar.png, math.png and pages.png, 1080x1920.

import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(webRoot, "..", "..");
const sharp = createRequire(join(repo, "brand", "package.json"))("sharp");
const { chromium } = createRequire(
  join(webRoot, "skills", "run-web", "package.json"),
)("playwright");

const at = process.argv.indexOf("--captures");
if (at < 0 || !process.argv[at + 1]) {
  throw new Error("Pass --captures DIR, the folder with the Android captures.");
}
const captures = resolve(process.argv[at + 1]);
const outputDir = join(
  repo,
  "fastlane",
  "metadata",
  "android",
  "en-US",
  "images",
);
const fontDir = join(webRoot, "node_modules", "@fontsource");

const dataUrl = async (path, type) =>
  `data:${type};base64,${(await readFile(path)).toString("base64")}`;
const font = async (family, pkg, weight) =>
  `@font-face{font-family:"${family}";font-weight:${weight};src:url(${await dataUrl(
    join(fontDir, pkg, "files", `${pkg}-latin-${weight}-normal.woff2`),
    "font/woff2",
  )}) format("woff2")}`;
const fontFaces = (
  await Promise.all([
    font("Libre Baskerville", "libre-baskerville", 400),
    font("Poppins", "poppins", 400),
    font("Poppins", "poppins", 500),
  ])
).join("\n");
const logo = await dataUrl(join(repo, "brand", "logo.svg"), "image/svg+xml");

// The site's two stages, as in generate-app-store-screenshots.mjs.
const themes = {
  light: {
    stage: "#f0f1ee",
    dot: "#7c817b",
    ink: "#16181a",
    muted: "#5d625e",
    drop: 0.18,
    edge: "rgb(0 0 0 / 0.1)",
  },
  dark: {
    stage: "#0d0d10",
    dot: "#4a4d55",
    ink: "#f4f4f1",
    muted: "#a3a6ad",
    drop: 0.6,
    edge: "rgb(255 255 255 / 0.14)",
  },
};

const baseCss = (theme) => `
  ${fontFaces}
  * { margin: 0; box-sizing: border-box; }
  body {
    position: relative;
    height: 100vh;
    overflow: hidden;
    background: ${theme.stage};
    color: ${theme.ink};
    -webkit-font-smoothing: antialiased;
  }
  .dots {
    position: absolute;
    inset: 0;
    background: radial-gradient(${theme.dot} 1.2px, transparent 2px);
    background-size: 36px 36px;
    opacity: 0.85;
    mask: radial-gradient(80% 70% at 50% 55%, #000 0, transparent 100%);
  }
  h1 { font: 400 76px/1.1 "Libre Baskerville", serif; letter-spacing: -0.025em; }
  p { font: 400 34px/1.3 "Poppins", sans-serif; color: ${theme.muted}; }
`;

const phoneHtml = async (shot, theme) => `<!doctype html><meta charset="utf-8"><style>
  ${baseCss(theme)}
  .copy { position: absolute; left: 90px; right: 90px; top: 84px; }
  p { margin-top: 22px; }
  img {
    position: absolute;
    left: 90px;
    top: 318px;
    width: 900px;
    height: 1600px;
    border-radius: 44px 44px 0 0;
    box-shadow: 0 0 0 1px ${theme.edge}, 0 40px 110px rgb(0 0 0 / ${theme.drop});
  }
</style><div class="dots"></div>
<div class="copy"><h1>${shot.title}</h1><p>${shot.subtitle}</p></div>
<img src="${await dataUrl(join(captures, shot.source), "image/png")}" alt="">`;

const featureHtml = async (_shot, theme) => `<!doctype html><meta charset="utf-8"><style>
  ${baseCss(theme)}
  .copy { position: absolute; left: 56px; inset-block: 0; display: grid; align-content: center; }
  .brand { display: flex; align-items: center; gap: 12px; margin-bottom: 28px; font: 500 24px/1 "Poppins", sans-serif; }
  .brand img { height: 36px; }
  h1 { font-size: 56px; }
  p { margin-top: 20px; font-size: 22px; line-height: 1.4; }
  .screens { position: absolute; left: 418px; top: 0; transform: rotate(-8deg); transform-origin: 300px 250px; }
  .screens img {
    position: absolute;
    width: 206px;
    border-radius: 18px;
    box-shadow: 0 0 0 1px ${theme.edge}, 0 20px 50px rgb(0 0 0 / ${theme.drop});
  }
</style>
<div class="copy"><div class="brand"><img src="${logo}" alt="">Tasfer</div>
<h1>Notes that<br>stay yours.</h1>
<p>Notes, tasks and calendar,<br>on your devices.</p></div>
<div class="screens">${(
  await Promise.all(
    // Every screen shows whole or runs off the edge; none covers another.
    [
      ["calendar.png", 0, 62],
      ["math.png", 222, 78],
      ["pages.png", 444, 94],
      ["writing.png", 0, 444],
      ["writing.png", 222, -304],
      ["pages.png", 222, 460],
      ["calendar.png", 444, -288],
    ].map(
      async ([file, left, top]) =>
        `<img style="left:${left}px;top:${top}px" src="${await dataUrl(join(captures, file), "image/png")}" alt="">`,
    ),
  )
).join("")}</div>`;

const shots = [
  {
    file: "phoneScreenshots/01-notes-stay-yours.png",
    source: "writing.png",
    theme: "light",
    title: "Notes that stay yours.",
    subtitle: "On your device, with no account.",
  },
  {
    file: "phoneScreenshots/02-plan-your-day.png",
    source: "calendar.png",
    theme: "light",
    title: "Your day, planned.",
    subtitle: "A calendar beside your notes.",
  },
  {
    file: "phoneScreenshots/03-beautiful-math.png",
    source: "math.png",
    theme: "dark",
    title: "Beautiful math, inline.",
    subtitle: "From quick equations to deep work.",
  },
  {
    file: "phoneScreenshots/04-every-page-in-reach.png",
    source: "pages.png",
    theme: "light",
    title: "Every page, in reach.",
    subtitle: "Spaces, subpages and colors.",
  },
];

await mkdir(join(outputDir, "phoneScreenshots"), { recursive: true });
const browser = await chromium.launch();
// Drawn at twice the size and scaled down, so the small screens stay sharp.
const page = await browser.newPage({ deviceScaleFactor: 2 });

// Play refuses transparency in everything but the icon.
async function render(shot, html, width, height) {
  const theme = themes[shot.theme];
  await page.setViewportSize({ width, height });
  await page.setContent(await html(shot, theme), { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  const output = join(outputDir, shot.file);
  await sharp(await page.screenshot({ type: "png" }))
    .resize(width, height)
    .flatten({ background: theme.stage })
    .toColorspace("srgb")
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(output);
  console.log("generated", output);
}

try {
  for (const shot of shots) {
    const { width, height } = await sharp(join(captures, shot.source)).metadata();
    if (width !== 1080 || height !== 1920) {
      throw new Error(`${shot.source} is ${width}x${height}; capture at 1080x1920.`);
    }
    await render(shot, phoneHtml, 1080, 1920);
  }
  await render(
    { file: "featureGraphic.png", theme: "light" },
    featureHtml,
    1024,
    500,
  );
} finally {
  await browser.close();
}

// The launcher icon's own face: the green mark on a white plate, full bleed.
// Play rounds the corners itself.
const icon = join(outputDir, "icon.png");
await sharp({
  create: { width: 512, height: 512, channels: 4, background: "#ffffff" },
})
  .composite([
    {
      input: await sharp(join(repo, "brand", "logo.svg"), { density: 600 })
        .resize({ height: 300 })
        .toBuffer(),
      gravity: "centre",
    },
  ])
  .png({ compressionLevel: 9 })
  .toFile(icon);
console.log("generated", icon);
