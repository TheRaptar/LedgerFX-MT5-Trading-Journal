// Real-browser check of the Chart page. The candles pushed here are SYNTHETIC TEST FIXTURES (a seeded random walk),
// used only to exercise the UI; they are never created by the app itself.
//   BASE_URL=http://localhost:3177 WORKER_TOKEN=... SHOTS=/dir node scripts/e2e-chart-ui.mjs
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
const wpost = (path, body) => fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${WT}` }, body: JSON.stringify(body) });

let seed = 7;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
function bars(startSec, endSec, step, price0) {
  const out = []; let p = price0;
  for (let t = startSec; t <= endSec; t += step) {
    const wd = new Date(t * 1000).getUTCDay();
    if (step < 86400 * 2 && (wd === 0 || wd === 6)) continue; // no weekend bars, like a real FX feed
    const o = p; const c = o + (rnd() - 0.5) * 0.0008 * Math.sqrt(step / 60);
    const h = Math.max(o, c) + rnd() * 0.0004, l = Math.min(o, c) - rnd() * 0.0004;
    out.push([t, +o.toFixed(5), +h.toFixed(5), +l.toFixed(5), +c.toFixed(5), 50 + Math.floor(rnd() * 400)]); p = c;
  }
  return out;
}
const ep = (y, mo, d, h = 0) => Date.UTC(y, mo - 1, d, h) / 1000; // broker wall clock encoded as epoch
function batch(login) {
  const deals = []; let t = 2;
  for (let i = 0; i < 6; i++) {
    const sell = i % 2 === 0, win = i % 3 !== 1, day = String(1 + i * 2).padStart(2, '0');
    deals.push({ ticket: t++, orderId: 100 + i, positionId: 1000 + i, symbol: 'EURUSD', dealType: sell ? 'DEAL_TYPE_SELL' : 'DEAL_TYPE_BUY', dealEntry: 'DEAL_ENTRY_IN', volume: 0.5, price: 1.1, profit: 0, commission: -1.5, swap: 0, sl: sell ? 1.106 : 1.095, tp: sell ? 1.09 : 1.11, serverTime: `2026.09.${day} 09:00:00`, comment: '' });
    deals.push({ ticket: t++, orderId: 200 + i, positionId: 1000 + i, symbol: 'EURUSD', dealType: sell ? 'DEAL_TYPE_BUY' : 'DEAL_TYPE_SELL', dealEntry: 'DEAL_ENTRY_OUT', volume: 0.5, price: sell ? (win ? 1.096 : 1.106) : (win ? 1.104 : 1.095), profit: win ? 120 : -80, commission: -1.5, swap: 0, sl: 0, tp: 0, serverTime: `2026.09.${day} 14:00:00`, comment: '' });
  }
  // a second symbol with NO candles, to exercise the "unavailable" state
  deals.push({ ticket: t++, orderId: 300, positionId: 2000, symbol: 'USDJPY', dealType: 'DEAL_TYPE_BUY', dealEntry: 'DEAL_ENTRY_IN', volume: 0.1, price: 150, profit: 0, commission: -1, swap: 0, sl: 0, tp: 0, serverTime: '2026.09.03 10:00:00', comment: '' });
  deals.push({ ticket: t++, orderId: 301, positionId: 2000, symbol: 'USDJPY', dealType: 'DEAL_TYPE_SELL', dealEntry: 'DEAL_ENTRY_OUT', volume: 0.1, price: 150.5, profit: 30, commission: -1, swap: 0, sl: 0, tp: 0, serverTime: '2026.09.03 12:00:00', comment: '' });
  return { accountInfo: { login, server: 'Pepperstone-Demo', tradeAllowed: false, balance: 10400, equity: 10400 }, balanceOperations: [{ ticket: 1, dealType: 'DEAL_TYPE_BALANCE', profit: 10000, serverTime: '2026.08.30 08:00:00', comment: 'Deposit' }], deals, openPositions: [] };
}

const browser = await pw.chromium.launch();
const stamp = Date.now();
try {
  for (const [label, opts, login, dark] of [
    ['desktop-light', { viewport: { width: 1360, height: 900 } }, '92000111', false],
    ['desktop-dark', { viewport: { width: 1360, height: 900 }, colorScheme: 'dark' }, '92000222', true],
    ['mobile', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, '92000333', false],
  ]) {
    seed = 7;
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });

    await page.goto(BASE);
    await page.getByRole('button', { name: 'Create an account' }).click();
    await page.getByLabel('Name').fill(`Chart ${label}`);
    await page.getByLabel('Email').fill(`chart-${label}-${stamp}@example.com`);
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

    const claim = await (await wpost('/api/worker/claim', { max: 50 })).json();
    const job = claim.jobs.find((j) => j.login === login);
    const base = `/api/worker/ingest/${job.storeName}/${job.accountId}`;
    check((await wpost(base, batch(login))).ok, `${label}: trades ingested`);
    await wpost('/api/worker/report', { storeName: job.storeName, accountId: job.accountId, ok: true });

    // fixtures: D1 Jan-Dec, H1 Aug-Oct, M1 around the first two trades (broker server clock epoch)
    const push = async (tf, candles) => { for (let i = 0; i < candles.length; i += 5000) { const r = await wpost(base + '/candles', { symbol: 'EURUSD', tf, candles: candles.slice(i, i + 5000) }); if (!r.ok) return r; } return { ok: true }; };
    check((await push('D1', bars(ep(2026, 3, 1), ep(2026, 10, 30), 86400, 1.09))).ok, `${label}: D1 fixtures accepted`);
    check((await push('H1', bars(ep(2026, 8, 1), ep(2026, 10, 15), 3600, 1.095))).ok, `${label}: H1 fixtures accepted`);
    check((await push('M1', bars(ep(2026, 9, 1, 6), ep(2026, 9, 1, 17), 60, 1.1))).ok, `${label}: M1 fixtures accepted`);
    const bad = await (await wpost(base + '/candles', { symbol: 'EURUSD', tf: 'M1', candles: [[ep(2026, 9, 2, 1), 1, 0.5, 2, 1, 1]] })).json();
    check(bad.rejected === 1 && bad.stored === 0, `${label}: malformed candle rejected, not repaired`);

    await page.goto(BASE + '/#/chart'); await page.reload();
    await page.getByRole('heading', { level: 1, name: 'Chart' }).waitFor({ timeout: 15000 });
    await page.locator('canvas').first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(1200);
    if (dark) { await page.getByRole('button', { name: 'Chart settings' }).click(); await page.getByLabel('Chart theme').selectOption('dark'); await page.getByRole('button', { name: 'Chart settings' }).click(); await page.waitForTimeout(400); }
    check(await page.locator('canvas').count() >= 2, `${label}: chart canvases rendered`);
    check((await page.getByRole('button', { name: 'M5', exact: true }).isEnabled()), `${label}: M5 enabled from stored M1`);
    check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), `${label}: no horizontal page scroll`);
    await page.screenshot({ path: `${SHOTS}/${label}-chart.png` });

    // timeframe switch to D1, W1 and MN1 all produce candles
    for (const tf of ['D1', 'W1', 'MN1', 'H4', 'H1']) {
      await page.getByRole('button', { name: tf, exact: true }).click();
      await page.waitForTimeout(500);
      check(await page.getByText(new RegExp(`EURUSD · ${tf}`)).first().isVisible().catch(() => false), `${label}: ${tf} shows candles`);
    }

    // indicators
    await page.getByRole('button', { name: /Indicators/ }).click();
    for (const k of ['SMA', 'EMA', 'Bollinger Bands', 'RSI', 'MACD', 'Stochastic', 'ATR', 'VWAP']) await page.getByRole('button', { name: k, exact: true }).click();
    await page.waitForTimeout(600);
    check(await page.locator('canvas').count() >= 8, `${label}: indicator panes created (${await page.locator('canvas').count()} canvases)`);
    await page.getByRole('button', { name: /Indicators/ }).click();

    // trade navigation: next trade jumps, shows SL/TP + P/L
    await page.getByRole('button', { name: 'Next trade' }).click();
    await page.waitForTimeout(900);
    check(await page.getByText('Stop loss').isVisible(), `${label}: trade panel shows SL/TP`);
    await page.screenshot({ path: `${SHOTS}/${label}-trade.png` });

    // drawing: horizontal line + trend line persist across reload
    await page.locator('canvas').first().scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, -140)); // clear the sticky header
    const box = await page.locator('canvas').first().boundingBox();
    await page.getByRole('button', { name: 'Horizontal line' }).click();
    if (process.env.DEBUG_HIT) console.log(label, JSON.stringify(box), await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.tagName + ' ' + (e.getAttribute('class') ?? '') + ' ' + window.scrollY : 'none'; }, [box.x + box.width * 0.4, box.y + box.height * 0.3]));
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.3);
    await page.getByRole('button', { name: 'Trend line' }).click();
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.4);
    await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.25);
    await page.getByRole('button', { name: 'Fibonacci retracement' }).click();
    await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.2);
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
    await page.getByRole('button', { name: 'Price range measure' }).click();
    await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.5);
    await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.35);
    await page.waitForTimeout(1200);
    const nDraw = await page.locator('svg g line[stroke-dasharray], svg g rect').count();
    check(nDraw > 4, `${label}: drawings rendered (${nDraw} shapes)`);
    await page.screenshot({ path: `${SHOTS}/${label}-drawings.png` });
    await page.reload(); await page.locator('canvas').first().waitFor(); await page.waitForTimeout(1500);
    const nAfter = await page.locator('svg g line[stroke-dasharray], svg g rect').count();
    check(nAfter > 4, `${label}: drawings persisted after reload (${nAfter} shapes)`);

    // symbol without candles => explicit unavailable message, no chart
    await page.getByLabel('Symbol').selectOption('USDJPY');
    await page.waitForTimeout(600);
    check(await page.getByText('Historical candle data unavailable for USDJPY').isVisible(), `${label}: missing candles show the unavailable message`);
    await page.screenshot({ path: `${SHOTS}/${label}-unavailable.png` });
    await page.getByLabel('Symbol').selectOption('EURUSD');

    // fullscreen toggle
    await page.getByRole('button', { name: 'Full screen' }).click();
    await page.waitForTimeout(500);
    check(await page.getByRole('button', { name: 'Exit full screen' }).isVisible(), `${label}: fullscreen toggles`);
    await page.getByRole('button', { name: 'Exit full screen' }).click();

    // Trade History -> drawer -> View on chart
    await page.goto(BASE + '/#/history'); await page.reload();
    await page.locator('tbody tr').first().click();
    await page.getByRole('button', { name: 'View on chart' }).click();
    await page.locator('canvas').first().waitFor();
    await page.waitForTimeout(1500);
    check(page.url().endsWith('#/chart') && await page.getByText(/Trade \d+ of \d+/).isVisible(), `${label}: View on chart opens the chart with the trade selected`);
    await page.screenshot({ path: `${SHOTS}/${label}-fromhistory.png` });

    check(errors.length === 0, `${label}: no console/page errors${errors.length ? ' -> ' + errors.slice(0, 3).join(' | ') : ''}`);
    await ctx.close();
  }
} finally { await browser.close(); }
console.log(failures ? `\n${failures} check(s) failed` : '\nAll chart UI checks passed');
process.exit(failures ? 1 : 0);
