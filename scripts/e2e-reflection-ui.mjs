// Real-browser check of: Add account -> sync progress banner -> imported trades -> after-sync question prompt ->
// Reflections page -> trade drawer questions -> persistence. Trades are SYNTHETIC TEST FIXTURES dated "a few days ago".
//   BASE_URL=http://localhost:3177 WORKER_TOKEN=... SHOTS=/dir node scripts/e2e-reflection-ui.mjs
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
const fmt = (d, h) => { const x = new Date(d.getTime()); return `${x.getUTCFullYear()}.${String(x.getUTCMonth() + 1).padStart(2, '0')}.${String(x.getUTCDate()).padStart(2, '0')} ${String(h).padStart(2, '0')}:00:00`; };

function batch(login) {
  const deals = []; let t = 2;
  for (let i = 0; i < 4; i++) {
    const d = new Date(Date.now() - (i + 1) * 86400_000), win = i % 2 === 0, sell = i % 2 === 1;
    deals.push({ ticket: t++, orderId: 100 + i, positionId: 500 + i, symbol: 'EURUSD', dealType: sell ? 'DEAL_TYPE_SELL' : 'DEAL_TYPE_BUY', dealEntry: 'DEAL_ENTRY_IN', volume: 0.5, price: 1.1, profit: 0, commission: -1.5, swap: 0, sl: 0, tp: 0, serverTime: fmt(d, 8), comment: '' });
    deals.push({ ticket: t++, orderId: 200 + i, positionId: 500 + i, symbol: 'EURUSD', dealType: sell ? 'DEAL_TYPE_BUY' : 'DEAL_TYPE_SELL', dealEntry: 'DEAL_ENTRY_OUT', volume: 0.5, price: 1.102, profit: win ? 100 : -60, commission: -1.5, swap: 0, sl: 0, tp: 0, serverTime: fmt(d, 11), comment: '' });
  }
  return { accountInfo: { login, server: 'Pepperstone-Demo', tradeAllowed: false, balance: 10400, equity: 10400 }, balanceOperations: [{ ticket: 1, dealType: 'DEAL_TYPE_BALANCE', profit: 10000, serverTime: '2026.08.30 08:00:00', comment: 'Deposit' }], deals, openPositions: [] };
}

