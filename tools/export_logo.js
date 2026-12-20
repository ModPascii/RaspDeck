// Exports PNG/ICO renditions of the SVG logos (needs Playwright + Python Pillow).
//   node tools/export_logo.js
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const logoDir = path.join(root, 'assets', 'logo');
const pngDir = path.join(logoDir, 'png');
fs.mkdirSync(pngDir, { recursive: true });

async function render(page, svgFile, outFile, w, h) {
  const svg = fs.readFileSync(path.join(logoDir, svgFile)).toString('base64');
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<html><body style="margin:0;background:transparent">
    <img src="data:image/svg+xml;base64,${svg}" style="width:${w}px;height:${h}px;display:block"></body></html>`);
  await page.screenshot({ path: outFile, omitBackground: true });
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const s of [16, 24, 32, 48, 64, 128, 180, 192, 256, 512, 1024]) {
    await render(page, 'raspdeck-icon.svg', path.join(pngDir, `icon-${s}.png`), s, s);
  }
  await render(page, 'raspdeck-mark.svg', path.join(pngDir, 'mark-512.png'), 512, 512);
  for (const v of ['dark', 'light']) {
    const svgText = fs.readFileSync(path.join(logoDir, `raspdeck-logo-${v}.svg`), 'utf8');
    const [, w, h] = svgText.match(/viewBox="0 0 (\d+) (\d+)"/).map(Number);
    await render(page, `raspdeck-logo-${v}.svg`, path.join(pngDir, `logo-${v}.png`), Math.round(w / 2), Math.round(h / 2));
  }
  await browser.close();
  execFileSync('python3', ['-c', `
from PIL import Image
d = ${JSON.stringify(pngDir)}
sizes = [16, 24, 32, 48, 64, 128, 256]
imgs = [Image.open(f"{d}/icon-{s}.png").convert("RGBA") for s in sizes]
imgs[-1].save(${JSON.stringify(path.join(logoDir, 'raspdeck.ico'))}, sizes=[(s, s) for s in sizes], append_images=imgs[:-1])
`]);
  console.log('exported to', pngDir);
})();
