import { buildDirectConfig } from '../src/lib/directMt5';
/**
 * Multi-user, isolation, credential-vault and sync-worker tests against the REAL Express stack
 * (gateway + per-user SQLite stores + routes). Synthetic data only.
 * Run with: npx tsx tests/multiuser.test.ts
 */
process.env.CREDENTIAL_ENCRYPTION_KEY = 'test-master-key-0123456789abcdef0123456789';
process.env.SESSION_SIGNING_SECRET = 'test-session-secret-0123456789abcdef0123456789';
process.env.WORKER_TOKEN = 'test-worker-token-0123456789abcdef';
process.env.BACKUP_TOKEN = 'test-backup-token-0123456789abcdef';
process.env.LIVE_SYNC_ENABLED = 'true';
process.env.LIVE_SYNC_HOST_TOKEN = 'L'.repeat(43);
process.env.LIVE_SYNC_MAX_SESSIONS = '2';
process.env.REGISTER_LIMIT_PER_HOUR = '50';
process.env.REGISTRATION_OPEN = 'true';
process.env.AUTH_TERMS_URL = 'https://docs.example.test/terms';
process.env.AUTH_PRIVACY_URL = 'https://docs.example.test/privacy';
const policies = { policyAccepted: true, termsUrl: process.env.AUTH_TERMS_URL, privacyUrl: process.env.AUTH_PRIVACY_URL };

import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createNodeHost, configFromEnv, expressMultiUser } from '../server/hostNode.ts';
import { registerRoutes, securityHeaders } from '../server/routes.ts';
import type { AppLike } from '../server/web.ts';
import { credentialAad, openSecret, sealSecret } from '../server/vault.ts';
import { initRegistrySchema, registryOps } from '../server/registry.ts';
import { createGateway } from '../server/gateway.ts';
import { openDatabase } from '../server/dbNode.ts';
import { hashPassword } from '../server/crypto.ts';
import { classifyMt5Failure, describeSyncError } from '../src/shared/mt5Errors.ts';
import { detectServer, searchServers } from '../src/shared/mt5Servers.ts';

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
  await fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lfx-mu-'));
const node = createNodeHost({ dataDir });
const app = express();
app.use((req, res, next) => securityHeaders(req as never, res as never, next));
app.use(express.json({ limit: '25mb' }));
app.use('/api', expressMultiUser(node.host, configFromEnv(), node.openStore));
registerRoutes(app as unknown as AppLike);
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

class Client {
  cookie = '';
  constructor(public name: string) {}
  async call(method: string, url: string, body?: unknown, extra: Record<string, string> = {}) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', 'x-ledgerfx-csrf': '1', ...extra };
    if (this.cookie) headers.cookie = this.cookie;
    const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(url === '/api/auth/register' ? { ...policies, ...body as object } : body) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    let json: any = null;
    try { json = await res.json(); } catch { /* empty */ }
    return { status: res.status, json, headers: res.headers };
  }
}
const worker = (method: string, url: string, body?: unknown, token = process.env.WORKER_TOKEN!) =>
  fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, json: (await r.json().catch(() => null)) as any }));

const backupCall = (method: string, url: string, body?: unknown) => worker(method, url, body, process.env.BACKUP_TOKEN!);

const PW = 'correct horse battery';
const alice = new Client('alice');
const bob = new Client('bob');

const batchFor = (login: string, server = 'Pepperstone-Demo', tradeAllowed = false) => ({
  accountInfo: { login, server, tradeAllowed, balance: 10097.1, equity: 10097.1 },
  balanceOperations: [{ ticket: 1, dealType: 'DEAL_TYPE_BALANCE', profit: 10000, serverTime: '2026.07.01 08:00:00', comment: 'Deposit' }],
  deals: [
    { ticket: 2, orderId: 20, positionId: 200, symbol: 'EURUSD', dealType: 'DEAL_TYPE_BUY', dealEntry: 'DEAL_ENTRY_IN', volume: 0.5, price: 1.1, profit: 0, commission: -1.5, swap: 0, sl: 1.095, tp: 1.12, serverTime: '2026.07.02 10:00:00', comment: '' },
    { ticket: 3, orderId: 21, positionId: 200, symbol: 'EURUSD', dealType: 'DEAL_TYPE_SELL', dealEntry: 'DEAL_ENTRY_OUT', volume: 0.5, price: 1.104, profit: 100, commission: -1.5, swap: 0.1, sl: 1.095, tp: 1.12, serverTime: '2026.07.02 15:00:00', comment: '' },
  ],
  openPositions: [],
});

