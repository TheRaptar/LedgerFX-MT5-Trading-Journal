import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { authConfigFromEnv, createGateway, type GatewayConfig } from '../server/gateway.ts';
import { createNodeHost, expressMultiUser } from '../server/hostNode.ts';
import { registerRoutes } from '../server/routes.ts';
import type { AppLike } from '../server/web.ts';

const origin = 'https://app.example.test';
const productionFlags = { PUBLIC_APP_ORIGIN: origin, EMAIL_RECOVERY_ENABLED: '1', EMAIL_ONLY_RECOVERY_ENABLED: 'when-configured' };
assert.equal(authConfigFromEnv(productionFlags).emailOnlyRecovery, false);
assert.equal(authConfigFromEnv({ ...productionFlags, RESEND_API_KEY: 're_test', RESET_EMAIL_FROM: 'reset@example.test' }).emailOnlyRecovery, true);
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
  registerRoutes(app as unknown as AppLike);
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
    assert.deepEqual(reset.json, { ok: true });
    assert.equal((await call('recover', { email, recoveryCode: registered.json.recoveryCode, newPassword: password })).res.status, 401);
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
    // Separate config switching off recovery codes only after a verified sender is available.
    const emailOnly = createGateway(node.host, { ...cfg, emailOnlyRecovery: true });
    const work: Promise<unknown>[] = [];
    const direct = async (path: string, body?: unknown, cookie?: string) => {
      const r = await emailOnly.handle({ method: body === undefined ? 'GET' : 'POST', path: '/api/auth/' + path,
        headers: { 'x-ledgerfx-csrf': '1', cookie }, body, secure: true, defer: (p) => work.push(p), ip: 'email-only-fixture' });
      await Promise.all(work.splice(0));
      return { status: r?.status, json: r?.body as any, cookie: r?.headers?.['Set-Cookie']?.split(';')[0] };
    };
    const pendingEmail = 'email-only@example.test';
    const pending = await direct('register', { ...form, ...policy, email: pendingEmail });
    assert.equal(pending.status, 201);
    assert.equal(pending.json.recoveryCode, undefined);
    assert.equal((await direct('status', undefined, pending.cookie)).json.auth.emailOnlyRecovery, true);
    assert.equal((await direct('status', undefined, pending.cookie)).json.user.emailVerificationRequired, true);
    // Even on an app gateway with flag OFF (rollback), an unverified email-only
    // profile cannot read or create journal data.
    const pendingData = await fetch(base + '/api/bootstrap',{headers:{cookie:pending.cookie!}});
    assert.equal(pendingData.status,403);
    assert.equal((await direct('recover',{email:pendingEmail,recoveryCode:'AAAA-AAAA-AAAA-AAAA',newPassword})).status,410);
    const pendingVerifyToken = tokenFromMail('Verify your CurrencyFied email');
    assert.equal((await direct('request-email-verification',{},pending.cookie)).status,200);
    const resent = tokenFromMail('Verify your CurrencyFied email');
    assert.notEqual(resent, pendingVerifyToken);
    assert.equal((await direct('verify-email',{token:pendingVerifyToken},pending.cookie)).status,200);
    assert.equal((await direct('status',undefined,pending.cookie)).json.user.emailVerificationRequired,false);
    assert.equal((await direct('verify-email',{token:resent},pending.cookie)).status,400);
    assert.equal((await fetch(base+'/api/bootstrap',{headers:{cookie:pending.cookie!}})).status,200);
    // A new empty password-only account can prove mailbox ownership by resetting if
    // the password was forgotten before verification. Old unverified journals cannot.
    const emptyEmail = 'empty@example.test';
    const empty = await direct('register',{...form,...policy,email:emptyEmail});
    assert.equal(empty.status,201);
    assert.equal((await direct('forgot-password',{email:emptyEmail})).status,200);
    const emptyToken = tokenFromMail('Reset your CurrencyFied password');
    await direct('forgot-password',{email:emptyEmail});
    const otherReset = tokenFromMail('Reset your CurrencyFied password');
    assert.notEqual(emptyToken, otherReset);
    const emptyReset = await direct('reset-password',{token:emptyToken,newPassword});
    assert.deepEqual(emptyReset.json,{ok:true});
    assert.equal((await direct('reset-password',{token:otherReset,newPassword:password})).status,400);
    const emptyLogin = await direct('login',{email:emptyEmail,password:newPassword});
    assert.equal(emptyLogin.status,200);
    assert.equal((await direct('status',undefined,emptyLogin.cookie)).json.user.emailVerified,true);
    assert.equal((await direct('status',undefined,empty.cookie)).json.authenticated,false);
    assert.equal((await direct('reset-password',{token:emptyToken,newPassword:password})).status,400);
    // Existing unverified account must not be reset simply by receiving mail.
    const old = await call('register',{...form,...policy,email:'old-unverified@example.test'});
    assert.equal(old.res.status,201);
    const countBefore = sendLog.filter(m=>m.subject==='Reset your CurrencyFied password').length;
    await direct('forgot-password',{email:'old-unverified@example.test'});
    assert.equal(sendLog.filter(m=>m.subject==='Reset your CurrencyFied password').length,countBefore);
    const legacyVerify = tokenFromMail('Verify your email before resetting your CurrencyFied password');
    assert.equal((await direct('reset-password', {token:legacyVerify,newPassword})).status,400);
    assert.equal((await direct('verify-email', {token:legacyVerify})).status,401);
    assert.equal((await direct('verify-email', {token:legacyVerify},old.cookie)).status,200);
    await direct('forgot-password',{email:'old-unverified@example.test'});
    const legacyReset = tokenFromMail('Reset your CurrencyFied password');
    assert.equal((await direct('reset-password',{token:legacyReset,newPassword})).status,200);
    assert.equal((await direct('reset-password',{token:legacyReset,newPassword})).status,400);
    const startGoogle = await direct('oauth/start',{provider:'google',intent:'signup',...policy});
    assert.equal(startGoogle.status,200);
    const auth = new URL(startGoogle.json.authorizationUrl);
    providerResponse = {email:'emailonlyfixture@gmail.com',subject:'email-only-google-subject',nonce:auth.searchParams.get('nonce')!};
    const callbackGoogle = await emailOnly.handle({method:'GET',path:'/api/auth/oauth/google/callback',
      query:new URLSearchParams({code:'fixture-code',state:auth.searchParams.get('state')!}),
      headers:{cookie:startGoogle.cookie},body:{},secure:true});
    assert.equal(callbackGoogle?.headers?.Location,'/?authComplete=1');
    const social = await direct('oauth/complete',{},callbackGoogle?.headers?.['Set-Cookie']?.split(';')[0]);
    assert.equal(social.status,201);
    assert.equal(social.json.recoveryCode,undefined);
    assert.equal((await direct('status',undefined,social.cookie)).json.user.emailVerificationRequired,false);
    const noMail = createGateway(node.host,{...cfg,resetEmail:undefined,emailOnlyRecovery:true});
    const noMailStatus = await noMail.handle({method:'GET',path:'/api/auth/status',headers:{},secure:true,body:{}});
    assert.equal((noMailStatus?.body as any).registrationOpen,false);
    assert.equal((noMailStatus?.body as any).auth.emailOnlyRecovery,true);
    console.log('Email-only signup, proof of mailbox, permanent code retirement, legacy account protection, rollback and session revocation passed.');
    console.log('Auth gateway integration passed: policy gate, email verification and recovery, Google and Apple registration and sign-in.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    node.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });

