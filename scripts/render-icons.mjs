// Renders assets/icon.svg to the PNG sizes Chrome needs (public/icon/*.png).
//   node scripts/render-icons.mjs
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svg = await fs.readFile(path.join(root, 'assets/icon.svg'), 'utf8');
const browser = await chromium.launch({ channel: 'chromium' });
try {
  for (const size of [16, 32, 48, 128]) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    // Store guideline: the 128px icon is 96px of artwork with 16px transparent padding.
    let markup = svg.replace('<svg ', `<svg width="${size}" height="${size}" `);
    if (size === 128) markup = markup.replace('viewBox="0 0 128 128"', 'viewBox="-16 -16 160 160"');
    await page.setContent(`<html><body style="margin:0;background:transparent">${markup}</body></html>`);
    await page.screenshot({ path: path.join(root, `public/icon/${size}.png`), omitBackground: true });
    await page.close();
  }
} finally {
  await browser.close();
}
console.log('icons written to public/icon/');
