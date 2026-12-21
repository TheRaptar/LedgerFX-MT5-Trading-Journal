import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { exchangeOAuthCode, oauthAuthorizationUrl, type OAuthProvider } from '../server/oauth.ts';

const client = { clientId: 'fixture-client', clientSecret: 'fixture-secret' };
const browserFlow = { state: 'fixture-state', nonce: 'fixture-nonce', verifier: 'A'.repeat(43) };
const codeFlow = { ...browserFlow, code: 'fixture-code' };
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture-key', alg: 'RS256', use: 'sig' };
const now = Math.floor(Date.now() / 1_000);
const url = (provider: OAuthProvider) => 'https://journal.example.test/api/auth/oauth/' + provider + '/callback';

function token(issuer: string, overrides: Record<string, unknown> = {}) {
  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url');
  const header = encode({ kid: jwk.kid, alg: jwk.alg });
  const claims = encode({
    iss: issuer, aud: client.clientId, sub: 'fixture-subject',
    nonce: browserFlow.nonce, iat: now, exp: now + 300,
    email: 'fixture@example.test', email_verified: true, ...overrides,
  });
  const signingInput = header + '.' + claims;
  return signingInput + '.' + sign('RSA-SHA256', Buffer.from(signingInput), privateKey).toString('base64url');
}

const google = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  issuer: 'https://accounts.google.com',
  token: 'https://oauth2.googleapis.com/token',
  keys: 'https://www.googleapis.com/oauth2/v3/certs',
};
const apple = {
  authorize: 'https://appleid.apple.com/auth/authorize',
  issuer: 'https://appleid.apple.com',
  token: 'https://appleid.apple.com/auth/token',
  keys: 'https://appleid.apple.com/auth/keys',
};

function mockFetch(provider: OAuthProvider, idToken: string): typeof fetch {
  const expected = provider === 'google' ? google : apple;
  return async (input, init) => {
    assert.equal(init?.redirect, 'manual');
    if (input === expected.token) {
      assert.equal(init?.method, 'POST');
      assert.equal(new Headers(init.headers).get('content-type'), 'application/x-www-form-urlencoded');
      assert.ok(init.body instanceof URLSearchParams);
      assert.equal(init.body.get('code'), codeFlow.code);
      assert.equal(init.body.get('client_id'), client.clientId);
      assert.equal(init.body.get('client_secret'), client.clientSecret);
      assert.equal(init.body.get('redirect_uri'), url(provider));
      assert.equal(init.body.get('grant_type'), 'authorization_code');
      assert.equal(init.body.get('code_verifier'), provider === 'google' ? browserFlow.verifier : null);
      return Response.json({ id_token: idToken });
    }
    assert.equal(input, expected.keys);
    assert.equal(init?.method, undefined);
    return Response.json({ keys: [jwk] });
  };
}

async function main() {
  for (const provider of ['google', 'apple'] as const) {
    const expected = provider === 'google' ? google : apple;
    let redirects = 0;
    await assert.rejects(exchangeOAuthCode(provider, client, url(provider), codeFlow, async (_, init) => {
      redirects++;
      assert.equal(init?.redirect, 'manual');
      return Response.redirect('https://example.invalid/redirect', 307);
    }));
    assert.equal(redirects, 1);
    const authorize = new URL(oauthAuthorizationUrl(provider, client, url(provider), browserFlow));
    assert.equal(authorize.origin + authorize.pathname, expected.authorize);
    const params = authorize.searchParams;
    assert.equal(params.get('client_id'), client.clientId);
    assert.equal(params.get('client_secret'), null);
    assert.equal(params.get('redirect_uri'), url(provider));
    assert.equal(params.get('state'), browserFlow.state);
    assert.equal(params.get('nonce'), browserFlow.nonce);
    assert.equal(params.get('response_type'), 'code');
    assert.equal(params.get('scope'), provider === 'google' ? 'openid email' : 'email');
    if (provider === 'google') {
      assert.equal(params.get('code_challenge_method'), 'S256');
      assert.equal(params.get('code_challenge'), createHash('sha256').update(browserFlow.verifier).digest('base64url'));
    } else {
      assert.equal(params.get('response_mode'), 'form_post');
      assert.equal(params.get('code_challenge'), null);
    }
    const accepted = await exchangeOAuthCode(provider, client, url(provider), codeFlow,
      mockFetch(provider, token(expected.issuer, { email_verified: provider === 'apple' ? 'true' : true })));
    assert.deepEqual(accepted, { subject: 'fixture-subject', email: 'fixture@example.test', emailAuthoritative: provider === 'apple' });

    const withoutVerifiedEmail = await exchangeOAuthCode(provider, client, url(provider), codeFlow,
      mockFetch(provider, token(expected.issuer, { email_verified: false })));
    assert.deepEqual(withoutVerifiedEmail, { subject: 'fixture-subject', email: null, emailAuthoritative: false });

    for (const claims of [
      { iss: 'https://not-the-issuer.example.test' }, { aud: 'another-client' },
      { aud: [client.clientId, 'another-client'] }, { azp: 'another-client' },
      { exp: now - 1 }, { nonce: 'another-browser-flow' },
    ]) {
      await assert.rejects(exchangeOAuthCode(provider, client, url(provider), codeFlow,
        mockFetch(provider, token(expected.issuer, claims))), /Could not verify provider sign-in/);
    }
  }
  console.log('Google and Apple OAuth provider protocol tests passed.');
}

main().catch((err) => { console.error(err); process.exitCode = 1; });

