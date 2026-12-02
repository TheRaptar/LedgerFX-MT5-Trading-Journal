// Real-browser check of every dashboard tab with realistic data, on desktop and mobile.
//   BASE_URL=http://localhost:3123 WORKER_TOKEN=... SHOTS=/dir node scripts/e2e-tabs-ui.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const WT = process.env.WORKER_TOKEN ?? '';
const SHOTS = process.env.SHOTS ?? '.';
fs.mkdirSync(SHOTS, { recursive: true });
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };
const wpost = (path, body) => fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${WT}` }, body: JSON.stringify(body) }).then((r) => r.json());
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function makeBatch(login, server) {
  const deals = [];
  const syms = ['EURUSD', 'GBPUSD', 'XAUUSD'];
  let t = 2;
  for (let i = 0; i < 14; i++) {
    const sell = i % 3 === 0;
    const win = i % 4 !== 1;
    const sym = syms[i % 3];
    const day = String(1 + i * 2).padStart(2, '0');
    const month = i < 7 ? '09' : '10';
    const open = 1.1, close = sell ? (win ? 1.096 : 1.106) : (win ? 1.104 : 1.095);
    deals.push({ ticket: t++, orderId: 100 + i, positionId: 1000 + i, symbol: sym, dealType: sell ? 'DEAL_TYPE_SELL' : 'DEAL_TYPE_BUY', dealEntry: 'DEAL_ENTRY_IN', volume: 0.5, price: open, profit: 0, commission: -1.5, swap: 0, sl: sell ? 1.106 : 1.095, tp: sell ? 1.09 : 1.11, serverTime: `2026.${month}.${day} 09:00:00`, comment: '' });
    deals.push({ ticket: t++, orderId: 200 + i, positionId: 1000 + i, symbol: sym, dealType: sell ? 'DEAL_TYPE_BUY' : 'DEAL_TYPE_SELL', dealEntry: 'DEAL_ENTRY_OUT', volume: 0.5, price: close, profit: win ? 120 + i * 5 : -(80 + i * 3), commission: -1.5, swap: 0, sl: 0, tp: 0, serverTime: `2026.${month}.${day} 14:00:00`, comment: '' });
  }
  return { accountInfo: { login, server, tradeAllowed: false, balance: 10400, equity: 10400 }, balanceOperations: [{ ticket: 1, dealType: 'DEAL_TYPE_BALANCE', profit: 10000, serverTime: '2026.08.30 08:00:00', comment: 'Deposit' }], deals, openPositions: [] };
}

const TABS = [['dashboard', 'Dashboard'], ['accounts', 'Accounts'], ['history', 'Trade History'], ['journal', 'Journal'], ['daily', 'Daily Journal'], ['analytics', 'Analytics'], ['calendar', 'Calendar'], ['reports', 'Reports'], ['settings', 'Settings']];

const browser = await pw.chromium.launch();
const stamp = Date.now();
try {
  for (const [label, opts, login] of [
    ['desktop', { viewport: { width: 1280, height: 900 } }, '91000111'],
    ['mobile', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, '91000222'],
  ]) {
    const ctx = await browser.newContext(opts);
    // Headless CI boxes report few cores, which (correctly) switches the UI to its flat low-power mode; CORES=8 shows the 3D scenes.
    if (process.env.CORES) await ctx.addInitScript((n) => Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => n }), Number(process.env.CORES));
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });

    await page.goto(BASE);
    await page.getByRole('button', { name: 'Create an account' }).click();
    await page.getByLabel('Name').fill(`Tabs ${label}`);
    await page.getByLabel('Email').fill(`tabs-${label}-${stamp}@example.com`);
    await page.locator('#lfx-password').fill('correct-horse-battery');
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByTestId('recovery-code').waitFor();
    await page.getByLabel('I stored this code somewhere safe.').check();
    await page.getByRole('button', { name: 'Continue to my journal' }).click();

    await page.goto(BASE + '/#/accounts');
    await page.getByRole('button', { name: 'Connect MT5 account' }).first().click();
    await page.getByLabel('MT5 login number').fill(login);
    await page.locator('#mt5-server').fill('Pepperstone-Demo');
    await page.locator('#mt5-pw').fill('inv-secret-pw');
    await page.getByRole('button', { name: 'Connect account' }).click();
    await page.getByTestId('managed-panel').waitFor();

    // act as the sync worker: claim, ingest history, report success
    const claim = await wpost('/api/worker/claim', { max: 50 });
    const job = claim.jobs.find((j) => j.login === login);
    const ing = await fetch(`${BASE}/api/worker/ingest/${job.storeName}/${job.accountId}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${WT}` }, body: JSON.stringify(makeBatch(login, 'Pepperstone-Demo')) });
    check(ing.ok, `${label}: worker ingest accepted (${ing.status})`);
    await wpost('/api/worker/report', { storeName: job.storeName, accountId: job.accountId, ok: true });

    for (const [key, name] of TABS) {
      await page.goto(`${BASE}/#/${key}`);
      await page.reload();
      await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 15000 });
      await page.waitForTimeout(key === 'dashboard' ? 2200 : 600); // let entrance animations (3D towers, number counters) finish
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      check(!overflow, `${label}: ${name} has no horizontal page scroll`);
      await page.screenshot({ path: `${SHOTS}/${label}-${key}.png`, fullPage: true });
    }

    // Connected status after worker success
    await page.goto(BASE + '/#/accounts'); await page.reload();
    await page.getByTestId('sync-state').waitFor();
    check((await page.getByTestId('sync-state').innerText()).includes('Connected'), `${label}: account shows Connected after a successful sync`);

    // Trade history filters
    await page.goto(BASE + '/#/history'); await page.reload();
    await page.getByRole('heading', { level: 1 }).first().waitFor();
    const rowsBefore = await page.locator('tbody tr').count();
    await page.getByLabel('Filter by direction').selectOption('SELL');
    await page.waitForTimeout(300);
    const rowsSell = await page.locator('tbody tr').count();
    check(rowsSell > 0 && rowsSell < rowsBefore, `${label}: direction filter narrows trade history (${rowsBefore} -> ${rowsSell})`);
    await page.getByLabel('Minimum net profit').fill('100');
    await page.waitForTimeout(300);
    const rowsMin = await page.locator('tbody tr').count();
    check(rowsMin <= rowsSell, `${label}: P/L range filter applies (${rowsSell} -> ${rowsMin})`);
    await page.getByLabel('Filter by direction').selectOption('all');
    await page.getByLabel('Minimum net profit').fill('');

    // Open a trade, attach a screenshot, reload, still there
    await page.locator('tbody tr').first().click();
    await page.getByTestId('trade-screenshots').waitFor();
    await page.getByLabel('Upload screenshots').setInputFiles({ name: 'chart.png', mimeType: 'image/png', buffer: PNG });
    await page.getByRole('img', { name: 'Trade screenshot' }).first().waitFor({ timeout: 15000 });
    check(true, `${label}: screenshot uploaded and shown`);
    await page.screenshot({ path: `${SHOTS}/${label}-trade-drawer.png`, fullPage: true });
    await page.reload();
    await page.locator('tbody tr').first().click();
    await page.getByRole('img', { name: 'Trade screenshot' }).first().waitFor({ timeout: 15000 });
    check(true, `${label}: screenshot persists after reload`);

    check(errors.length === 0, `${label}: no console or page errors ${errors.slice(0, 3).join(' | ')}`);
    await ctx.close();
  }
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll tab checks passed');
process.exit(failures ? 1 : 0);
