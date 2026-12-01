const { chromium } = require('playwright-core');

// Waits for a line containing DONE, then closes. `--all` streams every console
// line instead of only RESULT/DONE/ERR, which is required for benches that emit
// their measurements in Japanese (craft_real.c and friends).
const STREAM_ALL = process.argv.includes('--all');
const args = process.argv.slice(2).filter(a => !a.startsWith('--'));

(async () => {
  const url = args[0];
  const waitMs = parseInt(args[1] || '60000', 10);
  if (!url) {
    console.error('usage: node run-bench.js [--all] <url> [wait-ms]');
    process.exit(2);
  }
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  const lines = [];
  page.on('console', m => {
    const t = m.text();
    lines.push(t);
    if (STREAM_ALL || /^RESULT|^DONE|^ERR/.test(t)) console.log(t);
  });
  page.on('pageerror', e => console.log('PAGEERROR ' + e.message));
  await page.goto(url, { waitUntil: 'load' });
  const start = Date.now();
  while (Date.now() - start < waitMs) {
    if (lines.some(l => l.includes('DONE'))) break;
    await page.waitForTimeout(250);
  }
  if (!lines.some(l => l.includes('DONE'))) {
    console.log('TIMEOUT after ' + waitMs + 'ms' + (STREAM_ALL ? '' : '; lines=' + JSON.stringify(lines.slice(-5))));
  }
  await browser.close();
})();
