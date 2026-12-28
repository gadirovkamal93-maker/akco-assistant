// Renders public/icon.svg to PNG sizes using the locally installed Edge/Chrome.
// Usage: npm run icons   (override browser with AKCO_BROWSER=/path/to/browser)
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const candidates = [
  process.env.AKCO_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const executablePath = candidates.find((p) => existsSync(p));
const svg = await readFile(resolve(root, 'public/icon.svg'), 'utf8');

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--force-color-profile=srgb', '--hide-scrollbars'],
});

try {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
  await page.setContent(
    `<!doctype html><html><body style="margin:0;background:#050506">${svg}</body></html>`,
  );
  await page.addStyleTag({
    content: 'html,body{margin:0;background:#050506}svg{display:block;width:100vw;height:100vh}',
  });

  for (const size of [64, 180, 512]) {
    await page.setViewportSize({ width: size, height: size });
    await page.waitForTimeout(120);
    const out = resolve(root, `public/icon-${size}.png`);
    await page.locator('svg').screenshot({ path: out, omitBackground: true });
    console.log(`rendered ${out.replace(root + '\\', '').replace(root + '/', '')}`);
  }
} finally {
  await browser.close();
}
