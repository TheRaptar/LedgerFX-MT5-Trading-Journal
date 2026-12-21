import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

export type OAuthProvider = 'google' | 'apple';
export interface OAuthClient { clientId: string; clientSecret: string }
export interface OAuthIdentity { subject: string; email: string | null; emailAuthoritative: boolean }

type BrowserFlow = { state: string; nonce: string; verifier: string };
type CodeFlow = { code: string; nonce: string; verifier: string };

const endpoints = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    jwks: 'https://www.googleapis.com/oauth2/v3/certs',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
  },
  apple: {
    authorize: 'https://appleid.apple.com/auth/authorize',
    token: 'https://appleid.apple.com/auth/token',
    jwks: 'https://appleid.apple.com/auth/keys',
    issuers: ['https://appleid.apple.com'],
  },
};

export function oauthAuthorizationUrl(provider: OAuthProvider, client: OAuthClient, redirectUri: string, flow: BrowserFlow): string {
  const url = new URL(endpoints[provider].authorize);
  const search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: provider === 'google' ? 'openid email' : 'email',
    state: flow.state,
    nonce: flow.nonce,
  });
  if (provider === 'google') {
    search.set('code_challenge', createHash('sha256').update(flow.verifier, 'ascii').digest('base64url'));
    search.set('code_challenge_method', 'S256');
  } else {
    // Apple requires form_post when requesting email, and does not document a PKCE parameter.
    search.set('response_mode', 'form_post');
  }
  url.search = search.toString();
  return url.href;
}

type JsonObject = Record<string, unknown>;
const base64url = /^[A-Za-z0-9_-]+$/;
const validationError = () => new Error('Could not verify provider sign-in.');

function object(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw validationError();
  return value as JsonObject;
}

function decodePart(segment: string): JsonObject {
  return object(JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')));
}

async function providerJson(fetchImpl: typeof fetch, endpoint: string, init: RequestInit = {}): Promise<JsonObject> {
  const res = await fetchImpl(endpoint, {
    // Workers pinned before 2026-12-22 reject redirect: error. Reject 3xx via res.ok below.
    ...init, redirect: 'manual', signal: AbortSignal.timeout(8_000),
    headers: { Accept: 'application/json', ...(init.method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
  });
  if (!res.ok) throw validationError();
  return object(await res.json());
}

async function verifyIdentity(
  provider: OAuthProvider,
  clientId: string,
  nonce: string,
  idToken: unknown,
  fetchImpl: typeof fetch,
): Promise<OAuthIdentity> {
  if (typeof idToken !== 'string' || idToken.length > 16_384) throw validationError();
  const parts = idToken.split('.');
  if (parts.length !== 3 || parts.some((part) => !base64url.test(part))) throw validationError();
  const [encodedHeader, encodedClaims, encodedSignature] = parts;
  const header = decodePart(encodedHeader);
  // Verify only the provider's advertised RS256 signing keys. The token header cannot select a
  // network destination or supply key material, and unsupported critical extensions fail closed.
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid || header.kid.length > 128 ||
      header.crit !== undefined || header.b64 !== undefined) throw validationError();
  const providerKeys = await providerJson(fetchImpl, endpoints[provider].jwks);
  if (!Array.isArray(providerKeys.keys)) throw validationError();
  const matching = providerKeys.keys.map(object).filter((key) =>
    key.kid === header.kid && key.kty === 'RSA' &&
    (key.alg === undefined || key.alg === 'RS256') && (key.use === undefined || key.use === 'sig') &&
    typeof key.n === 'string' && typeof key.e === 'string',
  );
  if (matching.length !== 1) throw validationError();
  const [{ n, e }] = matching;
  const key = await crypto.subtle.importKey(
    'jwk', { kty: 'RSA', n: n as string, e: e as string },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, Uint8Array.from(Buffer.from(encodedSignature, 'base64url')),
    new TextEncoder().encode(encodedHeader + '.' + encodedClaims),
  );
  if (!valid) throw validationError();
  const claims = decodePart(encodedClaims);
  const now = Math.floor(Date.now() / 1_000);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (typeof claims.iss !== 'string' || !endpoints[provider].issuers.includes(claims.iss) ||
      audiences.length === 0 || audiences.some((audience) => typeof audience !== 'string') || !audiences.includes(clientId) ||
      (audiences.length > 1 && claims.azp !== clientId) ||
      (claims.azp !== undefined && claims.azp !== clientId) ||
      typeof claims.exp !== 'number' || !Number.isSafeInteger(claims.exp) || claims.exp <= now ||
      typeof claims.iat !== 'number' || !Number.isSafeInteger(claims.iat) || claims.iat > now + 60 || claims.iat >= claims.exp ||
      (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || !Number.isSafeInteger(claims.nbf) || claims.nbf > now + 60)) ||
      !nonce || claims.nonce !== nonce ||
      typeof claims.sub !== 'string' || !/^[\x21-\x7E]{1,255}$/.test(claims.sub)) throw validationError();

  // Apple may encode this claim as a string. Unverified addresses are never used for account creation or recovery.
  const verified = claims.email_verified === true || (provider === 'apple' && claims.email_verified === 'true');
  const email = verified && typeof claims.email === 'string' ? claims.email : null;
  const emailAuthoritative = Boolean(email && (provider === 'apple' ||
    email.toLowerCase().endsWith('@gmail.com') || (typeof claims.hd === 'string' && claims.hd.length > 0)));
  return { subject: claims.sub, email, emailAuthoritative };
}

export async function exchangeOAuthCode(
  provider: OAuthProvider,
  client: OAuthClient,
  redirectUri: string,
  flow: CodeFlow,
  fetchImpl: typeof fetch = fetch,
): Promise<OAuthIdentity> {
  try {
    if (!flow.code || flow.code.length > 4_096) throw validationError();
    const body = new URLSearchParams({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      code: flow.code,
    });
    if (provider === 'google') body.set('code_verifier', flow.verifier);
    const tokens = await providerJson(fetchImpl, endpoints[provider].token, { method: 'POST', body });
    return await verifyIdentity(provider, client.clientId, flow.nonce, tokens.id_token, fetchImpl);
  } catch {
    // Provider/network errors may contain sensitive codes or credentials. Do not expose them.
    throw validationError();
  }
}

