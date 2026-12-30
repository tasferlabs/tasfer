/**
 * Generates the social share cards for each landing destination (1200×630, the
 * OpenGraph / Twitter summary_large_image size), in English and Arabic:
 *
 *   npm run og
 *
 * Run it after changing the card copy, page metadata, the brand accent or the
 * logo, and commit the PNGs it writes. The site build does not run it: the
 * cards are drawn as HTML and screenshotted in headless Chromium, which build
 * machines don't have. On a new machine, install the browser once with
 * `npx playwright-core install chromium-headless-shell`.
 *
 * Each card draws its own page: the home card shows the app on a Mac and a
 * phone, docs shows the hub's two doors, download the three platforms, privacy
 * the policy's five promises. The faces are the site's own (Libre Baskerville
 * and Poppins; IBM Plex Sans Arabic and Noto Sans Arabic for Arabic), embedded
 * as base64 so the cards don't depend on the machine's fonts.
 *
 * The copy is read from src/lib/i18n/<lng>.json rather than hardcoded, so cards
 * can't drift from the site's translation store. Arabic cards are laid out
 * with dir="rtl" and logical CSS properties, so they mirror on their own.
 */
import { chromium } from "playwright-core";
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const b64 = (p) => fs.readFileSync(path.join(ROOT, p)).toString("base64");
const dict = (lng) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `src/lib/i18n/${lng}.json`), "utf8"));

const face = (family, file, weight, style = "normal") =>
  `@font-face{font-family:"${family}";font-weight:${weight};font-style:${style};src:url(data:font/woff2;base64,${b64(`node_modules/@fontsource/${file}`)}) format("woff2");}`;

const FONTS = {
  en: [
    ...[400, 500, 600, 700].map((w) => face("Poppins", `poppins/files/poppins-latin-${w}-normal.woff2`, w)),
    face("Libre Baskerville", "libre-baskerville/files/libre-baskerville-latin-400-normal.woff2", 400),
    face("Libre Baskerville", "libre-baskerville/files/libre-baskerville-latin-400-italic.woff2", 400, "italic"),
  ],
  ar: [
    ...[400, 600, 700].map((w) => face("Poppins", `poppins/files/poppins-latin-${w}-normal.woff2`, w)),
    ...[400, 500, 600, 700].map((w) =>
      face("Noto Sans Arabic", `noto-sans-arabic/files/noto-sans-arabic-arabic-${w}-normal.woff2`, w),
    ),
    ...[500, 600].map((w) =>
      face("IBM Plex Sans Arabic", `ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-${w}-normal.woff2`, w),
    ),
  ],
};

