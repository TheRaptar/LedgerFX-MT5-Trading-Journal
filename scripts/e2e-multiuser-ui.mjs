// Real-browser check of the multi-user flows. Usage:
//   BASE_URL=http://localhost:3123 WORKER_TOKEN=... SHOTS=/some/dir node scripts/e2e-multiuser-ui.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

// Playwright may be a project dependency or a globally installed tool.
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const { chromium } = pw;

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const WT = process.env.WORKER_TOKEN ?? '';
const SHOTS = process.env.SHOTS ?? '.';
fs.mkdirSync(SHOTS, { recursive: true });
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };

const workerPost = (path, body) =>
  fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${WT}` }, body: JSON.stringify(body) }).then((r) => r.json());

async function signUp(page, email, name) {
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.locator('#lfx-password').fill('correct-horse-battery');
  await page.getByLabel('Confirm password', { exact: true }).fill('correct-horse-battery');
  await page.getByLabel(/I agree to the Terms of Service/).check();
  await page.getByLabel(/I accept the Privacy Policy/).check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByTestId('recovery-code').waitFor();
  const code = await page.getByTestId('recovery-code').innerText();
  await page.getByLabel('I stored this code somewhere safe.').check();
  await page.getByRole('button', { name: 'Continue to my journal' }).click();
  return code;
}

async function openAccounts(page) {
  await page.goto(BASE + '/#/accounts');
  await page.getByRole('button', { name: 'Add account' }).first().waitFor();
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const stamp = Date.now();
try {
  for (const [label, ctxOpts] of [
    ['desktop', { viewport: { width: 1280, height: 860 } }],
    ['mobile', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
  ]) {
    const ctx = await browser.newContext(ctxOpts);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(BASE);
    await page.screenshot({ path: `${SHOTS}/${label}-signin.png` });
    const code = await signUp(page, `e2e-${label}-${stamp}@example.com`, `E2E ${label}`);
    check(code.length >= 12, `${label}: recovery code shown on sign-up`);

    await openAccounts(page);
    await page.getByRole('button', { name: 'Add account' }).first().click();
    await page.getByLabel('MT5 login number').fill(label === 'desktop' ? '88000111' : '88000222');
    await page.locator('#mt5-server').fill('FundingPips');
    await page.getByTestId('server-guidance').waitFor();
    check(true, `${label}: server detection guidance appears`);
    await page.locator('#mt5-server').fill('FundingPips-SIM1');
    await page.getByLabel('Name (optional)').fill(`${label} funded`);

    // Master requires explicit consent
    await page.getByLabel(/Master \(trading\) password/).check();
    await page.locator('#mt5-pw').fill('x-master-secret');
    await page.getByRole('button', { name: 'Connect account' }).click();
    check(await page.getByRole('alert').filter({ hasText: /consent|Tick the box/ }).count() > 0, `${label}: Master password blocked without consent`);
    await page.getByLabel(/Investor password \(recommended\)|Investor password/).first().check();
    await page.locator('#mt5-pw').fill('investor-secret-pw');
    await page.screenshot({ path: `${SHOTS}/${label}-wizard.png`, fullPage: true });
    await page.getByRole('button', { name: 'Connect account' }).click();
    await page.getByTestId('managed-panel').waitFor();
    check((await page.getByTestId('sync-state').innerText()).includes('Verifying'), `${label}: new account shows "Verifying login"`);

    // Pretend to be the sync worker: claim and report a failed login.
    const claim = await workerPost('/api/worker/claim', { max: 20 });
    const mine = claim.jobs.find((j) => j.login === (label === 'desktop' ? '88000111' : '88000222'));
    check(Boolean(mine) && mine.password === 'investor-secret-pw', `${label}: worker receives the account's credentials`);
    await workerPost('/api/worker/report', { storeName: mine.storeName, accountId: mine.accountId, ok: false, mt5Code: -6, detail: 'Authorization failed' });
    await page.reload();
    await page.getByTestId('sync-error').waitFor();
    const errText = await page.getByTestId('sync-error').innerText();
    check(/rejected the login/i.test(errText) && !/^Invalid account$/i.test(errText.trim()), `${label}: specific error explanation shown`);
    await page.screenshot({ path: `${SHOTS}/${label}-account-error.png`, fullPage: true });

    // Disconnect deletes stored password
    await page.getByRole('button', { name: 'Disconnect' }).click();
    await page.getByRole('button', { name: 'Disconnect' }).last().click();
    await page.getByText('Disconnected').first().waitFor();
    check(true, `${label}: disconnect works`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    check(!overflow, `${label}: no horizontal page scroll`);
    check(errors.length === 0, `${label}: no uncaught page errors ${errors.join('|')}`);

    // sign out and in again
    await ctx.clearCookies();
    await page.goto(BASE);
    await page.getByRole('heading', { name: 'Welcome back, trader.' }).waitFor({ timeout: 10000 }).catch(() => undefined);
    check(await page.getByRole('heading', { name: 'Welcome back, trader.' }).isVisible(), `${label}: signed out after cookie cleared`);
    await ctx.close();
  }

  // Isolation: a second user must not see the first user's account
  const c3 = await browser.newContext();
  const p3 = await c3.newPage();
  await signUp(p3, `e2e-other-${stamp}@example.com`, 'Other');
  const boot = await p3.evaluate(() => fetch('/api/bootstrap', { headers: { 'x-ledgerfx-csrf': '1' } }).then((r) => r.json()));
  check(Array.isArray(boot.accounts) && boot.accounts.length === 0, 'isolation: new user sees no accounts');
  await c3.close();
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll UI checks passed');
process.exit(failures ? 1 : 0);
