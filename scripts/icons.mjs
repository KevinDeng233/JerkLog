import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
const svg = await readFile('public/icons/mark.svg', 'utf8');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const [file, size] of [
    ['icon-192', 192],
    ['icon-512', 512],
    ['maskable-512', 512],
    ['apple-touch-icon', 180],
  ]) {
    const page = await browser.newPage({
      viewport: { width: size, height: size },
      deviceScaleFactor: 1,
    });
    await page.setContent(
      '<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>' +
        svg,
    );
    await page.screenshot({ path: 'public/icons/' + file + '.png' });
    await page.close();
  }
} finally {
  await browser.close();
}
