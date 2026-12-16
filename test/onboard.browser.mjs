// Wallet creation survives the popup closing, and the toolbar popup hands
// create / import to a full tab. Run: node build.mjs && node test/onboard.browser.mjs
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve('dist'), PROFILE = '/tmp/void-onboard-profile';
const extId = [...createHash('sha256').update(EXT).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
const fail = (m) => { throw new Error(m); };
const step = (m) => console.log('· ' + m);
rmSync(PROFILE, { recursive: true, force: true });
const ctx = await chromium.launchPersistentContext(PROFILE, { channel: 'chromium', headless: true, viewport: { width: 360, height: 600 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
const errs = [];
const open = async (q = '') => { const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message)); await p.goto(`chrome-extension://${extId}/popup.html${q}`); return p; };
try {
  // 1. toolbar popup: CREATE opens a full tab
  let p = await open('?popup=1');
  await p.waitForSelector('text=[ GOT IT ]'); await p.click('text=[ GOT IT ]');
  const tabP = ctx.waitForEvent('page', { predicate: (x) => x.url().includes('popup.html?full=create'), timeout: 10000 });
  await p.click('text=[ CREATE WALLET ]');
  const tab = await tabP; tab.on('pageerror', (e) => errs.push(e.message));
  await tab.waitForSelector('#pw1', { timeout: 10000 });
  if (!(await tab.evaluate(() => document.body.classList.contains('full')))) fail('tab is not in full-page mode');
  step('CREATE in the popup opens the full tab on the password step');

  // 2. password, phrase; then close and reopen: same step, same words
  await tab.fill('#pw1', 'Void-test-password-1'); await tab.fill('#pw2', 'Void-test-password-1'); await tab.check('#ack'); await tab.click('#go');
  await tab.waitForSelector('text=recovery phrase', { timeout: 10000 }); await tab.click('#rev');
  const words = await tab.locator('#words span').evaluateAll((els) => els.map((e) => e.lastChild.textContent).join(' '));
  await tab.close(); await p.close().catch(() => {});
  p = await open('?popup=1');
  await p.waitForSelector('text=recovery phrase', { timeout: 10000 }); await p.click('#rev');
  const again = await p.locator('#words span').evaluateAll((els) => els.map((e) => e.lastChild.textContent).join(' '));
  if (again !== words) fail('reopened with different words');
  step('closed and reopened: back on the recovery phrase, same 24 words');

  // 3. on to the word check, close again, reopen there, finish
  await p.click('#done'); await p.waitForSelector('text=check 3 words');
  await p.close(); p = await open('?popup=1');
  await p.waitForSelector('text=check 3 words', { timeout: 10000 });
  const list = words.split(' ');
  for (const lab of await p.locator('label.f').allTextContents()) {
    const i = +lab.match(/#(\d+)/)[1] - 1;
    await p.locator(`.pick button[data-i="${i}"][data-w="${list[i]}"]`).click();
  }
  await p.click('#seal');
  await p.waitForSelector('.nav', { timeout: 60000 });
  step('reopened on the word check, then sealed the vault');

  // 4. the draft is gone: a fresh popup opens the (still unlocked) wallet
  await p.close(); p = await open('?popup=1');
  await p.waitForSelector('.nav', { timeout: 10000 });
  if (await p.evaluate(async () => !!(await chrome.storage.session.get('draft')).draft)) fail('draft left behind');
  step('after sealing, the popup opens the wallet and no draft is kept');
  if (errs.length) fail('page errors: ' + errs.join(' | '));
  console.log('ok');
} finally { await ctx.close(); }
