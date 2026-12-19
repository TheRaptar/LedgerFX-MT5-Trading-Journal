// End-to-end smoke test against a local or isolated staging LedgerFX deployment.
// It creates two throw-away users, checks isolation and the worker API, then deletes both users.
//   BASE_URL=http://localhost:8799 WORKER_TOKEN=... node scripts/smoke-multiuser.mjs
const base = process.env.BASE_URL || 'http://localhost:8799';
const workerToken = process.env.WORKER_TOKEN || '';
const stamp = Date.now();
let failures = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? '  ok ' : ' FAIL'}  ${name}${cond ? '' : ' ' + extra}`); if (!cond) failures++; };

class C {
  cookie = '';
  async call(method, url, body, headers = {}) {
    const h = { 'Content-Type': 'application/json', 'x-ledgerfx-csrf': '1', ...headers };
    if (this.cookie) h.cookie = this.cookie;
    const r = await fetch(base + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = r.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    return { status: r.status, json: await r.json().catch(() => null), headers: r.headers };
  }
}
const pw = 'smoke-test-password-' + stamp;
const a = new C(), b = new C();
const ea = `smoke.a.${stamp}@example.test`, eb = `smoke.b.${stamp}@example.test`;

const signupConfig = await a.call('GET', '/api/auth/status');
const policies = signupConfig.json?.auth;
ok('test deployment has approved registration policies', signupConfig.json?.registrationOpen && policies?.termsUrl && policies?.privacyUrl);
if (failures) process.exit(1);
const accepted = { policyAccepted: true, termsUrl: policies.termsUrl, privacyUrl: policies.privacyUrl };
const ra = await a.call('POST', '/api/auth/register', { ...accepted, email: ea, password: pw, displayName: 'Smoke A' });
ok('register A', ra.status === 201, JSON.stringify(ra.json));
ok('A gets a Secure/HttpOnly cookie', /HttpOnly/.test(ra.headers.get('set-cookie') || ''));
const rb = await b.call('POST', '/api/auth/register', { ...accepted, email: eb, password: pw, displayName: 'Smoke B' });
ok('register B', rb.status === 201, JSON.stringify(rb.json));

const ca = await a.call('POST', '/api/accounts/connect', { accountLogin: '111222', brokerServer: 'FundingPips-SIM1', password: 'a-investor', passwordType: 'investor' });
ok('A connects an account', ca.status === 201, JSON.stringify(ca.json));
const accA = ca.json?.accountId;
const cb = await b.call('POST', '/api/accounts/connect', { accountLogin: '333444', brokerServer: 'Pepperstone-Demo', password: 'b-investor', passwordType: 'investor' });
ok('B connects an account', cb.status === 201, JSON.stringify(cb.json));

const ba = (await a.call('GET', '/api/bootstrap')).json, bb = (await b.call('GET', '/api/bootstrap')).json;
ok('A sees only A', ba?.accounts?.length === 1 && ba.accounts[0].accountLogin === '111222');
ok('B sees only B', bb?.accounts?.length === 1 && bb.accounts[0].accountLogin === '333444');
ok('B cannot delete A\'s account', [404, 409].includes((await b.call('DELETE', `/api/accounts/${accA}`)).status));
ok('anonymous is rejected', (await new C().call('GET', '/api/bootstrap')).status === 401);
ok('write without CSRF header is rejected', (await fetch(base + '/api/accounts/x/sync-now', { method: 'POST', headers: { cookie: a.cookie } })).status === 403);

if (workerToken) {
  const claim = await fetch(base + '/api/worker/claim', { method: 'POST', headers: { Authorization: 'Bearer ' + workerToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ max: 50 }) }).then((r) => r.json());
  const mine = (claim.jobs || []).filter((j) => ['111222', '333444'].includes(j.login));
  ok('worker claim returns both test accounts with decrypted passwords', mine.length === 2 && mine.some((j) => j.password === 'a-investor'), JSON.stringify(claim).slice(0, 200));
  const rep = await fetch(base + '/api/worker/report', { method: 'POST', headers: { Authorization: 'Bearer ' + workerToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ storeName: mine[0].storeName, accountId: mine[0].accountId, ok: false, mt5Code: -6, terminalLog: 'authorization failed (Invalid account)' }) });
  ok('worker can report a failure', rep.status === 200);
  const after = (await a.call('GET', '/api/bootstrap')).json.accounts[0];
  const after2 = (await b.call('GET', '/api/bootstrap')).json.accounts[0];
  ok('exactly one account failed, the other untouched', [after, after2].filter((x) => x.syncState === 'failed').length === 1);
}

ok('A deletes own account', (await a.call('POST', '/api/auth/delete-account', { password: pw })).status === 200);
ok('B deletes own account', (await b.call('POST', '/api/auth/delete-account', { password: pw })).status === 200);
ok('deleted user cannot sign in', (await new C().call('POST', '/api/auth/login', { email: ea, password: pw })).status === 401);
console.log(failures ? `\n${failures} check(s) failed` : '\nAll smoke checks passed');
process.exit(failures ? 1 : 0);
