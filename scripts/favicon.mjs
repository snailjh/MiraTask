// node scripts/favicon.mjs <address of a running server> out.png, then sips -z 128 128 out.png --out web/public/favicon.png
// Draws the favicon from the logo as the page shows it now: Mira with the board over its head, on a dark round.
import { chromium } from 'playwright-core';
const [base, out] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome' });
const p = await browser.newPage({ viewport: { width: 400, height: 400 }, deviceScaleFactor: 4, colorScheme: 'dark' });
await p.goto(base);
await p.locator('.auth .brand .logo').waitFor();
await p.evaluate(() => {
  const logo = document.querySelector('.auth .brand .logo').cloneNode(true);
  const round = document.createElement('div');
  round.id = 'fav';
  round.style.cssText = 'position:fixed;left:0;top:0;width:64px;height:64px;border-radius:50%;display:grid;place-items:center;z-index:99999;background:radial-gradient(circle at 50% 45%, #2a3350, #141a2b 70%, #0d1120);';
  logo.style.zoom = '1.45';
  logo.style.marginTop = '9px';
  logo.querySelectorAll('*').forEach((el) => { el.style.animation = 'none'; });
  logo.style.animation = 'none';
  round.append(logo);
  document.body.append(round);
});
await p.waitForTimeout(300);
await p.locator('#fav').screenshot({ path: out, omitBackground: true });
await browser.close();