const browser = await pw.chromium.launch();
const stamp = Date.now();
try {
  for (const [label, opts, login, dark] of [
    ['desktop-light', { viewport: { width: 1360, height: 900 } }, '93000111', false],
    ['desktop-dark', { viewport: { width: 1360, height: 900 }, colorScheme: 'dark' }, '93000222', true],
    ['mobile', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, '93000333', false],
  ]) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });

    await page.goto(BASE);
    await page.getByRole('button', { name: 'Create an account' }).click();
    await page.getByLabel('Name').fill(`Refl ${label}`);
    await page.getByLabel('Email').fill(`refl-${label}-${stamp}@example.com`);
    await page.locator('#lfx-password').fill('correct-horse-battery');
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByTestId('recovery-code').waitFor();
    await page.getByLabel('I stored this code somewhere safe.').check();
    await page.getByRole('button', { name: 'Continue to my journal' }).click();
    check((await page.title()).includes('CurrencyFied'), `${label}: page title says CurrencyFied`);
    check(!(await page.content()).includes('LedgerFX'), `${label}: no LedgerFX text in the page`);

    // single add-account entry
    await page.goto(BASE + '/#/accounts');
    await page.getByRole('button', { name: 'Add account' }).first().waitFor();
    const addButtons = await page.getByRole('button', { name: /Add account|Connect MT5|Link MT5|CSV or collector/ }).count();
    check(addButtons === 1, `${label}: exactly one add-account button on an empty Accounts page (${addButtons})`);
    await page.getByRole('button', { name: 'Add account' }).click();
    await page.getByLabel('MT5 login number').fill(login);
    await page.locator('#mt5-server').fill('Pepperstone-Demo');
    await page.locator('#mt5-pw').fill('inv-secret-pw');
    await page.getByRole('button', { name: 'Connect account' }).click();
    await page.getByTestId('managed-panel').waitFor();

    // immediate sync: progress banner + honest worker note
    await page.getByTestId('sync-banner').waitFor({ timeout: 8000 });
    check(true, `${label}: sync progress banner appears right after linking`);
    check(await page.getByTestId('sync-banner').getByText(/Importing history|Logging in|Queued/).first().isVisible(), `${label}: banner shows progress steps`);
    check(await page.getByTestId('sync-banner').getByText(/next scheduled check|worker was started/).first().isVisible(), `${label}: banner says honestly whether the worker was started`);
    await page.screenshot({ path: `${SHOTS}/${label}-syncing.png` });

    // the worker claims and imports
    const claim = await (await wpost('/api/worker/claim', { max: 50 })).json();
    const job = claim.jobs.find((j) => j.login === login);
    check(Boolean(job), `${label}: worker claimed the new account`);
    check((await wpost(`/api/worker/ingest/${job.storeName}/${job.accountId}`, batch(login))).ok, `${label}: history imported`);
    await wpost('/api/worker/report', { storeName: job.storeName, accountId: job.accountId, ok: true });

    // the page notices by itself (5s polling) and asks the questions
    await page.getByRole('dialog', { name: /new trade/i }).waitFor({ timeout: 20000 });
    check(true, `${label}: after-sync question prompt opened without a reload`);
    check(await page.getByTestId('sync-banner').count() === 0, `${label}: sync banner cleared once connected`);
    for (const q of ['Why did you enter this trade?', 'What was your trading strategy?', 'What was your entry confirmation?', 'Did you follow your trading plan?', 'How were you feeling before entering?', 'What did you learn from this trade?', 'What could you have done differently?']) {
      check(await page.getByRole('dialog').getByText(q, { exact: false }).first().isVisible(), `${label}: prompt asks "${q}"`);
    }
    await page.screenshot({ path: `${SHOTS}/${label}-prompt.png` });

    // answer all questions on trade 1, then "Later" on trade 2, "Skip" on trade 3
    const dlg = page.getByRole('dialog');
    await dlg.getByLabel('Why did you enter this trade?').fill('Break of the London high with a retest');
    await dlg.locator('input[list$="-strategies"]').fill('London breakout');
    await dlg.getByLabel('What was your entry confirmation?').fill('Bullish engulfing on M15');
    await dlg.getByRole('radio', { name: 'Yes' }).click();
    await dlg.getByLabel('How were you feeling before entering?').fill('Calm');
    await dlg.getByLabel('What did you learn from this trade?').fill('Waiting for the retest paid off');
    await dlg.getByLabel('What could you have done differently?').fill('Size up slightly');
    await dlg.getByRole('button', { name: 'Save and next' }).click();
    await page.waitForTimeout(500);
    await dlg.getByRole('button', { name: 'Later', exact: true }).click();
    await page.waitForTimeout(300);
    await dlg.getByRole('button', { name: 'Skip this trade' }).click();
    await page.waitForTimeout(500);
    // last trade: close with Escape = remind later
    await page.keyboard.press('Escape');
    await dlg.waitFor({ state: 'detached' });
    check(true, `${label}: prompt flow save / later / skip / close works`);

    // Reflections hub
    await page.goto(BASE + '/#/journal'); await page.reload();
    await page.getByRole('heading', { level: 1, name: 'Trade Reflections' }).waitFor({ timeout: 15000 });
    check(await page.getByText(/1 of 4 trades reflected on/).isVisible(), `${label}: progress reads 1 of 4 reflected`);
    await page.getByRole('tab', { name: /^Reflected/ }).click();
    await page.getByRole('button', { name: /^Answers/ }).first().click();
    check(await page.getByText('Break of the London high with a retest').isVisible(), `${label}: completed answer shown alongside the trade`);
    check(await page.getByText('London breakout').first().isVisible(), `${label}: strategy shown with the trade`);
    await page.getByRole('tab', { name: /^Skipped/ }).click();
    check(await page.getByRole('button', { name: 'Answer', exact: true }).count() === 1, `${label}: skipped trade listed and can still be answered`);
    await page.getByRole('tab', { name: /^To answer/ }).click();
    const todo = await page.getByRole('button', { name: 'Answer', exact: true }).count();
    check(todo === 2, `${label}: two trades still wait for answers (${todo})`);
    await page.screenshot({ path: `${SHOTS}/${label}-reflections.png`, fullPage: true });
    check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), `${label}: Reflections has no horizontal scroll`);

    // answer later from the trade drawer
    await page.getByRole('button', { name: 'Answer', exact: true }).first().click();
    await page.getByTestId('reflection-status').waitFor();
    check(await page.getByLabel('Why did you enter this trade?').isVisible(), `${label}: clicking a trade shows its questions`);
    await page.getByLabel('Why did you enter this trade?').fill('Late-night impulse');
    await page.getByRole('button', { name: 'Save reflection' }).click();
    await page.waitForTimeout(800);
    await page.keyboard.press('Escape');

    // history shows the status and the drawer reloads the saved answers
    await page.goto(BASE + '/#/history'); await page.reload();
    await page.getByRole('heading', { level: 1 }).first().waitFor();
    check(await page.getByRole('button', { name: /^Reflected: reflection for position/ }).count() === 1, `${label}: Trade History marks the completed reflection`);
    check(await page.getByRole('button', { name: /^Not started: reflection|^Not answered/ }).count() + await page.getByRole('button', { name: /reflection for position/ }).count() >= 3, `${label}: history shows a reflection control per trade`);
    await page.locator('tbody tr').first().click();
    await page.getByTestId('reflection-status').waitFor();
    await page.keyboard.press('Escape');

    // reload: no prompt storm for already-seen trades, answers persisted
    await page.goto(BASE + '/#/journal'); await page.reload();
    await page.getByRole('heading', { level: 1, name: 'Trade Reflections' }).waitFor();
    await page.waitForTimeout(800);
    check(await page.getByRole('dialog').count() === 0, `${label}: prompt does not reopen for trades it already offered`);
    await page.getByRole('tab', { name: /^To answer/ }).click();
    check(await page.getByRole('button', { name: 'Continue', exact: true }).count() === 1, `${label}: partly answered trade persisted and offers Continue`);
    check(await page.getByText(/1 of 4 trades reflected on/).isVisible(), `${label}: completed count persisted after reload (1 of 4)`);

    // only one connect entry elsewhere
    await page.goto(BASE + '/#/accounts'); await page.reload();
    await page.getByRole('button', { name: 'Add account' }).first().waitFor();
    const header = await page.getByRole('button', { name: /Add account|Connect MT5|Link MT5|CSV or collector/ }).count();
    check(header === 1, `${label}: Accounts page keeps a single Add account button (${header})`);
    await page.getByRole('button', { name: 'Add account' }).click();
    check(await page.getByRole('button', { name: 'Use CSV or the collector instead' }).isVisible(), `${label}: CSV/collector option lives inside the same flow`);

    // live (near-real-time) sync is offered for the cloud-synced account too, with its own command
    await page.getByRole('button', { name: 'Add account' }).click(); // close the connect panel again
    await page.getByRole('button', { name: 'Live sync on my PC' }).click();
    await page.getByText('Live mode (checks every 30 seconds').first().waitFor({ timeout: 8000 });
    check(await page.getByText('--watch 30').first().isVisible(), `${label}: live-sync command with --watch is shown`);
    check(await page.getByText('Last import:').count() >= 1, `${label}: account card shows what the last sync imported`);

    check(errors.length === 0, `${label}: no console or page errors${errors.length ? ' -> ' + errors.slice(0, 3).join(' | ') : ''}`);
    await ctx.close();
  }
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll reflection UI checks passed');
process.exit(failures ? 1 : 0);
