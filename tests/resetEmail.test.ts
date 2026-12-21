import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authEmailFromEnv, resetEmailFromEnv, sendResetEmail, sendVerificationEmail } from '../server/resetEmail.ts';

const env = {
  EMAIL_RECOVERY_ENABLED: '1',
  RESEND_API_KEY: 're_mock_key',
  RESET_EMAIL_FROM: 'security@auth.example.com',
};
const config = { apiKey: env.RESEND_API_KEY, from: env.RESET_EMAIL_FROM };
const link = 'https://journal.example.com/#reset=mock_reset_token';

test('reset email requires explicit opt-in, a key, and a sender address', () => {
  assert.equal(resetEmailFromEnv({ ...env, EMAIL_RECOVERY_ENABLED: '0' }), undefined);
  assert.equal(resetEmailFromEnv({ ...env, RESEND_API_KEY: '' }), undefined);
  assert.equal(resetEmailFromEnv({ ...env, RESET_EMAIL_FROM: '' }), undefined);
  assert.deepEqual(resetEmailFromEnv(env), config);
  assert.deepEqual(authEmailFromEnv({ ...env, EMAIL_RECOVERY_ENABLED: '0' }), config);
});

test('reset email sends a plain text one-time link through the Resend API', async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    calls += 1;
    assert.equal(input, 'https://api.resend.com/emails');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'manual');
    assert.equal(init?.signal?.aborted, false);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('authorization'), 'Bearer re_mock_key');
    assert.equal(headers.get('content-type'), 'application/json');
    const payload = JSON.parse(String(init?.body));
    assert.deepEqual(payload.to, ['user@example.com']);
    assert.equal(payload.from, 'CurrencyFied <security@auth.example.com>');
    assert.equal(payload.html, undefined);
    assert.ok(payload.text.includes(link));
    return new Response(null, { status: 200 });
  };
  await sendResetEmail(config, 'user@example.com', new URL(link), fetchImpl);
  assert.equal(calls, 1);
});

test('retry uses the same message and private idempotency key, permanent errors stop', async () => {
  const attempts: RequestInit[] = [];
  await sendResetEmail(config, 'user@example.com', link, async (_, init) => {
    attempts.push(init!);
    return new Response(null, { status: attempts.length === 1 ? 503 : 200 });
  });
  assert.equal(attempts.length, 2);
  const keys = attempts.map(a => new Headers(a.headers).get('idempotency-key'));
  assert.ok(keys[0]);
  assert.equal(keys[0], keys[1]);
  assert.equal(attempts[0].body, attempts[1].body);
  let count = 0;
  await assert.rejects(sendResetEmail(config, 'user@example.com', link, async () => {
    count++;
    return new Response(null, { status: 403 });
  }));
  assert.equal(count, 1);
});

test('email redirects fail without making a second request', async () => {
  let calls = 0;
  const redirect: typeof fetch = async (_, init) => {
    calls++;
    assert.equal(init?.redirect, 'manual');
    return Response.redirect('https://example.invalid/redirect', 307);
  };
  await assert.rejects(sendVerificationEmail(config, 'user@example.com', link, redirect));
  await assert.rejects(sendResetEmail(config, 'user@example.com', link, redirect));
  assert.equal(calls, 2);
});

test('delivery errors do not expose provider details', async () => {
  const expected = { message: 'Password reset email could not be sent.' };
  const unavailable: typeof fetch = async () => new Response('provider detail', { status: 503 });
  const networkError: typeof fetch = async () => { throw new Error('network detail'); };
  await assert.rejects(sendResetEmail(config, 'user@example.com', link, unavailable), expected);
  await assert.rejects(sendResetEmail(config, 'user@example.com', link, networkError), expected);
});

test('reset email must link to an HTTPS app', async () => {
  let called = false;
  const fetchImpl: typeof fetch = async () => { called = true; return new Response(null, { status: 200 }); };
  await assert.rejects(sendResetEmail(config, 'user@example.com', 'http://journal.example.com/', fetchImpl));
  assert.equal(called, false);
});

test('verification email uses separate purpose-specific copy', async () => {
  const verifyLink = 'https://journal.example.com/#verify=mock_verify_token';
  let calls = 0;
  const fetchImpl: typeof fetch = async (_input, init) => {
    calls += 1;
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.subject, 'Verify your CurrencyFied email');
    assert.ok(payload.text.includes(verifyLink));
    assert.ok(!payload.text.includes('password reset'));
    return new Response(null, { status: 200 });
  };
  await sendVerificationEmail(config, 'user@example.com', verifyLink, fetchImpl);
  assert.equal(calls, 1);
});