const MARK =
  "M 63.7 9.87 Q 90.61 33.27 97.68 65.09 A 7.61 7.61 0 0 1 95.63 72.12 Q 66.54 101.21 43.95 129.17 A 7.61 7.61 0 0 1 31.34 128.02 Q 17.14 101.8 2.94 73.41 A 7.61 7.61 0 0 1 3.85 65.19 Q 28.02 35.52 53.31 10.23 A 7.61 7.61 0 0 1 63.7 9.87 Z";

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1200px;height:630px;overflow:hidden;background:#0e0e11}
:root{--green:#66bb6a;--muted:#a1a1aa;--dim:#8b8b94;--sans:"Poppins",sans-serif;--display:"Libre Baskerville",Georgia,serif}
[dir=rtl]{--sans:"Noto Sans Arabic","Poppins",sans-serif;--display:"IBM Plex Sans Arabic","Noto Sans Arabic",sans-serif}
body{font-family:var(--sans);color:#fafafa;-webkit-font-smoothing:antialiased}
.card{position:relative;width:1200px;height:630px;overflow:hidden;background:#0e0e11}
.dots{background-image:radial-gradient(rgba(255,255,255,.075) 1px,transparent 1.5px);background-size:24px 24px}
.ltr{direction:ltr;unicode-bidi:isolate;font-family:"Poppins",sans-serif}
.domain,.code{align-self:start}

.col{position:absolute;top:64px;bottom:60px;inset-inline-start:72px;width:470px;display:flex;flex-direction:column;justify-content:space-between}
.brand{display:flex;align-items:center;gap:12px}
.brand svg{width:22px;height:28px}
.wordmark{font-size:30px;font-weight:600;letter-spacing:-.03em}
[dir=rtl] .wordmark{letter-spacing:0}
.crumb{font-size:30px;color:#52525b}
.section{font-size:26px;font-weight:500;color:var(--muted)}
.lede{display:flex;flex-direction:column;gap:22px}
h1{font-family:var(--display);font-weight:400;font-size:58px;line-height:1.15;letter-spacing:-.01em}
[dir=rtl] h1{font-weight:600;font-size:62px;line-height:1.3;letter-spacing:0}
h1 em{display:block;color:var(--green);font-style:italic}
[dir=rtl] h1 em{font-style:normal}
.soft{color:var(--muted)}
.tagline{font-size:20px;line-height:1.5;color:var(--muted);text-wrap:pretty}
.tagline em{font-style:normal;color:var(--green)}
.domain{font-size:18px;font-weight:600;color:var(--dim)}
.panel{background:#151518;box-shadow:inset 0 0 0 1px rgba(255,255,255,.09);border-radius:24px}

/* Home: the app on a Mac and a phone, over the dotted stage. */
.home .col{bottom:64px;width:460px}
.home h1{font-size:52px;line-height:1.16}
[dir=rtl] .home h1{font-size:54px;line-height:1.3}
.home .lede{gap:24px}
.home .tagline{font-size:21px;line-height:1.45}
.mac{position:absolute;top:72px;inset-inline-start:620px;width:600px;height:500px;border-radius:14px;overflow:hidden;background:#0b0b0d;display:flex;box-shadow:0 0 0 1px rgba(255,255,255,.12),0 40px 90px rgba(0,0,0,.65)}
.mac-side{width:190px;flex-shrink:0;background:#111113;border-inline-end:1px solid rgba(255,255,255,.07);font-size:13px;color:var(--muted)}
.lights{height:44px;display:flex;align-items:center;gap:8px;padding-inline:16px}
.lights i{width:12px;height:12px;border-radius:50%}
.rows{padding:6px 10px;display:flex;flex-direction:column;gap:2px}
.row{display:flex;align-items:center;gap:9px;padding:7px 8px;line-height:20px}
.row svg{width:14px;height:14px;flex-shrink:0}
.row kbd{margin-inline-start:auto;font:inherit;font-size:11px;color:#71717a}
.row.space{padding:18px 8px 6px;gap:8px;font-size:12px;color:#d4d4d8}
.row.on{border-radius:8px;background:rgba(255,255,255,.08);color:#fafafa}
.dot{width:7px;height:7px;border-radius:50%;background:var(--green);flex-shrink:0}
.mac-main{flex:1;min-width:0}
.bar{height:44px;display:flex;align-items:center;gap:8px;padding-inline:22px;font-size:12px;color:#d4d4d8}
.doc{padding:40px 36px;display:flex;flex-direction:column;gap:16px}
.doc-tools{display:flex;gap:18px;font-size:12px;color:var(--dim)}
.doc-title{font-size:34px;font-weight:700;letter-spacing:-.02em}
[dir=rtl] .doc-title{letter-spacing:0}
.doc-body{font-size:16px;line-height:1.6;color:#d4d4d8}
.caret{display:inline-block;width:2px;height:18px;margin-inline-start:2px;vertical-align:-3px;background:var(--green)}
.phone{position:absolute;top:362px;inset-inline-start:556px;width:216px;height:444px;border-radius:44px;padding:7px;background:#2a2a2e;box-shadow:inset 0 0 0 1px rgba(255,255,255,.18),0 40px 90px rgba(0,0,0,.75)}
.screen{height:100%;border-radius:37px;background:#0b0b0d;padding:12px 16px;display:flex;flex-direction:column;gap:10px}
.status{display:flex;align-items:center;justify-content:space-between;height:22px;padding-inline:8px;font-size:11px;font-weight:600}
.island{width:62px;height:20px;border-radius:999px;background:#000}
.battery{width:18px;height:9px;border-radius:3px;border:1px solid var(--muted)}
.nav{display:flex;justify-content:space-between;margin-top:6px}
.nav span{display:flex;gap:6px}
.nav i{width:26px;height:26px;border-radius:50%;background:#1c1c20}
.phone-title{font-size:19px;font-weight:700;margin-top:8px}
.phone-body{font-size:11px;line-height:1.6;color:#d4d4d8}

/* Docs: the hub's two doors. */
.doors{position:absolute;top:72px;bottom:72px;inset-inline-end:64px;width:500px;display:flex;flex-direction:column;gap:18px}
.door{flex:1;padding:26px 28px;display:flex;flex-direction:column;gap:10px}
.door svg{width:26px;height:26px}
.badge{font-size:15px;color:var(--green)}
.door-name{font-size:28px;font-weight:600;letter-spacing:-.01em}
[dir=rtl] .door-name{letter-spacing:0}
.door-name.code{font-family:ui-monospace,Menlo,monospace}
.links{display:flex;flex-wrap:wrap;gap:8px;margin-top:auto}
.links span{padding:8px 14px;border-radius:10px;background:#222226;font-size:15px;color:#e4e4e7}

/* Download: where it runs. */
.download .col{width:500px}
.download h1{font-size:54px}
.download .tagline{max-width:470px}
[dir=rtl] .download h1{font-size:62px}
.platforms{position:absolute;top:199px;inset-inline-end:64px;width:540px;display:flex;gap:16px}
.platform{flex:1;height:232px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px}
.platform-icon{width:84px;height:84px;border-radius:22px;background:#1f1f23;display:flex;align-items:center;justify-content:center}
.platform-icon svg{width:44px;height:44px}
.platform-name{font-size:24px;font-weight:600}

/* Privacy: the five promises. */
.promises{position:absolute;top:134px;inset-inline-end:64px;width:520px;padding:6px 30px;display:flex;flex-direction:column}
.promise{display:flex;align-items:baseline;gap:22px;padding:20px 0;border-bottom:1px solid rgba(255,255,255,.07)}
.promise:last-child{border-bottom:0}
.promise b{min-width:20px;font-weight:400;font-size:14px;color:var(--green);font-variant-numeric:tabular-nums}
.promise span{font-family:var(--display);font-size:24px}
[dir=rtl] .promise span{font-weight:500;font-size:25px}
`;

const icon = (body, attrs = 'stroke-width="2"') =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ${attrs} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  search: icon('<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>'),
  calendar: icon('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  page: icon('<path d="M6 3h8l4 4v14H6z"/>'),
  shield: icon('<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/>', 'stroke="#66bb6a" stroke-width="1.8"'),
  terminal: icon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>', 'stroke="#66bb6a" stroke-width="1.8"'),
  desktop: icon('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>', 'stroke="#e4e4e7" stroke-width="1.5"'),
  phone: icon('<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 5h4"/>', 'stroke="#e4e4e7" stroke-width="1.5"'),
  globe: icon('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>', 'stroke="#e4e4e7" stroke-width="1.5"'),
};

const escapeHtml = (v) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Copy may carry three tags: <br/> (line break), <soft> (muted run) and <em>
 * (green run). Everything else is escaped.
 */
const rich = (v) =>
  escapeHtml(v)
    .replace(/&lt;br\s*\/?&gt;/g, "<br>")
    .replace(/&lt;(\/?)soft&gt;/g, (_, c) => (c ? "</span>" : '<span class="soft">'))
    .replace(/&lt;(\/?)em&gt;/g, "<$1em>");

function brand(t, section) {
  return `<div class="brand">
    <svg viewBox="0 8 100 124" aria-hidden="true"><path fill="#66bb6a" d="${MARK}"/></svg>
    <span class="wordmark">${t("brand.wordmark")}</span>
    ${section ? `<span class="crumb">/</span><span class="section">${section}</span>` : ""}
  </div>`;
}

const domain = (p) => `<span class="domain ltr">tasfer.app${p}</span>`;

const PAGES = {
  home: {
    outputs: { en: "public/og.png", ar: "public/og.ar.png" },
    render: (t, rt) => `<div class="card home dots">
  <div class="col">
    ${brand(t)}
    <div class="lede">
      <h1>${rt("home.lp.hero.headline")}</h1>
      <p class="tagline">${t("og.tagline")}</p>
    </div>
  </div>
  <div class="mac">
    <div class="mac-side">
      <div class="lights"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i></div>
      <div class="rows">
        <span class="row">${ICONS.search}${t("home.lp.mock.search")}<kbd class="ltr">⌘K</kbd></span>
        <span class="row">${ICONS.calendar}${t("calendar.title")}</span>
        <span class="row space"><span class="dot"></span>${t("common.personal")}</span>
        <span class="row">${ICONS.page}${t("home.lp.mock.page.reading")}</span>
        <span class="row">${ICONS.page}${t("home.lp.mock.page.journal")}</span>
        <span class="row on">${ICONS.page}${t("home.lp.tile.local.noteTitle")}</span>
      </div>
    </div>
    <div class="mac-main">
      <div class="bar"><span class="dot"></span>${t("home.lp.tile.local.noteTitle")}</div>
      <div class="doc">
        <div class="doc-tools"><span>${t("calendar.schedule")}</span><span>${t("image.addCover")}</span></div>
        <span class="doc-title">${t("home.lp.tile.local.noteTitle")}</span>
        <span class="doc-body">${t("download.shot.line")}<span class="caret"></span></span>
      </div>
    </div>
  </div>
  <div class="phone">
    <div class="screen">
      <div class="status"><span class="ltr">9:41</span><span class="island"></span><span class="battery"></span></div>
      <div class="nav"><i></i><span><i></i><i></i></span></div>
      <span class="phone-title">${t("home.lp.tile.local.noteTitle")}</span>
      <span class="phone-body">${t("download.shot.line")}</span>
    </div>
  </div>
</div>`,
  },
  docs: {
    outputs: { en: "public/og/docs.png", ar: "public/og/docs.ar.png" },
    render: (t, rt, L) => `<div class="card">
  <div class="col">
    ${brand(t, t("home.lp.hero.docs"))}
    <div class="lede">
      <h1>${t("docs.hub.title.a")}<em>${t("docs.hub.title.b")}</em></h1>
      <p class="tagline">${t("docs.metadata.description")}</p>
    </div>
    ${domain("/docs")}
  </div>
  <div class="doors">
    <div class="door panel">
      ${ICONS.shield}
      <span class="badge">${t("docs.hub.app.badge")}</span>
      <span class="door-name">${t("docs.hub.app.name")}</span>
      <div class="links"><span>${t("docs.hub.app.link1")} ${L.chevron}</span><span>${t("docs.hub.app.link2")} ${L.chevron}</span></div>
    </div>
    <div class="door panel">
      ${ICONS.terminal}
      <span class="badge">${t("docs.hub.editor.badge")}</span>
      <span class="door-name code ltr">@tasfer/editor</span>
      <div class="links"><span>${t("docs.hub.editor.link1")} ${L.chevron}</span><span>${t("docs.hub.editor.link3")} ${L.chevron}</span></div>
    </div>
  </div>
</div>`,
  },
  download: {
    outputs: { en: "public/og/download.png", ar: "public/og/download.ar.png" },
    render: (t) => `<div class="card download">
  <div class="col">
    ${brand(t)}
    <div class="lede">
      <h1>${t("download.titleAny")}</h1>
      <p class="tagline">${t("og.download.tagline")}</p>
    </div>
    ${domain("/download")}
  </div>
  <div class="platforms">
    ${[
      [ICONS.desktop, "home.lp.hero.platform.mac"],
      [ICONS.phone, "home.lp.hero.platform.ios"],
      [ICONS.globe, "home.lp.hero.platform.web"],
    ]
      .map(
        ([svg, key]) =>
          `<div class="platform panel"><span class="platform-icon">${svg}</span><span class="platform-name">${t(key)}</span></div>`,
      )
      .join("\n    ")}
  </div>
</div>`,
  },
  privacy: {
    outputs: { en: "public/og/privacy.png", ar: "public/og/privacy.ar.png" },
    render: (t, rt) => `<div class="card">
  <div class="col">
    ${brand(t)}
    <div class="lede">
      <h1>${t("privacy.title")}</h1>
      <p class="tagline">${rt("og.privacy.tagline")}</p>
    </div>
    ${domain("/privacy")}
  </div>
  <div class="promises panel">
    ${["privacy.noCollection", "privacy.p2pSync", "privacy.noAnalytics", "privacy.noThirdParty", "privacy.openSource"]
      .map((key, i) => `<div class="promise"><b class="ltr">0${i + 1}</b><span>${t(key)}</span></div>`)
      .join("\n    ")}
  </div>
</div>`,
  },
};

const LOCALES = {
  en: { dir: "ltr", chevron: "›" },
  ar: { dir: "rtl", chevron: "‹" },
};

function page(lng, name, body) {
  const { dir } = LOCALES[lng];
  return `<!doctype html><html lang="${lng}" dir="${dir}"><head><meta charset="utf-8">
<title>${name}</title><style>${FONTS[lng].join("\n")}${CSS}</style></head>
<body>${body}</body></html>`;
}

let browser;
try {
  browser = await chromium.launch();
} catch (error) {
  console.error(
    "generate-og: no headless Chromium found. Install it once with\n" +
      "  npx playwright-core install chromium-headless-shell\n",
  );
  throw error;
}

try {
  const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  for (const [name, card] of Object.entries(PAGES)) {
    for (const lng of Object.keys(LOCALES)) {
      const strings = dict(lng);
      const lookup = (key) => {
        const v = strings[key];
        if (typeof v !== "string") {
          throw new Error(`generate-og: ${lng}.json is missing "${key}".`);
        }
        return v;
      };
      const t = (key) => escapeHtml(lookup(key));
      const rt = (key) => rich(lookup(key));

      await tab.setContent(page(lng, name, card.render(t, rt, LOCALES[lng])), { waitUntil: "load" });
      await tab.evaluate(() => document.fonts.ready);
      const shot = await tab.screenshot({ clip: { x: 0, y: 0, width: 1200, height: 630 } });

      const relativeOut = card.outputs[lng];
      const out = path.join(ROOT, relativeOut);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      await sharp(shot).png({ compressionLevel: 9 }).toFile(out);
      const { size } = fs.statSync(out);
      console.log(`wrote ${relativeOut} (${name}, ${lng}) 1200x630, ${(size / 1024).toFixed(0)} KB`);
    }
  }
} finally {
  await browser.close();
}
