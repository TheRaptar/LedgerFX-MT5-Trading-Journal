// Run only against the dedicated staging Worker, before enablement of real email delivery.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const origin = new URL(process.env.STAGING_URL || 'https://invalid.invalid');
assert.equal(origin.protocol, 'https:');
assert.match(origin.hostname, /^ledgerfx-staging\.[a-z0-9-]+\.workers\.dev$/i, 'Use the dedicated ledgerfx-staging workers.dev URL, never production.');
assert.equal(origin.href, origin.origin + '/');
const termsUrl = origin.origin + '/__staging/terms.html';
const privacyUrl = origin.origin + '/__staging/privacy.html';

const accessId = process.env.CF_ACCESS_CLIENT_ID;
const accessSecret = process.env.CF_ACCESS_CLIENT_SECRET;
assert.ok(accessId && accessSecret, 'Use a service token scoped only to the protected staging Worker.');
const accessHeaders = { 'CF-Access-Client-Id': accessId, 'CF-Access-Client-Secret': accessSecret };

let cookie = '';
async function call(action, body, session = cookie) {
  const headers = { ...accessHeaders, 'x-ledgerfx-csrf': '1', 'Content-Type': 'application/json' };
  if (session) headers.Cookie = session;
  const response = await fetch(origin.origin + '/api/auth/' + action, {
    method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body),
    headers, redirect: 'error',
  });
  const set = response.headers.get('set-cookie');
  return { status: response.status, json: await response.json(), cookie: set?.split(';')[0], set };
}
const status = await call('status');
assert.equal(status.status, 200);
assert.equal(status.json.multiUser, true);
assert.equal(status.json.legacyJournalAvailable, false);
assert.equal(status.json.registrationOpen, true);
assert.equal(status.json.auth.termsUrl, termsUrl);
assert.equal(status.json.auth.privacyUrl, privacyUrl);
assert.equal(status.json.auth.emailRecovery, false, 'Disable email recovery for this synthetic test; real mail needs a controlled mailbox.');
assert.equal(status.json.turnstile, false, 'Run this API smoke with bot protection disabled in restricted staging only.');
for (const url of [termsUrl, privacyUrl]) {
  const r = await fetch(url, { headers: accessHeaders, redirect: 'error' });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /STAGING ONLY — synthetic policy/);
}
const email = 'staging-' + randomUUID() + '@example.test';
let password = randomUUID();
let created = false;
try {
  const form = { email, password, displayName: 'Staging smoke', termsUrl, privacyUrl };
  assert.equal((await call('register', form)).status, 400);
  const registered = await call('register', { ...form, policyAccepted: true });
  assert.equal(registered.status, 201);
  created = true;
  cookie = registered.cookie;
  assert.match(registered.set || '', /HttpOnly/i);
  assert.match(registered.set || '', /Secure/i);
  assert.ok(registered.json.recoveryCode);
  assert.equal((await call('status')).json.authenticated, true);
  const nextPassword = randomUUID();
  const recovered = await call('recover', { email, recoveryCode: registered.json.recoveryCode, newPassword: nextPassword }, '');
  assert.equal(recovered.status, 200);
  password = nextPassword;
  assert.ok(recovered.json.recoveryCode);
  assert.notEqual(recovered.json.recoveryCode, registered.json.recoveryCode);
  assert.equal((await call('status')).json.authenticated, false);
  assert.equal((await call('login', { email, password: form.password }, '')).status, 401);
  const login = await call('login', { email, password }, '');
  assert.equal(login.status, 200);
  cookie = login.cookie;
  assert.equal((await call('status')).json.authenticated, true);
  console.log('PASS: staging policy gate, signup, secure cookie, recovery-code rotation, session revocation, fresh login.');
} finally {
  if (created) {
    // Only ever delete the unique synthetic user created by this run.
    const login = await call('login', { email, password }, '');
    assert.equal(login.status, 200, 'Synthetic account cleanup could not sign in; inspect staging.');
    assert.equal((await call('delete-account', { password }, login.cookie)).status, 200, 'Synthetic account cleanup failed.');
    console.log('Synthetic staging account removed.');
  }
}
