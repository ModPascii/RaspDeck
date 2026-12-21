// Renders the Microsoft Store tile images (desktop/build/appx/*.png) from the SVG logo.
// Needs Playwright with Chromium:  NODE_PATH=$(npm root -g) node tools/render_appx_assets.js
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const logo = (f) => `data:image/svg+xml;base64,${fs.readFileSync(path.join(root, 'assets', 'logo', f)).toString('base64')}`;
const out = path.join(root, 'desktop', 'build', 'appx');
const BG = '#14151C';

// [file, width, height, svg, logo height in % of the image, background]
const scaled = (name, w, h, svg, pct, bg) => [[`${name}.png`, w, h, svg, pct, bg], [`${name}.scale-200.png`, w * 2, h * 2, svg, pct, bg]];
const ASSETS = [
  ...scaled('StoreLogo', 50, 50, 'raspdeck-icon.svg', 100, null),
  ...scaled('Square44x44Logo', 44, 44, 'raspdeck-icon.svg', 100, null),
  ...scaled('Square150x150Logo', 150, 150, 'raspdeck-mark.svg', 58, BG),
  ...scaled('Wide310x150Logo', 310, 150, 'raspdeck-logo-dark.svg', 46, BG),
  // taskbar / start menu without the coloured plate
  ...[16, 24, 32, 48, 256].map((s) => [`Square44x44Logo.targetsize-${s}_altform-unplated.png`, s, s, 'raspdeck-mark.svg', 92, null]),
];

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  for (const [file, w, h, svg, pct, bg] of ASSETS) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    await page.setContent(`<html><body style="margin:0;width:${w}px;height:${h}px;display:flex;align-items:center;justify-content:center;
      background:${bg || 'transparent'}"><img src="${logo(svg)}" style="height:${pct}%;max-width:92%;object-fit:contain"></body></html>`);
    await page.waitForTimeout(50);
    await page.screenshot({ path: path.join(out, file), omitBackground: !bg });
    await page.close();
  }
  await browser.close();
  console.log(`${ASSETS.length} Bilder in ${path.relative(root, out)}`);
})();
