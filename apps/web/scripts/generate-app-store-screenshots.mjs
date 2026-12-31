#!/usr/bin/env node
// Generates the App Store and styled PWA screenshots from a deterministic local
// Tasfer run.
// It never uses the production/beta site or a personal browser profile.
//
// The pictures follow the site's own look (apps/site/src/styles/globals.css):
// the dotted stage, the serif headline, and the iPhone drawn the way the home
// page draws it, with the real app filling its screen edge to edge.

import { copyFile, readFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..", "..", "..");
const require = createRequire(join(repo, "brand", "package.json"));
const sharp = require("sharp");

const webRoot = join(repo, "apps", "web");
const { chromium } = createRequire(
  join(webRoot, "skills", "run-web", "package.json"),
)("playwright");
// `--duo` draws the iPhone Duo pictures instead. Their screens are captured in
// the simulator, because the Duo's sizes and status bar exist only there.
const duo = process.argv.includes("--duo");
const screenshotsDir = join(
  repo,
  "fastlane",
  duo ? "screenshots-duo" : "screenshots",
);
const sourceDir = join(screenshotsDir, "source");
const pwaOutputDir = join(webRoot, "public", "screenshots");
const outputDir = join(screenshotsDir, "en-US");
const seedScript = join(webRoot, "scripts", "seed-shoot.mjs");
const fontDir = join(webRoot, "node_modules", "@fontsource");
const rawDir = "/tmp/tasfer-app-store-raw";
const baseUrl = process.env.URL || "http://127.0.0.1:4000";
const skipCapture = duo || process.argv.includes("--skip-capture");

const pwaOutputs = {
  "01-notes-stay-yours.png": "pwa-mobile-light.png",
  "03-beautiful-math.png": "pwa-mobile-dark.png",
  "ipad-01-notes-stay-yours.png": "pwa-desktop-light.png",
  "ipad-02-beautiful-math.png": "pwa-desktop-dark.png",
};

const escapeHtml = (value) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

const run = (command, args, options = {}) =>
  new Promise((resolveRun, rejectRun) => {
    const child = spawn(command, args, { stdio: "inherit", ...options });
    child.once("error", rejectRun);
    child.once("exit", (code) => {
      if (code === 0) resolveRun();
      else rejectRun(new Error(`${command} exited with code ${code}`));
    });
  });

const isServerReady = async () => {
  try {
    const response = await fetch(baseUrl, {
      signal: AbortSignal.timeout(1000),
    });
    return response.ok;
  } catch {
    return false;
  }
};

if (!skipCapture) {
  if (!(await isServerReady())) {
    throw new Error(
      `Tasfer is not available at ${baseUrl}. Start it separately or pass --skip-capture.`,
    );
  }

  await run(process.execPath, [seedScript, "--out", rawDir, "--publish"], {
    cwd: webRoot,
    env: { ...process.env, URL: baseUrl },
  });
}

const dataUrl = async (path, type) =>
  `data:${type};base64,${(await readFile(path)).toString("base64")}`;

const sourceNames = duo
  ? {
      openNotes: "open-light-roadmap.png",
      openWeek: "open-light-week.png",
      openMath: "open-dark-physics.png",
      closedNotes: "closed-light-roadmap.png",
      closedMath: "closed-dark-physics.png",
      closedSpaces: "closed-light-spaces.png",
    }
  : {
      lightRoadmap: "mobile-light-roadmap.png",
      lightMeetings: "mobile-light-meetings.png",
      darkPhysics: "mobile-dark-physics.png",
      darkRoadmap: "mobile-dark-roadmap.png",
      sidebar: "mobile-sidebar.png",
      desktopLight: "desktop-light-roadmap.png",
      desktopDark: "desktop-dark-physics.png",
    };
const sources = Object.fromEntries(
  await Promise.all(
    Object.entries(sourceNames).map(async ([name, file]) => [
      name,
      await dataUrl(join(sourceDir, file), "image/png"),
    ]),
  ),
);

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

// The site's two stages: the app in its light theme on the light one, in its
// dark theme on the dark one.
const themes = {
  light: {
    stage: "#f0f1ee",
    dot: "#7c817b",
    ink: "#16181a",
    muted: "#5d625e",
    status: "#000",
    drop: 0.18,
    edge: "rgb(0 0 0 / 0.1)",
  },
  dark: {
    stage: "#0d0d10",
    dot: "#4a4d55",
    ink: "#f4f4f1",
    muted: "#a3a6ad",
    status: "#fff",
    drop: 0.6,
    edge: "rgb(255 255 255 / 0.1)",
  },
};

const baseCss = (theme, width, height) => `
  ${fontFaces}
  * { margin: 0; box-sizing: border-box; }
  body {
    position: relative;
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: ${theme.stage};
    color: ${theme.ink};
    font-family: "Poppins", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .dots {
    position: absolute;
    inset: 0;
    background: radial-gradient(${theme.dot} 1.5px, transparent 2.5px);
    background-size: 44px 44px;
    opacity: 0.85;
    -webkit-mask: radial-gradient(80% 70% at 50% 55%, #000 0, transparent 100%);
    mask: radial-gradient(80% 70% at 50% 55%, #000 0, transparent 100%);
  }
  .eyebrow {
    font: 500 28px/1 "Poppins", sans-serif;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: ${theme.muted};
  }
  h1 {
    font: 400 104px/1.1 "Libre Baskerville", serif;
    letter-spacing: -0.025em;
  }
  .sub {
    font: 400 44px/1.3 "Poppins", sans-serif;
    color: ${theme.muted};
  }
`;

// The iPhone as apps/site draws it (.phone, .phone-bezel, .phone-screen,
// .ios-top, .ios-home), sized by --pw; --u is one pixel of the 390-wide app.
const phoneHtml = (shot, theme) => `<!doctype html><html><head><meta charset="utf-8"><style>
  ${baseCss(theme, 1290, 2796)}
  .copy { position: absolute; left: 105px; right: 105px; top: 96px; }
  h1 { margin-top: 40px; }
  .sub { margin-top: 36px; }
  .phone {
    --pw: 1020px;
    --u: calc(var(--pw) * 0.908 / 390);
    position: absolute;
    left: 135px;
    top: 612px;
    width: var(--pw);
    padding: calc(var(--pw) * 0.016);
    border-radius: calc(var(--pw) * 0.178);
    background: linear-gradient(135deg, #ededf0 0, #9a9ba0 22%, #d8d9dd 48%, #85868b 76%, #d0d1d5 100%);
    box-shadow:
      0 0 0 1px #4b4c50,
      0 calc(var(--pw) * 0.07) calc(var(--pw) * 0.16) rgb(0 0 0 / ${theme.drop});
  }
  .phone::before, .phone::after {
    content: "";
    position: absolute;
    width: calc(var(--pw) * 0.012);
    border-radius: 99px;
    background: linear-gradient(90deg, #86878c, #d6d7db);
  }
  .phone::before {
    left: calc(var(--pw) * -0.011);
    top: 23%;
    height: 7%;
    box-shadow: 0 calc(var(--pw) * 0.2) 0 #adaeb3;
  }
  .phone::after { right: calc(var(--pw) * -0.011); top: 29%; height: 11%; }
  .bezel {
    padding: calc(var(--pw) * 0.03);
    border-radius: calc(var(--pw) * 0.163);
    background: #000;
  }
  .screen {
    position: relative;
    aspect-ratio: 390 / 844;
    border-radius: calc(var(--pw) * 0.134);
    overflow: hidden;
  }
  .screen img { position: absolute; inset: 0; width: 100%; height: 100%; }
  .ios-top {
    position: absolute;
    inset: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: calc(58 * var(--u));
    padding: calc(8 * var(--u)) calc(30 * var(--u)) 0 calc(46 * var(--u));
    color: ${theme.status};
    font: 600 calc(16 * var(--u)) / 1 -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
  }
  .ios-top::before {
    content: "";
    position: absolute;
    left: 50%;
    top: calc(11 * var(--u));
    translate: -50% 0;
    width: calc(122 * var(--u));
    height: calc(36 * var(--u));
    border-radius: 99px;
    background: #000;
  }
  .ios-top svg { height: calc(12 * var(--u)); width: auto; fill: currentColor; }
  .ios-home {
    position: absolute;
    inset: auto 0 calc(8 * var(--u));
    display: grid;
    place-items: center;
  }
  .ios-home i {
    width: calc(138 * var(--u));
    height: calc(5 * var(--u));
    border-radius: 99px;
    background: ${theme.status};
    opacity: 0.85;
  }
</style></head><body>
  <div class="dots"></div>
  <div class="copy">
    <div class="eyebrow">${escapeHtml(shot.eyebrow)}</div>
    <h1>${shot.title.map(escapeHtml).join("<br>")}</h1>
    <p class="sub">${escapeHtml(shot.subtitle)}</p>
  </div>
  <div class="phone"><div class="bezel"><div class="screen">
    <img src="${sources[shot.source]}" alt="">
    <div class="ios-top">
      <span>9:41</span>
      <svg viewBox="0 0 70 12">
        <rect x="0" y="8" width="3" height="4" rx="0.8"/>
        <rect x="5" y="5.5" width="3" height="6.5" rx="0.8"/>
        <rect x="10" y="3" width="3" height="9" rx="0.8"/>
        <rect x="15" y="0.5" width="3" height="11.5" rx="0.8"/>
        <path d="M31.5 2.6c2.5 0 4.7 1 6.3 2.6l-1.3 1.4a7 7 0 0 0-10 0l-1.3-1.4a8.9 8.9 0 0 1 6.3-2.6zm0 3.7c1.5 0 2.8.6 3.8 1.5l-1.4 1.4a3.4 3.4 0 0 0-4.8 0l-1.4-1.4c1-.9 2.3-1.5 3.8-1.5zm0 3.5l1.5 1.6-1.5 1.5-1.5-1.5z"/>
        <rect x="45.5" y="0.5" width="21" height="11" rx="3.2" fill="none" stroke="currentColor" stroke-opacity="0.45"/>
        <rect x="47" y="2" width="18" height="8" rx="2"/>
        <rect x="67.5" y="4" width="1.5" height="4" rx="0.7" fill-opacity="0.45"/>
      </svg>
    </div>
    <div class="ios-home"><i></i></div>
  </div></div></div>
</body></html>`;

// The iPad pictures show the wide layout in a plain app window, as the site's
// stage does.
const ipadHtml = (shot, theme) => `<!doctype html><html><head><meta charset="utf-8"><style>
  ${baseCss(theme, 2732, 2048)}
  .copy { position: absolute; left: 166px; right: 166px; top: 96px; }
  h1 { margin-top: 44px; }
  .win {
    position: absolute;
    left: 166px;
    top: 400px;
    width: 2400px;
    height: 1500px;
    border-radius: 28px;
    overflow: hidden;
    box-shadow:
      0 0 0 1px ${theme.edge},
      0 60px 140px rgb(0 0 0 / ${theme.drop});
  }
  .win img { display: block; width: 100%; height: 100%; }
</style></head><body>
  <div class="dots"></div>
  <div class="copy">
    <div class="eyebrow">${escapeHtml(shot.eyebrow)}</div>
    <h1>${escapeHtml(shot.title)}</h1>
  </div>
  <div class="win"><img src="${sources[shot.source]}" alt=""></div>
</body></html>`;

// The iPhone Duo in the same metal as the iPhone above. --u is one point of the
// app on its screen; the screen's corners are the ones iOS reports for it.
const duoCss = (theme) => `
  .duo {
    position: absolute;
    left: 50%;
    translate: -50% 0;
    padding: calc(4 * var(--u));
    background: linear-gradient(135deg, #ededf0 0, #9a9ba0 22%, #d8d9dd 48%, #85868b 76%, #d0d1d5 100%);
    box-shadow:
      0 0 0 1px #4b4c50,
      0 60px 140px rgb(0 0 0 / ${theme.drop});
  }
  .duo .bezel { padding: calc(8 * var(--u)); background: #000; }
  .duo .screen {
    position: relative;
    width: calc(var(--w) * var(--u));
    height: calc(var(--h) * var(--u));
    overflow: hidden;
  }
  .duo img { display: block; width: 100%; height: 100%; }
`;

// Closed: the left edge is the spine, so its corners are almost square.
const duoClosedHtml = (shot, theme) => `<!doctype html><html><head><meta charset="utf-8"><style>
  ${baseCss(theme, 1398, 2034)}
  ${duoCss(theme)}
  .copy { position: absolute; left: 110px; right: 110px; top: 88px; }
  h1 { margin-top: 32px; font-size: 92px; }
  .duo {
    --w: 466; --h: 678; --u: 2.1px;
    top: 432px;
    border-radius: calc(16 * var(--u)) calc(71 * var(--u)) calc(71 * var(--u)) calc(16 * var(--u));
  }
  .bezel { border-radius: calc(12 * var(--u)) calc(67 * var(--u)) calc(67 * var(--u)) calc(12 * var(--u)); }
  .screen { border-radius: calc(8 * var(--u)) calc(59 * var(--u)) calc(59 * var(--u)) calc(8 * var(--u)); }
</style></head><body>
  <div class="dots"></div>
  <div class="copy">
    <div class="eyebrow">${escapeHtml(shot.eyebrow)}</div>
    <h1>${shot.title.map(escapeHtml).join("<br>")}</h1>
  </div>
  <div class="duo"><div class="bezel"><div class="screen">
    <img src="${sources[shot.source]}" alt="">
  </div></div></div>
</body></html>`;

// Open, held sideways, with a trace of the crease down the middle.
const duoOpenHtml = (shot, theme) => `<!doctype html><html><head><meta charset="utf-8"><style>
  ${baseCss(theme, 2853, 2007)}
  ${duoCss(theme)}
  .copy { position: absolute; left: 0; right: 0; top: 88px; text-align: center; }
  h1 { margin-top: 36px; }
  .duo { --w: 951; --h: 669; --u: 2.26px; top: 352px; border-radius: calc(67 * var(--u)); }
  .bezel { border-radius: calc(63 * var(--u)); }
  .screen { border-radius: calc(55 * var(--u)); }
  .screen::after {
    content: "";
    position: absolute;
    inset: 0 auto 0 50%;
    width: calc(26 * var(--u));
    translate: -50% 0;
    background: linear-gradient(90deg, transparent, rgb(128 128 128 / 0.13) 46%, rgb(255 255 255 / 0.06) 54%, transparent);
  }
</style></head><body>
  <div class="dots"></div>
  <div class="copy">
    <div class="eyebrow">${escapeHtml(shot.eyebrow)}</div>
    <h1>${escapeHtml(shot.title)}</h1>
  </div>
  <div class="duo"><div class="bezel"><div class="screen">
    <img src="${sources[shot.source]}" alt="">
  </div></div></div>
</body></html>`;

const duoOpenShots = [
  {
    file: "open-01-notes-stay-yours.png",
    source: "openNotes",
    theme: "light",
    eyebrow: "Private by design",
    title: "Notes that stay yours.",
  },
  {
    file: "open-02-see-the-whole-week.png",
    source: "openWeek",
    theme: "light",
    eyebrow: "One calm canvas",
    title: "See the whole week.",
  },
  {
    file: "open-03-beautiful-math.png",
    source: "openMath",
    theme: "dark",
    eyebrow: "Math, without friction",
    title: "Beautiful math, inline.",
  },
];

const duoClosedShots = [
  {
    file: "closed-01-notes-stay-yours.png",
    source: "closedNotes",
    theme: "light",
    eyebrow: "Tasfer",
    title: ["Notes that", "stay yours."],
  },
  {
    file: "closed-02-every-page-in-reach.png",
    source: "closedSpaces",
    theme: "light",
    eyebrow: "Stay organised",
    title: ["Every page.", "In reach."],
  },
  {
    file: "closed-03-beautiful-math.png",
    source: "closedMath",
    theme: "dark",
    eyebrow: "Math, without friction",
    title: ["Beautiful math,", "inline."],
  },
];

const shots = [
  {
    file: "01-notes-stay-yours.png",
    source: "lightRoadmap",
    theme: "light",
    eyebrow: "Tasfer",
    title: ["Notes that", "stay yours."],
    subtitle: "Local-first by design.",
  },
  {
    file: "02-plan-write-finish.png",
    source: "lightMeetings",
    theme: "light",
    eyebrow: "One calm canvas",
    title: ["Plan. Write.", "Finish."],
    subtitle: "Tasks, notes, and ideas together.",
  },
  {
    file: "03-beautiful-math.png",
    source: "darkPhysics",
    theme: "dark",
    eyebrow: "Math, without friction",
    title: ["Beautiful math,", "inline."],
    subtitle: "From quick equations to deep work.",
  },
  {
    file: "04-focus-your-way.png",
    source: "darkRoadmap",
    theme: "dark",
    eyebrow: "Made for focus",
    title: ["Your work.", "Your way."],
    subtitle: "A private space with no clutter.",
  },
  {
    file: "05-tune-it-to-you.png",
    source: "sidebar",
    theme: "light",
    eyebrow: "Stay organised",
    title: ["Every page.", "In reach."],
    subtitle: "A sidebar for your whole workspace.",
  },
];

const ipadShots = [
  {
    file: "ipad-01-notes-stay-yours.png",
    source: "desktopLight",
    theme: "light",
    eyebrow: "Private by design",
    title: "Notes that stay yours.",
  },
  {
    file: "ipad-02-beautiful-math.png",
    source: "desktopDark",
    theme: "dark",
    eyebrow: "Math, without friction",
    title: "Beautiful math, inline.",
  },
];

await Promise.all([
  mkdir(outputDir, { recursive: true }),
  mkdir(pwaOutputDir, { recursive: true }),
]);

const browser = await chromium.launch();
const context = await browser.newContext({ deviceScaleFactor: 1 });
const page = await context.newPage();

// Draw one picture and save it as an opaque PNG of exactly the store's size.
async function render(shot, html, width, height) {
  const theme = themes[shot.theme];
  await page.setViewportSize({ width, height });
  await page.setContent(html(shot, theme), { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  const output = join(outputDir, shot.file);
  await sharp(await page.screenshot({ type: "png" }))
    .flatten({ background: theme.stage })
    .toColorspace("srgb")
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(output);

  const metadata = await sharp(output).metadata();
  if (
    metadata.width !== width ||
    metadata.height !== height ||
    metadata.hasAlpha
  ) {
    throw new Error(`${shot.file} is not an opaque ${width}x${height} PNG`);
  }
  console.log("generated", output);
  if (pwaOutputs[shot.file]) {
    const pwaOutput = join(pwaOutputDir, pwaOutputs[shot.file]);
    await copyFile(output, pwaOutput);
    console.log("generated", pwaOutput);
  }
}

try {
  if (duo) {
    for (const shot of duoOpenShots)
      await render(shot, duoOpenHtml, 2853, 2007);
    for (const shot of duoClosedShots)
      await render(shot, duoClosedHtml, 1398, 2034);
  } else {
    for (const shot of shots) await render(shot, phoneHtml, 1290, 2796);
    for (const shot of ipadShots) await render(shot, ipadHtml, 2732, 2048);
  }
} finally {
  await browser.close();
}
