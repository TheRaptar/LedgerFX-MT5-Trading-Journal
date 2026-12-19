import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createGateway, type GatewayConfig } from '../server/gateway.ts';
import { createNodeHost, expressMultiUser } from '../server/hostNode.ts';

const origin = 'https://app.example.test';
const sessionSecret = 'fixture-session-abcdefghijklmnopqrstuvwxyz0123456789';
const termsUrl = 'https://published.example.test/terms';
const privacyUrl = 'https://published.example.test/privacy';
const policy = { policyAccepted: true, termsUrl, privacyUrl };
const password = 'test account password';
const email = 'user@example.test';
const form = { email, displayName: 'Test User', password };
const credentials = { clientId: 'fixture-client', clientSecret: 'fixture-secret' };
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const key = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture-key', alg: 'RS256', use: 'sig' };
const sendLog: Array<{ to: string[]; text: string; subject: string }> = [];
const enc = (s: unknown) => Buffer.from(JSON.stringify(s)).toString('base64url');
let providerResponse = { email: '', nonce: '', subject: '' };

const fetchImpl: typeof fetch = async (url, init) => {
  if (url === 'https://api.resend.com/emails') {
    sendLog.push(JSON.parse(String(init?.body)));
    return Response.json({ id: 'mock-send-id' });
  }
  const isApple = String(url).includes('appleid.apple.com');
  if (url === 'https://appleid.apple.com/auth/token' || url === 'https://oauth2.googleapis.com/token') {
    const iat = Math.floor(Date.now() / 1000);
    const signingInput = enc({ alg: key.alg, kid: key.kid }) + '.' + enc({
      iss: isApple ? 'https://appleid.apple.com' : 'https://accounts.google.com', aud: credentials.clientId,
      sub: providerResponse.subject, nonce: providerResponse.nonce, email: providerResponse.email,
      email_verified: isApple ? 'true' : true, iat, exp: iat + 300,
    });
    return Response.json({ id_token: signingInput + '.' + sign('RSA-SHA256', Buffer.from(signingInput), privateKey).toString('base64url') });
  }
  assert.ok(url === 'https://appleid.apple.com/auth/keys' || url === 'https://www.googleapis.com/oauth2/v3/certs');
  return Response.json({ keys: [key] });
};

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'currencyfied-auth-'));
  const node = createNodeHost({ dataDir: dir });
  const cfg: GatewayConfig = {
    sessionSecret, registrationOpen: true, termsUrl, privacyUrl, publicAppOrigin: origin,
    oauth: { google: credentials, apple: credentials }, fetchImpl, resetEmail: { apiKey: 're_fixture', from: 'auth@example.test' },
  };
  const closed = createGateway(node.host, { sessionSecret, registrationOpen: true, termsUrl });
  const status = await closed.handle({ method: 'GET', path: '/api/auth/status', headers: {}, body: {}, secure: true });
  assert.equal((status?.body as any).registrationOpen, false);
  assert.equal((await closed.handle({ method: 'POST', path: '/api/auth/register', headers: { 'x-ledgerfx-csrf': '1' }, body: { ...form, ...policy }, secure: true }))?.status, 403);
  // Either half of a bot-protection configuration alone must fail closed.
  for (const partial of [{ turnstileSiteKey: 'public-fixture' }, { turnstileSecret: 'private-fixture' }]) {
    const incomplete = createGateway(node.host, { ...cfg, ...partial });
    const s = await incomplete.handle({ method: 'GET', path: '/api/auth/status', headers: {}, body: {}, secure: true });
    assert.equal((s?.body as any).registrationOpen, false);
    assert.equal((await incomplete.handle({ method: 'POST', path: '/api/auth/register', headers: { 'x-ledgerfx-csrf': '1' }, body: { ...form, ...policy }, secure: true }))?.status, 403);
  }
  const app = express();
  app.use(express.json());
  app.use('/api', expressMultiUser(node.host, cfg, node.openStore));
  const server = app.listen(0);
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;

  async function call(path: string, body?: unknown, cookie?: string, apple = false) {
    const headers = new Headers({ 'x-forwarded-proto': 'https', 'x-ledgerfx-csrf': '1' });
    if (cookie) headers.set('cookie', cookie);
    if (body !== undefined) headers.set('content-type', apple ? 'application/x-www-form-urlencoded' : 'application/json');
    const res = await fetch(base + '/api/auth/' + path, { method: body === undefined ? 'GET' : 'POST', headers,
      body: body === undefined ? undefined : apple ? new URLSearchParams(body as Record<string, string>) : JSON.stringify(body),
      redirect: 'manual' });
    return { res, json: await res.json() as any, cookie: res.headers.get('set-cookie')?.split(';')[0] };
  }

  function tokenFromMail(subject: string) {
    const sent = [...sendLog].reverse().find((m) => m.subject === subject);
    assert.ok(sent);
    const url = new URL(sent.text.match(/https:[^\s]+/)![0]);
    assert.equal(url.origin, origin);
    return url.hash.split('=')[1];
  }

  async function waitForMail(count: number) {
    for (let i = 0; i < 25 && sendLog.length < count; i++) await new Promise((r) => setTimeout(r, 15));
    assert.equal(sendLog.length, count);
  }

  async function providerRoundTrip(provider: 'apple' | 'google', intent: 'signin' | 'signup', address: string, subject: string) {
    const start = await call('oauth/start', { provider, intent, ...policy });
    assert.equal(start.res.status, 200);
    const cookie = start.res.headers.get('set-cookie');
    assert.match(cookie!, /^__Host-lfx_oauth=.+; Path=\/; HttpOnly; Secure; SameSite=None;/);
    const authorize = new URL(start.json.authorizationUrl);
    const code = 'fixture-code';
    const state = authorize.searchParams.get('state')!;
    providerResponse = { email: address, subject, nonce: authorize.searchParams.get('nonce')! };
    const callbackPath = 'oauth/' + provider + '/callback';
    if (provider === 'apple') {
      return call(callbackPath, { code, state }, start.cookie, true);
    }
    return call(callbackPath + '?' + new URLSearchParams({ code, state }), undefined, start.cookie);
  }

  try {
    assert.equal((await call('register', form)).res.status, 400);
    assert.equal((await call('register', { ...form, ...policy, termsUrl: 'https://published.example.test/old-terms' })).res.status, 400);
    const registered = await call('register', { ...form, ...policy });
    assert.equal(registered.res.status, 201);
    assert.ok(registered.json.recoveryCode);
    const current = registered.cookie;
    await waitForMail(1);
    assert.equal((await call('status', undefined, current)).json.user.emailVerified, false);
    const verifyToken = tokenFromMail('Verify your CurrencyFied email');
    assert.equal((await call('verify-email', { token: verifyToken })).res.status, 401);
    assert.equal((await call('verify-email', { token: verifyToken }, current)).res.status, 200);
    assert.equal((await call('status', undefined, current)).json.user.emailVerified, true);
    assert.equal((await call('verify-email', { token: verifyToken }, current)).res.status, 400);
    const unknown = await call('forgot-password', { email: 'unknown@example.test' });
    const known = await call('forgot-password', { email });
    assert.equal(known.res.status, 200);
    assert.deepEqual(known.json, unknown.json);
    await waitForMail(2);
    const resetToken = tokenFromMail('Reset your CurrencyFied password');
    const newPassword = 'updated fixture password';
    const reset = await call('reset-password', { token: resetToken, newPassword });
    assert.equal(reset.res.status, 200);
    assert.notEqual(reset.json.recoveryCode, registered.json.recoveryCode);
    assert.equal((await call('reset-password', { token: resetToken, newPassword })).res.status, 400);
    assert.equal((await call('status', undefined, current)).json.authenticated, false);
    assert.equal((await call('login', { email, password })).res.status, 401);
    assert.equal((await call('login', { email, password: newPassword })).res.status, 200);

    const noAutoLink = await providerRoundTrip('google', 'signup', email, 'unbound-subject');
    assert.equal(noAutoLink.res.headers.get('location'), '/?authError=email_in_use');
    assert.equal(noAutoLink.cookie, undefined);

    for (const provider of ['google', 'apple'] as const) {
      const address = provider === 'apple' ? 'fixture@privaterelay.appleid.com' : 'fixture@gmail.com';
      const subject = provider + '-fixture-subject';
      const callback = await providerRoundTrip(provider, 'signup', address, subject);
      assert.equal(callback.res.status, 303);
      assert.equal(callback.res.headers.get('location'), '/?authComplete=1');
      const complete = await call('oauth/complete', {}, callback.cookie);
      assert.equal(complete.res.status, 201);
      assert.ok(complete.json.recoveryCode);
      assert.equal((await call('oauth/complete', {}, callback.cookie)).res.status, 400);
      assert.equal((await call('status', undefined, complete.cookie)).json.user.emailVerified, true);
      const signedIn = await providerRoundTrip(provider, 'signin', 'different-mailbox@example.test', subject);
      assert.equal(signedIn.res.headers.get('location'), '/');
      assert.equal((await call('status', undefined, signedIn.cookie)).json.user.email, address);
    }
    assert.equal(sendLog.length, 2);
    console.log('Auth gateway integration passed: policy gate, email verification and recovery, Google and Apple registration and sign-in.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    node.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
