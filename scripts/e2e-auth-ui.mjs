// Browser checks for the auth UI with deterministic API responses; no real providers or email are contacted.
// Start the app locally and run: BASE_URL=http://localhost:3000 node scripts/e2e-auth-ui.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const base = process.env.BASE_URL ?? 'http://localhost:3000';
const browser = await pw.chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const termsUrl = 'https://example.com/terms';
const privacyUrl = 'https://example.com/privacy';
const linkSecret = 'synthetic-reset-link-token';
const fakeCode = 'ACDE-FGHI-JKLM-NOPQ';
const fakeEmail = 'browser-check@example.test';
const strongPassword = 'browser-only-password';
const apiBase = {
  initialized: true, authenticated: false, multiUser: true,
  registrationOpen: true, auth: { termsUrl, privacyUrl, providers: { google: true, apple: true }, emailRecovery: true },
};

try {
  const page = await browser.newPage();
  let authStatus = apiBase;
  let lastRequest;
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/auth/status') return route.fulfill({ json: authStatus });
    const body = request.postDataJSON();
    lastRequest = { path, body, headers: request.headers() };
    if (path === '/api/auth/oauth/start') {
      const origin = body.provider === 'apple' ? 'https://appleid.apple.com' : 'https://accounts.google.com';
      return route.fulfill({ json: { authorizationUrl: origin + '/test-auth-ui' } });
    }
    if (path === '/api/auth/forgot-password' || path === '/api/auth/verify-email') return route.fulfill({ json: { ok: true } });
    if (path === '/api/auth/register' || path === '/api/auth/oauth/complete') {
      return route.fulfill({ json: { recoveryCode: fakeCode } });
    }
    if (path === '/api/auth/reset-password') {
      return body.token === linkSecret
        ? route.fulfill({ json: { recoveryCode: fakeCode } })
        : route.fulfill({ status: 400, json: { error: 'Invalid reset link' } });
    }
    return route.fulfill({ status: 404, json: { error: 'Unexpected request' } });
  });
  for (const origin of ['https://accounts.google.com', 'https://appleid.apple.com']) {
    await page.route(origin + '/**', (route) => route.fulfill({ body: 'Fake identity provider' }));
  }

  // Closed rollout and recovery fallbacks.
  authStatus = { ...apiBase, registrationOpen: false, auth: { providers: {}, emailRecovery: false } };
  await page.goto(base);
  await page.getByText('Sign-ups are closed on this server.').waitFor();
  assert.equal(await page.getByRole('button', { name: /sign in with apple/i }).count(), 0);
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByText('Email reset is unavailable.', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Use recovery code instead' }).click();
  await page.getByLabel('Recovery code').waitFor();
  await page.getByLabel('Confirm password', { exact: true }).waitFor();

  // Approval/consent shared by both email and provider signups.
  authStatus = apiBase;
  await page.goto(base);
  await page.getByRole('button', { name: 'Sign in with Apple' }).click();
  await page.waitForURL('https://appleid.apple.com/test-auth-ui');
  assert.deepEqual(lastRequest.body, { provider: 'apple', intent: 'signin' });
  await page.goto(base);
  await page.getByRole('button', { name: 'Create an account' }).click();
  const google = page.getByRole('button', { name: 'Sign up with Google' });
  assert(await google.isDisabled());
  await page.getByLabel(/I agree to the Terms of Service/).check();
  assert(await google.isDisabled());
  await page.getByLabel(/I accept the Privacy Policy/).check();
  await google.click();
  await page.waitForURL('https://accounts.google.com/test-auth-ui');
  assert.deepEqual(lastRequest.body, { provider: 'google', intent: 'signup', policyAccepted: true, termsUrl, privacyUrl });
  assert.equal(lastRequest.headers['x-ledgerfx-csrf'], '1');

  await page.goto(base + '/?authComplete=1');
  await page.getByRole('button', { name: 'Finish creating account' }).click();
  await page.getByTestId('recovery-code').waitFor();
  assert.equal(lastRequest.path, '/api/auth/oauth/complete');
  assert.equal(new URL(page.url()).search, '');
  assert.equal(await page.getByTestId('recovery-code').textContent(), fakeCode);

  await page.goto(base);
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Full name').fill('Test Trader');
  await page.getByLabel('Email address', { exact: true }).fill(fakeEmail);
  await page.locator('#lfx-password').fill(strongPassword);
  await page.getByLabel('Confirm password', { exact: true }).fill(strongPassword);
  await page.getByLabel(/I agree to the Terms of Service/).check();
  await page.getByLabel(/I accept the Privacy Policy/).check();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByTestId('recovery-code').waitFor();
  assert.equal(lastRequest.path, '/api/auth/register');
  assert.deepEqual(lastRequest.body, { email: fakeEmail, displayName: 'Test Trader', password: strongPassword, policyAccepted: true, termsUrl, privacyUrl });

  // Forgot password, fragment scrubbing and changing a password even from a signed-in browser.
  await page.goto(base);
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Email address').fill(fakeEmail);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await page.getByRole('heading', { name: 'Check your inbox' }).waitFor();
  assert.equal(lastRequest.path, '/api/auth/forgot-password');
  authStatus = { ...apiBase, authenticated: true, user: { email: fakeEmail, displayName: 'Test Trader' } };
  await page.goto(base + '/?auth-ui-test=reset#reset=' + linkSecret);
  await page.getByRole('heading', { name: 'Choose a new password' }).waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await page.getByLabel('New password', { exact: true }).fill(strongPassword);
  await page.getByLabel('Confirm new password', { exact: true }).fill(strongPassword);
  await page.getByRole('button', { name: 'Reset password', exact: true }).click();
  await page.getByRole('heading', { name: 'Password changed' }).waitFor();
  assert.equal(await page.getByTestId('recovery-code').textContent(), fakeCode);
  assert.deepEqual(lastRequest.body, { token: linkSecret, newPassword: strongPassword });

  await page.goto(base + '/?auth-ui-test=invalid#reset=expired');
  await page.getByLabel('New password', { exact: true }).fill(strongPassword);
  await page.getByLabel('Confirm new password', { exact: true }).fill(strongPassword);
  await page.getByRole('button', { name: 'Reset password', exact: true }).click();
  await page.getByRole('heading', { name: 'This reset link isn’t valid' }).waitFor();

  // Email verification is explicit: opening an email link does not post it.
  lastRequest = undefined;
  await page.goto(base + '/?auth-ui-test=verify#verify-email=synthetic-verification-link');
  await page.getByRole('heading', { name: 'Verify your email' }).waitFor();
  assert.equal(lastRequest, undefined);
  assert.equal(new URL(page.url()).hash, '');
  await page.getByRole('button', { name: 'Verify email', exact: true }).click();
  await page.getByRole('heading', { name: 'Email verified' }).waitFor();
  assert.equal(lastRequest.path, '/api/auth/verify-email');
  assert.deepEqual(errors, []);
  console.log('Auth UI browser checks passed.');
} finally {
  await browser.close();
}