(async () => {
  // ---- registration & login ------------------------------------------------------------------------------
  await test('registration validates input and issues a recovery code + HttpOnly SameSite=Strict cookie', async () => {
    assert.equal((await alice.call('POST', '/api/auth/register', { email: 'nope', password: PW, displayName: 'A' })).status, 400);
    assert.equal((await alice.call('POST', '/api/auth/register', { email: 'a@x.io', password: 'short', displayName: 'A' })).status, 400);
    const r = await alice.call('POST', '/api/auth/register', { email: 'Alice@X.io', password: PW, displayName: 'Alice' });
    assert.equal(r.status, 201);
    assert.match(r.json.recoveryCode, /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
    const set = r.headers.get('set-cookie')!;
    assert.match(set, /HttpOnly/); assert.match(set, /SameSite=Strict/);
    assert.equal(JSON.stringify(r.json).includes(PW), false);
    assert.equal((await bob.call('POST', '/api/auth/register', { email: 'bob@x.io', password: PW + '2', displayName: 'Bob' })).status, 201);
  });

  await test('email is unique (case-insensitive) and login is generic on failure', async () => {
    const dup = new Client('dup');
    assert.equal((await dup.call('POST', '/api/auth/register', { email: 'ALICE@x.io', password: PW, displayName: 'X' })).status, 409);
    const bad = new Client('bad');
    const wrongPw = await bad.call('POST', '/api/auth/login', { email: 'alice@x.io', password: 'wrong-password-1' });
    const noUser = await bad.call('POST', '/api/auth/login', { email: 'ghost@x.io', password: 'wrong-password-1' });
    assert.equal(wrongPw.status, 401); assert.equal(noUser.status, 401);
    assert.equal(wrongPw.json.error, noUser.json.error); // no account enumeration
  });

  await test('login throttling locks after repeated failures', async () => {
    const c = new Client('brute');
    let last = 0;
    for (let i = 0; i < 7; i++) last = (await c.call('POST', '/api/auth/login', { email: 'victim@x.io', password: 'nope-nope-nope' })).status;
    assert.equal(last, 429);
  });

  await test('status reports the signed-in user; protected routes need a session', async () => {
    const s = await alice.call('GET', '/api/auth/status');
    assert.equal(s.json.authenticated, true); assert.equal(s.json.user.email, 'alice@x.io');
    const anon = new Client('anon');
    assert.equal((await anon.call('GET', '/api/bootstrap')).status, 401);
    assert.equal((await anon.call('GET', '/api/auth/status')).json.authenticated, false);
  });

  // ---- isolation -----------------------------------------------------------------------------------------
  let aliceAcc = '';
  let bobAcc = '';
  await test('each user connects accounts; data stays private (accounts and bootstrap)', async () => {
    const a = await alice.call('POST', '/api/accounts/connect', { accountLogin: '20769233', brokerServer: 'FundingPips-SIM1', password: 'alice-investor-pw', passwordType: 'investor', mode: 'stored' });
    assert.equal(a.status, 201);
    aliceAcc = a.json.accountId;
    const b = await bob.call('POST', '/api/accounts/connect', { accountLogin: '555111', brokerServer: 'Pepperstone-Demo', password: 'bob-investor-pw', passwordType: 'investor', mode: 'stored' });
    assert.equal(b.status, 201);
    bobAcc = b.json.accountId;
    const ab = (await alice.call('GET', '/api/bootstrap')).json;
    const bb = (await bob.call('GET', '/api/bootstrap')).json;
    assert.deepEqual(ab.accounts.map((x: any) => x.accountLogin), ['20769233']);
    assert.deepEqual(bb.accounts.map((x: any) => x.accountLogin), ['555111']);
    assert.equal(ab.accounts[0].brokerName, 'FundingPips'); // detected from the server name
    assert.equal(JSON.stringify(ab).includes('alice-investor-pw'), false); // password never returned
  });

  await test('trade screenshots: validated, limited, private per user, deleted with the account', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]).toString('base64');
    const url = `/api/trades/${aliceAcc}/200/screenshots`;
    const up = await alice.call('POST', url, { mime: 'image/png', data: png, caption: 'entry' });
    assert.equal(up.status, 201, JSON.stringify(up.json));
    assert.equal((await alice.call('POST', url, { mime: 'image/png', data: Buffer.from('not an image at all').toString('base64') })).status, 400);
    assert.equal((await alice.call('POST', url, { mime: 'text/html', data: png })).status, 400);
    assert.equal((await alice.call('POST', url, { mime: 'image/png', data: '<script>' })).status, 400);
    const big = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(700 * 1024)]).toString('base64');
    assert.equal((await alice.call('POST', url, { mime: 'image/png', data: big })).status, 413);
    assert.equal((await alice.call('GET', url)).json.screenshots.length, 1);
    const got = await alice.call('GET', `/api/screenshots/${up.json.id}`);
    assert.equal(got.json.data, png);
    assert.equal((await bob.call('GET', `/api/screenshots/${up.json.id}`)).status, 404);
    assert.equal((await bob.call('POST', url, { mime: 'image/png', data: png })).status, 404);
    for (let i = 0; i < 7; i++) assert.equal((await alice.call('POST', url, { mime: 'image/png', data: png })).status, 201);
    assert.equal((await alice.call('POST', url, { mime: 'image/png', data: png })).status, 409); // 8 per trade
    assert.equal((await alice.call('DELETE', `/api/screenshots/${up.json.id}`)).status, 200);
    assert.equal((await alice.call('GET', url)).json.screenshots.length, 7);
  });

  await test("one user cannot read, sync, reconnect or delete another user's account", async () => {
    for (const [m, u] of [
      ['POST', `/api/accounts/${aliceAcc}/sync-now`], ['DELETE', `/api/accounts/${aliceAcc}/credentials`],
      ['DELETE', `/api/accounts/${aliceAcc}`], ['POST', `/api/accounts/${aliceAcc}/credentials`],
    ] as const) {
      const r = await bob.call(m, u, { password: 'x-pw', passwordType: 'investor' });
      assert.ok(r.status === 404 || r.status === 409, `${m} ${u} -> ${r.status}`);
    }
    assert.equal((await alice.call('GET', '/api/bootstrap')).json.accounts.length, 1);
  });

  await test('forged, tampered or swapped cookies are rejected; client-supplied internal headers are ignored', async () => {
    const aliceCookie = alice.cookie.split('=')[1];
    const [store, token, sig] = aliceCookie.split('.');
    const forgeries = [`${store}.${token}.${sig.slice(0, -2)}xx`, `${store}x.${token}.${sig}`, `u_deadbeef.${token}.${sig}`, 'garbage'];
    for (const f of forgeries) {
      const r = await fetch(base + '/api/bootstrap', { headers: { cookie: `lfx_session=${f}` } });
      assert.equal(r.status, 401);
    }
    // Bob tries to ride Alice's store by sending her store name in a header with his own cookie.
    const r = await bob.call('GET', '/api/bootstrap', undefined, { 'x-ledgerfx-store': store, 'x-ledgerfx-session': token });
    assert.deepEqual(r.json.accounts.map((x: any) => x.accountLogin), ['555111']);
  });

  await test('cookie-authenticated writes require the CSRF header', async () => {
    const r = await fetch(base + `/api/accounts/${aliceAcc}/sync-now`, { method: 'POST', headers: { cookie: alice.cookie, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 403);
  });

  // ---- credential vault ----------------------------------------------------------------------------------
  await test('passwords are encrypted at rest and bound to store+account+type', async () => {
    const store = (alice.cookie.split('=')[1]).split('.')[0];
    const db = node.openStore(store);
    const row = db.prepare('SELECT * FROM mt5_credentials WHERE account_id = ?').get(aliceAcc) as any;
    assert.ok(row.ciphertext.startsWith('v2$'));
    assert.equal(row.ciphertext.includes('alice-investor-pw'), false);
    assert.equal(openSecret(row.ciphertext, credentialAad(store, aliceAcc, 'investor')), 'alice-investor-pw');
    assert.throws(() => openSecret(row.ciphertext, credentialAad(store, 'other_acc', 'investor')));
    assert.throws(() => openSecret(row.ciphertext, credentialAad('u_other', aliceAcc, 'investor')));
    assert.throws(() => openSecret(row.ciphertext, credentialAad(store, aliceAcc, 'master')));
    assert.throws(() => openSecret(row.ciphertext, credentialAad(store, aliceAcc, 'investor'), 'a-different-master-key-0123456789abcdef'));
    // The master key is not in any database file.
    for (const f of [path.join(dataDir, 'registry.sqlite'), path.join(dataDir, 'users', `${store}.sqlite`)]) {
      assert.equal(fs.readFileSync(f).includes(process.env.CREDENTIAL_ENCRYPTION_KEY!), false);
    }
    assert.equal(sealSecret('x', 'a|b|c') === sealSecret('x', 'a|b|c'), false); // random IV
  });

  await test('Master password requires explicit consent and records it', async () => {
    const noConsent = await alice.call('POST', '/api/accounts/connect', { accountLogin: '700001', brokerServer: 'Pepperstone-Live', password: 'master-pw', passwordType: 'master', mode: 'stored' });
    assert.equal(noConsent.status, 400);
    assert.match(noConsent.json.error, /consent/i);
    assert.equal((await alice.call('GET', '/api/bootstrap')).json.accounts.length, 1); // nothing half-created
    const ok = await alice.call('POST', '/api/accounts/connect', { accountLogin: '700001', brokerServer: 'Pepperstone-Live', password: 'master-pw', passwordType: 'master', mode: 'stored', masterConsent: true });
    assert.equal(ok.status, 201);
    const acc = ok.json.accounts.find((a: any) => a.accountLogin === '700001');
    assert.equal(acc.passwordType, 'master'); assert.ok(acc.masterConsentAt);
  });

  await test('input validation: login digits, server charset, duplicate account', async () => {
    assert.equal((await alice.call('POST', '/api/accounts/connect', { accountLogin: 'abc', brokerServer: 'X-Server', password: 'p' })).status, 400);
    assert.equal((await alice.call('POST', '/api/accounts/connect', { accountLogin: '123456', brokerServer: '<script>', password: 'p' })).status, 400);
    assert.equal((await alice.call('POST', '/api/accounts/connect', { accountLogin: '20769233', brokerServer: 'fundingpips-sim1', password: 'p' })).status, 409);
  });

  // ---- sync worker ---------------------------------------------------------------------------------------
  await test('worker API needs the worker token; users cannot call it', async () => {
    assert.equal((await worker('POST', '/api/worker/claim', {}, 'wrong-token')).status, 401);
    assert.equal((await alice.call('POST', '/api/worker/claim', {})).status, 401);
  });

  let jobs: any[] = [];
  await test('claim returns decrypted jobs for every due account across users, leased exactly once', async () => {
    const r = await worker('POST', '/api/worker/claim', { max: 20 });
    assert.equal(r.status, 200);
    jobs = r.json.jobs;
    assert.equal(jobs.length, 3);
    const a = jobs.find((j) => j.accountId === aliceAcc);
    assert.equal(a.password, 'alice-investor-pw'); assert.equal(a.sessionPolicy, 'investor_only'); assert.equal(a.login, '20769233');
    assert.equal(jobs.find((j) => j.login === '700001').sessionPolicy, 'allow_trading_session');
    assert.equal((await worker('POST', '/api/worker/claim', { max: 20 })).json.jobs.length, 0); // leased
  });

  await test("one account's failure does not affect another; errors are explained, not generic", async () => {
    const bobJob = jobs.find((j) => j.accountId === bobAcc);
    const aliceJob = jobs.find((j) => j.accountId === aliceAcc);
    const fail = await worker('POST', '/api/worker/report', { storeName: aliceJob.storeName, accountId: aliceAcc, ok: false, mt5Code: -6, terminalLog: 'authorization failed (Invalid account)', detail: 'x\u0000y' });
    assert.equal(fail.status, 200);
    const ing = await worker('POST', `/api/worker/ingest/${bobJob.storeName}/${bobAcc}`, batchFor('555111'));
    assert.equal(ing.status, 200, JSON.stringify(ing.json));
    assert.equal((await worker('POST', '/api/worker/report', { storeName: bobJob.storeName, accountId: bobAcc, ok: true })).status, 200);
    const a = (await alice.call('GET', '/api/bootstrap')).json.accounts.find((x: any) => x.id === aliceAcc);
    const b = (await bob.call('GET', '/api/bootstrap')).json;
    assert.equal(a.syncState, 'failed'); assert.equal(a.syncErrorCode, 'invalid_credentials'); assert.match(a.syncNotice, /refused|rejected/i);
    assert.equal(b.accounts[0].syncState, 'connected'); assert.equal(b.deals.length, 2);
    // the account card keeps what the run imported ("N new deals"), so an empty account is distinguishable from a broken one
    assert.match(b.accounts[0].syncNotice, /^Connected\..*Last import: .*2 new deals/);
    // cheap change detector used by the open page: stable while nothing changes, different for another user, and no data leaks
    const p1 = (await bob.call('GET', '/api/sync-pulse')).json.pulse;
    assert.equal((await bob.call('GET', '/api/sync-pulse')).json.pulse, p1);
    assert.notEqual((await alice.call('GET', '/api/sync-pulse')).json.pulse, p1);
    assert.ok(!p1.includes('555111'));
    assert.equal((await alice.call('GET', '/api/bootstrap')).json.deals.length, 0); // Bob's trades never reach Alice
    assert.equal(node.registry.prepare('SELECT 1 FROM sync_queue WHERE account_id = ?').get(bobAcc), undefined);
    assert.equal(b.accounts[0].nextSyncDueUtc, null);
    // needs-user-action errors pause retries until the user reconnects
    const due = node.registry.prepare('SELECT 1 FROM sync_queue WHERE account_id = ?').get(aliceAcc);
    assert.equal(due, undefined);
  });

  await test('event upload URLs isolate users and reject rotated tokens', async () => {
    const issue = async (c: Client, id: string) => {
      const { status, json } = await c.call('POST', `/api/accounts/${id}/ingest-token`, {});
      assert.equal(status, 201);
      const path = new URL(json.ingestUrl).pathname;
      assert.match(path, /^\/api\/ingest\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/);
      return { path, token: json.token };
    };
    const a = await issue(alice, aliceAcc);
    const b = await issue(bob, bobAcc);
    assert.notEqual(a.path.split('/')[3], b.path.split('/')[3]);
    const payload = batchFor('555111');
    assert.equal((await worker('POST', b.path, payload, a.token)).status, 401);
    assert.equal((await worker('POST', a.path, payload, b.token)).status, 401);
    assert.equal((await worker('POST', b.path, payload, b.token)).status, 200);
    assert.equal((await worker('POST', b.path, payload, b.token)).json.deals.unchanged, 2);
    await issue(bob, bobAcc);
    assert.equal((await worker('POST', b.path, payload, b.token)).status, 401);
  });

  await test('candles: worker ingest is token-gated, per-user, readable only by the owner; drawings are per-user', async () => {
    const bobJob = jobs.find((j) => j.accountId === bobAcc);
    const t0 = Math.floor(Date.UTC(2026, 0, 5, 10, 0) / 1000);
    const body = { symbol: 'EURUSD', tf: 'M1', candles: [[t0, 1.1, 1.2, 1.0, 1.15, 5]] };
    const path = `/api/worker/ingest/${bobJob.storeName}/${bobAcc}/candles`;
    assert.equal((await worker('POST', path, body, 'wrong-token-wrong-token-wrong-token')).status, 401);
    const ok = await worker('POST', path, body);
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.stored, 1);
    const cov = await bob.call('GET', '/api/market/coverage');
    assert.equal(cov.status, 200);
    assert.ok(JSON.stringify(cov.json).includes('EURUSD'));
    assert.equal(JSON.stringify((await alice.call('GET', '/api/market/coverage')).json).includes('EURUSD'), false);
    assert.equal((await alice.call('GET', `/api/market/candles?accountId=${bobAcc}&symbol=EURUSD&tf=M1&from=0&to=4102444800`)).status, 404);
    assert.equal((await fetch(base + '/api/market/coverage')).status, 401);
    const put = await bob.call('PUT', '/api/chart/drawings', { symbol: 'EURUSD', drawings: [{ id: 'd1', type: 'hline', points: [{ t: t0, p: 1.1 }] }] });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    assert.equal((await bob.call('GET', '/api/chart/drawings?symbol=EURUSD')).json.drawings.length, 1);
    assert.equal((await alice.call('GET', '/api/chart/drawings?symbol=EURUSD')).json.drawings.length, 0);
  });

  await test('worker ingest rejects data from the wrong MT5 login (nothing imported)', async () => {
    const aliceJob = jobs.find((j) => j.accountId === aliceAcc);
    const r = await worker('POST', `/api/worker/ingest/${aliceJob.storeName}/${aliceAcc}`, batchFor('999999', 'FundingPips-SIM1'));
    assert.equal(r.status, 409);
    // a trading-enabled session is rejected for an Investor-password account...
    const t = await worker('POST', `/api/worker/ingest/${aliceJob.storeName}/${aliceAcc}`, batchFor('20769233', 'FundingPips-SIM1', true));
    assert.equal(t.status, 403);
    // ...but accepted for a consented Master-password account.
    const mj = jobs.find((x) => x.login === '700001');
    const m = await worker('POST', `/api/worker/ingest/${mj.storeName}/${mj.accountId}`, batchFor('700001', 'Pepperstone-Live', true));
    assert.equal(m.status, 200, JSON.stringify(m.json));
    assert.equal((await alice.call('GET', '/api/bootstrap')).json.deals.filter((d: any) => d.accountId === aliceAcc).length, 0);
  });

  await test('a password labelled Investor that can trade is refused and deleted', async () => {
    const j = jobs.find((x) => x.login === '700001');
    // simulate: the user chose investor but the worker saw trade rights -> trade_session_refused
    const c = await alice.call('POST', '/api/accounts/connect', { accountLogin: '800002', brokerServer: 'Pepperstone-Live', password: 'actually-master', passwordType: 'investor' });
    const id = c.json.accountId;
    await worker('POST', '/api/worker/report', { storeName: j.storeName, accountId: id, ok: false, errorCode: 'trade_session_refused' });
    const store = node.openStore(j.storeName);
    assert.equal(store.prepare('SELECT 1 FROM mt5_credentials WHERE account_id = ?').get(id), undefined);
    const acc = (await alice.call('GET', '/api/bootstrap')).json.accounts.find((x: any) => x.id === id);
    assert.equal(acc.syncErrorCode, 'trade_session_refused'); assert.equal(acc.hasCredentials, false);
  });

  await test('"import once" deletes the password after the first successful import', async () => {
    const c = await bob.call('POST', '/api/accounts/connect', { accountLogin: '555222', brokerServer: 'Pepperstone-Demo', password: 'one-time-pw', passwordType: 'investor', mode: 'once' });
    const id = c.json.accountId;
    const claim = (await worker('POST', '/api/worker/claim', {})).json.jobs.find((x: any) => x.accountId === id);
    assert.equal(claim.mode, 'once'); assert.equal(claim.password, 'one-time-pw');
    await worker('POST', '/api/worker/report', { storeName: claim.storeName, accountId: id, ok: true });
    const store = node.openStore(claim.storeName);
    assert.equal(store.prepare('SELECT 1 FROM mt5_credentials WHERE account_id = ?').get(id), undefined);
    assert.equal(registryOps.queueCount(node.registry, '9999').total >= 0, true);
    assert.equal(node.registry.prepare('SELECT 1 FROM sync_queue WHERE account_id = ?').get(id), undefined);
  });

  await test('disconnect deletes the stored password immediately but keeps history', async () => {
    const r = await bob.call('DELETE', `/api/accounts/${bobAcc}/credentials`);
    assert.equal(r.status, 200);
    const acc = r.json.accounts.find((x: any) => x.id === bobAcc);
    assert.equal(acc.hasCredentials, false); assert.equal(acc.syncState, 'disconnected');
    assert.equal(r.json.deals.length, 2);
    assert.equal(node.registry.prepare('SELECT 1 FROM sync_queue WHERE account_id = ?').get(bobAcc), undefined);
    assert.equal((await bob.call('POST', `/api/accounts/${bobAcc}/sync-now`)).status, 409);
  });

  await test('reconnect re-queues a failed account', async () => {
    const r = await alice.call('POST', `/api/accounts/${aliceAcc}/credentials`, { password: 'new-investor-pw', passwordType: 'investor' });
    assert.equal(r.status, 200);
    const acc = r.json.accounts.find((x: any) => x.id === aliceAcc);
    assert.equal(acc.syncState, 'verifying'); assert.equal(acc.syncErrorCode, null);
    assert.ok(node.registry.prepare('SELECT 1 FROM sync_queue WHERE account_id = ?').get(aliceAcc));
  });

  // ---- account lifecycle ---------------------------------------------------------------------------------
  await test('logout ends the session; recovery code resets the password and ends all sessions', async () => {
    const carol = new Client('carol');
    const reg = await carol.call('POST', '/api/auth/register', { email: 'carol@x.io', password: PW + 'c', displayName: 'Carol' });
    const code = reg.json.recoveryCode;
    const oldCookie = carol.cookie;
    assert.equal((await carol.call('POST', '/api/auth/logout')).status, 200);
    assert.equal((await fetch(base + '/api/bootstrap', { headers: { cookie: oldCookie } })).status, 401);
    const bad = await carol.call('POST', '/api/auth/recover', { email: 'carol@x.io', recoveryCode: 'AAAA-AAAA-AAAA-AAAA', newPassword: 'brand-new-password' });
    assert.equal(bad.status, 401);
    const good = await carol.call('POST', '/api/auth/recover', { email: 'carol@x.io', recoveryCode: code, newPassword: 'brand-new-password' });
    assert.equal(good.status, 200); assert.notEqual(good.json.recoveryCode, code);
    assert.equal((await carol.call('POST', '/api/auth/login', { email: 'carol@x.io', password: PW + 'c' })).status, 401);
    assert.equal((await carol.call('POST', '/api/auth/login', { email: 'carol@x.io', password: 'brand-new-password' })).status, 200);
  });

  await test('deleting an account erases the user store, credentials and registry entries', async () => {
    const dave = new Client('dave');
    await dave.call('POST', '/api/auth/register', { email: 'dave@x.io', password: PW + 'd', displayName: 'Dave' });
    const c = await dave.call('POST', '/api/accounts/connect', { accountLogin: '424242', brokerServer: 'FundingPips-SIM1', password: 'dave-pw', passwordType: 'investor' });
    const store = dave.cookie.split('=')[1].split('.')[0];
    assert.equal((await dave.call('POST', '/api/auth/delete-account', { password: 'wrong-password!' })).status, 403);
    assert.equal((await dave.call('POST', '/api/auth/delete-account', { password: PW + 'd' })).status, 200);
    assert.equal(fs.existsSync(path.join(dataDir, 'users', `${store}.sqlite`)), false);
    assert.equal(node.registry.prepare('SELECT 1 FROM users WHERE store_name = ?').get(store), undefined);
    assert.equal(node.registry.prepare('SELECT 1 FROM sync_queue WHERE store_name = ?').get(store), undefined);
    assert.equal((await new Client('d2').call('POST', '/api/auth/login', { email: 'dave@x.io', password: PW + 'd' })).status, 401);
    void c;
  });

  // ---- pure helpers --------------------------------------------------------------------------------------
  await test('error classification separates causes using terminal log text', () => {
    assert.equal(classifyMt5Failure({ terminalLog: "authorization on FundingPips-SIM1 failed (Invalid account)" }), 'invalid_credentials');
    assert.equal(classifyMt5Failure({ terminalLog: 'network: no connection to server' }), 'no_connection');
    assert.equal(classifyMt5Failure({ mt5Code: -10005 }), 'ipc_timeout');
    assert.equal(classifyMt5Failure({ terminalLog: 'Account is disabled' }), 'account_disabled');
    assert.equal(classifyMt5Failure({}), 'unknown');
    assert.equal(describeSyncError('invalid_credentials').needsUserAction, true);
    assert.equal(describeSyncError('ipc_timeout').retryable, true);
  });

  await test('server detection matches known firms and never claims certainty for unknown servers', () => {
    assert.equal(detectServer('FundingPips-SIM1').confidence, 'exact');
    assert.equal(detectServer('FundedNext-Server 2').profile?.firm, 'FundedNext');
    const unknown = detectServer('SomeBroker-Live7');
    assert.equal(unknown.profile, null); assert.match(unknown.guidance.join(' '), /connection test/i);
    assert.ok(searchServers('fund').length >= 2);
  });

  await test('scheduled imports are retired', async () => {
    assert.equal((await alice.call('PATCH', `/api/accounts/${aliceAcc}/sync-interval`, { minutes: 360 })).status, 410);
  });

  await test('operator backup: export a user, restore into a fresh store, user signs in and sync resumes', async () => {
    const dave = new Client('dave');
    assert.equal((await dave.call('POST', '/api/auth/register', { email: 'dave@x.io', password: PW + 'd', displayName: 'Dave' })).status, 201);
    assert.equal((await dave.call('POST', '/api/accounts/connect', { accountLogin: '808081', brokerServer: 'Pepperstone-Demo', password: 'dave-investor-pw', passwordType: 'investor', mode: 'stored' })).status, 201);
    assert.equal((await worker('GET', '/api/worker/backup/users', undefined, 'wrong-token-wrong-token-wrong')).status, 401);
    const users = (await backupCall('GET', '/api/worker/backup/users')).json.users as Array<{ emailNorm: string; userId: string; storeName: string }>;
    const daveEntry = users.find((u) => u.emailNorm === 'dave@x.io') ?? users[1];
    assert.ok(daveEntry, 'dave listed');
    const dump = (await backupCall('GET', `/api/worker/backup/export/${daveEntry.storeName}`)).json;
    assert.equal(dump.version, 1);
    assert.ok(dump.tables.mt5_accounts.length >= 1 && dump.tables.user_profile.length === 1);
    assert.equal(JSON.stringify(dump).includes('dave-investor-pw'), false, 'plaintext password must not be in the dump');
    assert.equal(dump.tables.auth_sessions, undefined);
    const newStore = 'u_restoretest0000000000000000000001';
    const imp = await backupCall('POST', `/api/worker/backup/import/${newStore}`, { email: 'restored@example.com', userId: 'restored-user-id', dump });
    assert.equal(imp.status, 200, JSON.stringify(imp.json));
    assert.ok(imp.json.accountsQueued >= 1);
    const again = await backupCall('POST', `/api/worker/backup/import/${newStore}`, { email: 'dave@x.io', userId: 'x', dump });
    assert.equal(again.status, 409); // an email already owned by another store cannot be hijacked
    const restored = new Client('restored');
    const login = await restored.call('POST', '/api/auth/login', { email: 'restored@example.com', password: PW + 'd' });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    const rb = (await restored.call('GET', '/api/bootstrap')).json;
    assert.deepEqual(rb.accounts.map((x: any) => x.accountLogin), ['808081']);
    // Credentials are bound to their original store name, so a copy under a new name must NOT decrypt (it is skipped, not leaked).
    await restored.call('POST', `/api/accounts/${rb.accounts[0].id}/sync-now`);
    const claim = await worker('POST', '/api/worker/claim', { max: 50 });
    assert.equal(claim.json.jobs.find((j: any) => j.storeName === newStore), undefined);
    // Disaster recovery into the SAME store name keeps credentials usable.
    const daveAcc = (await dave.call('GET', '/api/bootstrap')).json.accounts[0].id;
    const same = await backupCall('POST', `/api/worker/backup/import/${daveEntry.storeName}`, { email: 'dave@x.io', userId: daveEntry.userId, dump });
    assert.equal(same.status, 200, JSON.stringify(same.json));
    await dave.call('POST', '/api/auth/login', { email: 'dave@x.io', password: PW + 'd' });
    assert.equal((await dave.call('POST', `/api/accounts/${daveAcc}/sync-now`)).status, 200);
    const claim2 = await worker('POST', '/api/worker/claim', { max: 50 });
    assert.equal(claim2.json.jobs.find((j: any) => j.storeName === daveEntry.storeName)?.password, 'dave-investor-pw');
  });

  await test('live fleet rotates one busy slot and independently admits multiple accounts', async () => {
    const db = openDatabase(':memory:');
    initRegistrySchema(db);
    for (const id of ['alice', 'bob']) {
      db.prepare('INSERT INTO users VALUES (?,?,?,?)').run(id + '@example.test', id, id, 'today');
    }
    registryOps.liveRequest(db, 'alice', 'a', 'gen-a');
    const start = Date.now() + 100;
    const claim = (hash:string, t:number, capacity=1) => registryOps.liveClaim(db, hash, capacity, t, t + 180_000);
    assert.equal(claim('one', start)?.accountId, 'a');
    for (let minute=1; minute<=15; minute++) {
      const now = start + minute*60_000;
      assert.equal(registryOps.liveRenew(db,'alice','a','one','gen-a',now,now+180_000),true);
    }
    registryOps.liveRequest(db,'bob','b','gen-b');
    const later = start + 16*60_000;
    assert.equal(registryOps.liveRenew(db,'alice','a','one','gen-a',later,later+180_000),false);
    assert.equal(claim('early',later),null);
    registryOps.liveRelease(db,'alice','a','one',later);
    assert.equal(claim('two',later)?.accountId,'b');
    assert.equal(registryOps.liveCheck(db,'alice','a','one',later),null);
    registryOps.liveRequest(db,'alice','c','gen-c');
    assert.equal(claim('three',later,2)?.accountId,'c');
    assert.equal(claim('four',later,2),null);
    const reclaimed = ['five','six','seven'].map(h => claim(h,later+300_000,3)?.accountId);
    assert.deepEqual(reclaimed.sort(), ['a','b','c']);
    assert.equal(claim('eight',later+300_000,4),null);
  });

  await test('live fleet: two tenants, scoped leases, cap, real tenant ingest, revocation and scheduled fallback', async () => {
    const c1 = new Client('live1'), c2 = new Client('live2'), c3 = new Client('live3');
    const accounts: string[] = [];
    for (const [idx, c] of [c1,c2,c3].entries()) {
      assert.equal((await c.call('POST','/api/auth/register',{email:`live${idx}@example.test`,password:PW,displayName:'Live test'})).status,201);
      const created = await c.call('POST','/api/accounts/connect',{accountLogin:String(810000+idx),brokerServer:'Pepperstone-Demo',password:`investor-${idx}`,passwordType:'investor',mode:'stored'});
      assert.equal(created.status,201);
      accounts.push(created.json.accountId);
    }
    const hostToken = process.env.LIVE_SYNC_HOST_TOKEN!;
    const claim = () => worker('POST','/api/worker/live/claim',{},hostToken);
    assert.equal((await worker('POST','/api/worker/live/claim',{},process.env.WORKER_TOKEN!)).status,401);
    assert.equal((await claim()).json.job,null);
    assert.equal((await c1.call('POST','/api/auth/live-sync',{accountId:accounts[1],enabled:true})).status,400);
    for (const [idx,c] of [c1,c2,c3].entries()) {
      assert.equal((await c.call('POST','/api/auth/live-sync',{accountId:accounts[idx],enabled:true})).status,200);
    }
    const first = (await claim()).json.job, second = (await claim()).json.job;
    assert.ok(first && second); assert.notEqual(first.storeName,second.storeName);
    assert.equal((await claim()).json.job,null);
    // The managed fleet is full. Two users can still upload from three independent terminals.
    const owners = [new Client('direct1'), new Client('direct2')];
    for (const [i, client] of owners.entries()) {
      const registered = await client.call('POST', '/api/auth/register', {
        email: `direct${i}@example.test`, password: PW, displayName: 'Direct test',
      });
      assert.equal(registered.status, 201);
    }
    const uploads: Array<{ path: string; token: string; accountLogin: string }> = [];
    for (const [i, client] of [owners[0], owners[0], owners[1]].entries()) {
      const accountLogin = String(820000 + i), brokerServer = 'Pepperstone-Demo';
      const created = await client.call('POST', '/api/accounts/connect', {
        accountLogin, brokerServer, password: 'investor-test', passwordType: 'investor', mode: 'stored',
      });
      assert.equal(created.status, 201);
      const id = created.json.accountId;
      const issued = await client.call('POST', `/api/accounts/${id}/ingest-token`, {});
      assert.equal(issued.status, 201);
      const path = new URL(issued.json.ingestUrl).pathname;
      const info = { accountId: id, ingestUrl: 'https://currencyfied.com' + path, token: issued.json.token };
      const account = { id, accountLogin, brokerServer };
      assert.equal(buildDirectConfig(account, info), [info.ingestUrl, info.token, accountLogin, brokerServer, ''].join('\r\n'));
      assert.equal(buildDirectConfig({ ...account, id: 'other' }, info), null);
      assert.equal(buildDirectConfig({ ...account, brokerServer: 'demo\nextra' }, info), null);
      assert.equal(buildDirectConfig(account, { ...info, ingestUrl: 'https://other.test' + path }), null);
      assert.equal(buildDirectConfig(account, { ...info, token: 'invalid' }), null);
      uploads.push({ path, token: info.token, accountLogin });
    }
    const sendAll = () => Promise.all(uploads.map(u => worker('POST', u.path, batchFor(u.accountLogin), u.token)));
    for (const r of await sendAll()) {
      assert.equal(r.status, 200);
      assert.deepEqual(r.json.rejections, []);
    }
    for (const r of await sendAll()) assert.equal(r.json.deals.unchanged, 2);
    assert.equal((await worker('POST', uploads[1].path, batchFor(uploads[1].accountLogin), uploads[0].token)).status, 401);
    assert.equal((await claim()).json.job, null);
    const [a,b] = [first,second];
    const pathFor = (job: any, action='ingest') => `/api/worker/live/${action}/${job.storeName}/${job.accountId}`;
    assert.equal((await worker('POST',pathFor(b),batchFor(b.login),a.sessionToken)).status,401);
    assert.ok((await worker('POST',pathFor(a),batchFor(a.login,'Pepperstone-Demo',true),a.sessionToken)).status >= 400);
    const owner = [c1,c2,c3][accounts.indexOf(a.accountId)];
    const incomplete = { ...batchFor(a.login), openPositions: undefined };
    for (const missing of [{ tradeAllowed: undefined }, { server: undefined }]) {
      const invalid = { ...incomplete, accountInfo: { ...incomplete.accountInfo, ...missing } };
      assert.equal((await worker('POST',pathFor(a),invalid,a.sessionToken)).status,403);
    }
    assert.equal((await worker('POST',pathFor(a),incomplete,a.sessionToken)).status,200);
    const partial = (await owner.call('GET','/api/bootstrap')).json.accounts[0];
    assert.equal(partial.liveSyncState,'starting');
    assert.equal(partial.lastSyncUtc,null);
    assert.equal((await worker('POST',pathFor(a),batchFor(a.login),a.sessionToken)).status,200);
    assert.equal((await owner.call('GET','/api/bootstrap')).json.accounts[0].syncState,'connected');
    const other = [c1,c2,c3][accounts.indexOf(b.accountId)];
    assert.equal((await owner.call('GET','/api/bootstrap')).json.accounts[0].liveSyncState,'active');
    assert.equal((await owner.call('GET','/api/bootstrap')).json.deals.length,2);
    assert.equal((await other.call('GET','/api/bootstrap')).json.deals.length,0);
    assert.equal((await worker('POST','/api/worker/claim',{},a.sessionToken)).status,401);
    const control = (job: any, action: string) => fetch(base+pathFor(job,action),{
      method:'POST',headers:{Authorization:`Bearer ${job.sessionToken}`,'X-CurrencyFied-Live-Host':hostToken,'Content-Type':'application/json'},body:JSON.stringify({healthy:true})
    });
    assert.equal((await control(a,'renew')).status,200);
    assert.equal((await owner.call('POST','/api/auth/live-sync',{accountId:a.accountId,enabled:false})).status,200);
    assert.equal((await worker('POST',pathFor(a),batchFor(a.login),a.sessionToken)).status,401);
    assert.equal((await control(a,'renew')).status,401);
    // Disabling doesn't release the physical slot until the supervisor confirms teardown.
    assert.equal((await claim()).json.job,null);
    assert.equal((await control(a,'release')).status,200);
    const third = (await claim()).json.job;
    assert.ok(third); assert.notEqual(third.storeName,a.storeName); assert.notEqual(third.storeName,b.storeName);
    assert.equal((await other.call('DELETE',`/api/accounts/${b.accountId}/credentials`)).status,200);
    assert.equal((await worker('POST',pathFor(b),batchFor(b.login),b.sessionToken)).status,401);
    const scheduled = (await owner.call('POST',`/api/accounts/${a.accountId}/sync-now`));
    assert.equal(scheduled.status,200);
    assert.equal((await owner.call('GET','/api/bootstrap')).json.accounts[0].liveSyncRequested,false);
  });

  await test('the original single-owner journal can be claimed once, with its data kept and collector URLs still working', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lfx-legacy-'));
    const legacyFile = path.join(dir, 'ledgerfx.sqlite');
    const ldb = openDatabase(legacyFile);
    ldb.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('owner_password_hash', ?)").run(hashPassword('old-vault-pass'));
    ldb.prepare("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('marker', 'kept')").run();
    (ldb as unknown as { close(): void }).close();
    const lnode = createNodeHost({ dataDir: dir, legacyFile });
    const gw = createGateway(lnode.host, configFromEnv());
    const req = (body: unknown) => ({ method: 'POST', path: '/api/auth/register', headers: { 'x-ledgerfx-csrf': '1' }, body: { ...policies, ...body as object }, ip: '1.1.1.1', secure: true });
    const wrong = await gw.handle(req({ email: 'owner@x.io', password: PW, displayName: 'Owner', vaultPassword: 'nope' }));
    assert.equal(wrong!.status, 401);
    const right = await gw.handle(req({ email: 'owner@x.io', password: PW, displayName: 'Owner', vaultPassword: 'old-vault-pass' }));
    assert.equal(right!.status, 201, JSON.stringify(right!.body));
    assert.equal((right!.body as any).claimedExistingJournal, true);
    const store = lnode.openStore('primary');
    assert.equal((store.prepare("SELECT value FROM app_meta WHERE key = 'marker'").get() as any).value, 'kept');
    assert.equal(store.prepare("SELECT 1 FROM app_meta WHERE key = 'owner_password_hash'").get(), undefined);
    const again = await gw.handle(req({ email: 'other@x.io', password: PW, displayName: 'O2', vaultPassword: 'old-vault-pass' }));
    assert.equal(again!.status, 400);
    const route = gw.route({ method: 'POST', path: '/api/ingest/acc_123', headers: { authorization: 'Bearer tok' }, body: {}, secure: true });
    assert.ok('storeName' in route && route.storeName === 'primary' && route.path === '/api/ingest/acc_123');
    lnode.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  server.close();
  console.log(`${passed} multi-user tests passed`);
  fs.rmSync(dataDir, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); server.close(); process.exit(1); });

